import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { ALLOWED_UPTIME_METHODS, SsrfError, validateMonitorUrl } from '../collector/ssrfGuard.js';
import {
  DEFAULT_DEGRADED_THRESHOLD_MS,
  DEFAULT_EXPECTED_STATUS,
  DEFAULT_SSL_EXPIRY_WARN_DAYS,
  DEFAULT_TIMEOUT_MS,
  parseExpectedStatus,
  probeMonitor,
  triggerUptimeCheck,
} from '../collector/uptimeRunner.js';
import { evaluateAlerts } from '../engine/alertEngine.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { evaluateSlos } from '../engine/sloEngine.js';
import { MAX_UPTIME_MONITORS, store } from '../store.js';
import type { UptimeMonitor } from '../types.js';

export const HEADER_MASK_SENTINEL = '****';
const SENSITIVE_HEADER_KEY_RE = /(?:authorization|cookie|x-api-key|token|secret|key|pass)/i;

const MAX_HEADERS = 10;
const MAX_HEADER_VALUE_CHARS = 500;
const MAX_KEYWORD_CHARS = 200;
const MAX_BODY_CHARS = 4000;
const MAX_TAGS = 10;
const MAX_TAG_CHARS = 50;
const MAX_DESCRIPTION_CHARS = 500;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function runEngines(): void {
  evaluateSlos();
  evaluateAlerts();
  evaluateRca();
}

export function isSensitiveHeaderKey(key: string): boolean {
  return SENSITIVE_HEADER_KEY_RE.test(key);
}

export function maskMonitorHeaders(monitor: UptimeMonitor): UptimeMonitor {
  if (!monitor.headers) {
    return { ...monitor };
  }
  const maskedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(monitor.headers)) {
    maskedHeaders[key] = isSensitiveHeaderKey(key) ? HEADER_MASK_SENTINEL : value;
  }
  return {
    ...monitor,
    headers: maskedHeaders,
  };
}

