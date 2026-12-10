import http from 'node:http';
import https from 'node:https';
import type tls from 'node:tls';
import { store } from '../store.js';
import { UptimeCheck, UptimeMonitor, UptimeStatus } from '../types.js';
import { ALLOWED_UPTIME_METHODS, SsrfError, validateMonitorUrl } from './ssrfGuard.js';

export const DEFAULT_TIMEOUT_MS = 10000;
export const DEFAULT_DEGRADED_THRESHOLD_MS = 1500;
export const DEFAULT_SSL_EXPIRY_WARN_DAYS = 14;
export const DEFAULT_EXPECTED_STATUS = '200-399';
export const MAX_RESPONSE_BODY_BYTES = 1024 * 1024; // 1 MB cap

const MAX_REDIRECTS = 3;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export interface StatusRange {
  min: number;
  max: number;
}

interface ProbeResult {
  statusCode: number;
  statusMessage: string;
  sslDaysRemaining: number | null;
  bodyText: string;
}

export function parseExpectedStatus(spec: string): StatusRange[] {
  if (typeof spec !== 'string') {
    throw new Error('expectedStatus must be a string');
  }
  const trimmed = spec.trim();
  if (!trimmed) {
    throw new Error('expectedStatus must not be empty');
  }

  const parts = trimmed.split(',');
  const ranges: StatusRange[] = [];

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      throw new Error(`Invalid expectedStatus segment in "${spec}"`);
    }
    if (part.includes('-')) {
      const bounds = part.split('-');
      if (bounds.length !== 2) {
        throw new Error(`Invalid status range "${part}"`);
      }
      const [rawMin, rawMax] = bounds.map((b) => b.trim());
      if (!/^\d{3}$/.test(rawMin) || !/^\d{3}$/.test(rawMax)) {
        throw new Error(`Invalid status range "${part}"`);
      }
      const min = Number(rawMin);
      const max = Number(rawMax);
      if (min < 100 || max > 599 || min > max) {
        throw new Error(`Status range out of bounds "${part}"`);
      }
      ranges.push({ min, max });
    } else {
      if (!/^\d{3}$/.test(part)) {
        throw new Error(`Invalid status code "${part}"`);
      }
      const code = Number(part);
      if (code < 100 || code > 599) {
        throw new Error(`Status code out of bounds "${part}"`);
      }
      ranges.push({ min: code, max: code });
    }
  }

  return ranges;
}

export function isStatusMatch(code: number, spec = DEFAULT_EXPECTED_STATUS): boolean {
  if (!Number.isInteger(code) || code < 100 || code > 599) {
    return false;
  }
  const effectiveSpec = typeof spec === 'string' && spec.trim() ? spec.trim() : DEFAULT_EXPECTED_STATUS;
  try {
    const ranges = parseExpectedStatus(effectiveSpec);
    return ranges.some((r) => code >= r.min && code <= r.max);
  } catch {
    return false;
  }
}

export function evaluateKeyword(
  bodyText: string,
  keyword?: string,
  mode: 'contains' | 'not_contains' = 'contains'
): boolean {
  if (!keyword) {
    return true;
  }
  const matched = bodyText.includes(keyword);
  return mode === 'not_contains' ? !matched : matched;
}

function extractSslDaysRemaining(socket: unknown): number | null {
  if (!socket || typeof (socket as tls.TLSSocket).getPeerCertificate !== 'function') {
    return null;
  }
  try {
    const cert = (socket as tls.TLSSocket).getPeerCertificate();
    if (!cert || !cert.valid_to) return null;
    const expiryMs = Date.parse(cert.valid_to);
    if (!Number.isFinite(expiryMs)) return null;
    return Math.floor((expiryMs - Date.now()) / (1000 * 60 * 60 * 24));
  } catch {
    return null;
  }
}

