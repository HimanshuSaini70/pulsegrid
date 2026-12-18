import type { Express, Request, Response } from 'express';
import { queryTimeseries } from '../engine/dashboards/tsdb.js';
import { store } from '../store.js';
import type { AlertIncident, ChangeEvent, LogEntry, TraceRecord } from '../types.js';

const MAX_CORRELATED_TRACES = 15;
const MAX_CORRELATED_LOGS = 25;
const MAX_CORRELATED_CHANGES = 15;
const MAX_CORRELATED_ALERTS = 15;
const CHANGE_LOOKBACK_MS = 120_000;
const CHANGE_LOOKAHEAD_MS = 60_000;

const LOG_SEVERITY_RANK: Record<string, number> = {
  ERROR: 0,
  FATAL: 0,
  WARN: 1,
  WARNING: 1,
  INFO: 2,
  DEBUG: 3,
};

const ALERT_SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export interface CorrelatedSummary {
  requestCount: number;
  errorCount: number;
  errorRatePct: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface CorrelatedTraceItem {
  traceId: string;
  service: string;
  operation: string;
  durationMs: number;
  status: 'ok' | 'error';
  timestamp: string;
  spanCount: number;
}

export interface CorrelatedLogItem {
  id: string;
  timestamp: string;
  level: LogEntry['severity'];
  service: string;
  message: string;
  traceId: string | null;
}

export interface CorrelatedChangeItem extends ChangeEvent {
  timestamp: string;
}

export interface CorrelateResponse {
  window: {
    from: string;
    to: string;
    fromMs: number;
    toMs: number;
    durationSec: number;
  };
  service: string | null;
  summary: CorrelatedSummary;
  traces: CorrelatedTraceItem[];
  logs: CorrelatedLogItem[];
  changes: CorrelatedChangeItem[];
  alerts: AlertIncident[];
}

export interface PublicShowcaseResponse {
  status: 'operational';
  servicesCount: number;
  activePods: number;
  avgP95Ms: number;
  errorRatePct: number;
  availabilityPct: number;
  openIncidents: number;
  series: Array<{
    ts: number;
    p50: number;
    p95: number;
    p99: number;
    rps: number;
    errorRate: number;
  }>;
}

export function parseTimestampParam(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0 || num > 8.64e15) {
      return null;
    }
    return Math.round(num);
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

function round1(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(1));
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function computeSummaryFromTraces(traces: TraceRecord[]): CorrelatedSummary {
  const requestCount = traces.length;
  const errorCount = traces.filter((t) => t.hasError).length;
  const errorRatePct = requestCount > 0 ? round2((errorCount / requestCount) * 100) : 0;
  const durations = traces.map((t) => t.durationMs).sort((a, b) => a - b);
  return {
    requestCount,
    errorCount,
    errorRatePct,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
    maxMs: durations.length > 0 ? round1(durations[durations.length - 1]) : 0,
  };
}

function computeFallbackSummary(
  fromMs: number,
  toMs: number,
  durationSec: number,
  service?: string
): CorrelatedSummary {
  const windowPoints = store.metricSeries.filter((pt) => pt.ts >= fromMs && pt.ts <= toMs);
  if (windowPoints.length > 0) {
    const avgRps = windowPoints.reduce((acc, p) => acc + p.rps, 0) / windowPoints.length;
    const avgErr = windowPoints.reduce((acc, p) => acc + p.errorRate, 0) / windowPoints.length;
    const p50Vals = windowPoints.map((p) => p.p50).sort((a, b) => a - b);
    const p95Vals = windowPoints.map((p) => p.p95).sort((a, b) => a - b);
    const p99Vals = windowPoints.map((p) => p.p99).sort((a, b) => a - b);
    const requestCount = Math.max(0, Math.round(avgRps * durationSec));
    const errorRatePct = round2(avgErr);
    const errorCount = Math.round((requestCount * errorRatePct) / 100);
    return {
      requestCount,
      errorCount,
      errorRatePct,
      p50Ms: percentile(p50Vals, 50),
      p95Ms: percentile(p95Vals, 95),
      p99Ms: percentile(p99Vals, 99),
      maxMs: p99Vals.length > 0 ? round1(p99Vals[p99Vals.length - 1]) : 0,
    };
  }

  // Fallback to in-memory TSDB samples within [fromMs, toMs]
  try {
    const filters = service ? { service } : undefined;
    const p95Res = queryTimeseries({ metric: 'service_p95_ms', filters, range: '1h', agg: 'avg' });
    const errRes = queryTimeseries({
      metric: 'service_error_rate_pct',
      filters,
      range: '1h',
      agg: 'avg',
    });
    const rpsRes = queryTimeseries({ metric: 'service_rps', filters, range: '1h', agg: 'sum' });

    const p95Samples: number[] = [];
    for (const s of p95Res.series) {
      for (const [ts, val] of s.points) {
        if (ts >= fromMs && ts <= toMs && val !== null && Number.isFinite(val)) {
          p95Samples.push(val);
        }
      }
    }
    const errSamples: number[] = [];
    for (const s of errRes.series) {
      for (const [ts, val] of s.points) {
        if (ts >= fromMs && ts <= toMs && val !== null && Number.isFinite(val)) {
          errSamples.push(val);
        }
      }
    }
    const rpsSamples: number[] = [];
    for (const s of rpsRes.series) {
      for (const [ts, val] of s.points) {
        if (ts >= fromMs && ts <= toMs && val !== null && Number.isFinite(val)) {
          rpsSamples.push(val);
        }
      }
    }

    if (p95Samples.length > 0 || rpsSamples.length > 0 || errSamples.length > 0) {
      p95Samples.sort((a, b) => a - b);
      const avgRps =
        rpsSamples.length > 0
          ? rpsSamples.reduce((a, b) => a + b, 0) / rpsSamples.length
          : 0;
      const avgErr =
        errSamples.length > 0
          ? errSamples.reduce((a, b) => a + b, 0) / errSamples.length
          : 0;
      const requestCount = Math.max(0, Math.round(avgRps * durationSec));
      const errorRatePct = round2(avgErr);
      const errorCount = Math.round((requestCount * errorRatePct) / 100);
      const p95Val = percentile(p95Samples, 95);
      const maxVal = p95Samples.length > 0 ? round1(p95Samples[p95Samples.length - 1]) : 0;
      return {
        requestCount,
        errorCount,
        errorRatePct,
        p50Ms: percentile(p95Samples, 50),
        p95Ms: p95Val,
        p99Ms: percentile(p95Samples, 99),
        maxMs: maxVal,
      };
    }
  } catch {
    // TSDB query is best-effort fallback
  }

  return {
    requestCount: 0,
    errorCount: 0,
    errorRatePct: 0,
    p50Ms: 0,
    p95Ms: 0,
    p99Ms: 0,
    maxMs: 0,
  };
}

function matchesChangeService(ev: ChangeEvent, service: string): boolean {
  const needle = service.toLowerCase();
  if (ev.name.toLowerCase().includes(needle)) return true;
  if (ev.summary.toLowerCase().includes(needle)) return true;
  if (ev.namespace && ev.namespace.toLowerCase() === needle) return true;
  if (ev.details) {
    for (const val of Object.values(ev.details)) {
      if (String(val).toLowerCase().includes(needle)) return true;
    }
  }
  return false;
}

export function buildCorrelationResponse(
  fromMs: number,
  toMs: number,
  serviceFilter?: string
): CorrelateResponse {
  const service = serviceFilter?.trim() || undefined;
  const durationSec = Math.max(1, Math.round((toMs - fromMs) / 1000));

  // 1. Correlated traces within [fromMs, toMs]
  const matchingTraces = store.traces.filter((t) => {
    const traceEndMs = t.startTimeMs + Math.max(0, t.durationMs);
    const inWindow = t.startTimeMs <= toMs && traceEndMs >= fromMs;
    if (!inWindow) return false;
    if (service) {
      return t.rootService === service || t.services.includes(service);
    }
    return true;
  });

  const sortedTraces = [...matchingTraces].sort((a, b) => {
    const errDiff = (b.hasError ? 1 : 0) - (a.hasError ? 1 : 0);
    if (errDiff !== 0) return errDiff;
    if (b.durationMs !== a.durationMs) return b.durationMs - a.durationMs;
    return b.startTimeMs - a.startTimeMs;
  });

  const traces: CorrelatedTraceItem[] = sortedTraces
    .slice(0, MAX_CORRELATED_TRACES)
    .map((t) => ({
      traceId: t.traceId,
      service: t.rootService,
      operation: t.rootOperation,
      durationMs: round1(t.durationMs),
      status: t.hasError ? 'error' : 'ok',
      timestamp: new Date(t.startTimeMs).toISOString(),
      spanCount: t.spanCount,
    }));

  // 2. Correlated structured logs within [fromMs, toMs]
  const matchingLogs: Array<{ log: LogEntry; ts: number }> = [];
  for (const log of store.logs) {
    const ts = Date.parse(log.timestamp);
    if (!Number.isFinite(ts) || ts < fromMs || ts > toMs) continue;
    if (service && log.service !== service) continue;
    matchingLogs.push({ log, ts });
  }

  matchingLogs.sort((a, b) => {
    const rankA = LOG_SEVERITY_RANK[a.log.severity] ?? 9;
    const rankB = LOG_SEVERITY_RANK[b.log.severity] ?? 9;
    if (rankA !== rankB) return rankA - rankB;
    return b.ts - a.ts;
  });

  const logs: CorrelatedLogItem[] = matchingLogs
    .slice(0, MAX_CORRELATED_LOGS)
    .map(({ log }) => ({
      id: log.id,
      timestamp: log.timestamp,
      level: log.severity,
      service: log.service,
      message: log.message,
      traceId: log.traceId ?? null,
    }));

  // 3. Correlated deployment/K8s change events within [fromMs - 120s, toMs + 60s]
  const changeFromMs = fromMs - CHANGE_LOOKBACK_MS;
  const changeToMs = toMs + CHANGE_LOOKAHEAD_MS;
  const changes: CorrelatedChangeItem[] = store.changeEvents
    .filter((ev) => {
      if (ev.ts < changeFromMs || ev.ts > changeToMs) return false;
      if (service && !matchesChangeService(ev, service)) return false;
      return true;
    })
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_CORRELATED_CHANGES)
    .map((ev) => ({
      ...ev,
      timestamp: new Date(ev.ts).toISOString(),
    }));

  // 4. Correlated alert incidents overlapping [fromMs, toMs]
  const matchingAlerts: Array<{ inc: AlertIncident; firedMs: number }> = [];
  for (const inc of store.incidents) {
    const firedMs = Date.parse(inc.firedAt);
    if (!Number.isFinite(firedMs)) continue;
    const resolvedMs = inc.resolvedAt ? Date.parse(inc.resolvedAt) : Number.POSITIVE_INFINITY;
    const effectiveEndMs = Number.isFinite(resolvedMs) ? resolvedMs : Number.POSITIVE_INFINITY;
    if (firedMs > toMs || effectiveEndMs < fromMs) continue;
    if (
      service &&
      inc.service !== service &&
      inc.service !== '*' &&
      inc.labels?.service !== service
    ) {
      continue;
    }
    matchingAlerts.push({ inc, firedMs });
  }

  matchingAlerts.sort((a, b) => {
    const rankA = ALERT_SEVERITY_RANK[a.inc.severity] ?? 9;
    const rankB = ALERT_SEVERITY_RANK[b.inc.severity] ?? 9;
    if (rankA !== rankB) return rankA - rankB;
    return b.firedMs - a.firedMs;
  });

  const alerts: AlertIncident[] = matchingAlerts
    .slice(0, MAX_CORRELATED_ALERTS)
    .map(({ inc }) => inc);

  // 5. Summary stats from matching traces (with TSDB / metricSeries fallback)
  const summary =
    matchingTraces.length > 0
      ? computeSummaryFromTraces(matchingTraces)
      : computeFallbackSummary(fromMs, toMs, durationSec, service);

  return {
    window: {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      fromMs,
      toMs,
      durationSec,
    },
    service: service || null,
    summary,
    traces,
    logs,
    changes,
    alerts,
  };
}

