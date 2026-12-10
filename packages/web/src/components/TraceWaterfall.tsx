import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, FileText, Layers } from 'lucide-react';
import type { SpanRecord, TraceRecord, TraceSummary } from '../types';
import { fmt } from '../utils/format';
import { Badge } from './Badge';

interface TraceWaterfallProps {
  trace: TraceRecord | TraceSummary;
}

const SERVICE_COLORS: Record<string, string> = {
  'api-gateway': 'bg-cyan-500/80 border-cyan-400',
  'auth-service': 'bg-indigo-500/80 border-indigo-400',
  'checkout-service': 'bg-emerald-500/80 border-emerald-400',
  'payments-service': 'bg-violet-500/80 border-violet-400',
  'inventory-service': 'bg-sky-500/80 border-sky-400',
  'shoplite-api': 'bg-cyan-500/80 border-cyan-400',
  'shoplite-orders': 'bg-emerald-500/80 border-emerald-400',
  'redis-cache': 'bg-amber-500/80 border-amber-400',
  'postgres-primary': 'bg-teal-500/80 border-teal-400',
  postgresql: 'bg-teal-500/80 border-teal-400',
};

function getDepthMap(spans: SpanRecord[]): Map<string, number> {
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  const depthMap = new Map<string, number>();

  const computeDepth = (span: SpanRecord, visited = new Set<string>()): number => {
    if (depthMap.has(span.spanId)) return depthMap.get(span.spanId)!;
    if (!span.parentSpanId || !byId.has(span.parentSpanId) || visited.has(span.spanId)) {
      depthMap.set(span.spanId, 0);
      return 0;
    }
    visited.add(span.spanId);
    const parentDepth = computeDepth(byId.get(span.parentSpanId)!, visited);
    const d = parentDepth + 1;
    depthMap.set(span.spanId, d);
    return d;
  };

  for (const s of spans) computeDepth(s);
  return depthMap;
}

