import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GitBranch, RefreshCw, Search, X } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { TraceWaterfall } from '../components/TraceWaterfall';
import { usePulseGrid } from '../context/PulseGridContext';
import { useChartTheme } from '../theme/useChartTheme';
import type { MetricSeriesPoint, ServiceStats, TraceRecord, TraceSummary } from '../types';
import { fmt, fmtTime } from '../utils/format';

export const TracesPage: React.FC = () => {
  const { overview } = usePulseGrid();
  const chartTheme = useChartTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTraceId = searchParams.get('traceId') || '';
  const queryService = searchParams.get('service') || '';
  const queryPod = searchParams.get('pod') || '';
  const queryNamespace = searchParams.get('namespace') || '';

  const [service, setService] = useState(queryService);
  const [pod, setPod] = useState(queryPod);
  const [namespace, setNamespace] = useState(queryNamespace);
  const [minDurationMs, setMinDurationMs] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);

  const [series, setSeries] = useState<MetricSeriesPoint[]>([]);
  const [metricServices, setMetricServices] = useState<ServiceStats[]>([]);
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [selectedTrace, setSelectedTrace] = useState<TraceRecord | TraceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setService(queryService);
    setPod(queryPod);
    setNamespace(queryNamespace);
  }, [queryService, queryPod, queryNamespace]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, tList] = await Promise.all([
        api.getMetrics(service, 60),
        api.getTraces({
          service: service || undefined,
          pod: pod || undefined,
          namespace: namespace || undefined,
          minDurationMs: minDurationMs ? Number(minDurationMs) : undefined,
          errorsOnly,
          limit: 50,
        }),
      ]);
      setSeries(mRes.series ?? []);
      setMetricServices(mRes.services ?? []);
      setTraces(tList);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load traces');
    } finally {
      setLoading(false);
    }
  }, [service, pod, namespace, minDurationMs, errorsOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (queryTraceId) {
      api
        .getTraceById(queryTraceId)
        .then((res) => setSelectedTrace(res.trace))
        .catch(() => {
          const found = traces.find((tr) => tr.traceId === queryTraceId);
          if (found) setSelectedTrace(found);
        });
    } else if (!selectedTrace && traces.length > 0) {
      api
        .getTraceById(traces[0].traceId)
        .then((res) => setSelectedTrace(res.trace))
        .catch(() => setSelectedTrace(traces[0]));
    }
  }, [queryTraceId, traces, selectedTrace]);

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next);
  };

  const handleSelectTrace = async (trace: TraceSummary) => {
    const next = new URLSearchParams(searchParams);
    next.set('traceId', trace.traceId);
    setSearchParams(next);
    try {
      const res = await api.getTraceById(trace.traceId);
      setSelectedTrace(res.trace);
    } catch {
      setSelectedTrace(trace);
    }
  };

  const serviceOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of metricServices) set.add(s.name);
    for (const s of overview?.services ?? []) set.add(s.name);
    for (const t of traces) {
      set.add(t.rootService);
      for (const s of t.services ?? []) set.add(s);
    }
    return Array.from(set).sort();
  }, [metricServices, overview?.services, traces]);

  const chartData = useMemo(
    () =>
      series.map((m) => ({
        ...m,
        label: m.time || fmtTime(m.ts),
      })),
    [series]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <GitBranch className="h-5 w-5 text-cyan-400" />
            <span>APM &amp; Distributed Traces</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            OpenTelemetry OTLP trace ingestion (<code className="text-cyan-300">POST /v1/traces</code>), RED latency curves, and span waterfall
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:border-pg-text/25 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-pg-border bg-pg-surface p-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-pg-muted">Service:</span>
          <select
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              updateParam('service', e.target.value);
            }}
            className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none focus:border-cyan-500/50"
          >
            <option value="">All Services</option>
            {serviceOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <input
          type="text"
          value={pod}
          onChange={(e) => {
            setPod(e.target.value);
            updateParam('pod', e.target.value);
          }}
          placeholder="Pod filter..."
          aria-label="Filter traces by pod"
          className="w-40 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
        />

        <input
          type="text"
          value={namespace}
          onChange={(e) => {
            setNamespace(e.target.value);
            updateParam('namespace', e.target.value);
          }}
          placeholder="Namespace..."
          aria-label="Filter traces by namespace"
          className="w-32 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
        />

        <div className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5 text-pg-subtle" />
          <input
            type="number"
            min={0}
            value={minDurationMs}
            onChange={(e) => setMinDurationMs(e.target.value)}
            placeholder="Min duration (ms)"
            className="w-36 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-1.5 text-xs text-pg-text">
          <input
            type="checkbox"
            checked={errorsOnly}
            onChange={(e) => setErrorsOnly(e.target.checked)}
            className="accent-rose-500"
          />
          <span>Errors Only</span>
        </label>

        {(pod || namespace || service) && (
          <button
            type="button"
            onClick={() => {
              setPod('');
              setNamespace('');
              setService('');
              setSearchParams({});
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-3 w-3" />
            <span>Reset Filters</span>
          </button>
        )}
      </div>

      {/* Service RED Latency Chart */}
      <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-pg-text">
              Service RED Latency {service ? `— ${service}` : '(All Services)'}
            </h2>
            <p className="text-[11px] text-pg-muted">P50 / P95 / P99 latency distribution (ms)</p>
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px]">
            <span className="text-emerald-400">● P50</span>
            <span className="text-cyan-400">● P95</span>
            <span className="text-rose-400">● P99</span>
          </div>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
              <XAxis dataKey="label" stroke={chartTheme.axis} fontSize={10} />
              <YAxis stroke={chartTheme.axis} fontSize={10} unit="ms" />
              <Tooltip
                contentStyle={{
                  backgroundColor: chartTheme.tooltipBg,
                  borderColor: chartTheme.tooltipBorder,
                  color: chartTheme.text,
                  fontSize: '12px',
                  borderRadius: '8px',
                }}
              />
              <Line
                type="monotone"
                dataKey="p50"
                name="P50 (ms)"
                stroke={chartTheme.series[0]}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p95"
                name="P95 (ms)"
                stroke={chartTheme.series[1]}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p99"
                name="P99 (ms)"
                stroke={chartTheme.series[3]}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Interactive Waterfall */}
      {selectedTrace && <TraceWaterfall trace={selectedTrace} />}

      {/* Trace List Table */}
      <div className="overflow-x-auto rounded-xl border border-pg-border bg-pg-surface">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead>
            <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
              <th className="px-4 py-3 font-semibold">Trace ID</th>
              <th className="px-4 py-3 font-semibold">Root Service &amp; Operation</th>
              <th className="px-4 py-3 font-semibold">Source</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Spans</th>
              <th className="px-4 py-3 font-semibold text-right">Duration</th>
              <th className="px-4 py-3 font-semibold text-right">Start Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pg-border">
            {loading && traces.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pg-subtle">
                  Loading traces...
                </td>
              </tr>
            ) : traces.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pg-subtle">
                  No traces match the current filter.
                </td>
              </tr>
            ) : (
              traces.map((tr) => {
                const isSelected = selectedTrace?.traceId === tr.traceId;
                const isErr = tr.hasError;
                return (
                  <tr
                    key={tr.traceId}
                    onClick={() => handleSelectTrace(tr)}
                    className={`cursor-pointer transition ${
                      isSelected ? 'bg-cyan-500/10' : 'hover:bg-pg-hover'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-mono text-cyan-300">{tr.traceId}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-semibold text-pg-text">{tr.rootService}</span>
                      <span className="mx-1.5 text-pg-subtle">·</span>
                      <span className="font-mono text-pg-muted">{tr.rootOperation}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        status={(tr.source || 'simulator').toLowerCase() === 'otlp' ? 'otlp' : 'sim'}
                        label={tr.source || 'simulator'}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge status={isErr ? 'error' : 'healthy'} label={isErr ? 'ERROR' : 'OK'} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-pg-muted tabular-nums">
                      {tr.spanCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-pg-text tabular-nums">
                      {fmt(tr.durationMs, 1)} ms
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-pg-subtle">
                      {fmtTime(tr.startTimeMs)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