/** Number of most recent metric points exposed by (and used to compute) the public showcase. */
const SHOWCASE_WINDOW_POINTS = 24;

interface RateSample {
  rps: number;
  errorRate: number;
}

/**
 * Request-volume weighted error rate (percent) across samples.
 * Falls back to an unweighted mean when no sample carries traffic.
 * Returns null when there are no usable samples.
 */
function weightedErrorRatePct(samples: RateSample[]): number | null {
  const usable = samples.filter(
    (s) => Number.isFinite(s.errorRate) && Number.isFinite(s.rps) && s.rps >= 0
  );
  if (usable.length === 0) return null;
  const totalRps = usable.reduce((sum, s) => sum + s.rps, 0);
  if (totalRps > 0) {
    return usable.reduce((sum, s) => sum + s.errorRate * s.rps, 0) / totalRps;
  }
  return usable.reduce((sum, s) => sum + s.errorRate, 0) / usable.length;
}

/**
 * Public "availability" is the request success rate of instrumented services:
 * 100 − traffic-weighted error rate, clamped to [0, 100] with 2 decimals.
 * External synthetic uptime monitors are intentionally excluded so that an
 * unrelated probe target can never skew the marketing preview.
 */
function computeRequestSuccessPct(recentPoints: RateSample[]): number {
  const errorPct =
    weightedErrorRatePct(store.serviceStats) ?? weightedErrorRatePct(recentPoints) ?? 0;
  return round2(Math.min(100, Math.max(0, 100 - errorPct)));
}

