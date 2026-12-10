import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GitBranch, RefreshCw, Search } from 'lucide-react';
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
import type { MetricPoint, TraceSummary } from '../types';

const SERVICES = [
  '',
  'api-gateway',
  'auth-service',
  'checkout-service',
  'payments-service',
  'inventory-service',
  'redis-cache',
  'postgres-primary',
];

export const TracesPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTraceId = searchParams.get('traceId') || '';

  const [service, setService] = useState('');
  const [minDurationMs, setMinDurationMs] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);

  const [metrics, setMetrics] = useState<MetricPoint[]>([]);
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [selectedTrace, setSelectedTrace] = useState<TraceSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [m, t] = await Promise.all([
        api.getMetrics(service, 60),
        api.getTraces({
          service: service || undefined,
          minDurationMs: minDurationMs ? Number(minDurationMs) : undefined,
          errorsOnly,
          limit: 50,
        }),
      ]);
      setMetrics(m);
      setTraces(t);
    } finally {
      setLoading(false);
    }
  }, [service, minDurationMs, errorsOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (queryTraceId) {
      api
        .getTraceById(queryTraceId)
        .then(setSelectedTrace)
        .catch(() => {
          const found = traces.find((tr) => tr.traceId === queryTraceId);
          if (found) setSelectedTrace(found);
        });
    } else if (!selectedTrace && traces.length > 0) {
      api
        .getTraceById(traces[0].traceId)
        .then(setSelectedTrace)
        .catch(() => setSelectedTrace(traces[0]));
    }
  }, [queryTraceId, traces, selectedTrace]);

  const handleSelectTrace = async (trace: TraceSummary) => {
    setSearchParams({ traceId: trace.traceId });
    try {
      const full = await api.getTraceById(trace.traceId);
      setSelectedTrace(full);
    } catch {
      setSelectedTrace(trace);
    }
  };

  const chartData = metrics.map((m) => ({
    ...m,
    time: new Date(m.timestamp).toLocaleTimeString([], {
      hour12: false,
      minute: '2-digit',
      second: '2-digit',
    }),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <GitBranch className="h-5 w-5 text-cyan-400" />
            <span>APM &amp; Distributed Traces</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            OpenTelemetry OTLP trace ingestion (<code className="text-cyan-300">POST /v1/traces</code>), RED latency curves, and span waterfall
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0f1117] p-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-400">Service:</span>
          <select
            value={service}
            onChange={(e) => setService(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-200 outline-none focus:border-cyan-500/50"
          >
            <option value="">All Services</option>
            {SERVICES.filter(Boolean).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5 text-zinc-500" />
          <input
            type="number"
            min={0}
            value={minDurationMs}
            onChange={(e) => setMinDurationMs(e.target.value)}
            placeholder="Min duration (ms)"
            className="w-36 rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-cyan-500/50"
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#09090b] px-3 py-1.5 text-xs text-zinc-200">
          <input
            type="checkbox"
            checked={errorsOnly}
            onChange={(e) => setErrorsOnly(e.target.checked)}
            className="accent-rose-500"
          />
          <span>Errors Only</span>
        </label>
      </div>

      {/* Service RED Latency Chart */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Service RED Latency {service ? `— ${service}` : '(All Services)'}
            </h2>
            <p className="text-[11px] text-zinc-400">P50 / P95 / P99 latency distribution (ms)</p>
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
              <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
              <XAxis dataKey="time" stroke="#71717a" fontSize={10} />
              <YAxis stroke="#71717a" fontSize={10} unit="ms" />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#09090b',
                  borderColor: 'rgba(255,255,255,0.12)',
                  fontSize: '12px',
                  borderRadius: '8px',
                }}
              />
              <Line type="monotone" dataKey="p50Ms" name="P50" stroke="#10b981" dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="p95Ms" name="P95" stroke="#22d3ee" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="p99Ms" name="P99" stroke="#f43f5e" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Interactive Waterfall */}
      {selectedTrace && <TraceWaterfall trace={selectedTrace} />}

      {/* Trace List Table */}
      <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0f1117]">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead>
            <tr className="border-b border-white/[0.08] bg-[#09090b] text-zinc-400">
              <th className="px-4 py-3 font-semibold">Trace ID</th>
              <th className="px-4 py-3 font-semibold">Root Service &amp; Operation</th>
              <th className="px-4 py-3 font-semibold">Source</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Spans</th>
              <th className="px-4 py-3 font-semibold text-right">Duration</th>
              <th className="px-4 py-3 font-semibold text-right">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {loading && traces.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                  Loading traces...
                </td>
              </tr>
            ) : traces.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                  No traces match the current filter.
                </td>
              </tr>
            ) : (
              traces.map((tr) => {
                const isSelected = selectedTrace?.traceId === tr.traceId;
                const isErr = tr.status === 'error' || tr.hasError;
                return (
                  <tr
                    key={tr.traceId}
                    onClick={() => handleSelectTrace(tr)}
                    className={`cursor-pointer transition ${
                      isSelected ? 'bg-cyan-500/10' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-mono text-cyan-300">{tr.traceId}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono font-semibold text-white">{tr.rootService}</span>
                      <span className="mx-1.5 text-zinc-600">·</span>
                      <span className="font-mono text-zinc-300">{tr.rootOperation}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        status={(tr.source || 'SIM').toLowerCase() === 'otlp' ? 'otlp' : 'sim'}
                        label={tr.source || 'SIM'}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge status={isErr ? 'error' : 'healthy'} label={isErr ? 'ERROR' : 'OK'} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-zinc-300 tabular-nums">
                      {tr.spanCount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-zinc-100 tabular-nums">
                      {tr.durationMs.toFixed(1)} ms
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-zinc-500">
                      {new Date(tr.timestamp).toLocaleTimeString()}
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
