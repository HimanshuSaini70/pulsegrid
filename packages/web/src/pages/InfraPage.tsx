import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Boxes,
  Cloud,
  Cpu,
  Database,
  Filter,
  HardDrive,
  Layers,
  Network,
  RefreshCw,
  Server,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { PodDetailPanel } from '../components/PodDetailPanel';
import type {
  InfraResource,
  InfraSummary,
  InfraTypeFilter,
  K8sSubtype,
  K8sSummary,
} from '../types';
import { fmt, fmtTime, fmtUptime } from '../utils/format';

const FILTER_TABS: Array<{ id: InfraTypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'vm', label: 'VMs & Local Host' },
  { id: 'k8s', label: 'Kubernetes' },
  { id: 'docker', label: 'Docker' },
  { id: 'redis', label: 'Redis' },
  { id: 'database', label: 'PostgreSQL' },
  { id: 'cloud', label: 'Cloud' },
];

const K8S_SUBTABS: Array<{ id: K8sSubtype; label: string }> = [
  { id: 'node', label: 'Nodes' },
  { id: 'pod', label: 'Pods' },
  { id: 'deployment', label: 'Deployments' },
];

function parsePodParam(raw: string | null): { namespace: string; name: string } | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx > 0) {
    return {
      namespace: trimmed.slice(0, slashIdx),
      name: trimmed.slice(slashIdx + 1),
    };
  }
  return { namespace: 'default', name: trimmed };
}

