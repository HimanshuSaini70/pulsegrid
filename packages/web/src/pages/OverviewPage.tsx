import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Cpu,
  Gauge,
  GitCommitHorizontal,
  Globe,
  Plug,
  Server,
  Sparkles,
  Target,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { ServiceDrawer } from '../components/ServiceDrawer';
import { ServiceMap } from '../components/ServiceMap';
import { usePulseGrid } from '../context/PulseGridContext';
import { useChartTheme } from '../theme/useChartTheme';
import type { ChangeEvent, K8sSummary, TopologyResponse } from '../types';
import { fmt, fmtTime } from '../utils/format';

function providerLabel(provider?: string): string {
  switch ((provider || '').toLowerCase()) {
    case 'kind':
      return 'kind';
    case 'gke':
      return 'GKE';
    case 'eks':
      return 'EKS';
    case 'aks':
      return 'AKS';
    case 'openshift':
      return 'OpenShift';
    default:
      return provider ? provider.toUpperCase() : 'K8S';
  }
}

export const OverviewPage: React.FC = () => {
  const { overview, loading, error } = usePulseGrid();
  const chartTheme = useChartTheme();
  const [topology, setTopology] = useState<TopologyResponse | null>(null);
  const [k8sSummary, setK8sSummary] = useState<K8sSummary | null>(null);
  const [changes, setChanges] = useState<ChangeEvent[]>([]);
  const [selectedService, setSelectedService] = useState<string | null>(null);

  useEffect(() => {
    api
      .getTopology()
      .then(setTopology)
      .catch(() => {
        // fallback to overview.services inside ServiceMap
      });
  }, [overview?.activeChaos]);

  useEffect(() => {
    let active = true;
    const loadSecondary = () => {
      api
        .getK8sSummary()
        .then((res) => {
          if (active) setK8sSummary(res);
        })
        .catch(() => {
          if (active) setK8sSummary(null);
        });

      api
        .getChanges()
        .then((list) => {
          if (active) setChanges(list);
        })
        .catch(() => {
          if (active) setChanges([]);
        });
    };
    loadSecondary();
    const id = window.setInterval(loadSecondary, 15000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const kpis = overview?.kpis;
  const chartData = useMemo(
    () =>
      (overview?.latencySeries ?? []).map((pt) => ({
        ...pt,
        label: pt.time || (pt.ts ? new Date(pt.ts).toLocaleTimeString([], { hour12: false }) : ''),
      })),
    [overview?.latencySeries]
  );

  // Align recent change events with nearest chart point labels for ReferenceLine markers
  const chartChangeMarkers = useMemo(() => {
    if (chartData.length === 0 || changes.length === 0) return [];
    const pointsWithTs = chartData.filter((p) => typeof p.ts === 'number' && p.ts > 0);
    if (pointsWithTs.length === 0) return [];
    const minTs = pointsWithTs[0].ts;
    const maxTs = pointsWithTs[pointsWithTs.length - 1].ts;

    const markers: Array<{ label: string; change: ChangeEvent }> = [];
    const usedLabels = new Set<string>();

    for (const ch of changes) {
      const chTs = ch.ts ?? new Date(ch.timestamp).getTime();
      if (!Number.isFinite(chTs) || chTs < minTs - 60000 || chTs > maxTs + 60000) continue;

      let closest = pointsWithTs[0];
      let bestDiff = Math.abs(pointsWithTs[0].ts - chTs);
      for (const p of pointsWithTs) {
        const diff = Math.abs(p.ts - chTs);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = p;
        }
      }
      if (!usedLabels.has(closest.label)) {
        usedLabels.add(closest.label);
        markers.push({ label: closest.label, change: ch });
      }
    }
    return markers;
  }, [chartData, changes]);

  const selectedServiceStats = useMemo(() => {
    if (!selectedService) return null;
    const fromOverview = (overview?.services ?? []).find((s) => s.name === selectedService);
    if (fromOverview) return fromOverview;
    const fromTopo = (topology?.nodes ?? []).find((n) => n.id === selectedService);
    if (fromTopo) {
      return {
        name: fromTopo.id,
        rps: fromTopo.rps,
        errorRate: fromTopo.errorRate,
        p95Ms: fromTopo.p95Ms,
        status: fromTopo.status,
      };
    }
    return null;
  }, [selectedService, overview?.services, topology?.nodes]);

  const rca = overview?.rcaSummary;
  const alerts = overview?.activeAlerts ?? [];

  if (loading && !overview) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-pg-muted">
        Connecting to PulseGrid Control Plane...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-pg-text">Control Plane Overview</h1>
          <p className="text-xs text-pg-muted">
            Real-time RED telemetry, distributed service topology, active alerts, and Causal AI RCA
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {error && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
              Backend offline or starting ({error})
            </div>
          )}
          <Link
            to="/console/integrations"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-emerald-500/40 hover:text-emerald-400"
          >
            <Plug className="h-3.5 w-3.5 text-cyan-400" />
            <span>Connect App / Cluster</span>
          </Link>
        </div>
      </div>

      {/* Clickable KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Link
          to="/console/traces"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-emerald-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>Throughput</span>
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-pg-text tabular-nums">
            {kpis ? fmt(kpis.rps, 2) : '—'}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>req / sec</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-emerald-400" />
          </div>
        </Link>

        <Link
          to="/console/alerts"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-rose-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>Error Rate</span>
            <AlertTriangle
              className={`h-3.5 w-3.5 ${
                (kpis?.errorRate ?? 0) >= 2 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            />
          </div>
          <div
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              (kpis?.errorRate ?? 0) >= 2 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {kpis ? `${fmt(kpis.errorRate, 2)}%` : '—'}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>5xx HTTP / gRPC</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-rose-400" />
          </div>
        </Link>

        <Link
          to="/console/traces"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-cyan-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>Latency P95 / P99</span>
            <Gauge className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-cyan-300 tabular-nums">
            {kpis ? `${fmt(kpis.p95LatencyMs, 0)} / ${fmt(kpis.p99LatencyMs, 0)}` : '—'}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>milliseconds</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-cyan-400" />
          </div>
        </Link>

        <Link
          to="/console/infra?tab=k8s"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-indigo-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>Hosts &amp; Pods</span>
            <Server className="h-3.5 w-3.5 text-indigo-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-pg-text tabular-nums">
            {kpis ? `${kpis.healthyPods ?? 0}/${kpis.totalPods ?? 0}` : '—'}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>{kpis ? `${kpis.activeHosts ?? 0} active hosts` : 'clusters'}</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-indigo-400" />
          </div>
        </Link>

        <Link
          to="/console/uptime"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-emerald-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>Uptime Avg</span>
            <Globe className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-300 tabular-nums">
            {kpis ? `${fmt(kpis.uptimeAvg, 2)}%` : '—'}
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>synthetic SLA</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-emerald-400" />
          </div>
        </Link>

        <Link
          to="/console/slo"
          className="group rounded-xl border border-pg-border bg-pg-surface p-3.5 transition hover:border-amber-500/40"
        >
          <div className="flex items-center justify-between text-[11px] text-pg-muted">
            <span>SLO Budget / Alerts</span>
            <Target className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-pg-text tabular-nums">
            {kpis ? `${fmt(kpis.avgSloBudget, 1)}%` : '—'}{' '}
            <span
              className={`text-sm ${
                (kpis?.activeAlerts ?? 0) > 0 ? 'text-rose-400' : 'text-pg-subtle'
              }`}
            >
              · {kpis?.activeAlerts ?? 0} firing
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>remaining error budget</span>
            <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100 text-amber-400" />
          </div>
        </Link>
      </div>

      {/* Compact Kubernetes Cluster Card (when connected) */}
      {k8sSummary?.connected && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-500/25 bg-pg-surface px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Boxes className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-pg-text">Kubernetes Cluster</span>
                <Badge status="live" label={providerLabel(k8sSummary.cluster.provider)} />
                <Badge status="healthy" label="CONNECTED" pulse />
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-pg-muted">
                {k8sSummary.cluster.name} · {k8sSummary.cluster.version} · mode:{k8sSummary.mode}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-mono text-xs tabular-nums">
            <div>
              <span className="text-pg-subtle">Pods: </span>
              <strong className="text-emerald-300">
                {k8sSummary.cluster.runningPods} / {k8sSummary.cluster.podCount}
              </strong>
            </div>
            <div>
              <span className="text-pg-subtle">Nodes: </span>
              <strong className="text-pg-text">{k8sSummary.cluster.nodeCount}</strong>
            </div>
            <div>
              <span className="text-pg-subtle">Namespaces: </span>
              <strong className="text-pg-text">{k8sSummary.cluster.namespaceCount}</strong>
            </div>
            <div>
              <span className="text-pg-subtle">Deployments: </span>
              <strong className="text-pg-text">{k8sSummary.cluster.deploymentCount}</strong>
            </div>
            <Link
              to="/console/infra?tab=k8s"
              className="inline-flex items-center gap-1 font-sans text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              <span>Inspect Cluster</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Throughput & Latency Charts with Deployment Change Markers */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-pg-text">Request Throughput (RPS)</h2>
              <p className="text-[11px] text-pg-muted">
                Global edge &amp; mesh ingress rate
                {chartChangeMarkers.length > 0 ? ' · dashed markers = deployments' : ''}
              </p>
            </div>
            <span className="font-mono text-xs text-emerald-400 tabular-nums">
              {kpis ? `${fmt(kpis.rps, 2)} req/s` : ''}
            </span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="pgRpsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={chartTheme.series[0]} stopOpacity={0.35} />
                    <stop offset="95%" stopColor={chartTheme.series[0]} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                <XAxis dataKey="label" stroke={chartTheme.axis} fontSize={10} />
                <YAxis stroke={chartTheme.axis} fontSize={10} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: chartTheme.tooltipBg,
                    borderColor: chartTheme.tooltipBorder,
                    color: chartTheme.text,
                    fontSize: '12px',
                    borderRadius: '8px',
                  }}
                />
                {chartChangeMarkers.map((m, idx) => (
                  <ReferenceLine
                    key={`${m.change.id}-${idx}`}
                    x={m.label}
                    stroke={chartTheme.series[4]}
                    strokeDasharray="4 4"
                    label={{
                      value: m.change.service || m.change.title.slice(0, 12),
                      position: 'insideTopRight',
                      fill: chartTheme.series[4],
                      fontSize: 9,
                    }}
                  />
                ))}
                <Area
                  type="monotone"
                  dataKey="rps"
                  name="RPS"
                  stroke={chartTheme.series[0]}
                  strokeWidth={2}
                  fill="url(#pgRpsGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-pg-text">
                Latency Percentiles (P50 / P95 / P99)
              </h2>
              <p className="text-[11px] text-pg-muted">End-to-end distributed response time (ms)</p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[10px]">
              <span className="text-emerald-400">● P50</span>
              <span className="text-cyan-400">● P95</span>
              <span className="text-amber-400">● P99</span>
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
                {chartChangeMarkers.map((m, idx) => (
                  <ReferenceLine
                    key={`lat-${m.change.id}-${idx}`}
                    x={m.label}
                    stroke={chartTheme.series[4]}
                    strokeDasharray="4 4"
                    label={{
                      value: m.change.version || m.change.service || 'deploy',
                      position: 'insideTopRight',
                      fill: chartTheme.series[4],
                      fontSize: 9,
                    }}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="p50"
                  name="P50 (ms)"
                  stroke={chartTheme.series[0]}
                  strokeWidth={1.75}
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
                  stroke={chartTheme.series[2]}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Interactive Service Topology Map */}
      <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-pg-text">
              Live Service Dependency Topology
            </h2>
            <span className="hidden font-mono text-[10px] text-pg-subtle sm:inline">
              (click a node to inspect traces, logs &amp; pods)
            </span>
          </div>
          <Link
            to="/console/traces"
            className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
          >
            <span>Inspect Traces</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <ServiceMap
          nodes={topology?.nodes}
          services={overview?.services}
          edges={topology?.edges}
          selectedService={selectedService}
          onSelectService={(svc) => setSelectedService((prev) => (prev === svc ? null : svc))}
        />
      </div>

      {/* Active Alerts, Causal RCA Summary & Recent Changes Feed */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Active Alerts */}
        <div className="lg:col-span-4 rounded-xl border border-pg-border bg-pg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-pg-text">Active Alerts</h2>
            </div>
            <Link
              to="/console/alerts"
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              Manage →
            </Link>
          </div>

          {alerts.length === 0 ? (
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-5 text-center text-xs text-emerald-300">
              All services within SLO thresholds. Zero firing alerts.
            </div>
          ) : (
            <div className="space-y-2">
              {alerts.slice(0, 5).map((alert) => (
                <div
                  key={alert.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-pg-border bg-pg-bg p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge status={alert.status} pulse={alert.status === 'firing'} />
                      <span className="truncate text-xs font-semibold text-pg-text">
                        {alert.name}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-pg-muted">
                      {alert.service} · {alert.message || 'Threshold breached'}
                    </div>
                  </div>
                  <Badge status={alert.severity} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Causal RCA Summary Card */}
        <div className="lg:col-span-4 rounded-xl border border-pg-border bg-pg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-pg-text">Causal AI RCA</h2>
            </div>
            {rca && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                {fmt(rca.confidencePercent, 0)}% CONFIDENCE
              </span>
            )}
          </div>

          {rca ? (
            <div className="space-y-3 rounded-lg border border-pg-border bg-pg-bg p-3.5 text-xs">
              <div>
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-pg-subtle">
                  <span>Identified Root Cause</span>
                  {rca.rootCauseService && (
                    <span className="rounded bg-pg-hover px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                      {rca.rootCauseService}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-semibold text-pg-text">{rca.rootCauseTitle}</div>
                {rca.summary && <p className="mt-1 text-pg-muted">{rca.summary}</p>}
              </div>

              {rca.causalChain && rca.causalChain.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] uppercase tracking-wider text-pg-subtle">
                    Causal Propagation Chain
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    {rca.causalChain.map((step, i) => (
                      <React.Fragment key={step.step ?? i}>
                        <span
                          title={step.detail}
                          className="rounded border border-pg-border-strong bg-pg-surface px-2 py-0.5 text-cyan-300"
                        >
                          {step.component} ({step.signal})
                        </span>
                        {i < rca.causalChain.length - 1 && (
                          <span className="text-pg-subtle">→</span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <Link
                  to="/console/alerts"
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  Open Full RCA &amp; Remediation →
                </Link>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-pg-border bg-pg-bg p-5 text-center text-xs text-pg-muted">
              System healthy — inject a chaos fault from the top bar to watch Causal RCA diagnose
              anomalies in real time.
            </div>
          )}
        </div>

        {/* Recent Changes Feed */}
        <div
          data-testid="recent-changes-feed"
          className="lg:col-span-4 rounded-xl border border-pg-border bg-pg-surface p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitCommitHorizontal className="h-4 w-4 text-violet-400" />
              <h2 className="text-sm font-semibold text-pg-text">Recent Changes</h2>
            </div>
            <span className="font-mono text-[11px] text-pg-subtle">
              {changes.length} events
            </span>
          </div>

          {changes.length === 0 ? (
            <div className="rounded-lg border border-pg-border bg-pg-bg p-5 text-center text-xs text-pg-muted">
              No recent deployments or configuration rollouts recorded in the active window.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {changes.slice(0, 8).map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-lg border border-pg-border bg-pg-bg px-3 py-2 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge
                        status={ch.type === 'chaos' ? 'warning' : 'live'}
                        label={ch.type || 'deploy'}
                      />
                      <span className="truncate font-semibold text-pg-text">{ch.title}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-pg-subtle">
                      {fmtTime(ch.timestamp)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-pg-muted">
                    {ch.service && <span className="text-cyan-300">{ch.service}</span>}
                    {ch.version && <span>v:{ch.version}</span>}
                    {ch.namespace && <span>ns:{ch.namespace}</span>}
                    {ch.author && <span>by {ch.author}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Service Drawer when a ServiceMap node is clicked */}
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
