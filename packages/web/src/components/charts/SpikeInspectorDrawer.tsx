import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { triggerAskAi } from '../ai/askAiBus';
import { formatDurationShort, formatTimeHms } from './InteractiveTimeChart';

export interface SpikeInspectorRange {
  fromMs: number;
  toMs: number;
  label?: string;
}

export interface SpikeInspectorDrawerProps {
  range: SpikeInspectorRange | null;
  service?: string;
  onClose: () => void;
}

interface CorrelateTrace {
  traceId: string;
  service: string;
  operation: string;
  durationMs: number;
  hasError: boolean;
  startTimeMs: number;
  spanCount?: number;
}

interface CorrelateLog {
  id: string;
  timestamp: string;
  tsMs: number;
  severity: string;
  service: string;
  message: string;
  traceId?: string;
}

interface CorrelateChange {
  id: string;
  timestamp: string;
  type: string;
  title: string;
  service?: string;
  version?: string;
  namespace?: string;
  author?: string;
}

interface CorrelateAlert {
  id: string;
  name: string;
  service: string;
  severity: string;
  status: string;
  message: string;
  firedAt: string;
  resolvedAt?: string;
}

interface CorrelateSummary {
  requests: number;
  errorRate: number;
  p95Ms: number;
  p99Ms: number;
}

interface NormalizedCorrelateData {
  summary: CorrelateSummary;
  traces: CorrelateTrace[];
  logs: CorrelateLog[];
  changes: CorrelateChange[];
  alerts: CorrelateAlert[];
}

type InspectorTab = 'traces' | 'logs' | 'changes' | 'alerts';

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1)
  );
  return sortedAsc[idx];
}

function asNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeCorrelateResponse(raw: unknown): NormalizedCorrelateData {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const rawTraces = Array.isArray(obj.traces) ? obj.traces : [];
  const traces: CorrelateTrace[] = rawTraces
    .map((item, idx): CorrelateTrace | null => {
      if (!item || typeof item !== 'object') return null;
      const t = item as Record<string, unknown>;
      const traceId = String(t.traceId ?? t.id ?? `trace-${idx}`);
      const service = String(t.rootService ?? t.service ?? 'unknown');
      const operation = String(t.rootOperation ?? t.operation ?? t.name ?? 'request');
      const durationMs = asNum(t.durationMs ?? t.duration) ?? 0;
      const hasError =
        Boolean(t.hasError) ||
        String(t.status ?? '').toLowerCase() === 'error' ||
        (asNum(t.statusCode) ?? 200) >= 500;
      const startTimeMs =
        asNum(t.startTimeMs ?? t.ts) ??
        (typeof t.timestamp === 'string' ? Date.parse(t.timestamp) : Date.now());
      const spanCount = asNum(t.spanCount) ?? undefined;
      return {
        traceId,
        service,
        operation,
        durationMs,
        hasError,
        startTimeMs: Number.isFinite(startTimeMs) ? startTimeMs : Date.now(),
        spanCount,
      };
    })
    .filter((t): t is CorrelateTrace => t !== null)
    .sort((a, b) => {
      if (a.hasError !== b.hasError) return a.hasError ? -1 : 1;
      return b.durationMs - a.durationMs;
    });

  const rawLogs = Array.isArray(obj.logs) ? obj.logs : [];
  const logs: CorrelateLog[] = rawLogs
    .map((item, idx): CorrelateLog | null => {
      if (!item || typeof item !== 'object') return null;
      const l = item as Record<string, unknown>;
      const tsNum =
        asNum(l.ts ?? l.tsMs) ??
        (typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : Date.now());
      const tsMs = Number.isFinite(tsNum) ? tsNum : Date.now();
      return {
        id: String(l.id ?? `log-${idx}-${tsMs}`),
        timestamp: typeof l.timestamp === 'string' ? l.timestamp : new Date(tsMs).toISOString(),
        tsMs,
        severity: String(l.severity ?? l.level ?? 'INFO').toUpperCase(),
        service: String(l.service ?? 'system'),
        message: String(l.message ?? l.msg ?? l.line ?? ''),
        traceId: typeof l.traceId === 'string' && l.traceId ? l.traceId : undefined,
      };
    })
    .filter((l): l is CorrelateLog => l !== null);

  const rawChanges = Array.isArray(obj.changes)
    ? obj.changes
    : Array.isArray(obj.deploys)
      ? obj.deploys
      : [];
  const changes: CorrelateChange[] = rawChanges
    .map((item, idx): CorrelateChange | null => {
      if (!item || typeof item !== 'object') return null;
      const c = item as Record<string, unknown>;
      const tsMs =
        asNum(c.ts) ?? (typeof c.timestamp === 'string' ? Date.parse(c.timestamp) : Date.now());
      return {
        id: String(c.id ?? `chg-${idx}`),
        timestamp:
          typeof c.timestamp === 'string'
            ? c.timestamp
            : new Date(Number.isFinite(tsMs) ? tsMs : Date.now()).toISOString(),
        type: String(c.type ?? c.kind ?? 'deploy'),
        title: String(c.title ?? c.summary ?? 'Deployment'),
        service: typeof c.service === 'string' ? c.service : undefined,
        version: typeof c.version === 'string' ? c.version : undefined,
        namespace: typeof c.namespace === 'string' ? c.namespace : undefined,
        author: typeof c.author === 'string' ? c.author : undefined,
      };
    })
    .filter((c): c is CorrelateChange => c !== null);

  const rawAlerts = Array.isArray(obj.alerts)
    ? obj.alerts
    : Array.isArray(obj.incidents)
      ? obj.incidents
      : [];
  const alerts: CorrelateAlert[] = rawAlerts
    .map((item, idx): CorrelateAlert | null => {
      if (!item || typeof item !== 'object') return null;
      const a = item as Record<string, unknown>;
      return {
        id: String(a.id ?? `alert-${idx}`),
        name: String(a.name ?? a.title ?? 'Alert Incident'),
        service: String(a.service ?? 'platform'),
        severity: String(a.severity ?? 'warning').toLowerCase(),
        status: String(a.status ?? 'firing').toLowerCase(),
        message: String(a.message ?? 'Threshold breached'),
        firedAt: String(a.firedAt ?? a.timestamp ?? new Date().toISOString()),
        resolvedAt: typeof a.resolvedAt === 'string' ? a.resolvedAt : undefined,
      };
    })
    .filter((a): a is CorrelateAlert => a !== null);

  // Compute summary from API summary object with graceful fallback to trace metrics
  const rawSummary = (
    obj.summary && typeof obj.summary === 'object'
      ? obj.summary
      : obj.kpis && typeof obj.kpis === 'object'
        ? obj.kpis
        : obj.metrics && typeof obj.metrics === 'object'
          ? obj.metrics
          : {}
  ) as Record<string, unknown>;

  const durationsAsc = traces.map((t) => t.durationMs).sort((a, b) => a - b);
  const erroredCount = traces.filter((t) => t.hasError).length;
  const fallbackErrorRate = traces.length > 0 ? (erroredCount / traces.length) * 100 : 0;

  const requests =
    asNum(
      rawSummary.requests ??
        rawSummary.requestCount ??
        rawSummary.totalRequests ??
        rawSummary.traceCount
    ) ?? traces.length;
  const errorRate =
    asNum(rawSummary.errorRate ?? rawSummary.errorRatePct ?? rawSummary.errorPercent) ??
    fallbackErrorRate;
  const p95Ms =
    asNum(rawSummary.p95Ms ?? rawSummary.p95LatencyMs ?? rawSummary.p95) ??
    percentile(durationsAsc, 95);
  const p99Ms =
    asNum(rawSummary.p99Ms ?? rawSummary.p99LatencyMs ?? rawSummary.p99) ??
    percentile(durationsAsc, 99);

  return {
    summary: {
      requests,
      errorRate,
      p95Ms,
      p99Ms,
    },
    traces,
    logs,
    changes,
    alerts,
  };
}

function logBadgeClass(severity: string): string {
  switch (severity.toUpperCase()) {
    case 'ERROR':
    case 'FATAL':
      return 'border-rose-500/35 bg-rose-500/10 text-rose-400';
    case 'WARN':
    case 'WARNING':
      return 'border-amber-500/35 bg-amber-500/10 text-amber-400';
    case 'DEBUG':
      return 'border-pg-border bg-pg-elevated text-pg-subtle';
    default:
      return 'border-pg-border bg-pg-elevated text-pg-muted';
  }
}

function alertSeverityClass(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'critical':
      return 'border-rose-500/35 bg-rose-500/10 text-rose-400';
    case 'warning':
      return 'border-amber-500/35 bg-amber-500/10 text-amber-400';
    default:
      return 'border-pg-border bg-pg-elevated text-pg-muted';
  }
}

