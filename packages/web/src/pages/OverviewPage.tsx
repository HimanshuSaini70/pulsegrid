import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { PageHeader, pageButtonPrimary, pageButtonSecondary } from '../components/PageHeader';
import { ServiceDrawer } from '../components/ServiceDrawer';
import {
  InteractiveTimeChart,
  formatDurationShort,
  formatTimeHms,
  type BrushSelectionRange,
  type InteractiveTimeSeries,
} from '../components/charts/InteractiveTimeChart';
import { SpikeInspectorDrawer } from '../components/charts/SpikeInspectorDrawer';
import { usePulseGrid } from '../context/PulseGridContext';
import { useChartTheme } from '../theme/useChartTheme';
import { fmt } from '../utils/format';

function statusDotClass(status?: string): string {
  switch (status) {
    case 'critical':
      return 'bg-rose-500';
    case 'degraded':
      return 'bg-amber-500';
    default:
      return 'bg-emerald-500';
  }
}

function statusPillClass(status?: string): string {
  switch (status) {
    case 'critical':
      return 'border-rose-500/35 bg-rose-500/10 text-rose-400';
    case 'degraded':
      return 'border-amber-500/35 bg-amber-500/10 text-amber-400';
    default:
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';
  }
}

export const OverviewPage: React.FC = () => {
  const { overview, loading, error, sseConnected, refreshOverview } = usePulseGrid();
  const chartTheme = useChartTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [selectedService, setSelectedService] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<BrushSelectionRange | null>(null);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshOverview();
    } finally {
      setRefreshing(false);
    }
  };

  const kpis = overview?.kpis;
  const services = overview?.services ?? [];
  const alerts = overview?.activeAlerts ?? [];
  const rawSeries = overview?.latencySeries ?? [];

  const healthyServicesCount = useMemo(
    () => services.filter((s) => s.status === 'healthy').length,
    [services]
  );

  // Derive clean time window label from live telemetry points
  const windowLabel = useMemo(() => {
    const validTs = rawSeries
      .map((p) => p.ts)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > 0);
    if (validTs.length < 2) return 'Live window';
    const minTs = Math.min(...validTs);
    const maxTs = Math.max(...validTs);
    return `${formatTimeHms(minTs)} – ${formatTimeHms(maxTs)} (${formatDurationShort(maxTs - minTs)})`;
  }, [rawSeries]);

  // Chart 1: Latency Percentiles (p50, p95, p99)
  const latencyChartSeries = useMemo<InteractiveTimeSeries[]>(() => {
    const pts = rawSeries.filter((p) => typeof p.ts === 'number' && Number.isFinite(p.ts));
    return [
      {
        id: 'p50',
        label: 'p50',
        color: chartTheme.series[0],
        points: pts.map((p) => ({ ts: p.ts, value: p.p50 ?? 0 })),
      },
      {
        id: 'p95',
        label: 'p95',
        color: chartTheme.series[4],
        fill: true,
        points: pts.map((p) => ({ ts: p.ts, value: p.p95 ?? 0 })),
      },
      {
        id: 'p99',
        label: 'p99',
        color: chartTheme.series[2],
        dashed: true,
        points: pts.map((p) => ({ ts: p.ts, value: p.p99 ?? 0 })),
      },
    ];
  }, [rawSeries, chartTheme.series]);

  // Chart 2: Request Rate & Error Rate
  const trafficChartSeries = useMemo<InteractiveTimeSeries[]>(() => {
    const pts = rawSeries.filter((p) => typeof p.ts === 'number' && Number.isFinite(p.ts));
    return [
      {
        id: 'rps',
        label: 'RPS (req/s)',
        color: chartTheme.series[1],
        fill: true,
        points: pts.map((p) => ({ ts: p.ts, value: p.rps ?? 0 })),
      },
      {
        id: 'errorRate',
        label: 'Error Rate (%)',
        color: chartTheme.series[3],
        points: pts.map((p) => ({ ts: p.ts, value: p.errorRate ?? 0 })),
      },
    ];
  }, [rawSeries, chartTheme.series]);

  const selectedServiceStats = useMemo(() => {
    if (!selectedService) return null;
    return services.find((s) => s.name === selectedService) ?? null;
  }, [selectedService, services]);

  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-pg-surface" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-pg-border bg-pg-surface"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-72 animate-pulse rounded-xl border border-pg-border bg-pg-surface" />
          <div className="h-72 animate-pulse rounded-xl border border-pg-border bg-pg-surface" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="A live summary of your services' traffic, latency, errors and active alerts."
        badge={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-pg-border bg-pg-surface px-2.5 py-0.5 text-[11px] font-medium text-pg-muted">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  sseConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span>{sseConnected ? 'Live' : 'Reconnecting'}</span>
            </span>
            <span className="font-mono text-xs text-pg-subtle tabular-nums">{windowLabel}</span>
          </>
        }
        actions={
          <>
            {error && (
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-400">
                {error}
              </span>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className={`${pageButtonSecondary} cursor-pointer`}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      {/* 4 Crisp KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
          <div className="text-xs font-medium text-pg-muted">Active Services</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
            {services.length}
          </div>
          <div className="mt-1 font-mono text-[11px] text-pg-subtle tabular-nums">
            {healthyServicesCount} healthy · {services.length - healthyServicesCount} degraded
          </div>
        </div>

        <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
          <div className="text-xs font-medium text-pg-muted">Throughput</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
              {kpis ? fmt(kpis.rps, 2) : '—'}
            </span>
            <span className="font-mono text-xs text-pg-subtle">req/s</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-pg-subtle tabular-nums">
            {kpis ? `${kpis.healthyPods ?? 0}/${kpis.totalPods ?? 0} pods ready` : 'Global ingress'}
          </div>
        </div>

        <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
          <div className="text-xs font-medium text-pg-muted">p95 Latency</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
              {kpis ? fmt(kpis.p95LatencyMs, 0) : '—'}
            </span>
            <span className="font-mono text-xs text-pg-subtle">ms</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-pg-subtle tabular-nums">
            {kpis ? `p99 ${fmt(kpis.p99LatencyMs, 0)} ms` : 'End-to-end'}
          </div>
        </div>

        <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
          <div className="text-xs font-medium text-pg-muted">Error Rate</div>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span
              className={`font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                (kpis?.errorRate ?? 0) >= 1 ? 'text-rose-400' : 'text-pg-text'
              }`}
            >
              {kpis ? `${fmt(kpis.errorRate, 2)}%` : '—'}
            </span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-pg-subtle tabular-nums">
            {alerts.length === 0 ? '0 firing alerts' : `${alerts.length} firing alerts`}
          </div>
        </div>
      </div>

      {/* 2 Side-by-Side Interactive Brushable Charts */}
      <div className="space-y-2">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <InteractiveTimeChart
            title="Latency Percentiles"
            subtitle="p50, p95, and p99 response time"
            height={230}
            unit="ms"
            series={latencyChartSeries}
            selectedRange={selectedRange}
            onSelectRange={setSelectedRange}
          />
          <InteractiveTimeChart
            title="Request Rate & Error Rate"
            subtitle="Throughput (req/s) and 5xx error percentage"
            height={230}
            series={trafficChartSeries}
            selectedRange={selectedRange}
            onSelectRange={setSelectedRange}
          />
        </div>
        <p className="text-[11px] text-pg-subtle">
          Click &amp; drag on any chart to inspect traces, logs, and deploys at that exact timestamp.
        </p>
      </div>

      {/* Services Table + Compact Active Alerts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Services Table */}
        <section className="lg:col-span-8 rounded-xl border border-pg-border bg-pg-surface">
          <div className="flex items-center justify-between border-b border-pg-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-pg-text">Services</h2>
              <p className="text-[11px] text-pg-muted">
                Click any service to inspect correlated traces, logs, and pods
              </p>
            </div>
            <Link
              to="/console/traces"
              className="inline-flex items-center gap-1 text-xs font-medium text-pg-muted transition hover:text-pg-text"
            >
              <span>Traces</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {services.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-medium text-pg-text">No services are sending data yet</p>
              <p className="mt-1 text-xs text-pg-muted">
                Connect an app or server to see its traffic, latency and errors here.
              </p>
              <Link to="/console/integrations" className={`${pageButtonPrimary} mt-3`}>
                Connect data
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border text-[11px] font-medium text-pg-subtle">
                    <th className="py-2.5 pl-4 pr-3 font-medium">Service</th>
                    <th className="py-2.5 px-3 text-right font-medium">Throughput</th>
                    <th className="py-2.5 px-3 text-right font-medium">p95 Latency</th>
                    <th className="py-2.5 px-3 text-right font-medium">Error Rate</th>
                    <th className="py-2.5 pl-3 pr-4 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {services.map((svc) => (
                    <tr
                      key={svc.name}
                      onClick={() =>
                        setSelectedService((prev) => (prev === svc.name ? null : svc.name))
                      }
                      className="cursor-pointer transition hover:bg-pg-hover"
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass(svc.status)}`}
                          />
                          <span className="font-mono text-xs font-medium text-pg-text">
                            {svc.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-pg-muted tabular-nums">
                        {fmt(svc.rps, 2)} req/s
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-pg-text tabular-nums">
                        {fmt(svc.p95Ms, 0)} ms
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono text-xs tabular-nums ${
                          svc.errorRate >= 1 ? 'font-medium text-rose-400' : 'text-pg-muted'
                        }`}
                      >
                        {fmt(svc.errorRate, 2)}%
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium capitalize ${statusPillClass(
                            svc.status
                          )}`}
                        >
                          {svc.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Compact Active Alerts */}
        <section className="lg:col-span-4 rounded-xl border border-pg-border bg-pg-surface flex flex-col">
          <div className="flex items-center justify-between border-b border-pg-border px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-pg-text">Active Alerts</h2>
              {alerts.length > 0 && (
                <span className="rounded-full border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-400 tabular-nums">
                  {alerts.length}
                </span>
              )}
            </div>
            <Link
              to="/console/alerts"
              className="inline-flex items-center gap-1 text-xs font-medium text-pg-muted transition hover:text-pg-text"
            >
              <span>All alerts</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex-1 p-4">
            {alerts.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-pg-border bg-pg-bg/60 py-8 px-4 text-center">
                <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                <p className="mt-2 text-xs font-medium text-pg-text">All systems operational</p>
                <p className="mt-0.5 text-[11px] text-pg-subtle">
                  Zero firing alerts across active services.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {alerts.slice(0, 6).map((alert) => (
                  <Link
                    key={alert.id}
                    to="/console/alerts"
                    className="block rounded-lg border border-pg-border bg-pg-bg/60 px-3 py-2.5 transition hover:border-pg-border-strong hover:bg-pg-hover"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <AlertTriangle
                          className={`h-3.5 w-3.5 shrink-0 ${
                            alert.severity === 'critical' ? 'text-rose-400' : 'text-amber-400'
                          }`}
                        />
                        <span className="truncate text-xs font-medium text-pg-text">
                          {alert.name}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                          alert.severity === 'critical'
                            ? 'border-rose-500/35 bg-rose-500/10 text-rose-400'
                            : 'border-amber-500/35 bg-amber-500/10 text-amber-400'
                        }`}
                      >
                        {alert.severity}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-pg-muted">
                      {alert.service} · {alert.message || 'Threshold breached'}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Spike Inspector Slide-Over Drawer */}
      <SpikeInspectorDrawer
        range={selectedRange}
        onClose={() => setSelectedRange(null)}
      />

      {/* Service Detail Slide-Over Drawer */}
      {selectedService && (
        <ServiceDrawer
          serviceName={selectedService}
          serviceStats={selectedServiceStats}
          onClose={() => setSelectedService(null)}
        />
      )}
    </div>
  );
};
