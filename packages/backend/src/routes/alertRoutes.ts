import crypto from 'node:crypto';
import { Express, Request, Response } from 'express';
import {
  evaluateAlerts,
  ingestAlertmanagerWebhook,
  previewAlertRule,
  VALID_ALERT_CONDITIONS,
  VALID_ALERT_METRICS,
  VALID_ALERT_SEVERITIES,
  validateLogPattern,
} from '../engine/alertEngine.js';
import { alertEvents } from '../engine/alertEvents.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { MAX_ALERT_RULES, store } from '../store.js';
import {
  AlertCondition,
  AlertIncident,
  AlertMetric,
  AlertNote,
  AlertRule,
  AlertSeverity,
} from '../types.js';

let isSilencedImpl: (incident: AlertIncident) => boolean = () => false;
let getDeliveriesImpl: (incidentId: string) => unknown[] = () => [];

try {
  const notifSpec = '../engine/notifications/index.js';
  const notifMod = (await import(notifSpec)) as {
    isSilenced?: (incident: AlertIncident) => boolean;
    getDeliveriesForIncident?: (incidentId: string) => unknown[];
  };
  if (typeof notifMod.isSilenced === 'function') {
    isSilencedImpl = notifMod.isSilenced;
  }
  if (typeof notifMod.getDeliveriesForIncident === 'function') {
    getDeliveriesImpl = notifMod.getDeliveriesForIncident;
  }
} catch {
  // Notifications module may not be built yet in isolated unit test runs
}

function safeIsSilenced(incident: AlertIncident): boolean {
  try {
    return Boolean(incident.silenced || isSilencedImpl(incident));
  } catch {
    return Boolean(incident.silenced);
  }
}

function safeGetDeliveries(incidentId: string): unknown[] {
  try {
    return getDeliveriesImpl(incidentId) ?? [];
  } catch {
    return [];
  }
}

function ensureIncidentArrays(inc: AlertIncident): void {
  if (!Array.isArray(inc.notes)) inc.notes = [];
  if (!Array.isArray(inc.timeline)) inc.timeline = [];
}

function appendIncidentTimeline(
  inc: AlertIncident,
  type: string,
  detail: string,
  at: string,
  actor?: string
): void {
  ensureIncidentArrays(inc);
  inc.timeline!.push({
    at,
    type,
    ...(actor ? { actor } : {}),
    detail,
  });
  if (inc.timeline!.length > 200) {
    inc.timeline!.splice(0, inc.timeline!.length - 200);
  }
}

function slugifyRuleName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'custom-rule';
}

function parseRangeMs(rangeRaw: string): { range: string; ms: number } | null {
  const normalized = (rangeRaw || '24h').trim().toLowerCase();
  const match = normalized.match(/^(\d+)(m|h|d)$/);
  if (!match) return null;
  const qty = Number(match[1]);
  const unit = match[2];
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const mult = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  const ms = Math.min(365 * 86_400_000, qty * mult);
  return { range: normalized, ms };
}

interface RuleValidationResult {
  ok: true;
  data: {
    name: string;
    service: string;
    metric: AlertMetric;
    condition: AlertCondition;
    threshold: number;
    severity: AlertSeverity;
    enabled: boolean;
    description: string;
    windowSec: number;
    forSec: number;
    resolveAfterSec: number;
    pattern?: string;
    labels?: Record<string, string>;
    channelIds?: string[];
  };
}

interface RuleValidationError {
  ok: false;
  error: string;
  field: string;
}

