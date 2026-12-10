import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Cpu,
  Gauge,
  Globe,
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { ServiceMap } from '../components/ServiceMap';
import { usePulseGrid } from '../context/PulseGridContext';
import type { K8sSummary, TopologyResponse } from '../types';
import { fmt } from '../utils/format';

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
  const [topology, setTopology] = useState<TopologyResponse | null>(null);
  const [k8sSummary, setK8sSummary] = useState<K8sSummary | null>(null);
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
    const loadK8s = () => {
      api
        .getK8sSummary()
        .then((res) => {
          if (active) setK8sSummary(res);
        })
        .catch(() => {
          if (active) setK8sSummary(null);
        });
    };
    loadK8s();
    const id = window.setInterval(loadK8s, 15000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const kpis = overview?.kpis;
  const chartData = (overview?.latencySeries ?? []).map((pt) => ({
    ...pt,
    label: pt.time || (pt.ts ? new Date(pt.ts).toLocaleTimeString([], { hour12: false }) : ''),
  }));

  const rca = overview?.rcaSummary;
  const alerts = overview?.activeAlerts ?? [];

  if (loading && !overview) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-zinc-400">
        Connecting to PulseGrid Control Plane...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white">Control Plane Overview</h1>
          <p className="text-xs text-zinc-400">
            Real-time RED telemetry, distributed service topology, active alerts, and Causal AI RCA
          </p>
        </div>
        {error && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
            Backend offline or starting ({error})
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Throughput</span>
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {kpis ? fmt(kpis.rps, 2) : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">req / sec</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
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
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">5xx HTTP / gRPC</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Latency P95 / P99</span>
            <Gauge className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-cyan-300 tabular-nums">
            {kpis ? `${fmt(kpis.p95LatencyMs, 0)} / ${fmt(kpis.p99LatencyMs, 0)}` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">milliseconds</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Hosts &amp; Pods</span>
            <Server className="h-3.5 w-3.5 text-indigo-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {kpis ? `${kpis.healthyPods ?? 0}/${kpis.totalPods ?? 0}` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
            {kpis ? `${kpis.activeHosts ?? 0} active hosts` : 'clusters'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Uptime Avg</span>
            <Globe className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-300 tabular-nums">
            {kpis ? `${fmt(kpis.uptimeAvg, 2)}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">synthetic SLA</div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>SLO Budget / Alerts</span>
            <Target className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mt-1.5 font-mono text-xl font-bold text-white tabular-nums">
            {kpis ? `${fmt(kpis.avgSloBudget, 1)}%` : '—'}{' '}
            <span
              className={`text-sm ${
                (kpis?.activeAlerts ?? 0) > 0 ? 'text-rose-400' : 'text-zinc-500'
              }`}
            >
              · {kpis?.activeAlerts ?? 0} firing
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">remaining error budget</div>
        </div>
      </div>

      {/* Compact Kubernetes Cluster Card (when connected) */}
      {k8sSummary?.connected && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-500/25 bg-[#0f1117] px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Boxes className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-white">Kubernetes Cluster</span>
                <Badge status="live" label={providerLabel(k8sSummary.cluster.provider)} />
                <Badge status="healthy" label="CONNECTED" pulse />
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                {k8sSummary.cluster.name} · {k8sSummary.cluster.version} · mode:{k8sSummary.mode}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-mono text-xs tabular-nums">
            <div>
              <span className="text-zinc-500">Pods: </span>
              <strong className="text-emerald-300">
                {k8sSummary.cluster.runningPods} / {k8sSummary.cluster.podCount}
              </strong>
            </div>
            <div>
              <span className="text-zinc-500">Nodes: </span>
              <strong className="text-white">{k8sSummary.cluster.nodeCount}</strong>
            </div>
            <div>
              <span className="text-zinc-500">Namespaces: </span>
              <strong className="text-white">{k8sSummary.cluster.namespaceCount}</strong>
            </div>
            <div>
              <span className="text-zinc-500">Deployments: </span>
              <strong className="text-white">{k8sSummary.cluster.deploymentCount}</strong>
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

      {/* Throughput & Latency Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Request Throughput (RPS)</h2>
              <p className="text-[11px] text-zinc-400">Global edge &amp; mesh ingress rate</p>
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
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <XAxis dataKey="label" stroke="#71717a" fontSize={10} />
                <YAxis stroke="#71717a" fontSize={10} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: 'rgba(255,255,255,0.12)',
                    fontSize: '12px',
                    borderRadius: '8px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="rps"
                  name="RPS"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#pgRpsGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Latency Percentiles (P50 / P95 / P99)
              </h2>
              <p className="text-[11px] text-zinc-400">End-to-end distributed response time (ms)</p>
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
                <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <XAxis dataKey="label" stroke="#71717a" fontSize={10} />
                <YAxis stroke="#71717a" fontSize={10} unit="ms" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: 'rgba(255,255,255,0.12)',
                    fontSize: '12px',
                    borderRadius: '8px',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="p50"
                  name="P50 (ms)"
                  stroke="#10b981"
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="p95"
                  name="P95 (ms)"
                  stroke="#22d3ee"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="p99"
                  name="P99 (ms)"
                  stroke="#f59e0b"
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
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Live Service Dependency Topology</h2>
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

      {/* Active Alerts & Causal RCA Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Active Alerts */}
        <div className="lg:col-span-6 rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">Active Alerts</h2>
            </div>
            <Link
              to="/console/alerts"
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              Manage Incidents →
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
                  className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#09090b] p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge status={alert.status} pulse={alert.status === 'firing'} />
                      <span className="truncate text-xs font-semibold text-white">
                        {alert.name}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-400">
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
        <div className="lg:col-span-6 rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">Causal AI Root Cause Analysis</h2>
            </div>
            {rca && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                {fmt(rca.confidencePercent, 0)}% CONFIDENCE
              </span>
            )}
          </div>

          {rca ? (
            <div className="space-y-3 rounded-lg border border-white/[0.07] bg-[#09090b] p-3.5 text-xs">
              <div>
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-zinc-500">
                  <span>Identified Root Cause</span>
                  {rca.rootCauseService && (
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                      {rca.rootCauseService}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-semibold text-zinc-100">{rca.rootCauseTitle}</div>
                {rca.summary && <p className="mt-1 text-zinc-400">{rca.summary}</p>}
              </div>

              {rca.causalChain && rca.causalChain.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] uppercase tracking-wider text-zinc-500">
                    Causal Propagation Chain
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    {rca.causalChain.map((step, i) => (
                      <React.Fragment key={step.step ?? i}>
                        <span
                          title={step.detail}
                          className="rounded border border-white/10 bg-[#0f1117] px-2 py-0.5 text-cyan-300"
                        >
                          {step.component} ({step.signal})
                        </span>
                        {i < rca.causalChain.length - 1 && (
                          <span className="text-zinc-600">→</span>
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
            <div className="rounded-lg border border-white/[0.07] bg-[#09090b] p-5 text-center text-xs text-zinc-400">
              System healthy — inject a chaos fault from the top bar to watch Causal RCA diagnose
              anomalies in real time.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
