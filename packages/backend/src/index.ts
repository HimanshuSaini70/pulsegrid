import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { collectHostTelemetry, startHostCollector, stopHostCollector } from './collector/hostCollector.js';
import {
  getK8sPodDetail,
  getK8sPodEvents,
  startK8sCollector,
  stopK8sCollector,
} from './collector/k8sCollector.js';
import { fetchK8sPodLogs, K8sLogsError, streamK8sPodLogs } from './collector/k8sLogs.js';
import { ingestOtlpLogs, ingestOtlpMetrics, ingestOtlpTraces } from './collector/otlpIngest.js';
import { ALLOWED_UPTIME_METHODS, SsrfError, validateMonitorUrl } from './collector/ssrfGuard.js';
import { probeMonitor, startUptimeRunner, stopUptimeRunner } from './collector/uptimeRunner.js';
import {
  runSimulationTick,
  seedInitialWorkload,
  startWorkloadSimulator,
  stopWorkloadSimulator,
} from './collector/workloadSim.js';
import {
  checkExternalBackends,
  executePromqlQuery,
  startExternalBackendPoller,
  stopExternalBackendPoller,
} from './connectors/externalBackends.js';
import { evaluateAlerts } from './engine/alertEngine.js';
import { alertEvents } from './engine/alertEvents.js';
import { generateConfigs } from './engine/configGenerator.js';
import { extractLogPatterns } from './engine/logPatterns.js';
import {
  registerNotificationRoutes,
  startNotificationDispatcher,
  stopNotificationDispatcher,
} from './engine/notifications/index.js';
import { evaluateRca } from './engine/rcaEngine.js';
import { clearSimulatorEntries, refreshOtlpServices } from './engine/serviceAggregator.js';
import { evaluateSlos } from './engine/sloEngine.js';
import { stopSloRecorder } from './engine/sloRecorder.js';
import {
  authMiddleware,
  getConfiguredApiToken,
  isRequestAuthenticated,
} from './middleware/auth.js';
import { registerAlertRoutes } from './routes/alertRoutes.js';
import { registerSloRoutes } from './routes/sloRoutes.js';
import { MAX_UPTIME_MONITORS, REPO_ROOT, store } from './store.js';
import { ChaosType, LogEntry, LogVolumeBucket, OverviewResponse } from './types.js';

const PORT = Number(process.env.PORT || 4101);
const MAX_SSE_CLIENTS = 50;
const VALID_CHAOS_TYPES = new Set<string>([
  'latency_spike',
  'error_burst',
  'redis_outage',
  'db_saturation',
  'pod_crashloop',
  'clear',
]);
const activeSseClients = new Set<Response>();
const app = express();

const corsOrigins = process.env.PULSEGRID_CORS_ORIGINS
  ? process.env.PULSEGRID_CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  : null;
app.use(cors({ origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true }));
app.use(express.json({ limit: '10mb' }));
app.use('/api', authMiddleware);

function runEngines(): void {
  evaluateSlos();
  evaluateAlerts();
  evaluateRca();
}

function buildOverviewResponse(): OverviewResponse {
  const latestMetric = store.metricSeries[store.metricSeries.length - 1];
  const gw = store.demoWorkloadEnabled
    ? store.serviceStats.find((s) => s.name === 'api-gateway')
    : undefined;
  const rps = gw
    ? gw.rps
    : store.serviceStats.length > 0
      ? Number(store.serviceStats.reduce((sum, s) => sum + s.rps, 0).toFixed(2))
      : store.demoWorkloadEnabled
        ? latestMetric?.rps ?? 0
        : 0;
  const errorRate =
    store.serviceStats.length > 0
      ? Number(
          (
            store.serviceStats.reduce((sum, s) => sum + s.errorRate, 0) /
            store.serviceStats.length
          ).toFixed(2)
        )
      : store.demoWorkloadEnabled
        ? latestMetric?.errorRate ?? 0
        : 0;
  const p95LatencyMs =
    store.serviceStats.length > 0
      ? Number(Math.max(...store.serviceStats.map((s) => s.p95Ms)).toFixed(1))
      : store.demoWorkloadEnabled
        ? latestMetric?.p95 ?? 0
        : 0;
  const p99LatencyMs =
    store.serviceStats.length > 0
      ? Number(Math.max(...store.serviceStats.map((s) => s.p99Ms)).toFixed(1))
      : store.demoWorkloadEnabled
        ? latestMetric?.p99 ?? 0
        : 0;

  const infraList = Array.from(store.infraResources.values());
  const activeHosts = infraList.filter((r) => r.type === 'vm').length;
  let totalPods: number;
  let healthyPods: number;
  if (store.k8sSummary.connected) {
    totalPods = store.k8sSummary.cluster.podCount;
    healthyPods = store.k8sSummary.cluster.runningPods;
  } else {
    const k8sPods = infraList.filter((r) => r.id.startsWith('k8s-pod-'));
    totalPods = Math.max(k8sPods.length, 2);
    healthyPods = k8sPods.filter((p) => p.status === 'healthy').length;
  }

  const uptimeAvg =
    store.uptimeMonitors.length > 0
      ? Number(
          (
            store.uptimeMonitors.reduce((acc, m) => acc + m.uptime24h, 0) /
            store.uptimeMonitors.length
          ).toFixed(2)
        )
      : 100;

  const activeAlertsList = store.incidents.filter((i) => i.status !== 'resolved');
  const avgSloBudget =
    store.sloStatuses.length > 0
      ? Number(
          (
            store.sloStatuses.reduce((acc, s) => acc + s.errorBudgetRemainingPercent, 0) /
            store.sloStatuses.length
          ).toFixed(1)
        )
      : 100;

  const latencySeries = store.metricSeries.slice(-60).map((pt) => ({
    ts: pt.ts,
    time: pt.time,
    rps: pt.rps,
    p50: pt.p50,
    p95: pt.p95,
    p99: pt.p99,
    errorRate: pt.errorRate,
  }));

  const services = store.serviceStats.map((s) => ({
    name: s.name,
    rps: s.rps,
    errorRate: s.errorRate,
    p95Ms: s.p95Ms,
    status: s.status,
    spansCount: s.spansCount,
  }));

  return {
    kpis: {
      rps,
      errorRate,
      p95LatencyMs,
      p99LatencyMs,
      activeHosts,
      healthyPods,
      totalPods,
      uptimeAvg,
      activeAlerts: activeAlertsList.length,
      avgSloBudget,
    },
    latencySeries,
    services,
    activeAlerts: activeAlertsList,
    rcaSummary: store.rcaReport,
    enabledModules: store.getEnabledModuleIds(),
    activeChaos: store.getActiveChaos(),
    demoWorkloadEnabled: store.demoWorkloadEnabled,
  };
}