function validateAlertRulePayload(
  raw: Record<string, unknown>,
  existing?: AlertRule
): RuleValidationResult | RuleValidationError {
  const nameRaw = raw.name !== undefined ? raw.name : existing?.name;
  if (typeof nameRaw !== 'string' || nameRaw.trim() === '' || nameRaw.trim().length > 120) {
    return { ok: false, error: 'name must be a non-empty string (max 120 chars)', field: 'name' };
  }

  const serviceRaw = raw.service !== undefined ? raw.service : existing?.service ?? '*';
  if (typeof serviceRaw !== 'string' || serviceRaw.trim() === '' || serviceRaw.trim().length > 120) {
    return {
      ok: false,
      error: 'service must be a non-empty string (max 120 chars)',
      field: 'service',
    };
  }

  const metricRaw = raw.metric !== undefined ? raw.metric : existing?.metric;
  if (typeof metricRaw !== 'string' || !VALID_ALERT_METRICS.has(metricRaw as AlertMetric)) {
    return {
      ok: false,
      error: `metric must be one of: ${Array.from(VALID_ALERT_METRICS).join(', ')}`,
      field: 'metric',
    };
  }
  const metric = metricRaw as AlertMetric;

  const conditionRaw = raw.condition !== undefined ? raw.condition : existing?.condition ?? '>';
  if (
    typeof conditionRaw !== 'string' ||
    !VALID_ALERT_CONDITIONS.has(conditionRaw as AlertCondition)
  ) {
    return {
      ok: false,
      error: "condition must be one of: '>', '>=', '<', '<=', '=='",
      field: 'condition',
    };
  }
  const condition = conditionRaw as AlertCondition;

  const thresholdRaw = raw.threshold !== undefined ? raw.threshold : existing?.threshold;
  if (typeof thresholdRaw !== 'number' || !Number.isFinite(thresholdRaw)) {
    return { ok: false, error: 'threshold must be a finite number', field: 'threshold' };
  }

  const severityRaw = raw.severity !== undefined ? raw.severity : existing?.severity ?? 'warning';
  if (
    typeof severityRaw !== 'string' ||
    !VALID_ALERT_SEVERITIES.has(severityRaw as AlertSeverity)
  ) {
    return {
      ok: false,
      error: "severity must be 'critical', 'warning', or 'info'",
      field: 'severity',
    };
  }
  const severity = severityRaw as AlertSeverity;

  const enabledRaw = raw.enabled !== undefined ? raw.enabled : existing?.enabled ?? true;
  if (typeof enabledRaw !== 'boolean') {
    return { ok: false, error: 'enabled must be a boolean', field: 'enabled' };
  }

  const descRaw = raw.description !== undefined ? raw.description : existing?.description ?? '';
  if (typeof descRaw !== 'string' || descRaw.length > 500) {
    return { ok: false, error: 'description must be a string (max 500 chars)', field: 'description' };
  }

  const windowSecRaw = raw.windowSec !== undefined ? raw.windowSec : existing?.windowSec ?? 60;
  if (
    typeof windowSecRaw !== 'number' ||
    !Number.isFinite(windowSecRaw) ||
    windowSecRaw <= 0
  ) {
    return { ok: false, error: 'windowSec must be a positive finite number', field: 'windowSec' };
  }
  const windowSec = Math.min(86400, Math.max(5, Math.round(windowSecRaw)));

  const forSecRaw = raw.forSec !== undefined ? raw.forSec : existing?.forSec ?? 0;
  if (typeof forSecRaw !== 'number' || !Number.isFinite(forSecRaw) || forSecRaw < 0) {
    return { ok: false, error: 'forSec must be a non-negative finite number', field: 'forSec' };
  }
  const forSec = Math.min(86400, Math.max(0, Math.round(forSecRaw)));

  const resolveAfterRaw =
    raw.resolveAfterSec !== undefined ? raw.resolveAfterSec : existing?.resolveAfterSec ?? 30;
  if (
    typeof resolveAfterRaw !== 'number' ||
    !Number.isFinite(resolveAfterRaw) ||
    resolveAfterRaw < 0
  ) {
    return {
      ok: false,
      error: 'resolveAfterSec must be a non-negative finite number',
      field: 'resolveAfterSec',
    };
  }
  const resolveAfterSec = Math.min(86400, Math.max(0, Math.round(resolveAfterRaw)));

  let pattern: string | undefined = existing?.pattern;
  const rawPattern = raw.pattern !== undefined ? raw.pattern : existing?.pattern;
  if (metric === 'logPatternCount') {
    const parsedPattern = validateLogPattern(rawPattern);
    if (!parsedPattern.ok) {
      return { ok: false, error: parsedPattern.error, field: 'pattern' };
    }
    pattern = parsedPattern.pattern;
  } else if (raw.pattern !== undefined) {
    if (raw.pattern === null || raw.pattern === '') {
      pattern = undefined;
    } else {
      const parsedPattern = validateLogPattern(raw.pattern);
      if (!parsedPattern.ok) {
        return { ok: false, error: parsedPattern.error, field: 'pattern' };
      }
      pattern = parsedPattern.pattern;
    }
  }

  let labels = existing?.labels;
  if (raw.labels !== undefined) {
    if (typeof raw.labels !== 'object' || raw.labels === null || Array.isArray(raw.labels)) {
      return { ok: false, error: 'labels must be an object of string key-values', field: 'labels' };
    }
    const cleanLabels: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.labels)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v !== 'string') {
        return { ok: false, error: `labels.${k} must be a string`, field: 'labels' };
      }
      cleanLabels[k] = v;
    }
    labels = cleanLabels;
  }

  let channelIds = existing?.channelIds;
  if (raw.channelIds !== undefined) {
    if (
      !Array.isArray(raw.channelIds) ||
      raw.channelIds.some((c) => typeof c !== 'string' || c.trim() === '')
    ) {
      return {
        ok: false,
        error: 'channelIds must be an array of non-empty strings',
        field: 'channelIds',
      };
    }
    channelIds = Array.from(new Set(raw.channelIds.map((c) => c.trim())));
  }

  return {
    ok: true,
    data: {
      name: nameRaw.trim(),
      service: serviceRaw.trim(),
      metric,
      condition,
      threshold: thresholdRaw,
      severity,
      enabled: enabledRaw,
      description: descRaw.trim(),
      windowSec,
      forSec,
      resolveAfterSec,
      ...(pattern !== undefined ? { pattern } : {}),
      ...(labels !== undefined ? { labels } : {}),
      ...(channelIds !== undefined ? { channelIds } : {}),
    },
  };
}