export const TraceWaterfall: React.FC<TraceWaterfallProps> = ({ trace }) => {
  const navigate = useNavigate();
  const spans = useMemo<SpanRecord[]>(() => {
    const raw = 'spans' in trace && Array.isArray(trace.spans) ? trace.spans : [];
    return [...raw].sort((a, b) => (a.startOffsetMs ?? 0) - (b.startOffsetMs ?? 0));
  }, [trace]);

  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(
    spans[0]?.spanId ?? null
  );

  const depthMap = useMemo(() => getDepthMap(spans), [spans]);

  const totalDuration = useMemo(() => {
    if (trace.durationMs > 0) {
      const maxSpanEnd =
        spans.length > 0
          ? Math.max(...spans.map((s) => (s.startOffsetMs ?? 0) + (s.durationMs ?? 0)))
          : 0;
      return Math.max(trace.durationMs, maxSpanEnd, 1);
    }
    if (spans.length === 0) return 1;
    const maxEnd = Math.max(...spans.map((s) => (s.startOffsetMs ?? 0) + (s.durationMs ?? 0)));
    return Math.max(1, maxEnd);
  }, [spans, trace.durationMs]);

  const selectedSpan =
    spans.find((s) => s.spanId === selectedSpanId) ?? spans[0] ?? null;

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
      {/* Trace Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Layers className="h-4 w-4 text-cyan-400" />
          <span className="font-mono text-sm font-semibold text-white">
            {trace.rootService} · {trace.rootOperation}
          </span>
          <Badge status={trace.hasError ? 'error' : 'healthy'} label={trace.hasError ? 'ERROR' : 'OK'} />
          {trace.source && (
            <Badge
              status={trace.source.toLowerCase() === 'otlp' ? 'otlp' : 'sim'}
              label={trace.source}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400 tabular-nums">
            <Clock className="h-3.5 w-3.5 text-zinc-500" />
            <span>{fmt(trace.durationMs, 1)} ms</span>
            <span className="text-zinc-600">|</span>
            <span>{spans.length || trace.spanCount} spans</span>
            <span className="text-zinc-600">|</span>
            <span className="text-zinc-300">{trace.traceId}</span>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/console/logs?traceId=${encodeURIComponent(trace.traceId)}`)}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>View Correlated Logs</span>
          </button>
        </div>
      </div>

      {/* Waterfall Grid + Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8 overflow-x-auto">
          {/* Timeline Ruler */}
          <div className="mb-2 grid grid-cols-12 items-center border-b border-white/[0.06] pb-1.5 text-[10px] font-mono text-zinc-500">
            <div className="col-span-5">SPAN / SERVICE</div>
            <div className="col-span-7 flex justify-between px-1 tabular-nums">
              <span>0ms</span>
              <span>{fmt(totalDuration * 0.25, 0)}ms</span>
              <span>{fmt(totalDuration * 0.5, 0)}ms</span>
              <span>{fmt(totalDuration * 0.75, 0)}ms</span>
              <span>{fmt(totalDuration, 0)}ms</span>
            </div>
          </div>

          {spans.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              No span details available for this trace.
            </div>
          ) : (
            <div className="space-y-1">
              {spans.map((span) => {
                const depth = depthMap.get(span.spanId) ?? 0;
                const relStart = Math.max(0, span.startOffsetMs ?? 0);
                const dur = Math.max(0, span.durationMs ?? 0);
                const leftPct = Math.min(97, (relStart / totalDuration) * 100);
                const widthPct = Math.max(1.5, Math.min(100 - leftPct, (dur / totalDuration) * 100));
                const isError = span.status === 'error';
                const isSelected = selectedSpan?.spanId === span.spanId;
                const barColor = isError
                  ? 'bg-rose-500/85 border-rose-400'
                  : SERVICE_COLORS[span.service] ?? 'bg-emerald-500/80 border-emerald-400';

                return (
                  <button
                    key={span.spanId}
                    type="button"
                    onClick={() => setSelectedSpanId(span.spanId)}
                    className={`grid w-full grid-cols-12 items-center rounded px-2 py-1.5 text-left transition ${
                      isSelected
                        ? 'bg-white/[0.07] ring-1 ring-cyan-500/40'
                        : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="col-span-5 flex items-center gap-1.5 overflow-hidden pr-2">
                      <span
                        className="inline-block shrink-0"
                        style={{ width: `${Math.min(depth * 12, 48)}px` }}
                      />
                      {isError ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
                      )}
                      <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {span.service}
                      </span>
                      <span className="truncate font-mono text-xs text-zinc-200">
                        {span.operation}
                      </span>
                    </div>

                    <div className="col-span-7 relative h-6 rounded bg-[#09090b] px-1">
                      <div
                        className={`absolute top-1.5 h-3 rounded-sm border ${barColor}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      />
                      <span
                        className="absolute top-1 font-mono text-[10px] text-zinc-300 tabular-nums"
                        style={{
                          left:
                            leftPct + widthPct > 78
                              ? `${Math.max(2, leftPct - 18)}%`
                              : `${Math.min(86, leftPct + widthPct + 1)}%`,
                        }}
                      >
                        {fmt(dur, 1)}ms
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Span Tags Inspector */}
        <div className="lg:col-span-4 rounded-lg border border-white/[0.08] bg-[#09090b] p-3.5">
          <div className="mb-2.5 flex items-center justify-between border-b border-white/[0.07] pb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Span Inspector
            </span>
            {selectedSpan && (
              <Badge
                status={selectedSpan.status === 'error' ? 'error' : 'healthy'}
                label={selectedSpan.status}
              />
            )}
          </div>

          {selectedSpan ? (
            <div className="space-y-3 text-xs">
              <div>
                <div className="text-[11px] text-zinc-500">Operation</div>
                <div className="font-mono font-medium text-zinc-100">{selectedSpan.operation}</div>
              </div>

              {selectedSpan.errorMessage && (
                <div className="rounded border border-rose-500/35 bg-rose-500/10 p-2 font-mono text-[11px] text-rose-300">
                  {selectedSpan.errorMessage}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                <div className="rounded bg-[#0f1117] p-2 border border-white/[0.06]">
                  <div className="text-[10px] text-zinc-500">Duration</div>
                  <div className="text-zinc-100">{fmt(selectedSpan.durationMs, 2)} ms</div>
                </div>
                <div className="rounded bg-[#0f1117] p-2 border border-white/[0.06]">
                  <div className="text-[10px] text-zinc-500">Offset</div>
                  <div className="text-zinc-100">+{fmt(selectedSpan.startOffsetMs, 2)} ms</div>
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] text-zinc-500">Span IDs</div>
                <div className="space-y-1 rounded border border-white/[0.06] bg-[#0f1117] p-2 font-mono text-[11px] text-zinc-300">
                  <div className="truncate">spanId: {selectedSpan.spanId}</div>
                  <div className="truncate text-zinc-400">kind: {selectedSpan.kind}</div>
                  {selectedSpan.parentSpanId && (
                    <div className="truncate text-zinc-400">
                      parent: {selectedSpan.parentSpanId}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] text-zinc-500">Tags &amp; Attributes</div>
                <div className="max-h-48 overflow-auto rounded border border-white/[0.06] bg-[#0f1117] p-2 font-mono text-[11px]">
                  {selectedSpan.tags && Object.keys(selectedSpan.tags).length > 0 ? (
                    <dl className="space-y-1">
                      {Object.entries(selectedSpan.tags).map(([k, v]) => (
                        <div
                          key={k}
                          className="flex justify-between gap-2 border-b border-white/[0.04] pb-1 last:border-0"
                        >
                          <dt className="text-zinc-400">{k}</dt>
                          <dd className="truncate text-right text-cyan-300">{String(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <span className="text-zinc-500">No span tags recorded.</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-zinc-500">
              Click a span bar to inspect attributes.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