function buildLogVolume(logs: LogEntry[]): LogVolumeBucket[] {
  const buckets = new Map<string, LogVolumeBucket>();
  const slice = logs.slice(0, 300).reverse();
  for (const log of slice) {
    const timeKey = log.timestamp.slice(11, 19); // HH:MM:SS
    // Group into 10-second buckets
    const bucketKey = `${timeKey.slice(0, 7)}0`;
    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, { time: bucketKey, info: 0, warn: 0, error: 0 });
    }
    const b = buckets.get(bucketKey)!;
    if (log.severity === 'ERROR') b.error += 1;
    else if (log.severity === 'WARN') b.warn += 1;
    else b.info += 1;
  }
  return Array.from(buckets.values()).slice(-24);
}

// ---------------------------------------------------------------------------
// Health & Overview & SSE Stream
// ---------------------------------------------------------------------------
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    uptimeSec: Math.round((Date.now() - store.startedAt) / 1000),
    timestamp: new Date().toISOString(),
    demoWorkloadEnabled: store.demoWorkloadEnabled,
    activeChaos: store.getActiveChaos(),
    enabledModules: store.getEnabledModuleIds(),
    host: {
      hostname: store.hostMetrics.hostname,
      cpuPercent: store.hostMetrics.cpuPercent,
      memoryPercent: store.hostMetrics.memoryPercent,
    },
  });
});

app.get('/api/auth/check', (req: Request, res: Response) => {
  const expected = getConfiguredApiToken();
  if (!expected) {
    res.json({ authRequired: false, authenticated: true });
    return;
  }
  res.json({
    authRequired: true,
    authenticated: isRequestAuthenticated(req, expected),
  });
});

app.get('/api/overview', (_req: Request, res: Response) => {
  res.json(buildOverviewResponse());
});