function buildRequestHeaders(
  customHeaders: Record<string, string> | undefined,
  method: string,
  body: string | undefined
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'PulseGrid-Synthetic-Probe/1.0',
  };
  let hasContentLength = false;

  if (customHeaders) {
    for (const [rawKey, rawVal] of Object.entries(customHeaders)) {
      const key = rawKey.trim();
      if (!key || /[\r\n:]/.test(key) || key.toLowerCase() === 'host') continue;
      if (typeof rawVal !== 'string' || /[\r\n]/.test(rawVal)) continue;
      headers[key] = rawVal;
      if (key.toLowerCase() === 'content-length') {
        hasContentLength = true;
      }
    }
  }

  if (method === 'POST' && body !== undefined && !hasContentLength) {
    headers['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
  }

  return headers;
}

async function performSingleHop(
  rawUrl: string,
  method: string,
  remainingMs: number,
  options: {
    headers?: Record<string, string>;
    body?: string;
    collectBody: boolean;
    followRedirects: boolean;
    canRedirect: boolean;
    totalTimeoutMs: number;
  }
): Promise<{
  statusCode: number;
  statusMessage: string;
  location?: string;
  sslDaysRemaining: number | null;
  bodyText: string;
}> {
  const target = await validateMonitorUrl(rawUrl);
  const isHttps = target.url.protocol === 'https:';
  const transport = isHttps ? https : http;
  const reqHeaders = buildRequestHeaders(options.headers, method, options.body);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (result: {
      statusCode: number;
      statusMessage: string;
      location?: string;
      sslDaysRemaining: number | null;
      bodyText: string;
    }) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const timeoutMs = Math.max(250, remainingMs);
    const req = transport.request(
      target.url,
      {
        method,
        timeout: timeoutMs,
        headers: reqHeaders,
        lookup: (_hostname, lookupOptions, callback) => {
          const opts = lookupOptions as { all?: boolean } | undefined;
          if (opts && opts.all) {
            (callback as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: target.resolvedAddress, family: target.family }]
            );
          } else {
            callback(null, target.resolvedAddress, target.family);
          }
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const statusMessage = res.statusMessage ?? '';
        const sslDaysRemaining = isHttps ? extractSslDaysRemaining(res.socket) : null;
        const locationHeader = res.headers.location;
        const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
        const willRedirect =
          options.followRedirects &&
          options.canRedirect &&
          REDIRECT_STATUS_CODES.has(statusCode) &&
          Boolean(location);

        if (willRedirect || !options.collectBody || method === 'HEAD') {
          // Drain response body immediately to free sockets cleanly
          res.resume();
          finishResolve({
            statusCode,
            statusMessage,
            location,
            sslDaysRemaining,
            bodyText: '',
          });
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let truncated = false;

        res.on('data', (chunk: Buffer) => {
          if (truncated || settled) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = MAX_RESPONSE_BODY_BYTES - totalBytes;
          if (buf.length >= remaining) {
            if (remaining > 0) {
              chunks.push(buf.subarray(0, remaining));
              totalBytes += remaining;
            }
            truncated = true;
            const bodyText = Buffer.concat(chunks).toString('utf8');
            finishResolve({
              statusCode,
              statusMessage,
              location,
              sslDaysRemaining,
              bodyText,
            });
            res.destroy();
            return;
          }
          chunks.push(buf);
          totalBytes += buf.length;
        });

        res.on('end', () => {
          finishResolve({
            statusCode,
            statusMessage,
            location,
            sslDaysRemaining,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });

        res.on('close', () => {
          finishResolve({
            statusCode,
            statusMessage,
            location,
            sslDaysRemaining,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });

        res.on('error', (err) => {
          finishReject(err);
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${options.totalTimeoutMs}ms`));
    });
    req.on('error', (err) => {
      finishReject(err);
    });

    if (method === 'POST' && options.body !== undefined && options.body.length > 0) {
      req.write(options.body);
    }
    req.end();
  });
}

function resolveMonitorTimeoutMs(monitor: UptimeMonitor): number {
  if (typeof monitor.timeoutMs === 'number' && Number.isFinite(monitor.timeoutMs)) {
    return Math.min(30000, Math.max(1000, Math.round(monitor.timeoutMs)));
  }
  return DEFAULT_TIMEOUT_MS;
}

async function executeValidatedProbe(monitor: UptimeMonitor): Promise<ProbeResult> {
  let method = (monitor.method || 'GET').toUpperCase();
  if (!ALLOWED_UPTIME_METHODS.has(method)) {
    throw new SsrfError(`Unsupported HTTP method: ${method}`);
  }

  const timeoutMs = resolveMonitorTimeoutMs(monitor);
  const followRedirects = monitor.followRedirects !== false;
  const collectBody = typeof monitor.keyword === 'string' && monitor.keyword.length > 0;
  const maxHops = followRedirects ? MAX_REDIRECTS : 0;

  let currentUrl = monitor.url;
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Timeout after ${timeoutMs}ms`);
    }

    const canRedirect = followRedirects && hop < maxHops;
    const res = await performSingleHop(currentUrl, method, remainingMs, {
      headers: monitor.headers,
      body: method === 'POST' ? monitor.body : undefined,
      collectBody,
      followRedirects,
      canRedirect,
      totalTimeoutMs: timeoutMs,
    });

    if (followRedirects && REDIRECT_STATUS_CODES.has(res.statusCode) && res.location) {
      if (hop === maxHops) {
        return {
          statusCode: res.statusCode,
          statusMessage: res.statusMessage,
          sslDaysRemaining: res.sslDaysRemaining,
          bodyText: res.bodyText,
        };
      }
      const nextUrl = new URL(res.location, currentUrl).toString();
      await validateMonitorUrl(nextUrl);
      currentUrl = nextUrl;
      if (
        res.statusCode === 303 ||
        ((res.statusCode === 301 || res.statusCode === 302) && method === 'POST')
      ) {
        method = 'GET';
      }
      continue;
    }

    return {
      statusCode: res.statusCode,
      statusMessage: res.statusMessage,
      sslDaysRemaining: res.sslDaysRemaining,
      bodyText: res.bodyText,
    };
  }

  throw new Error('Maximum redirect limit reached');
}

export async function probeMonitor(monitor: UptimeMonitor): Promise<UptimeMonitor> {
  const start = performance.now();
  const timeoutMs = resolveMonitorTimeoutMs(monitor);
  const expectedSpec =
    typeof monitor.expectedStatus === 'string' && monitor.expectedStatus.trim()
      ? monitor.expectedStatus.trim()
      : DEFAULT_EXPECTED_STATUS;
  const degradedThresholdMs =
    typeof monitor.degradedThresholdMs === 'number' &&
    Number.isFinite(monitor.degradedThresholdMs) &&
    monitor.degradedThresholdMs > 0
      ? monitor.degradedThresholdMs
      : DEFAULT_DEGRADED_THRESHOLD_MS;
  const sslWarnDays =
    typeof monitor.sslExpiryWarnDays === 'number' &&
    Number.isFinite(monitor.sslExpiryWarnDays) &&
    monitor.sslExpiryWarnDays >= 0
      ? monitor.sslExpiryWarnDays
      : DEFAULT_SSL_EXPIRY_WARN_DAYS;

  let status: UptimeStatus = 'down';
  let statusCode = 0;
  let errorMsg: string | undefined;
  let sslDaysRemaining: number | null = null;

  try {
    const res = await executeValidatedProbe(monitor);
    statusCode = res.statusCode;
    sslDaysRemaining = res.sslDaysRemaining;
    const latencyMs = Math.max(1, Math.round(performance.now() - start));

    const statusMatched = isStatusMatch(res.statusCode, expectedSpec);
    if (statusMatched) {
      const keywordOk = evaluateKeyword(
        res.bodyText,
        monitor.keyword,
        monitor.keywordMode ?? 'contains'
      );
      if (!keywordOk) {
        status = 'down';
        errorMsg =
          monitor.keywordMode === 'not_contains'
            ? `Keyword "${monitor.keyword}" found in response`
            : `Keyword "${monitor.keyword}" not found in response`;
      } else if (latencyMs > degradedThresholdMs) {
        status = 'degraded';
      } else if (sslDaysRemaining !== null && sslDaysRemaining < sslWarnDays) {
        status = 'degraded';
      } else {
        status = 'up';
      }
    } else if (
      expectedSpec === DEFAULT_EXPECTED_STATUS &&
      res.statusCode >= 400 &&
      res.statusCode < 500
    ) {
      status = 'degraded';
      errorMsg = `HTTP ${res.statusCode} ${res.statusMessage}`.trim();
    } else {
      status = 'down';
      errorMsg =
        expectedSpec === DEFAULT_EXPECTED_STATUS
          ? `HTTP ${res.statusCode} ${res.statusMessage}`.trim()
          : `HTTP ${res.statusCode} ${res.statusMessage} (expected ${expectedSpec})`.trim();
    }

    recordCheck(
      monitor,
      {
        timestamp: new Date().toISOString(),
        status,
        latencyMs,
        statusCode,
        error: errorMsg,
      },
      sslDaysRemaining
    );
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const message = err instanceof Error ? err.message : 'Probe failed';
    recordCheck(
      monitor,
      {
        timestamp: new Date().toISOString(),
        status: 'down',
        latencyMs,
        statusCode: 0,
        error: message.includes('aborted') ? `Timeout after ${timeoutMs}ms` : message,
      },
      null
    );
  }

  return monitor;
}

export async function triggerUptimeCheck(monitor: UptimeMonitor): Promise<UptimeMonitor> {
  return probeMonitor(monitor);
}

function recordCheck(
  monitor: UptimeMonitor,
  check: UptimeCheck,
  sslDaysRemaining: number | null
): void {
  monitor.checks.push(check);
  if (monitor.checks.length > 60) {
    monitor.checks.splice(0, monitor.checks.length - 60);
  }
  monitor.status = check.status;
  monitor.lastStatusCode = check.statusCode;
  monitor.lastCheckedAt = check.timestamp;
  monitor.sslDaysRemaining = monitor.url.startsWith('https://') ? sslDaysRemaining : null;

  const total = monitor.checks.length;
  const healthyCount = monitor.checks.filter((c) => c.status !== 'down').length;
  monitor.uptime24h = Number(((healthyCount / Math.max(1, total)) * 100).toFixed(2));

  const validLatencies = monitor.checks.map((c) => c.latencyMs);
  const sum = validLatencies.reduce((acc, v) => acc + v, 0);
  monitor.avgLatencyMs = Math.round(sum / Math.max(1, validLatencies.length));
}

let probesInFlight = false;

export async function runAllUptimeProbes(): Promise<void> {
  if (probesInFlight) return;
  probesInFlight = true;
  try {
    await Promise.allSettled(
      [...store.uptimeMonitors]
        .filter((m) => m.enabled !== false)
        .map((m) => probeMonitor(m))
    );
  } catch (err) {
    console.error('[PulseGrid Uptime] Probe cycle error:', err);
  } finally {
    probesInFlight = false;
  }
}

let uptimeTimer: NodeJS.Timeout | null = null;
let initialProbeTimer: NodeJS.Timeout | null = null;

export function startUptimeRunner(): void {
  const mcpHealthUrl = process.env.MCP_HEALTH_URL?.trim();
  if (mcpHealthUrl) {
    const mcpMonitor = store.uptimeMonitors.find((m) => m.id === 'mon-mcp-http');
    if (mcpMonitor) {
      mcpMonitor.url = mcpHealthUrl;
      mcpMonitor.sslDaysRemaining = null;
    }
  }

  // Delay initial run slightly so Express server is already bound on :4101
  if (initialProbeTimer) clearTimeout(initialProbeTimer);
  initialProbeTimer = setTimeout(() => {
    void runAllUptimeProbes();
  }, 1500);

  if (uptimeTimer) clearInterval(uptimeTimer);
  uptimeTimer = setInterval(() => {
    void runAllUptimeProbes();
  }, 15000);
}

export function stopUptimeRunner(): void {
  if (initialProbeTimer) {
    clearTimeout(initialProbeTimer);
    initialProbeTimer = null;
  }
  if (uptimeTimer) {
    clearInterval(uptimeTimer);
    uptimeTimer = null;
  }
}
