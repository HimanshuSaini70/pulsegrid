import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { usePulseGrid } from '../context/PulseGridContext';
import { useChartTheme } from '../theme/useChartTheme';
import type { LogEntry, LogPattern } from '../types';
import { fmtTime } from '../utils/format';

const SEVERITIES = ['', 'INFO', 'WARN', 'ERROR', 'DEBUG'];
type LogsTab = 'stream' | 'patterns';

export const LogsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { latestLogs, overview } = usePulseGrid();
  const chartTheme = useChartTheme();

  const [activeTab, setActiveTab] = useState<LogsTab>('stream');
  const [q, setQ] = useState('');
  const [severity, setSeverity] = useState('');
  const [service, setService] = useState('');
  const [traceIdFilter, setTraceIdFilter] = useState(searchParams.get('traceId') || '');
  const [podFilter, setPodFilter] = useState(searchParams.get('pod') || '');
  const [namespaceFilter, setNamespaceFilter] = useState(searchParams.get('namespace') || '');

  const [paused, setPaused] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [totalLogs, setTotalLogs] = useState<number>(0);
  const [discoveredServices, setDiscoveredServices] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  const [patterns, setPatterns] = useState<LogPattern[]>([]);
  const [patternsLoading, setPatternsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const pTrace = searchParams.get('traceId') || '';
    const pPod = searchParams.get('pod') || '';
    const pNs = searchParams.get('namespace') || '';
    if (pTrace !== traceIdFilter) setTraceIdFilter(pTrace);
    if (pPod !== podFilter) setPodFilter(pPod);
    if (pNs !== namespaceFilter) setNamespaceFilter(pNs);
  }, [searchParams, traceIdFilter, podFilter, namespaceFilter]);

  const updateQueryParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next);
  };

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLogs({
        q: q || undefined,
        severity: severity || undefined,
        service: service || undefined,
        traceId: traceIdFilter || undefined,
        pod: podFilter || undefined,
        namespace: namespaceFilter || undefined,
        limit: 100,
      });
      setLogs(res.logs ?? []);
      setTotalLogs(res.total ?? (res.logs?.length ?? 0));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, [q, severity, service, traceIdFilter, podFilter, namespaceFilter]);

  const loadPatterns = useCallback(async () => {
    setPatternsLoading(true);
    try {
      const list = await api.getLogPatterns({
        q: q || undefined,
        severity: severity || undefined,
        service: service || undefined,
        pod: podFilter || undefined,
        namespace: namespaceFilter || undefined,
      });
      setPatterns(list);
      setError(null);
    } catch (err) {
      setPatterns([]);
      setError(err instanceof Error ? err.message : 'Failed to load log patterns');
    } finally {
      setPatternsLoading(false);
    }
  }, [q, severity, service, podFilter, namespaceFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (activeTab === 'patterns') {
      loadPatterns();
    }
  }, [activeTab, loadPatterns]);

  const serviceOptions = useMemo(() => {
    const set = new Set<string>(discoveredServices);
    for (const s of overview?.services ?? []) set.add(s.name);
    for (const l of logs) if (l.service) set.add(l.service);
    for (const l of latestLogs) if (l.service) set.add(l.service);
    for (const p of patterns) {
      for (const svc of p.services ?? []) if (svc) set.add(svc);
    }
    if (service) set.add(service);
    return Array.from(set).sort();
  }, [discoveredServices, overview?.services, logs, latestLogs, patterns, service]);

  useEffect(() => {
    const found = new Set<string>();
    for (const s of overview?.services ?? []) if (s.name) found.add(s.name);
    for (const l of logs) if (l.service) found.add(l.service);
    for (const l of latestLogs) if (l.service) found.add(l.service);
    if (found.size === 0) return;
    setDiscoveredServices((prev) => {
      const merged = new Set(prev);
      let changed = false;
      for (const s of found) {
        if (!merged.has(s)) {
          merged.add(s);
          changed = true;
        }
      }
      return changed ? Array.from(merged).sort() : prev;
    });
  }, [overview?.services, logs, latestLogs]);

  // Merge SSE live logs when tailing is active
  const displayedLogs = useMemo(() => {
    if (paused) return logs;
    const map = new Map<string, LogEntry>();
    for (const l of latestLogs) {
      const attrs = (l.attributes ?? {}) as Record<string, unknown>;
      const logPod = String(attrs['k8s.pod.name'] ?? attrs.pod ?? l.host ?? '');
      const logNs = String(attrs['k8s.namespace.name'] ?? attrs.namespace ?? '');
      const matchesQ = !q || l.message.toLowerCase().includes(q.toLowerCase());
      const matchesSev = !severity || l.severity.toUpperCase() === severity.toUpperCase();
      const matchesSvc = !service || l.service === service;
      const matchesTrace = !traceIdFilter || l.traceId === traceIdFilter;
      const matchesPod = !podFilter || logPod.toLowerCase().includes(podFilter.toLowerCase());
      const matchesNs = !namespaceFilter || logNs.toLowerCase() === namespaceFilter.toLowerCase();
      if (matchesQ && matchesSev && matchesSvc && matchesTrace && matchesPod && matchesNs) {
        map.set(l.id, l);
      }
    }
    for (const l of logs) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 150);
  }, [logs, latestLogs, paused, q, severity, service, traceIdFilter, podFilter, namespaceFilter]);

  const histogramData = useMemo(() => {
    const buckets = new Map<
      string,
      { time: string; INFO: number; WARN: number; ERROR: number; DEBUG: number }
    >();
    for (const l of [...displayedLogs].reverse()) {
      const time = fmtTime(l.timestamp);
      if (!buckets.has(time)) {
        buckets.set(time, { time, INFO: 0, WARN: 0, ERROR: 0, DEBUG: 0 });
      }
      const b = buckets.get(time)!;
      const sev = (l.severity || 'INFO').toUpperCase();
      if (sev === 'ERROR') b.ERROR += 1;
      else if (sev === 'WARN') b.WARN += 1;
      else if (sev === 'DEBUG') b.DEBUG += 1;
      else b.INFO += 1;
    }
    return Array.from(buckets.values()).slice(-24);
  }, [displayedLogs]);

  const maxPatternCount = useMemo(
    () => Math.max(1, ...patterns.map((p) => p.count || 0)),
    [patterns]
  );

  const handleSelectPattern = (pat: LogPattern) => {
    const raw = pat.template || pat.pattern || pat.sampleMessage || '';
    // Extract longest static text token so search filters matching logs cleanly
    const cleaned = raw
      .replace(/<[^>]+>/g, ' ')
      .replace(/\*+/g, ' ')
      .trim();
    const token = cleaned.split(/\s{2,}/).sort((a, b) => b.length - a.length)[0] || cleaned;
    setQ(token.slice(0, 60));
    if (pat.severity) {
      setSeverity(String(pat.severity).toUpperCase());
    }
    setActiveTab('stream');
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <FileText className="h-5 w-5 text-emerald-400" />
            <span>Structured Logs Explorer</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Live-tail correlated logs with instant <code className="text-cyan-300">traceId</code>{' '}
            jump to distributed span waterfalls &amp; automated pattern clustering
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Mode Tabs */}
          <div className="inline-flex rounded-lg border border-pg-border-strong bg-pg-surface p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('stream')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                activeTab === 'stream'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'border border-transparent text-pg-muted hover:text-pg-text'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Live Stream</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('patterns')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                activeTab === 'patterns'
                  ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                  : 'border border-transparent text-pg-muted hover:text-pg-text'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Log Patterns</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              paused
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            <span>{paused ? 'Resume Live Tail' : 'Live Tail Active'}</span>
          </button>

          <button
            type="button"
            onClick={() => (activeTab === 'patterns' ? loadPatterns() : loadLogs())}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:border-pg-text/25 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-pg-border bg-pg-surface p-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search log message..."
            className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
          />
        </div>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none focus:border-emerald-500/50"
        >
          <option value="">All Severities</option>
          {SEVERITIES.filter(Boolean).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={service}
          onChange={(e) => setService(e.target.value)}
          className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none focus:border-emerald-500/50"
        >
          <option value="">All Services</option>
          {serviceOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={namespaceFilter}
          onChange={(e) => {
            const v = e.target.value;
            setNamespaceFilter(v);
            updateQueryParam('namespace', v);
          }}
          placeholder="Filter namespace..."
          aria-label="Filter by namespace"
          className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
        />

        <input
          type="text"
          value={podFilter}
          onChange={(e) => {
            const v = e.target.value;
            setPodFilter(v);
            updateQueryParam('pod', v);
          }}
          placeholder="Filter pod..."
          aria-label="Filter by pod"
          className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
        />

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={traceIdFilter}
            onChange={(e) => {
              const v = e.target.value;
              setTraceIdFilter(v);
              updateQueryParam('traceId', v);
            }}
            placeholder="Filter by traceId..."
            className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-cyan-300 placeholder-pg-subtle outline-none focus:border-cyan-500/50"
          />
          {(traceIdFilter || podFilter || namespaceFilter) && (
            <button
              type="button"
              onClick={() => {
                setTraceIdFilter('');
                setPodFilter('');
                setNamespaceFilter('');
                setSearchParams({});
              }}
              className="rounded border border-pg-border-strong px-2 py-1.5 text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Unobtrusive Ingestion Helper Strip when logs are sparse */}
      {!loading && displayedLogs.length < 5 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-4 py-2.5 text-xs text-pg-muted">
          <span>
            Want more live application &amp; container logs? Run{' '}
            <code className="rounded bg-pg-bg px-1.5 py-0.5 font-mono text-[11px] text-cyan-300">
              examples/shoplite/traffic.sh MODE=logs
            </code>{' '}
            or ship OTLP logs to{' '}
            <code className="rounded bg-pg-bg px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
              /v1/logs
            </code>
            .
          </span>
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <Link to="/console/infra?tab=k8s" className="text-cyan-300 hover:underline">
              K8s Pods →
            </Link>
            <Link to="/docs#apm-sdks" className="text-emerald-300 hover:underline">
              OTLP Log Docs →
            </Link>
          </div>
        </div>
      )}

      {activeTab === 'patterns' ? (
        /* Log Patterns View */
        <div className="rounded-xl border border-pg-border bg-pg-surface p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-pg-text">
                <Layers className="h-4 w-4 text-cyan-400" />
                <span>Clustered Log Patterns ({patterns.length})</span>
              </h2>
              <p className="text-[11px] text-pg-muted">
                Click any pattern template to jump to matching logs in Live Stream
              </p>
            </div>
          </div>

          {patternsLoading ? (
            <div className="py-10 text-center text-xs text-pg-subtle">
              Clustering log patterns...
            </div>
          ) : patterns.length === 0 ? (
            <div className="rounded-lg border border-pg-border bg-pg-bg p-8 text-center text-xs text-pg-subtle">
              No log patterns matched the current filters.
            </div>
          ) : (
            <div className="space-y-2.5">
              {patterns.map((pat, idx) => {
                const ratio = Math.max(4, Math.round(((pat.count || 0) / maxPatternCount) * 100));
                const templateText = pat.template || pat.pattern || pat.sampleMessage || '—';
                return (
                  <button
                    key={pat.id || `${templateText}-${idx}`}
                    type="button"
                    onClick={() => handleSelectPattern(pat)}
                    className="w-full rounded-lg border border-pg-border bg-pg-bg p-3 text-left transition hover:border-cyan-500/40 cursor-pointer space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge status={pat.severity || 'INFO'} />
                        {(pat.services ?? []).map((svc) => (
                          <span
                            key={svc}
                            className="rounded bg-pg-hover px-1.5 py-0.5 font-mono text-[10px] text-cyan-300"
                          >
                            {svc}
                          </span>
                        ))}
                      </div>
                      <span className="font-mono text-xs font-bold text-pg-text tabular-nums">
                        {pat.count} hits
                      </span>
                    </div>

                    <div className="font-mono text-xs text-pg-text break-words">
                      {templateText}
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-pg-elevated">
                      <div
                        className="h-full rounded-full bg-cyan-400 transition-all"
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Log Severity Histogram */}
          <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-pg-text">Log Volume by Severity</h2>
              <span className="font-mono text-xs text-pg-muted tabular-nums">
                {displayedLogs.length} shown ({totalLogs} matched)
              </span>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={histogramData}>
                  <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                  <XAxis dataKey="time" stroke={chartTheme.axis} fontSize={10} />
                  <YAxis stroke={chartTheme.axis} fontSize={10} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: chartTheme.tooltipBg,
                      borderColor: chartTheme.tooltipBorder,
                      color: chartTheme.text,
                      fontSize: '12px',
                      borderRadius: '8px',
                    }}
                  />
                  <Bar
                    dataKey="INFO"
                    stackId="a"
                    fill={chartTheme.series[0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="DEBUG"
                    stackId="a"
                    fill={chartTheme.series[4]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="WARN"
                    stackId="a"
                    fill={chartTheme.series[2]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="ERROR"
                    stackId="a"
                    fill={chartTheme.series[3]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Log Stream Rows */}
          <div className="rounded-xl border border-pg-border bg-pg-surface divide-y divide-pg-border">
            {loading && displayedLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-pg-subtle">
                Loading structured logs...
              </div>
            ) : displayedLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-pg-subtle">
                No logs match the current query.
              </div>
            ) : (
              displayedLogs.map((log) => {
                const expanded = !!expandedIds[log.id];
                const srcLower = String(log.source || 'system').toLowerCase();
                const sourceMeta =
                  srcLower === 'otlp'
                    ? { variant: 'otlp' as const, label: 'OTLP' }
                    : srcLower === 'container'
                      ? { variant: 'container' as const, label: 'CONTAINER' }
                      : srcLower === 'synthetic' || srcLower === 'system' || srcLower === 'simulator'
                        ? { variant: 'system' as const, label: 'SYSTEM' }
                        : { variant: 'neutral' as const, label: srcLower.toUpperCase() };
                const attrs = (log.attributes ?? {}) as Record<string, unknown>;
                const httpMethod = attrs.method ?? attrs['http.method'];
                const httpPath =
                  attrs.path ?? attrs['http.route'] ?? attrs['http.target'] ?? attrs.url;
                const httpStatus = attrs.status ?? attrs.statusCode ?? attrs['http.status_code'];
                const httpDuration = attrs.durationMs ?? attrs.latencyMs ?? attrs.duration_ms;
                const hasHttpSummary =
                  httpMethod !== undefined || httpPath !== undefined || httpStatus !== undefined;
                const httpStatusNum = Number(httpStatus);
                const httpStatusCls =
                  !Number.isNaN(httpStatusNum) && httpStatusNum >= 500
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    : !Number.isNaN(httpStatusNum) && httpStatusNum >= 400
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : !Number.isNaN(httpStatusNum) && httpStatusNum >= 200 && httpStatusNum < 300
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
                const stackTrace =
                  (typeof attrs['exception.stacktrace'] === 'string' &&
                    attrs['exception.stacktrace']) ||
                  (typeof attrs.stacktrace === 'string' && attrs.stacktrace) ||
                  (typeof attrs.stack === 'string' && attrs.stack) ||
                  null;

                return (
                  <div key={log.id} className="transition hover:bg-pg-hover">
                    <div
                      onClick={() => toggleExpand(log.id)}
                      className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-2.5 text-xs"
                    >
                      <span className="text-pg-subtle">
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="font-mono text-[11px] text-pg-subtle tabular-nums">
                        {fmtTime(log.timestamp)}
                      </span>
                      <Badge status={log.severity} />
                      <Badge variant={sourceMeta.variant} label={sourceMeta.label} />
                      <span className="rounded bg-pg-hover px-1.5 py-0.5 font-mono text-[11px] text-pg-text">
                        {log.service}
                      </span>
                      {hasHttpSummary && (
                        <span className="inline-flex shrink-0 items-center gap-1.5 rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px]">
                          {httpMethod !== undefined && (
                            <span className="font-semibold text-pg-text">
                              {String(httpMethod).toUpperCase()}
                            </span>
                          )}
                          {httpPath !== undefined && (
                            <span className="max-w-[180px] truncate text-cyan-300">
                              {String(httpPath)}
                            </span>
                          )}
                          {httpStatus !== undefined && httpStatus !== '' && (
                            <span className={`rounded border px-1 font-semibold ${httpStatusCls}`}>
                              {String(httpStatus)}
                            </span>
                          )}
                          {httpDuration !== undefined && httpDuration !== '' && (
                            <span className="text-pg-muted tabular-nums">
                              {String(httpDuration)}ms
                            </span>
                          )}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-mono text-pg-text">
                        {log.message}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {log.traceId && (
                          <Link
                            to={`/console/traces?traceId=${encodeURIComponent(log.traceId)}`}
                            onClick={(e) => e.stopPropagation()}
                            className="shrink-0 rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300 hover:bg-cyan-500/20"
                          >
                            trace:{log.traceId.slice(0, 12)}
                          </Link>
                        )}
                        {log.spanId && (
                          <span className="shrink-0 rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle">
                            span:{log.spanId.slice(0, 8)}
                          </span>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="border-t border-pg-border bg-pg-bg px-10 py-3 space-y-3">
                        {stackTrace && (
                          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                            <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                              Stacktrace
                            </div>
                            <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-rose-200">
                              {stackTrace}
                            </pre>
                          </div>
                        )}
                        <div>
                          <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-pg-subtle">
                            Structured Log Record &amp; Attributes
                          </div>
                          <pre className="overflow-x-auto font-mono text-[11px] text-pg-muted">
                            {JSON.stringify(
                              {
                                id: log.id,
                                timestamp: log.timestamp,
                                severity: log.severity,
                                service: log.service,
                                host: log.host,
                                source: log.source,
                                traceId: log.traceId,
                                spanId: log.spanId,
                                message: log.message,
                                attributes: attrs,
                              },
                              null,
                              2
                            )}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
};