app.get('/api/stream', (req: Request, res: Response) => {
  if (activeSseClients.size >= MAX_SSE_CLIENTS) {
    res.status(429).json({ error: 'Too many active telemetry streams' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  activeSseClients.add(res);
  let cleanedUp = false;
  let interval: NodeJS.Timeout | null = null;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    activeSseClients.delete(res);
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  };

  const sendPayload = () => {
    if (cleanedUp || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    if (res.writableNeedDrain) {
      return;
    }
    const payload = {
      timestamp: new Date().toISOString(),
      overview: buildOverviewResponse(),
      latestLogs: store.logs.slice(0, 15),
    };
    try {
      res.write(`event: telemetry\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      cleanup();
    }
  };

  sendPayload();
  interval = setInterval(sendPayload, 2500);

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
});

// ---------------------------------------------------------------------------
// Modules & Generated Configs
// ---------------------------------------------------------------------------
app.get('/api/modules', (_req: Request, res: Response) => {
  store.refreshModuleStatuses();
  res.json({ modules: store.modules });
});

app.post('/api/modules/:id/toggle', async (req: Request, res: Response) => {
  const { id } = req.params;
  const mod = store.modules.find((m) => m.id === id);
  if (!mod) {
    res.status(404).json({ error: `Unknown module: ${id}` });
    return;
  }
  const body = (req.body ?? {}) as { enabled?: unknown };
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    res.status(400).json({ error: 'enabled must be a boolean' });
    return;
  }
  const prevEnabled = mod.enabled;
  const prevStatus = mod.status;
  mod.enabled = typeof body.enabled === 'boolean' ? body.enabled : !mod.enabled;
  mod.status = store.computeModuleStatus(mod);
  try {
    await store.persistStrict();
  } catch (err) {
    mod.enabled = prevEnabled;
    mod.status = prevStatus;
    throw err;
  }

  res.json({
    module: mod,
    modules: store.modules,
    generated: generateConfigs(),
  });
});

app.get('/api/config/generated', (_req: Request, res: Response) => {
  res.json(generateConfigs());
});

// ---------------------------------------------------------------------------
// Integrations
// ---------------------------------------------------------------------------
app.get('/api/integrations', (_req: Request, res: Response) => {
  res.json({ integrations: store.integrations });
});

app.post('/api/integrations/:id/toggle', async (req: Request, res: Response) => {
  const { id } = req.params;
  const integ = store.integrations.find((i) => i.id === id);
  if (!integ) {
    res.status(404).json({ error: `Unknown integration: ${id}` });
    return;
  }
  const body = (req.body ?? {}) as { enabled?: unknown };
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    res.status(400).json({ error: 'enabled must be a boolean' });
    return;
  }
  const prevEnabled = integ.enabled;
  const prevStatus = integ.status;
  integ.enabled = typeof body.enabled === 'boolean' ? body.enabled : !integ.enabled;
  integ.status = integ.enabled ? 'active' : 'disabled';
  try {
    await store.persistStrict();
  } catch (err) {
    integ.enabled = prevEnabled;
    integ.status = prevStatus;
    throw err;
  }

  res.json({
    integration: integ,
    integrations: store.integrations,
  });
});

app.get('/api/integrations/:id/snippet', (req: Request, res: Response) => {
  const { id } = req.params;
  const snippet = store.getIntegrationSnippet(String(id));
  if (!snippet) {
    res.status(404).json({ error: `Unknown integration: ${id}` });
    return;
  }
  res.json(snippet);
});

// ---------------------------------------------------------------------------
// Kubernetes & Infrastructure, Metrics, Traces, Topology, Logs
// ---------------------------------------------------------------------------
app.get('/api/k8s/summary', (_req: Request, res: Response) => {
  res.json(store.k8sSummary);
});

app.get('/api/k8s/pods/:namespace/:name', (req: Request, res: Response) => {
  const namespace = String(req.params.namespace);
  const name = String(req.params.name);
  const detail = getK8sPodDetail(namespace, name);
  if (!detail) {
    res.status(404).json({ error: 'Pod not found' });
    return;
  }
  res.json(detail);
});

app.get('/api/k8s/pods/:namespace/:name/events', async (req: Request, res: Response) => {
  const namespace = String(req.params.namespace);
  const name = String(req.params.name);
  try {
    const events = await getK8sPodEvents(namespace, name);
    res.json({ events });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: message });
  }
});

app.get('/api/k8s/pods/:namespace/:name/logs', async (req: Request, res: Response) => {
  if (process.env.K8S_LOGS_ENABLED === 'false') {
    res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
    return;
  }
  const namespace = String(req.params.namespace);
  const name = String(req.params.name);
  const container = String(req.query.container || '').trim() || undefined;
  const tailLinesRaw = Number(req.query.tailLines ?? 200);
  const tailLines = Number.isFinite(tailLinesRaw) ? tailLinesRaw : 200;
  const sinceSecondsRaw = req.query.sinceSeconds !== undefined ? Number(req.query.sinceSeconds) : undefined;
  const sinceSeconds =
    sinceSecondsRaw !== undefined && Number.isFinite(sinceSecondsRaw) && sinceSecondsRaw > 0
      ? sinceSecondsRaw
      : undefined;

  try {
    const out = await fetchK8sPodLogs({
      namespace,
      name,
      container,
      tailLines,
      sinceSeconds,
    });
    res.json(out);
  } catch (err) {
    if (err instanceof K8sLogsError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: message });
  }
});

app.get('/api/k8s/pods/:namespace/:name/logs/stream', (req: Request, res: Response) => {
  if (process.env.K8S_LOGS_ENABLED === 'false') {
    res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
    return;
  }
  const namespace = String(req.params.namespace);
  const name = String(req.params.name);
  const container = String(req.query.container || '').trim() || undefined;
  const tailLinesRaw = Number(req.query.tailLines ?? 50);
  const tailLines = Number.isFinite(tailLinesRaw) ? tailLinesRaw : 50;

  streamK8sPodLogs(req, res, {
    namespace,
    name,
    container,
    tailLines,
  });
});

app.get('/api/changes', (req: Request, res: Response) => {
  const sinceRaw = Number(req.query.since || 0);
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
  const namespace = String(req.query.namespace || '').trim();

  let events = store.changeEvents;
  if (since > 0) {
    events = events.filter((ev) => ev.ts >= since);
  }
  if (namespace) {
    events = events.filter((ev) => ev.namespace === namespace);
  }
  res.json({ events });
});

app.get('/api/infra', (req: Request, res: Response) => {
  const typeParam = String(req.query.type || 'all').toLowerCase();
  const subtypeParam = String(req.query.subtype || '').trim().toLowerCase();
  const namespaceParam = String(req.query.namespace || '').trim();
  const allResources = Array.from(store.infraResources.values());

  const byType: Record<string, number> = {
    vm: 0,
    k8s: 0,
    docker: 0,
    redis: 0,
    database: 0,
    cloud: 0,
  };
  let healthy = 0;
  let warning = 0;
  let critical = 0;

  for (const r of allResources) {
    byType[r.type] = (byType[r.type] || 0) + 1;
    if (r.status === 'healthy') healthy += 1;
    else if (r.status === 'warning') warning += 1;
    else critical += 1;
  }

  let filtered =
    typeParam === 'all' ? allResources : allResources.filter((r) => r.type === typeParam);
  if (subtypeParam && subtypeParam !== 'all') {
    filtered = filtered.filter((r) => r.subtype.toLowerCase() === subtypeParam);
  }
  if (namespaceParam && namespaceParam !== 'all') {
    filtered = filtered.filter((r) => r.labels?.namespace === namespaceParam);
  }

  res.json({
    resources: filtered,
    summary: {
      total: allResources.length,
      healthy,
      warning,
      critical,
      byType,
    },
  });
});

app.get('/api/metrics', (req: Request, res: Response) => {
  const serviceFilter = String(req.query.service || '').trim();
  const limit = Math.min(180, Math.max(5, Number(req.query.limit || 60)));

  const baseSeries = store.metricSeries.slice(-limit);
  const selectedSvc = serviceFilter
    ? store.serviceStats.find((s) => s.name === serviceFilter)
    : undefined;
  const gw = store.demoWorkloadEnabled
    ? store.serviceStats.find((s) => s.name === 'api-gateway')
    : undefined;
  const aggregateRps = gw
    ? gw.rps
    : store.serviceStats.reduce((sum, s) => sum + s.rps, 0);

  const series = selectedSvc
    ? baseSeries.map((pt) => {
        const rpsRatio = aggregateRps > 0 ? selectedSvc.rps / aggregateRps : 1;
        const p95Ratio = pt.p95 > 0 ? selectedSvc.p95Ms / Math.max(1, pt.p95) : 1;
        return {
          ...pt,
          rps: Number((pt.rps * rpsRatio).toFixed(2)),
          p50: Number((selectedSvc.p50Ms * Math.min(1.3, Math.max(0.7, p95Ratio))).toFixed(1)),
          p95: Number((pt.p95 * Math.min(1.5, Math.max(0.25, p95Ratio))).toFixed(1)),
          p99: Number((selectedSvc.p99Ms * Math.min(1.3, Math.max(0.7, p95Ratio))).toFixed(1)),
          errorRate: Number(selectedSvc.errorRate.toFixed(2)),
        };
      })
    : baseSeries;

  const services = store.serviceStats.map((s) => ({
    name: s.name,
    rps: s.rps,
    errorRate: s.errorRate,
    p50Ms: s.p50Ms,
    p95Ms: s.p95Ms,
    p99Ms: s.p99Ms,
  }));

  const backendsCompact: Record<string, { url: string; reachable: boolean }> = {};
  for (const [k, v] of Object.entries(store.externalBackends)) {
    backendsCompact[k] = { url: v.url, reachable: v.reachable };
  }

  res.json({
    series,
    services,
    host: store.hostMetrics,
    externalBackends: backendsCompact,
  });
});

app.get('/api/traces', (req: Request, res: Response) => {
  const service = String(req.query.service || '').trim();
  const pod = String(req.query.pod || '').trim();
  const namespace = String(req.query.namespace || '').trim();
  const minDurationMs = Number(req.query.minDurationMs || 0);
  const errorsOnly = String(req.query.errorsOnly || '').toLowerCase() === 'true';
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));

  let list = store.traces;
  if (service) {
    list = list.filter((t) => t.services.includes(service) || t.rootService === service);
  }
  if (pod) {
    list = list.filter((t) =>
      t.spans.some((sp) => String(sp.tags['k8s.pod.name'] ?? '') === pod)
    );
  }
  if (namespace) {
    list = list.filter((t) =>
      t.spans.some((sp) => String(sp.tags['k8s.namespace.name'] ?? '') === namespace)
    );
  }
  if (!Number.isNaN(minDurationMs) && minDurationMs > 0) {
    list = list.filter((t) => t.durationMs >= minDurationMs);
  }
  if (errorsOnly) {
    list = list.filter((t) => t.hasError);
  }

  const summaries = list.slice(0, limit).map(({ spans: _spans, ...summary }) => summary);
  res.json({ traces: summaries });
});

app.get('/api/traces/:traceId', (req: Request, res: Response) => {
  const { traceId } = req.params;
  const trace = store.traces.find((t) => t.traceId === traceId);
  if (!trace) {
    res.status(404).json({ error: `Trace not found: ${traceId}` });
    return;
  }
  const correlatedLogs = store.logs.filter((l) => l.traceId === traceId);
  res.json({ trace, correlatedLogs });
});

app.get('/api/topology', (_req: Request, res: Response) => {
  res.json(store.topology);
});

app.get('/api/logs/patterns', (req: Request, res: Response) => {
  const service = String(req.query.service || '').trim() || undefined;
  const severity = String(req.query.severity || '').trim() || undefined;
  const namespace = String(req.query.namespace || '').trim() || undefined;
  const limitRaw = Number(req.query.limit ?? 50);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 50;

  const patterns = extractLogPatterns({ service, severity, namespace, limit });
  res.json({ patterns });
});

app.get('/api/logs', (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const severity = String(req.query.severity || '').trim().toUpperCase();
  const service = String(req.query.service || '').trim();
  const traceId = String(req.query.traceId || '').trim();
  const pod = String(req.query.pod || '').trim();
  const namespace = String(req.query.namespace || '').trim();
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));

  let filtered = store.logs;
  if (severity && severity !== 'ALL') {
    filtered = filtered.filter((l) => l.severity === severity);
  }
  if (service) {
    filtered = filtered.filter((l) => l.service === service);
  }
  if (traceId) {
    filtered = filtered.filter((l) => l.traceId === traceId);
  }
  if (pod) {
    filtered = filtered.filter((l) => String(l.attributes?.['k8s.pod.name'] ?? '') === pod);
  }
  if (namespace) {
    filtered = filtered.filter(
      (l) => String(l.attributes?.['k8s.namespace.name'] ?? '') === namespace
    );
  }
  if (q) {
    filtered = filtered.filter(
      (l) =>
        l.message.toLowerCase().includes(q) ||
        l.service.toLowerCase().includes(q) ||
        l.host.toLowerCase().includes(q) ||
        (l.traceId && l.traceId.toLowerCase().includes(q))
    );
  }

  res.json({
    logs: filtered.slice(0, limit),
    volume: buildLogVolume(filtered),
    total: filtered.length,
  });
});

// ---------------------------------------------------------------------------
// Synthetic Uptime Monitors
// ---------------------------------------------------------------------------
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
    monitors,
    summary: { total, up, degraded, down, avgUptime24h, avgLatencyMs },
  });
});

app.post('/api/uptime', async (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object' });
    return;
  }
  if (store.uptimeMonitors.length >= MAX_UPTIME_MONITORS) {
    res.status(400).json({ error: `Uptime monitor limit reached (max ${MAX_UPTIME_MONITORS})` });
    return;
  }

  const body = req.body as {
    name?: unknown;
    url?: unknown;
    method?: unknown;
    intervalSec?: unknown;
  };
  if (typeof body.name !== 'string' || body.name.trim().length === 0 || body.name.trim().length > 120) {
    res.status(400).json({ error: 'name must be a non-empty string (max 120 chars)' });
    return;
  }
  if (typeof body.url !== 'string' || body.url.trim().length === 0 || body.url.trim().length > 2048) {
    res.status(400).json({ error: 'url must be a non-empty string (max 2048 chars)' });
    return;
  }

  const method = body.method === undefined ? 'GET' : typeof body.method === 'string' ? body.method.trim().toUpperCase() : '';
  if (!ALLOWED_UPTIME_METHODS.has(method)) {
    res.status(400).json({ error: 'method must be GET, HEAD, or POST' });
    return;
  }

  let intervalSec = 15;
  if (body.intervalSec !== undefined) {
    if (typeof body.intervalSec !== 'number' || !Number.isFinite(body.intervalSec) || body.intervalSec <= 0) {
      res.status(400).json({ error: 'intervalSec must be a positive finite number' });
      return;
    }
    intervalSec = Math.min(86400, Math.max(5, Math.round(body.intervalSec)));
  }

  const cleanUrl = body.url.trim();
  try {
    await validateMonitorUrl(cleanUrl);
  } catch (err) {
    if (err instanceof SsrfError) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: 'Invalid monitor URL' });
    return;
  }

  const monitor = {
    id: `mon-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    name: body.name.trim(),
    url: cleanUrl,
    method,
    intervalSec,
    status: 'up' as const,
    uptime24h: 100,
    avgLatencyMs: 0,
    lastStatusCode: 0,
    sslDaysRemaining: null,
    lastCheckedAt: new Date().toISOString(),
    checks: [],
  };

  // Probe before inserting into store to prevent concurrent DELETE races
  await probeMonitor(monitor);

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

  res.status(201).json({ monitor });
});

app.delete('/api/uptime/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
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
  const { id } = req.params;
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
  await probeMonitor(monitor);
  runEngines();
  res.json({ monitor });
});

// ---------------------------------------------------------------------------
// SLOs & Error Budgets
// ---------------------------------------------------------------------------
registerSloRoutes(app);

// ---------------------------------------------------------------------------
// Alerts, Rules, Notifications & Alertmanager Webhook
// ---------------------------------------------------------------------------
registerAlertRoutes(app);
registerNotificationRoutes(app);

// ---------------------------------------------------------------------------
// RCA, Chaos Injection, Settings
// ---------------------------------------------------------------------------
app.get('/api/rca', (_req: Request, res: Response) => {
  res.json({ report: evaluateRca() });
});

app.post('/api/chaos', (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object' });
    return;
  }
  const body = req.body as { type?: unknown; durationSec?: unknown };
  if (typeof body.type !== 'string' || !VALID_CHAOS_TYPES.has(body.type)) {
    res.status(400).json({ error: 'Invalid chaos type' });
    return;
  }

  let durationSec = 120;
  if (body.durationSec !== undefined) {
    if (typeof body.durationSec !== 'number' || !Number.isFinite(body.durationSec)) {
      res.status(400).json({ error: 'durationSec must be a finite number (10..3600)' });
      return;
    }
    durationSec = Math.min(3600, Math.max(10, Math.round(body.durationSec)));
  }

  const activeChaos = store.setChaos(body.type as ChaosType | 'clear', durationSec);
  runSimulationTick();
  runEngines();

  res.json({ activeChaos });
});

app.post('/api/settings/demo-workload', async (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object' });
    return;
  }
  const body = req.body as { enabled?: unknown };
  if (typeof body.enabled !== 'boolean') {
    res.status(400).json({ error: 'Boolean field enabled is required' });
    return;
  }
  const prevDemo = store.demoWorkloadEnabled;
  store.demoWorkloadEnabled = body.enabled;
  try {
    await store.persistStrict();
  } catch (err) {
    store.demoWorkloadEnabled = prevDemo;
    throw err;
  }
  if (!body.enabled) {
    store.setChaos('clear');
    clearSimulatorEntries();
    refreshOtlpServices({ recordMetricPoint: true });
  } else {
    seedInitialWorkload(10);
    refreshOtlpServices();
  }
  runEngines();
  res.json({ demoWorkloadEnabled: store.demoWorkloadEnabled });
});

// ---------------------------------------------------------------------------
// External Backends & PromQL Query
// ---------------------------------------------------------------------------
app.get('/api/backends/status', async (_req: Request, res: Response) => {
  const backends = await checkExternalBackends();
  res.json({ backends });
});

app.post('/api/query/promql', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { query?: unknown };
  if (body.query !== undefined && typeof body.query !== 'string') {
    res.status(400).json({ error: 'query must be a string' });
    return;
  }
  const query = String(body.query || 'up').trim();
  const result = await executePromqlQuery(query);
  res.json(result);
});

// ---------------------------------------------------------------------------
// MCP Tool Execution Bridge (18 Observability & Control Tools)
// ---------------------------------------------------------------------------
const MCP_TOOL_CATALOG = [
  { name: 'get_cluster_overview', description: 'Get cluster KPIs, service health, active alerts, and RCA summary' },
  { name: 'query_service_metrics', description: 'Fetch RED metrics time-series and per-service p50/p95/p99 latency' },
  { name: 'run_promql_query', description: 'Execute a PromQL query against Prometheus or PulseGrid fallback' },
  { name: 'search_logs', description: 'Search structured logs by query, severity, service, or traceId' },
  { name: 'search_traces', description: 'List distributed traces filtered by service, duration, or errors' },
  { name: 'get_trace_by_id', description: 'Inspect full span waterfall and correlated logs for a traceId' },
  { name: 'get_service_topology', description: 'Get live microservice dependency graph nodes and edges' },
  { name: 'list_infra_resources', description: 'Inspect VMs, Kubernetes pods, Docker, Redis, Postgres, and Cloud nodes' },
  { name: 'get_kubernetes_overview', description: 'Get Kubernetes cluster summary, namespaces, and nodes/pods/deployments' },
  { name: 'get_pod_details', description: 'Inspect deep Kubernetes pod spec, containers, conditions, CPU/mem history, alerts, and SLOs' },
  { name: 'get_pod_logs', description: 'Fetch recent container logs from a Kubernetes pod with level and traceId parsing' },
  { name: 'get_change_events', description: 'List Kubernetes deployment rollouts, pod restarts, pod crashes, and node NotReady change events' },
  { name: 'get_uptime_status', description: 'Retrieve synthetic HTTP monitor statuses and run optional probe check' },
  { name: 'get_slo_burn_rates', description: 'Evaluate all SLOs, error budgets, and 5m/1h/6h burn rates' },
  { name: 'list_active_alerts', description: 'List firing, acknowledged, and resolved alerts plus alert rules' },
  { name: 'acknowledge_or_resolve_alert', description: 'Acknowledge or resolve an active alert incident by id' },
  { name: 'run_root_cause_analysis', description: 'Run automated multi-signal Root Cause Analysis across metrics/traces/logs/infra' },
  { name: 'inject_chaos_fault', description: 'Inject or clear a chaos engineering fault scenario' },
];

app.get('/api/mcp/tools', (_req: Request, res: Response) => {
  res.json({ tools: MCP_TOOL_CATALOG });
});

app.post('/api/mcp/execute', async (req: Request, res: Response) => {
  const start = performance.now();
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Request body must be a JSON object' });
    return;
  }
  const body = req.body as { tool?: unknown; args?: unknown };
  if (typeof body.tool !== 'string' || body.tool.trim().length === 0) {
    res.status(400).json({ error: 'tool must be a non-empty string' });
    return;
  }
  if (
    body.args !== undefined &&
    (typeof body.args !== 'object' || body.args === null || Array.isArray(body.args))
  ) {
    res.status(400).json({ error: 'args must be a JSON object when provided' });
    return;
  }
  const tool = body.tool.trim();
  const args = (body.args ?? {}) as Record<string, unknown>;

  let result: unknown;
  const normalized = tool.toLowerCase().replace(/^pulsegrid_/, '');

  switch (normalized) {
    case 'get_cluster_overview':
    case 'get_overview':
    case 'overview': {
      result = buildOverviewResponse();
      break;
    }
    case 'query_service_metrics':
    case 'get_metrics':
    case 'query_metrics': {
      const svc = String(args.service || '');
      const rawLimit = args.limit === undefined ? 30 : Number(args.limit);
      const limit = Number.isFinite(rawLimit) ? Math.min(120, Math.max(5, Math.round(rawLimit))) : 30;
      result = {
        series: store.metricSeries.slice(-limit),
        services: svc
          ? store.serviceStats.filter((s) => s.name === svc)
          : store.serviceStats,
        host: store.hostMetrics,
      };
      break;
    }
    case 'run_promql_query':
    case 'query_promql':
    case 'promql_query': {
      if (args.query !== undefined && typeof args.query !== 'string') {
        res.status(400).json({ error: 'args.query must be a string' });
        return;
      }
      const query = String(args.query || 'up');
      result = await executePromqlQuery(query);
      break;
    }
    case 'search_logs':
    case 'query_logs':
    case 'get_logs': {
      const q = String(args.q || args.query || '').toLowerCase();
      const severity = String(args.severity || '').toUpperCase();
      const service = String(args.service || '');
      const traceId = String(args.traceId || '');
      const rawLimit = args.limit === undefined ? 30 : Number(args.limit);
      const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.round(rawLimit))) : 30;
      let logs = store.logs;
      if (severity && severity !== 'ALL') logs = logs.filter((l) => l.severity === severity);
      if (service) logs = logs.filter((l) => l.service === service);
      if (traceId) logs = logs.filter((l) => l.traceId === traceId);
      if (q) {
        logs = logs.filter(
          (l) => l.message.toLowerCase().includes(q) || l.service.toLowerCase().includes(q)
        );
      }
      result = { total: logs.length, logs: logs.slice(0, limit) };
      break;
    }
    case 'search_traces':
    case 'get_traces':
    case 'list_traces': {
      const service = String(args.service || '');
      const rawMinDuration = args.minDurationMs === undefined ? 0 : Number(args.minDurationMs);
      const minDurationMs = Number.isFinite(rawMinDuration) && rawMinDuration > 0 ? rawMinDuration : 0;
      const errorsOnly = Boolean(args.errorsOnly);
      const rawLimit = args.limit === undefined ? 20 : Number(args.limit);
      const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.round(rawLimit))) : 20;
      let traces = store.traces;
      if (service) traces = traces.filter((t) => t.services.includes(service));
      if (minDurationMs > 0) traces = traces.filter((t) => t.durationMs >= minDurationMs);
      if (errorsOnly) traces = traces.filter((t) => t.hasError);
      result = {
        traces: traces.slice(0, limit).map(({ spans: _s, ...summary }) => summary),
      };
      break;
    }
    case 'get_trace_by_id':
    case 'get_trace':
    case 'get_trace_detail':
    case 'inspect_trace': {
      const traceId = String(args.traceId || '');
      const trace =
        (traceId ? store.traces.find((t) => t.traceId === traceId) : store.traces[0]) ?? null;
      result = trace
        ? {
            trace,
            correlatedLogs: store.logs.filter((l) => l.traceId === trace.traceId),
          }
        : { error: `Trace not found: ${traceId}` };
      break;
    }
    case 'get_service_topology':
    case 'get_topology':
    case 'topology': {
      result = store.topology;
      break;
    }
    case 'list_infra_resources':
    case 'get_infra':
    case 'get_infrastructure': {
      const type = String(args.type || 'all').toLowerCase();
      const subtype = String(args.subtype || '').trim().toLowerCase();
      const namespace = String(args.namespace || '').trim();
      let resources = Array.from(store.infraResources.values());
      if (type !== 'all') resources = resources.filter((r) => r.type === type);
      if (subtype && subtype !== 'all') {
        resources = resources.filter((r) => r.subtype.toLowerCase() === subtype);
      }
      if (namespace && namespace !== 'all') {
        resources = resources.filter((r) => r.labels?.namespace === namespace);
      }
      result = {
        resources,
        host: store.hostMetrics,
      };
      break;
    }
    case 'get_kubernetes_overview':
    case 'get_k8s_overview':
    case 'k8s_overview': {
      const subtype = String(args.subtype || '').trim().toLowerCase();
      const namespace = String(args.namespace || '').trim();
      let resources = Array.from(store.infraResources.values()).filter((r) => r.type === 'k8s');
      if (subtype && subtype !== 'all') {
        resources = resources.filter((r) => r.subtype.toLowerCase() === subtype);
      }
      if (namespace && namespace !== 'all') {
        resources = resources.filter((r) => r.labels?.namespace === namespace);
      }
      result = {
        summary: store.k8sSummary,
        resources,
      };
      break;
    }
    case 'get_pod_details':
    case 'pod_details': {
      const namespace = String(args.namespace || '').trim();
      const name = String(args.name || '').trim();
      if (!namespace || !name) {
        res.status(400).json({ error: 'namespace and name are required' });
        return;
      }
      const detail = getK8sPodDetail(namespace, name);
      if (!detail) {
        res.status(404).json({ error: 'Pod not found' });
        return;
      }
      result = detail;
      break;
    }
    case 'get_pod_logs':
    case 'pod_logs': {
      if (process.env.K8S_LOGS_ENABLED === 'false') {
        res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
        return;
      }
      const namespace = String(args.namespace || '').trim();
      const name = String(args.name || '').trim();
      if (!namespace || !name) {
        res.status(400).json({ error: 'namespace and name are required' });
        return;
      }
      const container = args.container ? String(args.container).trim() : undefined;
      const tailRaw = Number(args.tailLines ?? 200);
      const tailLines = Math.min(500, Math.max(1, Number.isFinite(tailRaw) ? tailRaw : 200));
      try {
        result = await fetchK8sPodLogs({ namespace, name, container, tailLines });
      } catch (err) {
        if (err instanceof K8sLogsError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        throw err;
      }
      break;
    }
    case 'get_change_events':
    case 'change_events': {
      const sinceMinutesRaw = Number(args.sinceMinutes ?? 0);
      const since =
        Number.isFinite(sinceMinutesRaw) && sinceMinutesRaw > 0
          ? Date.now() - sinceMinutesRaw * 60_000
          : 0;
      const namespace = String(args.namespace || '').trim();
      let events = store.changeEvents;
      if (since > 0) events = events.filter((ev) => ev.ts >= since);
      if (namespace) events = events.filter((ev) => ev.namespace === namespace);
      result = { events };
      break;
    }
    case 'get_uptime_status':
    case 'get_uptime':
    case 'list_uptime_monitors':
    case 'check_uptime': {
      const monId = String(args.monitorId || args.id || '');
      if (monId) {
        const target = store.uptimeMonitors.find((m) => m.id === monId);
        if (target) {
          try {
            await validateMonitorUrl(target.url);
          } catch (err) {
            if (err instanceof SsrfError) {
              res.status(400).json({ error: err.message });
              return;
            }
            res.status(400).json({ error: 'Invalid monitor URL' });
            return;
          }
          await probeMonitor(target);
          result = { monitor: target };
          break;
        }
      }
      result = { monitors: store.uptimeMonitors };
      break;
    }
    case 'get_slo_burn_rates':
    case 'get_slos':
    case 'list_slos':
    case 'get_slo_status': {
      result = { slos: evaluateSlos() };
      break;
    }
    case 'list_active_alerts':
    case 'get_alerts':
    case 'list_alerts': {
      result = {
        incidents: store.incidents,
        rules: store.alertRules,
      };
      break;
    }
    case 'acknowledge_or_resolve_alert':
    case 'ack_alert':
    case 'resolve_alert':
    case 'manage_alert': {
      const id = String(args.id || args.incidentId || '');
      const action =
        normalized === 'resolve_alert'
          ? 'resolve'
          : normalized === 'ack_alert'
            ? 'ack'
            : String(args.action || 'ack').toLowerCase();
      if (action !== 'ack' && action !== 'resolve') {
        res.status(400).json({ error: "action must be 'ack' or 'resolve'" });
        return;
      }
      const inc = id
        ? store.incidents.find((i) => i.id === id)
        : store.incidents.find((i) => i.status === 'firing');
      if (!inc) {
        result = { updated: false, message: 'No matching alert incident found' };
      } else {
        const nowIso = new Date().toISOString();
        const previousStatus = inc.status;
        if (!Array.isArray(inc.timeline)) inc.timeline = [];
        const rule = store.alertRules.find((r) => r.id === inc.ruleId);
        if (action === 'resolve') {
          inc.status = 'resolved';
          inc.resolvedAt = inc.resolvedAt || nowIso;
          inc.healthySince = undefined;
          if (previousStatus !== 'resolved') {
            inc.timeline.push({ at: nowIso, type: 'resolved', actor: 'mcp', detail: 'Resolved via MCP tool' });
            alertEvents.emit('lifecycle', { type: 'resolved', incident: inc, rule, previousStatus });
          }
        } else if (previousStatus !== 'resolved') {
          inc.status = 'acknowledged';
          inc.acknowledgedAt = inc.acknowledgedAt || nowIso;
          inc.acknowledgedBy = inc.acknowledgedBy || 'mcp';
          if (previousStatus !== 'acknowledged') {
            inc.timeline.push({ at: nowIso, type: 'acknowledged', actor: 'mcp', detail: 'Acknowledged via MCP tool' });
            alertEvents.emit('lifecycle', { type: 'acknowledged', incident: inc, rule, previousStatus });
          }
        }
        void store.persistAlertsState();
        result = { updated: true, incident: inc };
      }
      break;
    }
    case 'run_root_cause_analysis':
    case 'get_rca':
    case 'run_rca':
    case 'analyze_incident':
    case 'analyze_root_cause': {
      result = { report: evaluateRca() };
      break;
    }
    case 'inject_chaos_fault':
    case 'inject_chaos':
    case 'trigger_chaos':
    case 'chaos': {
      const rawType = args.type === undefined ? 'latency_spike' : args.type;
      if (typeof rawType !== 'string' || !VALID_CHAOS_TYPES.has(rawType)) {
        res.status(400).json({ error: 'Invalid chaos type' });
        return;
      }
      let durationSec = 120;
      if (args.durationSec !== undefined) {
        if (typeof args.durationSec !== 'number' || !Number.isFinite(args.durationSec)) {
          res.status(400).json({ error: 'durationSec must be a finite number (10..3600)' });
          return;
        }
        durationSec = Math.min(3600, Math.max(10, Math.round(args.durationSec)));
      }
      const activeChaos = store.setChaos(rawType as ChaosType | 'clear', durationSec);
      runSimulationTick();
      runEngines();
      result = { activeChaos, rca: store.rcaReport };
      break;
    }
    case 'list_modules':
    case 'get_modules': {
      store.refreshModuleStatuses();
      result = { modules: store.modules };
      break;
    }
    case 'toggle_module': {
      const modId = String(args.id || args.moduleId || '');
      const mod = store.modules.find((m) => m.id === modId);
      if (!mod) {
        result = { error: `Unknown module: ${modId}` };
      } else {
        if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
          res.status(400).json({ error: 'enabled must be a boolean' });
          return;
        }
        const prevEnabled = mod.enabled;
        const prevStatus = mod.status;
        mod.enabled = typeof args.enabled === 'boolean' ? args.enabled : !mod.enabled;
        mod.status = store.computeModuleStatus(mod);
        try {
          await store.persistStrict();
        } catch (err) {
          mod.enabled = prevEnabled;
          mod.status = prevStatus;
          throw err;
        }
        result = { module: mod, generated: generateConfigs() };
      }
      break;
    }
    case 'get_generated_configs': {
      result = generateConfigs();
      break;
    }
    case 'list_integrations': {
      result = { integrations: store.integrations };
      break;
    }
    default: {
      res.status(404).json({
        error: `Unknown MCP tool: ${tool}`,
        availableTools: MCP_TOOL_CATALOG.map((t) => t.name),
      });
      return;
    }
  }

  res.json({
    tool,
    args,
    result,
    durationMs: Math.max(1, Math.round(performance.now() - start)),
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// Native OTLP HTTP/JSON Ingest Endpoints
// ---------------------------------------------------------------------------
app.post('/v1/traces', (req: Request, res: Response) => {
  const out = ingestOtlpTraces(req.body);
  refreshOtlpServices();
  runEngines();
  res.status(200).json(out);
});

app.post('/v1/logs', (req: Request, res: Response) => {
  const out = ingestOtlpLogs(req.body);
  res.status(200).json(out);
});

app.post('/v1/metrics', (req: Request, res: Response) => {
  const out = ingestOtlpMetrics(req.body);
  res.status(200).json(out);
});

// JSON 404 for unmatched API / OTLP routes before SPA fallback
app.use('/api/{*path}', (req: Request, res: Response) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` });
});
app.use('/v1/{*path}', (req: Request, res: Response) => {
  res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` });
});