function GaugeBar({ label, pct, detail }: { label: string; pct: number; detail?: string }) {
  const safe = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const color = safe >= 85 ? 'bg-rose-500' : safe >= 70 ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div>
      <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
        <span className="text-pg-muted">{label}</span>
        <span className="text-pg-text">
          {fmt(safe, 1)}%{detail ? ` (${detail})` : ''}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full rounded-full transition-all ${color}`}
          style={{ width: `${safe}%` }}
        />
      </div>
    </div>
  );
}

function getTypeIcon(type: string) {
  switch (type) {
    case 'k8s':
    case 'docker':
      return Boxes;
    case 'redis':
      return Zap;
    case 'database':
      return Database;
    case 'cloud':
      return Cloud;
    default:
      return Server;
  }
}

function providerBadgeLabel(provider?: string): string {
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
      return provider ? provider.toUpperCase() : 'UNKNOWN';
  }
}

export const InfraPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as InfraTypeFilter) || 'all';
  const podParam = searchParams.get('pod');
  const parsedPod = useMemo(() => parsePodParam(podParam), [podParam]);

  const [filter, setFilter] = useState<InfraTypeFilter>(
    parsedPod ? 'k8s' : FILTER_TABS.some((t) => t.id === initialTab) ? initialTab : 'all'
  );
  const [k8sSubtype, setK8sSubtype] = useState<K8sSubtype>('pod');
  const [k8sNamespace, setK8sNamespace] = useState<string>('');
  const [deploymentFilter, setDeploymentFilter] = useState<string>('');
  const [nodeFilter, setNodeFilter] = useState<string>('');
  const [k8sSummary, setK8sSummary] = useState<K8sSummary | null>(null);
  const [k8sSummaryError, setK8sSummaryError] = useState<string | null>(null);

  const [resources, setResources] = useState<InfraResource[]>([]);
  const [summary, setSummary] = useState<InfraSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<InfraResource | null>(null);
  const [infraError, setInfraError] = useState<string | null>(null);

  // Sync URL query params (`tab=k8s` & `pod=<ns>/<name>`)
  useEffect(() => {
    const tabParam = searchParams.get('tab') as InfraTypeFilter | null;
    if (parsedPod) {
      setFilter('k8s');
      setK8sSubtype('pod');
    } else if (tabParam && FILTER_TABS.some((t) => t.id === tabParam)) {
      setFilter(tabParam);
    }
  }, [searchParams, parsedPod]);

  const loadInfra = useCallback(
    async (type: InfraTypeFilter, subtype: K8sSubtype, namespace: string) => {
      setLoading(true);
      try {
        const infraPromise = api.getInfra(
          type,
          type === 'k8s'
            ? { subtype, namespace: namespace || undefined }
            : undefined
        );

        if (type === 'k8s') {
          const [infraRes, k8sRes] = await Promise.allSettled([
            infraPromise,
            api.getK8sSummary(),
          ]);

          if (infraRes.status === 'fulfilled') {
            setResources(infraRes.value.resources ?? []);
            setSummary(infraRes.value.summary ?? null);
            setInfraError(null);
          } else {
            setInfraError(
              infraRes.reason instanceof Error
                ? infraRes.reason.message
                : 'Failed to load infrastructure resources'
            );
          }

          if (k8sRes.status === 'fulfilled') {
            setK8sSummary(k8sRes.value);
            setK8sSummaryError(null);
          } else {
            setK8sSummary(null);
            setK8sSummaryError(
              k8sRes.reason instanceof Error
                ? k8sRes.reason.message
                : 'Kubernetes summary endpoint unavailable'
            );
          }
        } else {
          const res = await infraPromise;
          setResources(res.resources ?? []);
          setSummary(res.summary ?? null);
          setInfraError(null);
        }
      } catch (err) {
        setInfraError(err instanceof Error ? err.message : 'Failed to load infrastructure');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    loadInfra(filter, k8sSubtype, k8sNamespace);
    const id = window.setInterval(() => loadInfra(filter, k8sSubtype, k8sNamespace), 5000);
    return () => window.clearInterval(id);
  }, [filter, k8sSubtype, k8sNamespace, loadInfra]);

  const handleTabChange = (tabId: InfraTypeFilter) => {
    setFilter(tabId);
    setSelected(null);
    if (tabId === 'k8s') {
      const next = new URLSearchParams(searchParams);
      next.set('tab', 'k8s');
      setSearchParams(next);
    } else {
      setSearchParams({});
    }
  };

  const handleSelectPod = (res: InfraResource) => {
    const ns = res.labels?.namespace || k8sNamespace || 'default';
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'k8s');
    next.set('pod', `${ns}/${res.name}`);
    setSearchParams(next);
  };

  const handleClosePodPanel = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('pod');
    next.set('tab', 'k8s');
    setSearchParams(next);
  };

  const handleK8sRowClick = (res: InfraResource) => {
    if (k8sSubtype === 'pod') {
      handleSelectPod(res);
      return;
    }
    if (k8sSubtype === 'deployment') {
      setDeploymentFilter(res.name);
      setNodeFilter('');
      if (res.labels?.namespace) {
        setK8sNamespace(res.labels.namespace);
      }
      setK8sSubtype('pod');
      handleClosePodPanel();
      return;
    }
    if (k8sSubtype === 'node') {
      setNodeFilter(res.name);
      setDeploymentFilter('');
      setK8sSubtype('pod');
      handleClosePodPanel();
      return;
    }
    setSelected(res);
  };

  const displayedK8sResources = useMemo(() => {
    if (filter !== 'k8s' || k8sSubtype !== 'pod') return resources;
    return resources.filter((res) => {
      if (nodeFilter) {
        const resNode = res.labels?.node || String(res.metrics?.nodeName ?? '');
        if (resNode !== nodeFilter) return false;
      }
      if (deploymentFilter) {
        const depLabel =
          res.labels?.deployment ||
          res.labels?.['app.kubernetes.io/name'] ||
          res.labels?.app ||
          '';
        if (depLabel !== deploymentFilter && !res.name.startsWith(deploymentFilter)) {
          return false;
        }
      }
      return true;
    });
  }, [filter, k8sSubtype, resources, nodeFilter, deploymentFilter]);

  const activePodResource = useMemo(() => {
    if (!parsedPod) return null;
    return (
      resources.find(
        (r) =>
          r.name === parsedPod.name &&
          (!r.labels?.namespace || r.labels.namespace === parsedPod.namespace)
      ) ?? null
    );
  }, [parsedPod, resources]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <Server className="h-5 w-5 text-cyan-400" />
            <span>Infrastructure, Kubernetes &amp; Data Stores</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Live local host OS telemetry, Kubernetes cluster resources, Docker containers, Redis
            caches, PostgreSQL, and Cloud fleet
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadInfra(filter, k8sSubtype, k8sNamespace)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:border-pg-text/25 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Tabs */}
      {infraError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {infraError}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pg-border bg-pg-surface p-1.5">
        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((tab) => {
            const count =
              tab.id === 'all' ? summary?.total : summary?.byType?.[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  filter === tab.id
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-pg-muted hover:bg-pg-hover hover:text-pg-text border border-transparent'
                }`}
              >
                <span>{tab.label}</span>
                {typeof count === 'number' && (
                  <span className="ml-1.5 font-mono text-[10px] opacity-70">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {summary && (
          <div className="hidden items-center gap-3 px-2 font-mono text-[11px] text-pg-muted sm:flex">
            <span className="text-emerald-400">{summary.healthy} healthy</span>
            {summary.warning > 0 && <span className="text-amber-300">{summary.warning} warn</span>}
            {summary.critical > 0 && <span className="text-rose-400">{summary.critical} crit</span>}
          </div>
        )}
      </div>

      {/* Kubernetes Cluster Header, Sub-Tabs & Namespace Filter */}
      {filter === 'k8s' && (
        <div className="space-y-4">
          {/* Cluster Header Card */}
          <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
            {k8sSummary?.connected ? (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                    <Boxes className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-pg-text">{k8sSummary.cluster.name}</h2>
                      <Badge status="live" label={providerBadgeLabel(k8sSummary.cluster.provider)} />
                      <Badge status="healthy" label="CONNECTED" pulse />
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-pg-muted">
                      Kubernetes {k8sSummary.cluster.version} · mode: {k8sSummary.mode}
                      {k8sSummary.lastSyncAt
                        ? ` · synced ${fmtTime(k8sSummary.lastSyncAt)}`
                        : ''}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-xs tabular-nums sm:grid-cols-4">
                  <div className="rounded-lg border border-pg-border bg-pg-bg px-3 py-2">
                    <div className="text-[10px] text-pg-subtle">Nodes</div>
                    <div className="text-base font-bold text-pg-text">
                      {k8sSummary.cluster.nodeCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-bg px-3 py-2">
                    <div className="text-[10px] text-pg-subtle">Namespaces</div>
                    <div className="text-base font-bold text-pg-text">
                      {k8sSummary.cluster.namespaceCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-bg px-3 py-2">
                    <div className="text-[10px] text-pg-subtle">Pods Ready</div>
                    <div className="text-base font-bold text-emerald-300">
                      {k8sSummary.cluster.runningPods}/{k8sSummary.cluster.podCount}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-bg px-3 py-2">
                    <div className="text-[10px] text-pg-subtle">Deployments</div>
                    <div className="text-base font-bold text-cyan-300">
                      {k8sSummary.cluster.deploymentCount}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-400">
                    <AlertCircle className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-pg-text">Kubernetes Cluster</h2>
                      <Badge status="disabled" label="DISCONNECTED" />
                      {k8sSummary?.cluster?.provider && (
                        <Badge
                          status="neutral"
                          label={providerBadgeLabel(k8sSummary.cluster.provider)}
                        />
                      )}
                    </div>
                    <p className="mt-1 font-mono text-xs text-amber-300">
                      {k8sSummary?.error ||
                        k8sSummaryError ||
                        'No active Kubernetes API connection detected.'}
                    </p>
                    <p className="mt-1.5 text-xs text-pg-muted">
                      Install the PulseGrid Helm chart in-cluster, or run{' '}
                      <code className="rounded bg-pg-hover px-1.5 py-0.5 font-mono text-cyan-300">
                        kubectl proxy
                      </code>{' '}
                      and set{' '}
                      <code className="rounded bg-pg-hover px-1.5 py-0.5 font-mono text-cyan-300">
                        K8S_API_URL
                      </code>
                      .
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* K8s Sub-tabs + Namespace Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {K8S_SUBTABS.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setK8sSubtype(sub.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                    k8sSubtype === sub.id
                      ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-300'
                      : 'border border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                  }`}
                >
                  {sub.label}
                </button>
              ))}

              {k8sSubtype === 'pod' && deploymentFilter && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                  <Filter className="h-3 w-3" />
                  <span>deployment: {deploymentFilter}</span>
                  <button
                    type="button"
                    onClick={() => setDeploymentFilter('')}
                    aria-label="Clear deployment filter"
                    className="hover:text-pg-text cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}

              {k8sSubtype === 'pod' && nodeFilter && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
                  <Filter className="h-3 w-3" />
                  <span>node: {nodeFilter}</span>
                  <button
                    type="button"
                    onClick={() => setNodeFilter('')}
                    aria-label="Clear node filter"
                    className="hover:text-pg-text cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Layers className="h-3.5 w-3.5 text-pg-subtle" />
              <span className="text-xs text-pg-muted">Namespace:</span>
              <select
                value={k8sNamespace}
                onChange={(e) => setK8sNamespace(e.target.value)}
                aria-label="Filter by Kubernetes namespace"
                className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none focus:border-cyan-500/50"
              >
                <option value="">All namespaces</option>
                {(k8sSummary?.namespaces ?? []).map((ns) => (
                  <option key={ns.name} value={ns.name}>
                    {ns.name} ({ns.runningPods}/{ns.pods} pods)
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* K8s Rich Table or Standard Resource Cards */}
      {loading && resources.length === 0 ? (
        <div className="py-12 text-center text-xs text-pg-muted">
          Loading infrastructure inventory...
        </div>
      ) : filter === 'k8s' ? (
        <div className="space-y-5">
          {displayedK8sResources.length === 0 ? (
            <div className="rounded-xl border border-pg-border bg-pg-surface p-8 text-center text-xs text-pg-subtle">
              No Kubernetes {k8sSubtype}s returned
              {k8sNamespace ? ` in namespace "${k8sNamespace}"` : ''}
              {deploymentFilter ? ` for deployment "${deploymentFilter}"` : ''}
              {nodeFilter ? ` on node "${nodeFilter}"` : ''}.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-pg-border bg-pg-surface">
              <table className="w-full min-w-[880px] text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
                    <th className="px-4 py-3 font-semibold">Name</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Ready</th>
                    {k8sSubtype === 'pod' && <th className="px-4 py-3 font-semibold">Restarts</th>}
                    {k8sSubtype === 'pod' && <th className="px-4 py-3 font-semibold">Node</th>}
                    <th className="px-4 py-3 font-semibold">CPU</th>
                    <th className="px-4 py-3 font-semibold">Memory</th>
                    <th className="px-4 py-3 font-semibold">
                      {k8sSubtype === 'node' ? 'Runtime / OS' : 'Container Image'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {displayedK8sResources.map((res) => {
                    const m = res.metrics ?? {};
                    const labels = res.labels ?? {};
                    const readyVal =
                      k8sSubtype === 'deployment'
                        ? `${m.readyReplicas ?? 0}/${m.replicas ?? 0}`
                        : String(m.ready ?? (res.status === 'healthy' ? 'Ready' : 'NotReady'));
                    const cpuRaw =
                      m.cpuMillicores !== undefined ? `${m.cpuMillicores}m` : undefined;
                    const memRaw = m.memoryMi !== undefined ? `${m.memoryMi}Mi` : undefined;
                    const imageOrRuntime =
                      k8sSubtype === 'node'
                        ? `${m.containerRuntime || ''} · ${m.kubeletVersion || ''}`.trim()
                        : String(m.image ?? '—');

                    const isPodSelected =
                      k8sSubtype === 'pod' &&
                      parsedPod?.name === res.name &&
                      (!labels.namespace || labels.namespace === parsedPod.namespace);

                    return (
                      <tr
                        key={res.id}
                        onClick={() => handleK8sRowClick(res)}
                        title={
                          k8sSubtype === 'pod'
                            ? 'Click to inspect live logs, traces & pod details'
                            : k8sSubtype === 'deployment'
                              ? 'Click to filter pods in this deployment'
                              : 'Click to filter pods scheduled on this node'
                        }
                        className={`cursor-pointer transition ${
                          isPodSelected
                            ? 'bg-cyan-500/10 ring-1 ring-inset ring-cyan-500/40'
                            : 'hover:bg-pg-hover'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-pg-text">{res.name}</div>
                          <div className="font-mono text-[10px] text-pg-subtle">
                            {labels.namespace ? `ns:${labels.namespace}` : res.region}
                            {m.phase ? ` · ${m.phase}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge status={res.status} pulse={res.status !== 'healthy'} />
                        </td>
                        <td className="px-4 py-3 font-mono text-pg-text tabular-nums">{readyVal}</td>
                        {k8sSubtype === 'pod' && (
                          <td className="px-4 py-3 font-mono text-pg-muted tabular-nums">
                            {m.restarts ?? 0}
                          </td>
                        )}
                        {k8sSubtype === 'pod' && (
                          <td className="px-4 py-3 font-mono text-cyan-300">
                            {labels.node || '—'}
                          </td>
                        )}
                        <td className="px-4 py-3 min-w-[150px]">
                          <GaugeBar label="CPU" pct={res.cpuPercent} detail={cpuRaw} />
                        </td>
                        <td className="px-4 py-3 min-w-[150px]">
                          <GaugeBar label="Mem" pct={res.memoryPercent} detail={memRaw} />
                        </td>
                        <td className="px-4 py-3 max-w-[260px] truncate font-mono text-[11px] text-pg-muted">
                          {imageOrRuntime || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pod Detail Panel directly below the Pods table */}
          {k8sSubtype === 'pod' && parsedPod && (
            <PodDetailPanel
              namespace={parsedPod.namespace}
              podName={parsedPod.name}
              podResource={activePodResource}
              onClose={handleClosePodPanel}
            />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {resources.map((res) => {
            const Icon = getTypeIcon(res.type);
            const extraMetrics = res.metrics || {};
            return (
              <div
                key={res.id}
                onClick={() => setSelected(res)}
                className={`cursor-pointer rounded-xl border p-4 transition hover:border-cyan-500/40 ${
                  selected?.id === res.id
                    ? 'border-cyan-500/50 bg-pg-elevated'
                    : 'border-pg-border bg-pg-surface'
                }`}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-pg-border-strong bg-pg-bg text-cyan-400">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-mono text-sm font-semibold text-pg-text">{res.name}</h3>
                        {res.isLiveHost && <Badge status="live" label="LIVE HOST" pulse />}
                      </div>
                      <div className="font-mono text-[10px] text-pg-subtle">
                        {res.type.toUpperCase()} · {res.subtype}
                        {res.region ? ` · ${res.region}` : ''}
                      </div>
                    </div>
                  </div>
                  <Badge status={res.status} pulse={res.status !== 'healthy'} />
                </div>

                <div className="space-y-2.5">
                  <GaugeBar label="CPU Utilization" pct={res.cpuPercent} />
                  <GaugeBar label="Memory Utilization" pct={res.memoryPercent} />
                  <GaugeBar label="Disk / Storage" pct={res.diskPercent} />
                </div>

                <div className="mt-3 flex items-center justify-between font-mono text-[10px] text-pg-subtle tabular-nums">
                  <span>Net: {fmt(res.networkMbps, 1)} Mbps</span>
                  <span>Uptime: {fmtUptime(res.uptimeSec)}</span>
                </div>

                {Object.keys(extraMetrics).length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-pg-border pt-3 font-mono text-[11px] tabular-nums">
                    {Object.entries(extraMetrics)
                      .slice(0, 4)
                      .map(([k, v]) => (
                        <div
                          key={k}
                          className="rounded bg-pg-bg px-2 py-1.5 border border-pg-border"
                        >
                          <div className="truncate text-[10px] text-pg-subtle">{k}</div>
                          <div className="truncate text-pg-text">{String(v)}</div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Resource Inspector Drawer (non-K8s resources) */}
      {selected && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-pg-border-strong bg-pg-bg shadow-2xl">
          <div className="flex items-center justify-between border-b border-pg-border bg-pg-surface px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-mono text-base font-bold text-pg-text">{selected.name}</h2>
                {selected.isLiveHost && <Badge status="live" label="LIVE HOST" />}
              </div>
              <div className="mt-0.5 font-mono text-xs text-pg-muted">
                {selected.id} · {selected.type.toUpperCase()} ({selected.subtype})
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded-lg border border-pg-border-strong p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-pg-border bg-pg-surface p-3">
              <span className="text-pg-muted">Health Status</span>
              <Badge status={selected.status} pulse={selected.status !== 'healthy'} />
            </div>

            <div className="space-y-3 rounded-lg border border-pg-border bg-pg-surface p-4">
              <div className="flex items-center gap-2 font-semibold text-pg-text">
                <Cpu className="h-4 w-4 text-cyan-400" />
                <span>Compute &amp; Storage Gauges</span>
              </div>
              <GaugeBar label="CPU Utilization" pct={selected.cpuPercent} />
              <GaugeBar label="Memory Utilization" pct={selected.memoryPercent} />
              <GaugeBar label="Disk Utilization" pct={selected.diskPercent} />
              <div className="flex justify-between pt-1 font-mono text-[11px] text-pg-muted">
                <span className="inline-flex items-center gap-1">
                  <Network className="h-3 w-3 text-cyan-400" />
                  {fmt(selected.networkMbps, 1)} Mbps
                </span>
                <span>Uptime: {fmtUptime(selected.uptimeSec)}</span>
              </div>
            </div>

            {selected.labels && Object.keys(selected.labels).length > 0 && (
              <div className="rounded-lg border border-pg-border bg-pg-surface p-4">
                <div className="mb-2.5 flex items-center gap-2 font-semibold text-pg-text">
                  <HardDrive className="h-4 w-4 text-emerald-400" />
                  <span>Resource Labels</span>
                </div>
                <dl className="space-y-1.5 font-mono">
                  {Object.entries(selected.labels).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="text-pg-subtle">{k}</dt>
                      <dd className="truncate text-right text-pg-text">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            <div className="rounded-lg border border-pg-border bg-pg-surface p-4">
              <div className="mb-2.5 font-semibold text-pg-text">Telemetry &amp; Runtime Metrics</div>
              <dl className="space-y-2 font-mono">
                {Object.entries(selected.metrics || {}).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex justify-between gap-2 border-b border-pg-border pb-1.5 last:border-0"
                  >
                    <dt className="text-pg-muted">{k}</dt>
                    <dd className="truncate text-right text-cyan-300">{String(v)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