export function buildPublicShowcase(): PublicShowcaseResponse {
  const latestMetric = store.metricSeries[store.metricSeries.length - 1];
  const servicesCount = store.serviceStats.length;

  let activePods = 0;
  if (store.k8sSummary.connected) {
    activePods = store.k8sSummary.cluster.runningPods;
  } else {
    const infraList = Array.from(store.infraResources.values());
    const k8sPods = infraList.filter((r) => r.id.startsWith('k8s-pod-'));
    activePods = k8sPods.filter((p) => p.status !== 'critical').length;
  }

  const avgP95Ms =
    store.serviceStats.length > 0
      ? round1(
          store.serviceStats.reduce((sum, s) => sum + s.p95Ms, 0) / store.serviceStats.length
        )
      : round1(latestMetric?.p95 ?? 0);

  const errorRatePct =
    store.serviceStats.length > 0
      ? round2(
          store.serviceStats.reduce((sum, s) => sum + s.errorRate, 0) / store.serviceStats.length
        )
      : round2(latestMetric?.errorRate ?? 0);

  const recentPoints = store.metricSeries.slice(-SHOWCASE_WINDOW_POINTS);
  const availabilityPct = computeRequestSuccessPct(recentPoints);

  const openIncidents = store.incidents.filter(
    (i) => i.status === 'firing' || i.status === 'acknowledged'
  ).length;

  const series = recentPoints.map((pt) => ({
    ts: pt.ts,
    p50: pt.p50,
    p95: pt.p95,
    p99: pt.p99,
    rps: pt.rps,
    errorRate: pt.errorRate,
  }));

  return {
    status: 'operational',
    servicesCount,
    activePods,
    avgP95Ms,
    errorRatePct,
    availabilityPct,
    openIncidents,
    series,
  };
}

export function registerCorrelateRoutes(app: Express): void {
  // Public sanitized showcase telemetry for the marketing website preview
  app.get('/api/public/showcase', (_req: Request, res: Response) => {
    res.json(buildPublicShowcase());
  });

  // Timestamp window spike correlation across traces, logs, changes, and alerts
  app.get('/api/correlate', (req: Request, res: Response) => {
    const fromMs = parseTimestampParam(req.query.from);
    const toMs = parseTimestampParam(req.query.to);

    if (fromMs === null || toMs === null) {
      res.status(400).json({
        error: 'Query parameters from and to are required and must be valid epoch ms or ISO timestamps',
      });
      return;
    }

    if (fromMs >= toMs) {
      res.status(400).json({
        error: 'Invalid time window: from must be strictly less than to',
      });
      return;
    }

    const service = typeof req.query.service === 'string' ? req.query.service.trim() : undefined;
    res.json(buildCorrelationResponse(fromMs, toMs, service));
  });
}
