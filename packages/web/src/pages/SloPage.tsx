import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plus, RefreshCw, Target, X } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { usePulseGrid } from '../context/PulseGridContext';
import type { SloStatus } from '../types';
import { fmt } from '../utils/format';

export const SloPage: React.FC = () => {
  const { overview } = usePulseGrid();
  const [slos, setSlos] = useState<SloStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [service, setService] = useState('shoplite-api');
  const [type, setType] = useState<'availability' | 'latency'>('availability');
  const [targetPercent, setTargetPercent] = useState(99.9);
  const [windowDays, setWindowDays] = useState(30);
  const [thresholdMs, setThresholdMs] = useState(250);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadSlos = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getSlos();
      setSlos(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSlos();
  }, [loadSlos]);

  const serviceOptions = useMemo(() => {
    const set = new Set<string>([
      'api-gateway',
      'auth-service',
      'checkout-service',
      'payments-service',
      'inventory-service',
    ]);
    for (const s of overview?.services ?? []) set.add(s.name);
    for (const s of slos) set.add(s.service);
    return Array.from(set).sort();
  }, [overview?.services, slos]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await api.createSlo({
        name: name.trim() || `${service} ${type} SLO`,
        service,
        type,
        targetPercent: Number(targetPercent),
        windowDays: Number(windowDays) || 30,
        ...(type === 'latency' ? { thresholdMs: Number(thresholdMs) || 250 } : {}),
      });
      setModalOpen(false);
      setName('');
      await loadSlos();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create SLO');
    } finally {
      setSubmitting(false);
    }
  };

  const fastBurning = slos.filter(
    (s) => (s.burnRate5m ?? 0) >= 2 || (s.errorBudgetRemainingPercent ?? 100) < 25
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Target className="h-5 w-5 text-emerald-400" />
            <span>SLOs, Error Budgets &amp; Burn-Rate Matrix</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Availability and latency objectives with 5m / 1h / 6h multi-window burn-rate alerting
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadSlos}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Create SLO</span>
          </button>
        </div>
      </div>

      {/* Error Budget Policy Alert Banner */}
      {fastBurning.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <strong>Error Budget Policy Triggered:</strong>{' '}
              {fastBurning.map((s) => s.name).join(', ')} exceeding fast-burn threshold. Freeze
              non-critical feature rollouts until burn rate stabilizes &lt; 1.0x.
            </div>
          </div>
          <Badge status="warning" label="POLICY: FREEZE NON-CRITICAL DEPLOYS" />
        </div>
      )}

      {/* SLO Cards */}
      {loading && slos.length === 0 ? (
        <div className="py-12 text-center text-xs text-zinc-500">Loading SLOs...</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {slos.map((slo) => {
            const budgetRaw = slo.errorBudgetRemainingPercent ?? 0;
            const budget = Number.isFinite(budgetRaw) ? Math.max(0, Math.min(100, budgetRaw)) : 0;
            const barColor =
              budget < 20 ? 'bg-rose-500' : budget < 50 ? 'bg-amber-400' : 'bg-emerald-400';
            const badgeStatus = slo.compliant
              ? 'healthy'
              : budget < 20
              ? 'critical'
              : 'degraded';

            return (
              <div
                key={slo.id}
                className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-white">{slo.name}</h3>
                      <Badge
                        status={badgeStatus}
                        label={slo.compliant ? 'COMPLIANT' : 'BREACHING'}
                        pulse={!slo.compliant}
                      />
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-400">
                      {slo.service} · {slo.type.toUpperCase()} · {slo.windowDays}d window
                      {slo.thresholdMs ? ` · <${slo.thresholdMs}ms` : ''}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-lg font-bold text-white">{fmt(slo.currentSli, 2)}%</div>
                    <div className="text-[10px] text-zinc-500">
                      Target {fmt(slo.targetPercent, 2)}%
                    </div>
                  </div>
                </div>

                {/* Error Budget Remaining Bar */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="text-zinc-400">Error Budget Remaining</span>
                    <span
                      className={
                        budget < 20
                          ? 'text-rose-400 font-semibold'
                          : budget < 50
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                      }
                    >
                      {fmt(budget, 1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full rounded-full transition-all ${barColor}`}
                      style={{ width: `${budget}%` }}
                    />
                  </div>
                </div>

                {/* 5m / 1h / 6h Burn-Rate Matrix */}
                <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                  {[
                    { label: '5m Burn', val: slo.burnRate5m },
                    { label: '1h Burn', val: slo.burnRate1h },
                    { label: '6h Burn', val: slo.burnRate6h },
                  ].map((b) => (
                    <div
                      key={b.label}
                      className="rounded-lg border border-white/[0.06] bg-[#09090b] p-2.5 text-center"
                    >
                      <div className="text-[10px] text-zinc-500">{b.label}</div>
                      <div
                        className={`mt-0.5 font-semibold ${
                          (b.val ?? 0) >= 6
                            ? 'text-rose-400'
                            : (b.val ?? 0) >= 2
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                        }`}
                      >
                        {fmt(b.val, 2)}x
                      </div>
                    </div>
                  ))}
                </div>

                {slo.policyAction && (
                  <div className="rounded-lg border border-white/[0.06] bg-[#09090b] px-3 py-2 font-mono text-[11px] text-zinc-300">
                    Policy: <span className="text-cyan-300">{slo.policyAction}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create SLO Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-white/15 bg-[#0f1117] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h2 className="text-sm font-bold text-white">Create Service Level Objective</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block text-zinc-400">SLO Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Checkout API Availability 99.9%"
                  className="w-full rounded-lg border border-white/10 bg-[#09090b] px-3 py-2 text-zinc-100 outline-none focus:border-emerald-500/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-zinc-400">Service</label>
                  <select
                    value={service}
                    onChange={(e) => setService(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-2 font-mono text-zinc-100 outline-none"
                  >
                    {serviceOptions.map((svc) => (
                      <option key={svc} value={svc}>
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-zinc-400">SLI Type</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as 'availability' | 'latency')}
                    className="w-full rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-2 font-mono text-zinc-100 outline-none"
                  >
                    <option value="availability">Availability</option>
                    <option value="latency">Latency</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-zinc-400">Target (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={50}
                    max={99.999}
                    value={targetPercent}
                    onChange={(e) => setTargetPercent(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/10 bg-[#09090b] px-3 py-2 font-mono text-zinc-100 outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Compliance Window</label>
                  <select
                    value={windowDays}
                    onChange={(e) => setWindowDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-2 font-mono text-zinc-100 outline-none"
                  >
                    <option value={7}>7 days</option>
                    <option value={28}>28 days</option>
                    <option value={30}>30 days</option>
                  </select>
                </div>
              </div>

              {type === 'latency' && (
                <div>
                  <label className="mb-1 block text-zinc-400">Latency Threshold (ms)</label>
                  <input
                    type="number"
                    min={10}
                    value={thresholdMs}
                    onChange={(e) => setThresholdMs(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/10 bg-[#09090b] px-3 py-2 font-mono text-zinc-100 outline-none"
                  />
                </div>
              )}

              {formError && (
                <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-emerald-500 px-4 py-1.5 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {submitting ? 'Creating...' : 'Create SLO'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