app.get('/metrics', (_req: Request, res: Response) => {
  const firing = store.incidents.filter((i) => i.status === 'firing').length;
  const lines = [
    '# HELP pulsegrid_up PulseGrid control plane health status',
    '# TYPE pulsegrid_up gauge',
    'pulsegrid_up 1',
    `pulsegrid_traces_buffered ${store.traces.length}`,
    `pulsegrid_logs_buffered ${store.logs.length}`,
    `pulsegrid_active_alerts ${firing}`,
    `pulsegrid_k8s_connected ${store.k8sSummary.connected ? 1 : 0}`,
    `pulsegrid_k8s_pods_total ${store.k8sSummary.cluster.podCount}`,
    `pulsegrid_k8s_pods_running ${store.k8sSummary.cluster.runningPods}`,
  ];
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(`${lines.join('\n')}\n`);
});

// ---------------------------------------------------------------------------
// Static SPA Fallback (packages/web/dist)
// ---------------------------------------------------------------------------
const webDistDir = process.env.WEB_DIST_DIR
  ? path.resolve(process.env.WEB_DIST_DIR)
  : path.resolve(REPO_ROOT, 'packages/web/dist');
const webIndexPath = path.join(webDistDir, 'index.html');
if (fs.existsSync(webIndexPath)) {
  app.use(express.static(webDistDir));
  app.get('/{*path}', (_req: Request, res: Response) => {
    res.sendFile('index.html', { root: webDistDir });
  });
}