export const SpikeInspectorDrawer: React.FC<SpikeInspectorDrawerProps> = ({
  range,
  service,
  onClose,
}) => {
  const navigate = useNavigate();
  const [data, setData] = useState<NormalizedCorrelateData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('traces');
  const [retryTick, setRetryTick] = useState(0);

  // Close on Escape
  useEffect(() => {
    if (!range) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [range, onClose]);

  // Fetch correlated telemetry for the selected window
  useEffect(() => {
    if (!range) return;
    const controller = new AbortController();
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          from: String(Math.round(range.fromMs)),
          to: String(Math.round(range.toMs)),
        });
        if (service) {
          qs.set('service', service);
        }
        const res = await fetch(`/api/correlate?${qs.toString()}`, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Correlation request failed (${res.status})`);
        }
        const json = await res.json();
        if (!active) return;
        setData(normalizeCorrelateResponse(json));
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load window correlation');
        setData(null);
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [range?.fromMs, range?.toMs, service, retryTick]);

  const timeRangeText = useMemo(() => {
    if (!range) return '';
    return `${formatTimeHms(range.fromMs)} – ${formatTimeHms(range.toMs)}`;
  }, [range]);

  const durationText = useMemo(() => {
    if (!range) return '';
    return formatDurationShort(range.toMs - range.fromMs);
  }, [range]);

  const maxTraceDuration = useMemo(() => {
    if (!data || data.traces.length === 0) return 1;
    return Math.max(1, ...data.traces.map((t) => t.durationMs));
  }, [data]);

  const slowestTrace = useMemo(() => {
    if (!data || data.traces.length === 0) return null;
    return data.traces.reduce((best, cur) => (cur.durationMs > best.durationMs ? cur : best));
  }, [data]);

  const handleAskCopilot = useCallback(() => {
    if (!range) return;
    const summary = data?.summary;
    const p95Str = summary ? `${Math.round(summary.p95Ms)}ms` : 'unknown';
    const p99Str = summary ? `${Math.round(summary.p99Ms)}ms` : 'unknown';
    const errStr = summary ? `${summary.errorRate.toFixed(2)}%` : 'unknown';
    const slowestPart = slowestTrace
      ? ` Slowest trace: ${slowestTrace.traceId} (${slowestTrace.service} ${slowestTrace.operation}, ${Math.round(slowestTrace.durationMs)}ms).`
      : '';
    const servicePart = service ? ` for service "${service}"` : '';

    const question = `Investigate the anomaly window ${timeRangeText} (${durationText})${servicePart}. Observed p95=${p95Str}, p99=${p99Str}, error rate=${errStr}.${slowestPart} What is the likely root cause across traces, logs, and recent deploys?`;

    triggerAskAi({
      question,
      autoSend: true,
      context: {
        page: 'overview',
        entity: slowestTrace
          ? { type: 'trace', id: slowestTrace.traceId }
          : service
            ? { type: 'service', id: service }
            : undefined,
      },
    });
  }, [data?.summary, durationText, range, service, slowestTrace, timeRangeText]);

  if (!range) return null;

  const tabs: Array<{ id: InspectorTab; label: string; count: number }> = [
    { id: 'traces', label: 'Traces', count: data?.traces.length ?? 0 },
    { id: 'logs', label: 'Logs', count: data?.logs.length ?? 0 },
    { id: 'changes', label: 'Changes', count: data?.changes.length ?? 0 },
    { id: 'alerts', label: 'Alerts', count: data?.alerts.length ?? 0 },
  ];

  return (
    <>
      {/* Subtle backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over drawer */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Time Window Investigation"
        data-testid="spike-inspector-drawer"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-pg-border-strong bg-pg-bg shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-pg-border bg-pg-surface px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-pg-text">
                Time Window Investigation
              </h2>
              {service && (
                <span className="rounded-md border border-pg-border-strong bg-pg-elevated px-2 py-0.5 font-mono text-[11px] font-medium text-pg-text">
                  {service}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2 font-mono text-xs text-pg-muted tabular-nums">
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              <span>{timeRangeText}</span>
              <span className="text-pg-subtle">·</span>
              <span className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 text-[10px] text-pg-muted">
                {durationText}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close spike inspector"
            className="rounded-lg border border-pg-border bg-pg-elevated p-1.5 text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary KPIs + Ask AI Copilot CTA */}
        <div className="space-y-3 border-b border-pg-border bg-pg-surface/60 px-5 py-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-2.5">
              <div className="text-[11px] text-pg-muted">Requests</div>
              <div className="mt-1 font-mono text-lg font-semibold text-pg-text tabular-nums">
                {loading && !data ? '—' : (data?.summary.requests ?? 0).toLocaleString()}
              </div>
            </div>

            <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-2.5">
              <div className="text-[11px] text-pg-muted">Error Rate</div>
              <div
                className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                  (data?.summary.errorRate ?? 0) >= 1 ? 'text-rose-400' : 'text-pg-text'
                }`}
              >
                {loading && !data ? '—' : `${(data?.summary.errorRate ?? 0).toFixed(2)}%`}
              </div>
            </div>

            <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-2.5">
              <div className="text-[11px] text-pg-muted">p95 Latency</div>
              <div className="mt-1 font-mono text-lg font-semibold text-pg-text tabular-nums">
                {loading && !data ? '—' : `${Math.round(data?.summary.p95Ms ?? 0)} ms`}
              </div>
            </div>

            <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-2.5">
              <div className="text-[11px] text-pg-muted">p99 Latency</div>
              <div className="mt-1 font-mono text-lg font-semibold text-pg-text tabular-nums">
                {loading && !data ? '—' : `${Math.round(data?.summary.p99Ms ?? 0)} ms`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Segmented tabs */}
            <div
              role="tablist"
              aria-label="Correlated telemetry views"
              className="inline-flex rounded-lg border border-pg-border bg-pg-bg p-0.5"
            >
              {tabs.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                      selected
                        ? 'bg-pg-surface text-pg-text shadow-xs border border-pg-border'
                        : 'text-pg-muted hover:text-pg-text border border-transparent'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono text-[10px] text-pg-subtle tabular-nums">
                      ({tab.count})
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleAskCopilot}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/12 px-3 py-1.5 text-xs font-medium text-indigo-400 transition hover:bg-indigo-500/20 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Ask AI Copilot about this spike</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && !data ? (
            <div className="space-y-2.5 animate-pulse">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-14 rounded-lg border border-pg-border bg-pg-surface"
                />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
              <AlertTriangle className="h-5 w-5 text-rose-400" />
              <p className="mt-2 text-xs font-medium text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          ) : activeTab === 'traces' ? (
            data && data.traces.length > 0 ? (
              <div className="space-y-1.5">
                {data.traces.map((trace) => {
                  const pct = Math.max(4, Math.min(100, (trace.durationMs / maxTraceDuration) * 100));
                  return (
                    <button
                      key={trace.traceId}
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/console/traces?traceId=${encodeURIComponent(trace.traceId)}`);
                      }}
                      className="group w-full rounded-lg border border-pg-border bg-pg-surface px-3.5 py-2.5 text-left transition hover:border-pg-border-strong hover:bg-pg-hover cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              trace.hasError ? 'bg-rose-500' : 'bg-emerald-500'
                            }`}
                          />
                          <span className="truncate font-mono text-xs font-semibold text-pg-text">
                            {trace.service}
                          </span>
                          <span className="truncate text-xs text-pg-muted">
                            {trace.operation}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5 font-mono text-xs tabular-nums">
                          <span className="text-[11px] text-pg-subtle">
                            {formatTimeHms(trace.startTimeMs)}
                          </span>
                          <span
                            className={`font-semibold ${
                              trace.hasError ? 'text-rose-400' : 'text-pg-text'
                            }`}
                          >
                            {Math.round(trace.durationMs)} ms
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-pg-subtle opacity-0 transition group-hover:opacity-100" />
                        </div>
                      </div>

                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-pg-elevated">
                          <div
                            className={`h-full rounded-full ${
                              trace.hasError ? 'bg-rose-500' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-pg-subtle">
                          {trace.traceId.slice(0, 12)}
                          {trace.spanCount ? ` · ${trace.spanCount} spans` : ''}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-pg-border bg-pg-surface py-12 px-6 text-center">
                <GitBranch className="h-5 w-5 text-pg-subtle" />
                <p className="mt-2 text-xs font-medium text-pg-text">
                  No traces recorded in this time window
                </p>
                <p className="mt-1 text-[11px] text-pg-muted">
                  Try widening your brush selection or inspect the full trace stream.
                </p>
                <Link
                  to="/console/traces"
                  onClick={onClose}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300"
                >
                  <span>Open Trace Explorer</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )
          ) : activeTab === 'logs' ? (
            data && data.logs.length > 0 ? (
              <div className="space-y-1.5">
                {data.logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg border border-pg-border bg-pg-surface px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-pg-subtle tabular-nums">
                          {formatTimeHms(log.tsMs)}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${logBadgeClass(
                            log.severity
                          )}`}
                        >
                          {log.severity}
                        </span>
                        <span className="font-mono text-[11px] font-medium text-pg-text">
                          {log.service}
                        </span>
                      </div>

                      {log.traceId && (
                        <Link
                          to={`/console/traces?traceId=${encodeURIComponent(log.traceId)}`}
                          onClick={onClose}
                          className="inline-flex items-center gap-0.5 font-mono text-[10px] text-indigo-400 hover:underline"
                        >
                          <span>{log.traceId.slice(0, 10)}</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    <p className="mt-1.5 break-words font-mono text-[11px] leading-relaxed text-pg-muted">
                      {log.message}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-pg-border bg-pg-surface py-12 px-6 text-center">
                <FileText className="h-5 w-5 text-pg-subtle" />
                <p className="mt-2 text-xs font-medium text-pg-text">
                  No logs captured in this time window
                </p>
                <p className="mt-1 text-[11px] text-pg-muted">
                  Check the live log stream to inspect earlier or unfiltered log entries.
                </p>
                <Link
                  to="/console/logs"
                  onClick={onClose}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300"
                >
                  <span>Open Log Explorer</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )
          ) : activeTab === 'changes' ? (
            data && data.changes.length > 0 ? (
              <div className="space-y-2">
                {data.changes.map((ch) => (
                  <div
                    key={ch.id}
                    className="rounded-lg border border-pg-border bg-pg-surface px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded border border-indigo-500/35 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-indigo-400">
                          {ch.type}
                        </span>
                        <span className="truncate font-medium text-pg-text">{ch.title}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-pg-subtle tabular-nums">
                        {formatTimeHms(Date.parse(ch.timestamp))}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-pg-muted">
                      {ch.service && <span>service:{ch.service}</span>}
                      {ch.version && <span>v:{ch.version}</span>}
                      {ch.namespace && <span>ns:{ch.namespace}</span>}
                      {ch.author && <span>by {ch.author}</span>}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-pg-border bg-pg-surface py-12 px-6 text-center">
                <GitCommitHorizontal className="h-5 w-5 text-pg-subtle" />
                <p className="mt-2 text-xs font-medium text-pg-text">
                  No deployments or rollouts near this window
                </p>
                <p className="mt-1 text-[11px] text-pg-muted">
                  Kubernetes rollouts and deployment markers appear here automatically.
                </p>
                <Link
                  to="/console/infra?tab=k8s"
                  onClick={onClose}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300"
                >
                  <span>Inspect Kubernetes Deployments</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )
          ) : data && data.alerts.length > 0 ? (
            <div className="space-y-2">
              {data.alerts.map((alert) => (
                <div
                  key={alert.id}
                  className="rounded-lg border border-pg-border bg-pg-surface px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          alert.status === 'firing'
                            ? 'bg-rose-500'
                            : alert.status === 'resolved'
                              ? 'bg-emerald-500'
                              : 'bg-amber-500'
                        }`}
                      />
                      <span className="truncate font-semibold text-pg-text">{alert.name}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${alertSeverityClass(
                        alert.severity
                      )}`}
                    >
                      {alert.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-pg-muted">
                    <span className="font-mono text-[11px] text-pg-text">{alert.service}</span> ·{' '}
                    {alert.message}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle tabular-nums">
                    <span>
                      status: {alert.status} · fired {formatTimeHms(Date.parse(alert.firedAt))}
                    </span>
                    <Link
                      to="/console/alerts"
                      onClick={onClose}
                      className="inline-flex items-center gap-0.5 font-sans text-[11px] font-medium text-indigo-400 hover:underline"
                    >
                      <span>View Alert</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-pg-border bg-pg-surface py-12 px-6 text-center">
              <AlertTriangle className="h-5 w-5 text-pg-subtle" />
              <p className="mt-2 text-xs font-medium text-pg-text">
                No alert incidents overlapped this window
              </p>
              <p className="mt-1 text-[11px] text-pg-muted">
                All alert rules remained within configured thresholds during this period.
              </p>
              <Link
                to="/console/alerts"
                onClick={onClose}
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300"
              >
                <span>Manage Alert Rules</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