function findExistingHeaderValue(
  existingHeaders: Record<string, string> | undefined,
  key: string
): string | undefined {
  if (!existingHeaders) return undefined;
  if (Object.prototype.hasOwnProperty.call(existingHeaders, key)) {
    return existingHeaders[key];
  }
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(existingHeaders)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

interface ValidationErrorResult {
  ok: false;
  error: string;
  field?: string;
}

interface ValidatedMonitorFields {
  name: string;
  url: string;
  method: string;
  intervalSec: number;
  enabled: boolean;
  timeoutMs: number;
  expectedStatus: string;
  keyword?: string;
  keywordMode: 'contains' | 'not_contains';
  headers?: Record<string, string>;
  body?: string;
  degradedThresholdMs: number;
  followRedirects: boolean;
  sslExpiryWarnDays: number;
  tags?: string[];
  description?: string;
}

type ValidationResult =
  | { ok: true; data: ValidatedMonitorFields }
  | ValidationErrorResult;

function validateMonitorPayload(
  raw: Record<string, unknown>,
  existing?: UptimeMonitor
): ValidationResult {
  const nameRaw = raw.name !== undefined ? raw.name : existing?.name;
  if (typeof nameRaw !== 'string' || nameRaw.trim().length === 0 || nameRaw.trim().length > 120) {
    return { ok: false, error: 'name must be a non-empty string (max 120 chars)', field: 'name' };
  }
  const name = nameRaw.trim();

  const urlRaw = raw.url !== undefined ? raw.url : existing?.url;
  if (typeof urlRaw !== 'string' || urlRaw.trim().length === 0 || urlRaw.trim().length > 2048) {
    return { ok: false, error: 'url must be a non-empty string (max 2048 chars)', field: 'url' };
  }
  const url = urlRaw.trim();

  const methodRaw =
    raw.method !== undefined
      ? typeof raw.method === 'string'
        ? raw.method.trim().toUpperCase()
        : ''
      : (existing?.method ?? 'GET').toUpperCase();
  if (!ALLOWED_UPTIME_METHODS.has(methodRaw)) {
    return { ok: false, error: 'method must be GET, HEAD, or POST', field: 'method' };
  }
  const method = methodRaw;

  let intervalSec = existing?.intervalSec ?? 15;
  if (raw.intervalSec !== undefined) {
    if (typeof raw.intervalSec !== 'number' || !Number.isFinite(raw.intervalSec) || raw.intervalSec <= 0) {
      return { ok: false, error: 'intervalSec must be a positive finite number', field: 'intervalSec' };
    }
    intervalSec = Math.min(86400, Math.max(5, Math.round(raw.intervalSec)));
  }

  let enabled = existing?.enabled ?? true;
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') {
      return { ok: false, error: 'enabled must be a boolean', field: 'enabled' };
    }
    enabled = raw.enabled;
  }

  let timeoutMs = existing?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (raw.timeoutMs !== undefined) {
    if (
      typeof raw.timeoutMs !== 'number' ||
      !Number.isFinite(raw.timeoutMs) ||
      raw.timeoutMs < 1000 ||
      raw.timeoutMs > 30000
    ) {
      return {
        ok: false,
        error: 'timeoutMs must be a finite number between 1000 and 30000',
        field: 'timeoutMs',
      };
    }
    timeoutMs = Math.round(raw.timeoutMs);
  }

  let expectedStatus = existing?.expectedStatus ?? DEFAULT_EXPECTED_STATUS;
  if (raw.expectedStatus !== undefined) {
    if (typeof raw.expectedStatus !== 'string') {
      return { ok: false, error: 'expectedStatus must be a string', field: 'expectedStatus' };
    }
    const spec = raw.expectedStatus.trim();
    try {
      parseExpectedStatus(spec);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid expectedStatus',
        field: 'expectedStatus',
      };
    }
    expectedStatus = spec;
  }

  let keyword = existing?.keyword;
  if (raw.keyword !== undefined) {
    if (raw.keyword === null || raw.keyword === '') {
      keyword = undefined;
    } else if (typeof raw.keyword !== 'string') {
      return { ok: false, error: 'keyword must be a string', field: 'keyword' };
    } else if (raw.keyword.length > MAX_KEYWORD_CHARS) {
      return {
        ok: false,
        error: `keyword must be at most ${MAX_KEYWORD_CHARS} chars`,
        field: 'keyword',
      };
    } else {
      keyword = raw.keyword;
    }
  }

  let keywordMode: 'contains' | 'not_contains' = existing?.keywordMode ?? 'contains';
  if (raw.keywordMode !== undefined) {
    if (raw.keywordMode !== 'contains' && raw.keywordMode !== 'not_contains') {
      return {
        ok: false,
        error: "keywordMode must be 'contains' or 'not_contains'",
        field: 'keywordMode',
      };
    }
    keywordMode = raw.keywordMode;
  }

  let headers = existing?.headers ? { ...existing.headers } : undefined;
  if (raw.headers !== undefined) {
    if (raw.headers === null) {
      headers = undefined;
    } else if (!isPlainObject(raw.headers)) {
      return { ok: false, error: 'headers must be a key-value string object', field: 'headers' };
    } else {
      const entries = Object.entries(raw.headers);
      if (entries.length > MAX_HEADERS) {
        return {
          ok: false,
          error: `headers may contain at most ${MAX_HEADERS} entries`,
          field: 'headers',
        };
      }
      const nextHeaders: Record<string, string> = {};
      for (const [rawKey, rawVal] of entries) {
        const key = rawKey.trim();
        if (!key || key.length > 100 || /[\r\n:]/.test(key)) {
          return { ok: false, error: `Invalid header name: ${rawKey}`, field: 'headers' };
        }
        if (typeof rawVal !== 'string') {
          return {
            ok: false,
            error: `Header value for "${key}" must be a string`,
            field: 'headers',
          };
        }
        if (/[\r\n]/.test(rawVal)) {
          return {
            ok: false,
            error: `Header value for "${key}" must not contain newlines`,
            field: 'headers',
          };
        }
        if (rawVal.length > MAX_HEADER_VALUE_CHARS) {
          return {
            ok: false,
            error: `Header value for "${key}" must be at most ${MAX_HEADER_VALUE_CHARS} chars`,
            field: 'headers',
          };
        }
        if (rawVal === HEADER_MASK_SENTINEL && existing?.headers) {
          const preserved = findExistingHeaderValue(existing.headers, key);
          nextHeaders[key] = preserved !== undefined ? preserved : rawVal;
        } else {
          nextHeaders[key] = rawVal;
        }
      }
      headers = Object.keys(nextHeaders).length > 0 ? nextHeaders : undefined;
    }
  }

  let body = method === 'POST' ? existing?.body : undefined;
  if (raw.body !== undefined) {
    if (raw.body === null || raw.body === '') {
      body = undefined;
    } else if (typeof raw.body !== 'string') {
      return { ok: false, error: 'body must be a string', field: 'body' };
    } else if (method !== 'POST') {
      return {
        ok: false,
        error: 'body is only supported when method is POST',
        field: 'body',
      };
    } else if (raw.body.length > MAX_BODY_CHARS) {
      return {
        ok: false,
        error: `body must be at most ${MAX_BODY_CHARS} chars`,
        field: 'body',
      };
    } else {
      body = raw.body;
    }
  }

  let degradedThresholdMs = existing?.degradedThresholdMs ?? DEFAULT_DEGRADED_THRESHOLD_MS;
  if (raw.degradedThresholdMs !== undefined) {
    if (
      typeof raw.degradedThresholdMs !== 'number' ||
      !Number.isFinite(raw.degradedThresholdMs) ||
      raw.degradedThresholdMs <= 0
    ) {
      return {
        ok: false,
        error: 'degradedThresholdMs must be a positive finite number',
        field: 'degradedThresholdMs',
      };
    }
    degradedThresholdMs = Math.round(raw.degradedThresholdMs);
  }

  let followRedirects = existing?.followRedirects ?? true;
  if (raw.followRedirects !== undefined) {
    if (typeof raw.followRedirects !== 'boolean') {
      return { ok: false, error: 'followRedirects must be a boolean', field: 'followRedirects' };
    }
    followRedirects = raw.followRedirects;
  }

  let sslExpiryWarnDays = existing?.sslExpiryWarnDays ?? DEFAULT_SSL_EXPIRY_WARN_DAYS;
  if (raw.sslExpiryWarnDays !== undefined) {
    if (
      typeof raw.sslExpiryWarnDays !== 'number' ||
      !Number.isFinite(raw.sslExpiryWarnDays) ||
      raw.sslExpiryWarnDays < 0
    ) {
      return {
        ok: false,
        error: 'sslExpiryWarnDays must be a non-negative finite number',
        field: 'sslExpiryWarnDays',
      };
    }
    sslExpiryWarnDays = Math.round(raw.sslExpiryWarnDays);
  }

  let tags = existing?.tags ? [...existing.tags] : undefined;
  if (raw.tags !== undefined) {
    if (raw.tags === null) {
      tags = undefined;
    } else if (!Array.isArray(raw.tags)) {
      return { ok: false, error: 'tags must be an array of strings', field: 'tags' };
    } else if (raw.tags.length > MAX_TAGS) {
      return { ok: false, error: `tags may contain at most ${MAX_TAGS} items`, field: 'tags' };
    } else {
      const cleanedTags: string[] = [];
      for (const item of raw.tags) {
        if (typeof item !== 'string' || item.trim().length === 0 || item.trim().length > MAX_TAG_CHARS) {
          return {
            ok: false,
            error: `Each tag must be a non-empty string (max ${MAX_TAG_CHARS} chars)`,
            field: 'tags',
          };
        }
        cleanedTags.push(item.trim());
      }
      tags = cleanedTags.length > 0 ? cleanedTags : undefined;
    }
  }

  let description = existing?.description;
  if (raw.description !== undefined) {
    if (raw.description === null || raw.description === '') {
      description = undefined;
    } else if (typeof raw.description !== 'string') {
      return { ok: false, error: 'description must be a string', field: 'description' };
    } else if (raw.description.trim().length > MAX_DESCRIPTION_CHARS) {
      return {
        ok: false,
        error: `description must be at most ${MAX_DESCRIPTION_CHARS} chars`,
        field: 'description',
      };
    } else {
      description = raw.description.trim() || undefined;
    }
  }

  return {
    ok: true,
    data: {
      name,
      url,
      method,
      intervalSec,
      enabled,
      timeoutMs,
      expectedStatus,
      ...(keyword !== undefined ? { keyword } : {}),
      keywordMode,
      ...(headers !== undefined ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
      degradedThresholdMs,
      followRedirects,
      sslExpiryWarnDays,
      ...(tags !== undefined ? { tags } : {}),
      ...(description !== undefined ? { description } : {}),
    },
  };
}

