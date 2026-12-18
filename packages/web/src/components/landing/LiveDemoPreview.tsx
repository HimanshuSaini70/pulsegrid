import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';

/** Mirrors the sanitized response of GET /api/public/showcase. */
interface ShowcasePoint {
  ts: number;
  p50: number;
  p95: number;
  p99: number;
  rps: number;
  errorRate: number;
}

interface ShowcaseData {
  servicesCount: number;
  activePods: number;
  avgP95Ms: number;
  errorRatePct: number;
  availabilityPct: number;
  openIncidents: number;
  series: ShowcasePoint[];
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 140;
const CHART_PAD_Y = 10;

function buildSampleData(): ShowcaseData {
  const now = Date.now();
  const p95Shape = [92, 95, 90, 98, 101, 96, 94, 99, 104, 97, 93, 95, 142, 168, 131, 104, 98, 95, 97, 93, 96, 99, 94, 92];
  const series = p95Shape.map((p95, idx) => ({
    ts: now - (p95Shape.length - 1 - idx) * 60_000,
    p50: Math.round(p95 * 0.38),
    p95,
    p99: Math.round(p95 * 1.6),
    rps: 410 + ((idx * 37) % 60),
    errorRate: p95 > 120 ? 1.4 : 0.3,
  }));
  return {
    servicesCount: 8,
    activePods: 24,
    avgP95Ms: 97,
    errorRatePct: 0.42,
    availabilityPct: 99.58,
    openIncidents: 0,
    series,
  };
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseShowcase(raw: unknown): ShowcaseData | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const servicesCount = asFiniteNumber(data.servicesCount);
  const avgP95Ms = asFiniteNumber(data.avgP95Ms);
  const errorRatePct = asFiniteNumber(data.errorRatePct);
  const availabilityPct = asFiniteNumber(data.availabilityPct);
  if (servicesCount === null || avgP95Ms === null || errorRatePct === null || availabilityPct === null) {
    return null;
  }
  const series = Array.isArray(data.series)
    ? (data.series as unknown[])
        .map((pt) => {
          if (!pt || typeof pt !== 'object') return null;
          const p = pt as Record<string, unknown>;
          const ts = asFiniteNumber(p.ts);
          const p95 = asFiniteNumber(p.p95);
          if (ts === null || p95 === null) return null;
          return {
            ts,
            p95,
            p50: asFiniteNumber(p.p50) ?? 0,
            p99: asFiniteNumber(p.p99) ?? 0,
            rps: asFiniteNumber(p.rps) ?? 0,
            errorRate: asFiniteNumber(p.errorRate) ?? 0,
          };
        })
        .filter((pt): pt is ShowcasePoint => pt !== null)
    : [];
  return {
    servicesCount,
    activePods: asFiniteNumber(data.activePods) ?? 0,
    avgP95Ms,
    errorRatePct,
    availabilityPct: Math.min(100, Math.max(0, availabilityPct)),
    openIncidents: asFiniteNumber(data.openIncidents) ?? 0,
    series,
  };
}

function buildPaths(values: number[]): { line: string; area: string } {
  if (values.length < 2) return { line: '', area: '' };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 1);
  const stepX = CHART_WIDTH / (values.length - 1);
  const usable = CHART_HEIGHT - CHART_PAD_Y * 2;
  const line = values
    .map((val, idx) => {
      const x = idx * stepX;
      const y = CHART_HEIGHT - CHART_PAD_Y - ((val - min) / range) * usable;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return { line, area: `${line} L${CHART_WIDTH},${CHART_HEIGHT} L0,${CHART_HEIGHT} Z` };
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface LiveDemoPreviewProps {
  onOpenDemo: () => void;
  demoLoading: boolean;
}

export const LiveDemoPreview: React.FC<LiveDemoPreviewProps> = ({ onOpenDemo, demoLoading }) => {
  const [data, setData] = useState<ShowcaseData>(buildSampleData);
  const [isLive, setIsLive] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/public/showcase', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((raw: unknown) => {
        const parsed = parseShowcase(raw);
        if (!parsed) return;
        setData((prev) => ({
          ...parsed,
          series: parsed.series.length >= 2 ? parsed.series : prev.series,
        }));
        setIsLive(true);
      })
      .catch(() => {
        // Keep the clearly labelled sample data when the demo backend is unreachable.
      });
    return () => controller.abort();
  }, []);

  const { line, area } = useMemo(() => buildPaths(data.series.map((pt) => pt.p95)), [data.series]);
  const firstTs = data.series[0]?.ts;
  const lastTs = data.series[data.series.length - 1]?.ts;
  const latestRps = data.series[data.series.length - 1]?.rps ?? 0;

  const kpis = [
    { label: 'Services', value: data.servicesCount.toLocaleString() },
    { label: 'Request success', value: `${data.availabilityPct.toFixed(2)}%` },
    { label: 'p95 latency', value: `${Math.round(data.avgP95Ms)} ms` },
    { label: 'Open incidents', value: data.openIncidents.toLocaleString() },
  ];

  return (
    <figure
      aria-label={isLive ? 'Live demo environment' : 'Sample data preview'}
      className="overflow-hidden rounded-xl border border-pg-border bg-pg-surface shadow-sm"
    >
      <div className="flex items-center justify-between gap-3 border-b border-pg-border px-5 py-3">
        <span className="text-xs font-medium text-pg-text">
          {isLive ? 'Live demo environment' : 'Sample data'}
        </span>
        <span className="text-xs text-pg-subtle">
          {isLive ? 'Updated on page load' : 'Demo backend unavailable'}
        </span>
      </div>

      <dl className="grid grid-cols-2 border-b border-pg-border sm:grid-cols-4">
        {kpis.map((kpi, idx) => (
          <div
            key={kpi.label}
            className={`px-5 py-4 ${idx % 2 === 1 ? 'border-l border-pg-border' : ''} ${
              idx >= 2 ? 'border-t border-pg-border sm:border-t-0' : ''
            } ${idx === 2 ? 'sm:border-l' : ''}`}
          >
            <dt className="text-xs text-pg-subtle">{kpi.label}</dt>
            <dd className="mt-1 font-mono text-xl font-semibold text-pg-text tabular-nums">
              {kpi.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="px-5 pb-4 pt-5">
        <div className="mb-3 flex items-baseline justify-between text-xs">
          <span className="font-medium text-pg-text">p95 latency (ms)</span>
          <span className="font-mono text-pg-subtle tabular-nums">
            {Math.round(latestRps).toLocaleString()} req/s
          </span>
        </div>
        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          preserveAspectRatio="none"
          className="h-36 w-full"
          role="img"
          aria-label="p95 latency over the recent window"
        >
          <defs>
            <linearGradient id="pg-preview-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--pg-accent)" stopOpacity="0.16" />
              <stop offset="100%" stopColor="var(--pg-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {area && <path d={area} fill="url(#pg-preview-fill)" />}
          {line && (
            <path
              d={line}
              fill="none"
              stroke="var(--pg-accent)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
        {firstTs !== undefined && lastTs !== undefined && (
          <div className="mt-1.5 flex justify-between font-mono text-[11px] text-pg-subtle tabular-nums">
            <span>{formatClock(firstTs)}</span>
            <span>{formatClock(lastTs)}</span>
          </div>
        )}
      </div>

      <figcaption className="flex flex-col gap-2 border-t border-pg-border px-5 py-3 text-xs text-pg-muted sm:flex-row sm:items-center sm:justify-between">
        <span>In the console, drag across a spike to see the traces, logs and deploys behind it.</span>
        <button
          type="button"
          disabled={demoLoading}
          onClick={onOpenDemo}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--pg-accent)] hover:underline disabled:opacity-60"
        >
          Open the demo
          <ArrowRight className="h-3 w-3" />
        </button>
      </figcaption>
    </figure>
  );
};

export default LiveDemoPreview;