// Global 4-argument JSON error middleware (handles Express 5 async rejections cleanly)
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON request body' });
    return;
  }
  if (err instanceof SsrfError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error(`[PulseGrid Backend] Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------------------
// Bootstrap Telemetry Seed, Collectors & HTTP Server
// ---------------------------------------------------------------------------
async function bootstrap(): Promise<void> {
  await collectHostTelemetry();
  if (store.demoWorkloadEnabled) {
    seedInitialWorkload(20);
  }
  refreshOtlpServices({ recordMetricPoint: !store.demoWorkloadEnabled });
  runEngines();

  startHostCollector();
  startK8sCollector();
  startWorkloadSimulator();
  startUptimeRunner();
  startExternalBackendPoller();
  startNotificationDispatcher();

  // Keep OTLP service aggregation and metric series synchronized every 5s
  const otlpSyncTimer = setInterval(() => {
    try {
      refreshOtlpServices({ recordMetricPoint: !store.demoWorkloadEnabled });
    } catch (err) {
      console.error('[PulseGrid Backend] OTLP sync error:', err);
    }
  }, 5000);

  // Keep SLOs, Alerts, and RCA synchronized with simulated & OTLP telemetry
  const enginesTimer = setInterval(() => {
    try {
      runEngines();
    } catch (err) {
      console.error('[PulseGrid Backend] Engine tick error:', err);
    }
  }, 2500);

  const httpServer = app.listen(PORT, () => {
    console.log(`[PulseGrid Backend] Control Plane listening on http://localhost:${PORT}`);
  });

  httpServer.on('error', (err) => {
    console.error('[PulseGrid Backend] HTTP server error:', err);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PulseGrid Backend] Received ${signal}, shutting down gracefully...`);

    clearInterval(otlpSyncTimer);
    clearInterval(enginesTimer);
    stopHostCollector();
    stopK8sCollector();
    stopWorkloadSimulator();
    stopUptimeRunner();
    stopExternalBackendPoller();
    stopNotificationDispatcher();
    stopSloRecorder();

    for (const client of activeSseClients) {
      try {
        client.end();
      } catch {
        // ignore closed client
      }
    }
    activeSseClients.clear();

    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 5000);
    forceTimer.unref();

    httpServer.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[PulseGrid Backend] Fatal startup error:', err);
  process.exit(1);
});