export function registerUptimeRoutes(app: Express): void {
  app.get('/api/uptime', (_req: Request, res: Response) => {
    const monitors = store.uptimeMonitors;
    const total = monitors.length;
    const up = monitors.filter((m) => m.status === 'up').length;
    const degraded = monitors.filter((m) => m.status === 'degraded').length;
    const down = monitors.filter((m) => m.status === 'down').length;
    const avgUptime24h =
      total > 0
        ? Number((monitors.reduce((acc, m) => acc + m.uptime24h, 0) / total).toFixed(2))
        : 100;
    const avgLatencyMs =
      total > 0
        ? Math.round(monitors.reduce((acc, m) => acc + m.avgLatencyMs, 0) / total)
        : 0;

    res.json({
      monitors: monitors.map(maskMonitorHeaders),
      summary: { total, up, degraded, down, avgUptime24h, avgLatencyMs },
    });
  });

  app.get('/api/uptime/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const monitor = store.uptimeMonitors.find((m) => m.id === id);
    if (!monitor) {
      res.status(404).json({ error: `Monitor not found: ${id}` });
      return;
    }
    res.json({ monitor: maskMonitorHeaders(monitor) });
  });

  app.post('/api/uptime', async (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    if (store.uptimeMonitors.length >= MAX_UPTIME_MONITORS) {
      res.status(400).json({ error: `Uptime monitor limit reached (max ${MAX_UPTIME_MONITORS})` });
      return;
    }

    const validated = validateMonitorPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, ...(validated.field ? { field: validated.field } : {}) });
      return;
    }

    try {
      await validateMonitorUrl(validated.data.url);
    } catch (err) {
      if (err instanceof SsrfError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid monitor URL' });
      return;
    }

    const nowIso = new Date().toISOString();
    const monitor: UptimeMonitor = {
      id: `mon-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      ...validated.data,
      status: 'up',
      uptime24h: 100,
      avgLatencyMs: 0,
      lastStatusCode: 0,
      sslDaysRemaining: null,
      lastCheckedAt: nowIso,
      checks: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Probe before inserting into store to prevent concurrent DELETE races
    if (monitor.enabled !== false) {
      await probeMonitor(monitor);
    }

    if (store.uptimeMonitors.length >= MAX_UPTIME_MONITORS) {
      res.status(400).json({ error: `Uptime monitor limit reached (max ${MAX_UPTIME_MONITORS})` });
      return;
    }

    store.uptimeMonitors.push(monitor);
    try {
      await store.persistStrict();
    } catch (err) {
      const idx = store.uptimeMonitors.findIndex((m) => m.id === monitor.id);
      if (idx >= 0) store.uptimeMonitors.splice(idx, 1);
      throw err;
    }
    runEngines();

    res.status(201).json({ monitor: maskMonitorHeaders(monitor) });
  });

  app.put('/api/uptime/:id', async (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const id = String(req.params.id);
    const idx = store.uptimeMonitors.findIndex((m) => m.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `Monitor not found: ${id}` });
      return;
    }

    const existing = store.uptimeMonitors[idx];
    const validated = validateMonitorPayload(req.body, existing);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, ...(validated.field ? { field: validated.field } : {}) });
      return;
    }

    const urlChanged = validated.data.url !== existing.url;
    const methodChanged = validated.data.method !== existing.method;
    if (urlChanged || methodChanged) {
      try {
        await validateMonitorUrl(validated.data.url);
      } catch (err) {
        if (err instanceof SsrfError) {
          res.status(400).json({ error: err.message });
          return;
        }
        res.status(400).json({ error: 'Invalid monitor URL' });
        return;
      }
    }

    const updated: UptimeMonitor = {
      id: existing.id,
      ...validated.data,
      status: existing.status,
      uptime24h: existing.uptime24h,
      avgLatencyMs: existing.avgLatencyMs,
      lastStatusCode: existing.lastStatusCode,
      sslDaysRemaining: urlChanged ? null : existing.sslDaysRemaining,
      lastCheckedAt: existing.lastCheckedAt,
      checks: existing.checks,
      ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
      updatedAt: new Date().toISOString(),
    };

    store.uptimeMonitors[idx] = updated;
    try {
      await store.persistStrict();
    } catch (err) {
      store.uptimeMonitors[idx] = existing;
      throw err;
    }
    runEngines();

    res.json({ monitor: maskMonitorHeaders(updated) });
  });

  app.post('/api/uptime/:id/toggle', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const monitor = store.uptimeMonitors.find((m) => m.id === id);
    if (!monitor) {
      res.status(404).json({ error: `Monitor not found: ${id}` });
      return;
    }

    if (req.body !== undefined && !isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }

    const body = (req.body ?? {}) as { enabled?: unknown };
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled must be a boolean', field: 'enabled' });
      return;
    }

    const prevEnabled = monitor.enabled;
    const prevUpdatedAt = monitor.updatedAt;
    monitor.enabled =
      typeof body.enabled === 'boolean' ? body.enabled : !(monitor.enabled !== false);
    monitor.updatedAt = new Date().toISOString();

    try {
      await store.persistStrict();
    } catch (err) {
      monitor.enabled = prevEnabled;
      monitor.updatedAt = prevUpdatedAt;
      throw err;
    }

    res.json({ monitor: maskMonitorHeaders(monitor) });
  });

  app.delete('/api/uptime/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const idx = store.uptimeMonitors.findIndex((m) => m.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `Monitor not found: ${id}` });
      return;
    }
    const [removed] = store.uptimeMonitors.splice(idx, 1);
    try {
      await store.persistStrict();
    } catch (err) {
      store.uptimeMonitors.splice(idx, 0, removed);
      throw err;
    }
    res.json({ deleted: true });
  });

  app.post('/api/uptime/:id/check', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const monitor = store.uptimeMonitors.find((m) => m.id === id);
    if (!monitor) {
      res.status(404).json({ error: `Monitor not found: ${id}` });
      return;
    }
    try {
      await validateMonitorUrl(monitor.url);
    } catch (err) {
      if (err instanceof SsrfError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid monitor URL' });
      return;
    }
    await triggerUptimeCheck(monitor);
    runEngines();
    res.json({ monitor: maskMonitorHeaders(monitor) });
  });
}