export function registerAlertRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // Alert Incidents & Stats
  // -------------------------------------------------------------------------
  app.get('/api/alerts', (req: Request, res: Response) => {
    const statusParam = String(req.query.status || '').trim().toLowerCase();
    const severityParam = String(req.query.severity || '').trim().toLowerCase();
    const serviceParam = String(req.query.service || '').trim();
    const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const limit =
      limitRaw !== undefined && Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(500, Math.round(limitRaw))
        : undefined;

    const allIncidents = store.incidents;
    const pending = allIncidents.filter((i) => i.status === 'pending').length;
    const firing = allIncidents.filter((i) => i.status === 'firing').length;
    const acknowledged = allIncidents.filter((i) => i.status === 'acknowledged').length;
    const resolved = allIncidents.filter((i) => i.status === 'resolved').length;
    const silencedCount = allIncidents.filter(
      (i) => i.status !== 'resolved' && safeIsSilenced(i)
    ).length;

    let filtered = allIncidents;
    if (statusParam && statusParam !== 'all') {
      if (statusParam === 'active') {
        filtered = filtered.filter((i) => i.status !== 'resolved');
      } else {
        const statuses = new Set(
          statusParam
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        );
        filtered = filtered.filter((i) => statuses.has(i.status));
      }
    }
    if (severityParam && severityParam !== 'all') {
      filtered = filtered.filter((i) => i.severity === severityParam);
    }
    if (serviceParam && serviceParam !== 'all') {
      filtered = filtered.filter((i) => i.service === serviceParam);
    }
    if (limit !== undefined) {
      filtered = filtered.slice(0, limit);
    }

    res.json({
      incidents: filtered,
      rules: store.alertRules,
      counts: {
        total: allIncidents.length,
        pending,
        firing,
        acknowledged,
        resolved,
      },
      silencedCount,
      summary: { firing, acknowledged, resolved },
    });
  });

  app.get('/api/alerts/stats', (req: Request, res: Response) => {
    const parsedRange = parseRangeMs(String(req.query.range || '24h'));
    if (!parsedRange) {
      res.status(400).json({
        error: "range must be a duration such as '1h', '6h', '24h', '7d', or '30d'",
        field: 'range',
      });
      return;
    }

    const nowMs = Date.now();
    const cutoffMs = nowMs - parsedRange.ms;
    const inRange = store.incidents.filter((inc) => {
      const ts = Date.parse(inc.pendingSince || inc.firedAt);
      return Number.isFinite(ts) && ts >= cutoffMs;
    });

    let firing = 0;
    let pending = 0;
    let acknowledged = 0;
    let resolved = 0;
    const ackDurationsSec: number[] = [];
    const resolveDurationsSec: number[] = [];
    const bySeverity: Record<AlertSeverity, number> = {
      critical: 0,
      warning: 0,
      info: 0,
    };
    const byService: Record<string, number> = {};
    const ruleCounts = new Map<string, { ruleId: string; name: string; count: number }>();

    for (const inc of inRange) {
      if (inc.status === 'firing') firing += 1;
      else if (inc.status === 'pending') pending += 1;
      else if (inc.status === 'acknowledged') acknowledged += 1;
      else if (inc.status === 'resolved') resolved += 1;

      if (inc.severity in bySeverity) {
        bySeverity[inc.severity] += 1;
      }
      byService[inc.service] = (byService[inc.service] || 0) + 1;

      const existingRuleStat = ruleCounts.get(inc.ruleId) ?? {
        ruleId: inc.ruleId,
        name: inc.name,
        count: 0,
      };
      existingRuleStat.count += 1;
      ruleCounts.set(inc.ruleId, existingRuleStat);

      const firedMs = Date.parse(inc.firedAt);
      if (inc.acknowledgedAt && Number.isFinite(firedMs)) {
        const ackMs = Date.parse(inc.acknowledgedAt);
        if (Number.isFinite(ackMs)) {
          ackDurationsSec.push(Math.max(0, (ackMs - firedMs) / 1000));
        }
      }
      if (inc.resolvedAt && Number.isFinite(firedMs)) {
        const resMs = Date.parse(inc.resolvedAt);
        if (Number.isFinite(resMs)) {
          resolveDurationsSec.push(Math.max(0, (resMs - firedMs) / 1000));
        }
      }
    }

    const mttaSec =
      ackDurationsSec.length > 0
        ? Math.round(
            ackDurationsSec.reduce((sum, v) => sum + v, 0) / ackDurationsSec.length
          )
        : null;
    const mttrSec =
      resolveDurationsSec.length > 0
        ? Math.round(
            resolveDurationsSec.reduce((sum, v) => sum + v, 0) / resolveDurationsSec.length
          )
        : null;

    const topNoisyRules = Array.from(ruleCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    res.json({
      range: parsedRange.range,
      totalIncidents: inRange.length,
      firing,
      pending,
      acknowledged,
      resolved,
      mttaSec,
      mttrSec,
      topNoisyRules,
      bySeverity,
      byService,
    });
  });

  app.post('/api/alerts/webhook', (req: Request, res: Response) => {
    const result = ingestAlertmanagerWebhook(req.body);
    evaluateRca();
    void store.persistAlertsState();
    res.status(200).json({ status: 'ok', ...result });
  });

  app.get('/api/alerts/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const incident = store.incidents.find((i) => i.id === id);
    if (!incident) {
      res.status(404).json({ error: `Incident not found: ${id}` });
      return;
    }

    ensureIncidentArrays(incident);
    const rule = store.alertRules.find((r) => r.id === incident.ruleId) ?? incident.ruleSnapshot ?? null;

    const matchingLogs = store.logs
      .filter((l) => incident.service === '*' || l.service === incident.service)
      .slice(0, 20);
    const matchingServiceStats = store.serviceStats.filter(
      (s) => incident.service === '*' || s.name === incident.service
    );
    const recentMetrics = store.metricSeries.slice(-20);
    const deliveries = safeGetDeliveries(incident.id);

    res.json({
      incident,
      rule,
      recentSamples: {
        logs: matchingLogs,
        metrics: recentMetrics,
        serviceStats: matchingServiceStats,
      },
      deliveries,
    });
  });

  app.post('/api/alerts/:id/ack', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Incident id is required' });
      return;
    }
    const incident = store.incidents.find((i) => i.id === id);
    if (!incident) {
      res.status(404).json({ error: `Incident not found: ${id}` });
      return;
    }
    if (incident.status === 'resolved') {
      res.status(400).json({ error: 'Cannot acknowledge a resolved incident' });
      return;
    }

    const body = (req.body ?? {}) as { by?: unknown; note?: unknown };
    const actor =
      typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 100) : 'operator';
    const noteText =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : '';

    const nowIso = new Date().toISOString();
    const previousStatus = incident.status;
    incident.status = 'acknowledged';
    incident.acknowledgedAt = incident.acknowledgedAt || nowIso;
    incident.acknowledgedBy = actor;
    ensureIncidentArrays(incident);

    appendIncidentTimeline(
      incident,
      'acknowledged',
      noteText ? `Acknowledged: ${noteText}` : 'Incident acknowledged',
      nowIso,
      actor
    );

    if (noteText) {
      incident.notes!.push({
        id: `note-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        author: actor,
        text: noteText,
        at: nowIso,
      });
    }

    await store.persistAlertsState();

    if (previousStatus !== 'acknowledged') {
      const rule = store.alertRules.find((r) => r.id === incident.ruleId);
      alertEvents.emit('lifecycle', {
        type: 'acknowledged',
        incident,
        rule,
        previousStatus,
      });
    }

    res.json({ incident });
  });

  app.post('/api/alerts/:id/resolve', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ error: 'Incident id is required' });
      return;
    }
    const incident = store.incidents.find((i) => i.id === id);
    if (!incident) {
      res.status(404).json({ error: `Incident not found: ${id}` });
      return;
    }

    const body = (req.body ?? {}) as { by?: unknown; note?: unknown };
    const actor =
      typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 100) : 'operator';
    const noteText =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 2000) : '';

    const nowIso = new Date().toISOString();
    const previousStatus = incident.status;
    incident.status = 'resolved';
    incident.resolvedAt = incident.resolvedAt || nowIso;
    incident.healthySince = undefined;
    ensureIncidentArrays(incident);

    if (previousStatus !== 'resolved') {
      appendIncidentTimeline(
        incident,
        'resolved',
        noteText ? `Resolved: ${noteText}` : 'Incident manually resolved',
        nowIso,
        actor
      );
    }

    if (noteText) {
      incident.notes!.push({
        id: `note-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        author: actor,
        text: noteText,
        at: nowIso,
      });
    }

    await store.persistAlertsState();

    if (previousStatus !== 'resolved') {
      const rule = store.alertRules.find((r) => r.id === incident.ruleId);
      alertEvents.emit('lifecycle', {
        type: 'resolved',
        incident,
        rule,
        previousStatus,
      });
    }

    res.json({ incident });
  });

  app.post('/api/alerts/:id/notes', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const incident = store.incidents.find((i) => i.id === id);
    if (!incident) {
      res.status(404).json({ error: `Incident not found: ${id}` });
      return;
    }

    const body = req.body as { author?: unknown; text?: unknown };
    if (typeof body.text !== 'string' || body.text.trim() === '' || body.text.trim().length > 2000) {
      res.status(400).json({ error: 'text must be a non-empty string (max 2000 chars)', field: 'text' });
      return;
    }
    const author =
      typeof body.author === 'string' && body.author.trim()
        ? body.author.trim().slice(0, 100)
        : 'operator';
    const nowIso = new Date().toISOString();
    const note: AlertNote = {
      id: `note-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      author,
      text: body.text.trim(),
      at: nowIso,
    };

    ensureIncidentArrays(incident);
    incident.notes!.push(note);
    appendIncidentTimeline(incident, 'note', note.text, nowIso, author);

    await store.persistAlertsState();
    res.status(201).json({ note, incident });
  });

  app.post('/api/alerts/:id/assign', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const incident = store.incidents.find((i) => i.id === id);
    if (!incident) {
      res.status(404).json({ error: `Incident not found: ${id}` });
      return;
    }

    const body = req.body as { assignee?: unknown; by?: unknown };
    if (typeof body.assignee !== 'string' || body.assignee.trim().length > 100) {
      res.status(400).json({ error: 'assignee must be a string (max 100 chars)', field: 'assignee' });
      return;
    }
    const assignee = body.assignee.trim();
    const actor =
      typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 100) : 'operator';
    const nowIso = new Date().toISOString();

    incident.assignedTo = assignee || undefined;
    appendIncidentTimeline(
      incident,
      'assigned',
      assignee ? `Assigned to ${assignee}` : 'Unassigned',
      nowIso,
      actor
    );

    await store.persistAlertsState();
    res.json({ incident });
  });

  // -------------------------------------------------------------------------
  // Alert Rules CRUD & Preview
  // -------------------------------------------------------------------------
  app.get('/api/alert-rules', (_req: Request, res: Response) => {
    res.json({ rules: store.alertRules });
  });

  app.post('/api/alert-rules/preview', (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const validated = validateAlertRulePayload({
      name: typeof body.name === 'string' && body.name.trim() ? body.name : 'Preview Rule',
      ...body,
    });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, field: validated.field });
      return;
    }

    const preview = previewAlertRule({
      service: validated.data.service,
      metric: validated.data.metric,
      condition: validated.data.condition,
      threshold: validated.data.threshold,
      windowSec: validated.data.windowSec,
      pattern: validated.data.pattern,
    });

    res.json(preview);
  });

  app.post('/api/alert-rules', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    if (store.alertRules.length >= MAX_ALERT_RULES) {
      res.status(400).json({ error: `Alert rule limit reached (max ${MAX_ALERT_RULES})` });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const validated = validateAlertRulePayload(body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, field: validated.field });
      return;
    }

    let id: string;
    if (body.id !== undefined) {
      if (typeof body.id !== 'string' || !/^[a-zA-Z0-9_-]{2,80}$/.test(body.id.trim())) {
        res.status(400).json({
          error: 'id must be 2-80 characters (alphanumeric, hyphen, or underscore)',
          field: 'id',
        });
        return;
      }
      id = body.id.trim();
      if (store.alertRules.some((r) => r.id === id)) {
        res.status(409).json({ error: `Alert rule already exists: ${id}` });
        return;
      }
    } else {
      id = `rule-${slugifyRuleName(validated.data.name)}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const nowIso = new Date().toISOString();
    const rule: AlertRule = {
      id,
      ...validated.data,
      isBuiltin: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.alertRules.push(rule);
    try {
      await store.persistAlertsStateStrict();
      await store.persistStrict();
    } catch (err) {
      const idx = store.alertRules.findIndex((r) => r.id === id);
      if (idx >= 0) store.alertRules.splice(idx, 1);
      throw err;
    }

    evaluateAlerts();
    res.status(201).json({ rule });
  });

  app.put('/api/alert-rules/:id', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const idx = store.alertRules.findIndex((r) => r.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `Alert rule not found: ${id}` });
      return;
    }

    const existing = store.alertRules[idx];
    const body = req.body as Record<string, unknown>;
    const validated = validateAlertRulePayload(body, existing);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, field: validated.field });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: AlertRule = {
      ...existing,
      ...validated.data,
      id: existing.id,
      isBuiltin: existing.isBuiltin,
      ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
      updatedAt: nowIso,
    };

    store.alertRules[idx] = updated;
    try {
      await store.persistAlertsStateStrict();
      await store.persistStrict();
    } catch (err) {
      store.alertRules[idx] = existing;
      throw err;
    }

    evaluateAlerts();
    res.json({ rule: updated });
  });

  app.delete('/api/alert-rules/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const idx = store.alertRules.findIndex((r) => r.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `Alert rule not found: ${id}` });
      return;
    }

    const rule = store.alertRules[idx];
    if (rule.isBuiltin) {
      res.status(400).json({
        error: 'Default built-in rules can be disabled but not deleted',
      });
      return;
    }

    const [removed] = store.alertRules.splice(idx, 1);
    try {
      await store.persistAlertsStateStrict();
      await store.persistStrict();
    } catch (err) {
      store.alertRules.splice(idx, 0, removed);
      throw err;
    }

    const nowIso = new Date().toISOString();
    const toRemovePending = new Set<AlertIncident>();
    for (const inc of store.incidents) {
      if (inc.ruleId !== id || inc.status === 'resolved') continue;
      if (inc.status === 'pending') {
        toRemovePending.add(inc);
      } else {
        const previousStatus = inc.status;
        inc.status = 'resolved';
        inc.resolvedAt = nowIso;
        inc.healthySince = undefined;
        appendIncidentTimeline(inc, 'resolved', 'Alert rule deleted', nowIso);
        alertEvents.emit('lifecycle', {
          type: 'resolved',
          incident: inc,
          rule: removed,
          previousStatus,
        });
      }
    }
    if (toRemovePending.size > 0) {
      store.incidents = store.incidents.filter((inc) => !toRemovePending.has(inc));
    }

    void store.persistAlertsState();
    res.json({ deleted: true });
  });

  app.post('/api/alert-rules/:id/toggle', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const rule = store.alertRules.find((r) => r.id === id);
    if (!rule) {
      res.status(404).json({ error: `Alert rule not found: ${id}` });
      return;
    }
    const body = (req.body ?? {}) as { enabled?: unknown };
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled must be a boolean' });
      return;
    }
    const prevEnabled = rule.enabled;
    const prevUpdatedAt = rule.updatedAt;
    rule.enabled = typeof body.enabled === 'boolean' ? body.enabled : !rule.enabled;
    rule.updatedAt = new Date().toISOString();
    try {
      await store.persistAlertsStateStrict();
      await store.persistStrict();
    } catch (err) {
      rule.enabled = prevEnabled;
      rule.updatedAt = prevUpdatedAt;
      throw err;
    }
    evaluateAlerts();
    res.json({ rule });
  });
}
