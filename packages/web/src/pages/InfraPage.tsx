import React, { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  Cloud,
  Cpu,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import type { InfraResource, InfraTypeFilter } from '../types';

const FILTER_TABS: Array<{ id: InfraTypeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'vm', label: 'VMs & Local Host' },
  { id: 'k8s', label: 'Kubernetes' },
  { id: 'docker', label: 'Docker' },
  { id: 'redis', label: 'Redis' },
  { id: 'database', label: 'PostgreSQL' },
  { id: 'cloud', label: 'Cloud' },
];

function GaugeBar({ label, pct }: { label: string; pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const color =
    clamped >= 85 ? 'bg-rose-500' : clamped >= 70 ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div>
      <div className="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
        <span className="text-zinc-400">{label}</span>
        <span className="text-zinc-200">{clamped.toFixed(1)}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${clamped}%` }} />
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

export const InfraPage: React.FC = () => {
  const [filter, setFilter] = useState<InfraTypeFilter>('all');
  const [resources, setResources] = useState<InfraResource[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<InfraResource | null>(null);

  const loadInfra = useCallback(async (type: InfraTypeFilter) => {
    setLoading(true);
    try {
      const data = await api.getInfra(type);
      setResources(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInfra(filter);
    const id = window.setInterval(() => loadInfra(filter), 5000);
    return () => window.clearInterval(id);
  }, [filter, loadInfra]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Server className="h-5 w-5 text-cyan-400" />
            <span>Infrastructure, Kubernetes &amp; Data Stores</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Live local host OS telemetry, Kubernetes pods, Docker containers, Redis caches,
            PostgreSQL, and Cloud fleet
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadInfra(filter)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-white/[0.08] bg-[#0f1117] p-1.5">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              filter === tab.id
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Resource Cards Grid */}
      {loading && resources.length === 0 ? (
        <div className="py-12 text-center text-xs text-zinc-400">
          Loading infrastructure inventory...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {resources.map((res) => {
            const Icon = getTypeIcon(res.type);
            const extraMetrics = res.metrics || res.details || {};
            return (
              <div
                key={res.id}
                onClick={() => setSelected(res)}
                className={`cursor-pointer rounded-xl border p-4 transition hover:border-cyan-500/40 ${
                  selected?.id === res.id
                    ? 'border-cyan-500/50 bg-[#141720]'
                    : 'border-white/[0.08] bg-[#0f1117]'
                }`}
              >
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#09090b] text-cyan-400">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-mono text-sm font-semibold text-white">{res.name}</h3>
                        {res.isLiveHost && <Badge status="live" label="LIVE HOST" pulse />}
                      </div>
                      <div className="font-mono text-[10px] uppercase text-zinc-500">
                        {res.type} {res.region ? `· ${res.region}` : ''} {res.ip ? `· ${res.ip}` : ''}
                      </div>
                    </div>
                  </div>
                  <Badge status={res.status} pulse={res.status !== 'healthy'} />
                </div>

                <div className="space-y-2.5">
                  <GaugeBar label="CPU Utilization" pct={res.cpuPct} />
                  <GaugeBar label="Memory Utilization" pct={res.memPct} />
                  <GaugeBar label="Disk / Storage" pct={res.diskPct} />
                </div>

                {/* Type-specific / Redis / DB metrics */}
                {Object.keys(extraMetrics).length > 0 && (
                  <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-white/[0.07] pt-3 font-mono text-[11px] tabular-nums">
                    {Object.entries(extraMetrics)
                      .slice(0, 4)
                      .map(([k, v]) => (
                        <div key={k} className="rounded bg-[#09090b] px-2 py-1.5 border border-white/[0.05]">
                          <div className="truncate text-[10px] text-zinc-500">{k}</div>
                          <div className="truncate text-zinc-200">{String(v)}</div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Resource Inspector Drawer */}
      {selected && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-white/10 bg-[#09090b] shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0f1117] px-5 py-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-mono text-base font-bold text-white">{selected.name}</h2>
                {selected.isLiveHost && <Badge status="live" label="LIVE HOST" />}
              </div>
              <div className="mt-0.5 font-mono text-xs text-zinc-400">
                {selected.id} · {selected.type.toUpperCase()}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#0f1117] p-3">
              <span className="text-zinc-400">Health Status</span>
              <Badge status={selected.status} pulse={selected.status !== 'healthy'} />
            </div>

            <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#0f1117] p-4">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Cpu className="h-4 w-4 text-cyan-400" />
                <span>Compute &amp; Storage Gauges</span>
              </div>
              <GaugeBar label="CPU Utilization" pct={selected.cpuPct} />
              <GaugeBar label="Memory Utilization" pct={selected.memPct} />
              <GaugeBar label="Disk Utilization" pct={selected.diskPct} />
            </div>

            {(selected.os || selected.ip || selected.region) && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0f1117] p-4">
                <div className="mb-2.5 flex items-center gap-2 font-semibold text-white">
                  <HardDrive className="h-4 w-4 text-emerald-400" />
                  <span>Host Metadata</span>
                </div>
                <dl className="space-y-1.5 font-mono">
                  {selected.os && (
                    <div className="flex justify-between">
                      <dt className="text-zinc-500">OS / Kernel</dt>
                      <dd className="text-zinc-200">{selected.os}</dd>
                    </div>
                  )}
                  {selected.ip && (
                    <div className="flex justify-between">
                      <dt className="text-zinc-500">IP Address</dt>
                      <dd className="text-zinc-200">{selected.ip}</dd>
                    </div>
                  )}
                  {selected.region && (
                    <div className="flex justify-between">
                      <dt className="text-zinc-500">Region / Zone</dt>
                      <dd className="text-zinc-200">
                        {selected.region} {selected.zone ? `(${selected.zone})` : ''}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            )}

            <div className="rounded-lg border border-white/[0.08] bg-[#0f1117] p-4">
              <div className="mb-2.5 font-semibold text-white">Telemetry &amp; Runtime Metrics</div>
              <dl className="space-y-2 font-mono">
                {Object.entries({ ...(selected.details || {}), ...(selected.metrics || {}) }).map(
                  ([k, v]) => (
                    <div
                      key={k}
                      className="flex justify-between gap-2 border-b border-white/[0.05] pb-1.5 last:border-0"
                    >
                      <dt className="text-zinc-400">{k}</dt>
                      <dd className="text-right text-cyan-300">{String(v)}</dd>
                    </div>
                  )
                )}
              </dl>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
