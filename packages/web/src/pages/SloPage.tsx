import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Info,
  Plus,
  RefreshCw,
  ShieldAlert,
  Target,
  Terminal,
} from 'lucide-react';
import { Badge } from '../components/Badge';
import {
  getSlo,
  listSloServices,
  listSlos,
  type SloHealthStatus,
  type SloServiceSummary,
  type SloStatus,
} from '../components/slo/api';
import { SloDetailPanel } from '../components/slo/SloDetailPanel';
import { SloWizardModal } from '../components/slo/SloWizardModal';
import {
  BURN_RATE_WINDOWS,
  formatBurnRate,
  formatHoursToExhaustion,
  formatInt,
  getBurnRateTextClass,
  getBurnRateValue,
  getPolicyBarClass,
  getPolicyTextClass,
} from '../components/slo/sloUtils';
import { fmt } from '../utils/format';

type StatusFilter = 'all' | SloHealthStatus | 'paging';

function statusBadgeMeta(status: SloHealthStatus): {
  badgeStatus: string;
  label: string;
  pulse: boolean;
} {
  switch (status) {
    case 'healthy':
      return { badgeStatus: 'healthy', label: 'HEALTHY', pulse: false };
    case 'at_risk':
      return { badgeStatus: 'warning', label: 'AT RISK', pulse: false };
    case 'breaching':
      return { badgeStatus: 'critical', label: 'BREACHING', pulse: true };
    case 'no_data':
    default:
      return { badgeStatus: 'neutral', label: 'NO DATA', pulse: false };
  }
}

function alertBadgeMeta(alertState: SloStatus['alertState']): {
  badgeStatus: string;
  label: string;
  pulse: boolean;
} {
  switch (alertState) {
    case 'page':
      return { badgeStatus: 'firing', label: 'PAGE', pulse: true };
    case 'ticket':
      return { badgeStatus: 'warning', label: 'TICKET', pulse: false };
    case 'ok':
    default:
      return { badgeStatus: 'ok', label: 'OK', pulse: false };
  }
}

export const SloPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedSloId = searchParams.get('slo');

  const [slos, setSlos] = useState<SloStatus[]>([]);
  const [discoveredServices, setDiscoveredServices] = useState<SloServiceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [serviceFilter, setServiceFilter] = useState<string>('all');

  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingSlo, setEditingSlo] = useState<SloStatus | null>(null);
  const [deepLinkedSlo, setDeepLinkedSlo] = useState<SloStatus | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sloList, serviceList] = await Promise.all([
        listSlos(),
        listSloServices().catch(() => [] as SloServiceSummary[]),
      ]);
      setSlos(sloList);
      setDiscoveredServices(serviceList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SLOs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Resolve deep-linked ?slo=<id> even if not yet present in current list
  useEffect(() => {
    if (!selectedSloId) {
      setDeepLinkedSlo(null);
      return;
    }
    const found = slos.find((s) => s.id === selectedSloId);
    if (found) {
      setDeepLinkedSlo(found);
      return;
    }
    let active = true;
    getSlo(selectedSloId)
      .then((item) => {
        if (active) setDeepLinkedSlo(item);
      })
      .catch(() => {
        if (active) setDeepLinkedSlo(null);
      });
    return () => {
      active = false;
    };
  }, [selectedSloId, slos]);

  const counts = useMemo(() => {
    let healthy = 0;
    let atRisk = 0;
    let breaching = 0;
    let noData = 0;
    let paging = 0;
    for (const slo of slos) {
      if (slo.status === 'healthy') healthy += 1;
      else if (slo.status === 'at_risk') atRisk += 1;
      else if (slo.status === 'breaching') breaching += 1;
      else if (slo.status === 'no_data') noData += 1;
      if (slo.alertState === 'page') paging += 1;
    }
    return {
      total: slos.length,
      healthy,
      atRisk,
      breaching,
      noData,
      paging,
    };
  }, [slos]);

  const serviceFilterOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of slos) names.add(s.service);
    for (const s of discoveredServices) names.add(s.name);
    return Array.from(names).sort();
  }, [slos, discoveredServices]);

  const filteredSlos = useMemo(() => {
    return slos.filter((slo) => {
      if (serviceFilter !== 'all' && slo.service !== serviceFilter) return false;
      if (statusFilter === 'paging') return slo.alertState === 'page';
      if (statusFilter !== 'all' && slo.status !== statusFilter) return false;
      return true;
    });
  }, [slos, statusFilter, serviceFilter]);

  const pagingSlos = useMemo(() => slos.filter((s) => s.alertState === 'page'), [slos]);
  const hasNoDataSlos = useMemo(
    () => !loading && (slos.length === 0 || slos.some((s) => s.status === 'no_data')),
    [loading, slos]
  );

  const openDetail = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('slo', id);
    setSearchParams(next);
  };

  const closeDetail = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('slo');
    setSearchParams(next);
  };

  const handleSaved = async (saved: SloStatus) => {
    setWizardOpen(false);
    setEditingSlo(null);
    await loadData();
    if (selectedSloId === saved.id) {
      setDeepLinkedSlo(saved);
    }
  };

  const handleDeleted = async (deletedId: string) => {
    if (selectedSloId === deletedId) {
      closeDetail();
    }
    await loadData();
  };

  const summaryCards: Array<{
    key: StatusFilter;
    label: string;
    value: number;
    valueClass: string;
  }> = [
    { key: 'all', label: 'Total SLOs', value: counts.total, valueClass: 'text-pg-text' },
    { key: 'healthy', label: 'Healthy', value: counts.healthy, valueClass: 'text-emerald-400' },
    { key: 'at_risk', label: 'At Risk', value: counts.atRisk, valueClass: 'text-amber-300' },
    { key: 'breaching', label: 'Breaching', value: counts.breaching, valueClass: 'text-rose-400' },
    { key: 'no_data', label: 'No Data', value: counts.noData, valueClass: 'text-pg-muted' },
    { key: 'paging', label: 'Paging', value: counts.paging, valueClass: 'text-rose-400' },
  ];

  const filterChips: Array<{ key: StatusFilter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: counts.total },
    { key: 'healthy', label: 'Healthy', count: counts.healthy },
    { key: 'at_risk', label: 'At Risk', count: counts.atRisk },
    { key: 'breaching', label: 'Breaching', count: counts.breaching },
    { key: 'no_data', label: 'No Data', count: counts.noData },
    { key: 'paging', label: 'Paging', count: counts.paging },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <Target className="h-5 w-5 text-emerald-400" />
            <span>SLOs, Error Budgets &amp; Burn-Rate Matrix</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Google SRE multi-window burn-rate alerting, error-budget math, and release policy tiers
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-pg-border-strong hover:bg-pg-hover"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingSlo(null);
              setWizardOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create SLO</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {summaryCards.map((card) => {
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setStatusFilter(card.key)}
              className={`rounded-xl border p-3.5 text-left transition ${
                active
                  ? 'border-emerald-500/45 bg-pg-elevated'
                  : 'border-pg-border bg-pg-surface hover:border-pg-border-strong'
              }`}
            >
              <div className="text-[11px] font-medium text-pg-muted">{card.label}</div>
              <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${card.valueClass}`}>
                {card.value}
              </div>
            </button>
          );
        })}
      </div>

      {/* Paging Alert Banner */}
      {pagingSlos.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <strong>Multi-Window Page Alert Active:</strong>{' '}
              {pagingSlos.map((s) => s.name).join(', ')} exceeded fast-burn thresholds (
              <code className="font-mono">1h &gt; 14.4x &amp;&amp; 5m &gt; 14.4x</code> or{' '}
              <code className="font-mono">6h &gt; 6x &amp;&amp; 30m &gt; 6x</code>). Check error
              budget policies before shipping changes.
            </div>
          </div>
          <Badge status="firing" label={`${pagingSlos.length} PAGING`} pulse />
        </div>
      )}

      {/* No-Data Onboarding Banner */}
      {hasNoDataSlos && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 px-4 py-3.5 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div className="space-y-1 text-pg-muted">
                <div className="font-semibold text-pg-text">
                  {slos.length === 0
                    ? 'No SLOs configured yet — create an objective or ingest OTLP telemetry'
                    : 'Some SLOs are awaiting telemetry data (status: NO DATA)'}
                </div>
                <p>
                  PulseGrid computes availability and latency SLIs from incoming OpenTelemetry spans
                  matching each SLO&apos;s <code className="font-mono text-cyan-300">service.name</code>.
                  Send OTLP traces to{' '}
                  <code className="font-mono text-pg-text">POST /v1/traces</code> (port{' '}
                  <code className="font-mono text-pg-text">4318</code>) or enable{' '}
                  <strong className="text-pg-text">ShopLite / Demo Workload</strong> traffic in the
                  control plane header to populate live SLI trends and 7-window burn rates.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-cyan-300">
              <Terminal className="h-3.5 w-3.5" />
              <span>OTLP HTTP :4318 /v1/traces</span>
            </div>
          </div>
        </div>
      )}

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterChips.map((chip) => {
            const active = statusFilter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                onClick={() => setStatusFilter(chip.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                }`}
              >
                <span>{chip.label}</span>
                <span className="font-mono text-[10px] opacity-80">{chip.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="slo-service-filter" className="text-pg-muted">
            Service:
          </label>
          <select
            id="slo-service-filter"
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none focus:border-emerald-500/60"
          >
            <option value="all">All services ({serviceFilterOptions.length})</option>
            {serviceFilterOptions.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* SLO Cards Grid */}
      {loading && slos.length === 0 ? (
        <div className="rounded-xl border border-pg-border bg-pg-surface py-14 text-center text-xs text-pg-muted">
          Loading Service Level Objectives...
        </div>
      ) : filteredSlos.length === 0 ? (
        <div className="rounded-xl border border-pg-border bg-pg-surface py-14 text-center space-y-3">
          <div className="text-sm font-semibold text-pg-text">No SLOs match the active filters</div>
          <p className="text-xs text-pg-muted">
            Adjust status or service filters, or create a new Service Level Objective.
          </p>
          <div className="flex justify-center gap-2">
            {(statusFilter !== 'all' || serviceFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setServiceFilter('all');
                }}
                className="rounded-lg border border-pg-border bg-pg-bg px-3 py-1.5 text-xs font-medium text-pg-text hover:border-pg-border-strong"
              >
                Reset filters
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEditingSlo(null);
                setWizardOpen(true);
              }}
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              + Create SLO
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {filteredSlos.map((slo) => {
            const budgetRaw = Number.isFinite(slo.errorBudgetRemainingPercent)
              ? slo.errorBudgetRemainingPercent
              : 0;
            const clampedBar = Math.max(0, Math.min(100, budgetRaw));
            const tier = slo.policy?.tier;
            const sBadge = statusBadgeMeta(slo.status);
            const aBadge = alertBadgeMeta(slo.alertState);
            const isSelected = selectedSloId === slo.id;

            return (
              <article
                key={slo.id}
                onClick={() => openDetail(slo.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openDetail(slo.id);
                  }
                }}
                tabIndex={0}
                role="button"
                className={`group cursor-pointer rounded-xl border p-4 space-y-4 transition outline-none ${
                  isSelected
                    ? 'border-emerald-500/60 bg-pg-elevated'
                    : 'border-pg-border bg-pg-surface hover:border-pg-border-strong hover:bg-pg-elevated'
                }`}
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-sm font-semibold text-pg-text group-hover:text-emerald-300 transition">
                        {slo.name}
                      </h2>
                      <Badge
                        status={sBadge.badgeStatus}
                        label={sBadge.label}
                        pulse={sBadge.pulse}
                      />
                      <Badge
                        status={aBadge.badgeStatus}
                        label={aBadge.label}
                        pulse={aBadge.pulse}
                      />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-pg-muted">
                      <span className="text-pg-text">{slo.service}</span>
                      <span>·</span>
                      <span className="uppercase">{slo.type}</span>
                      <span>·</span>
                      <span>{slo.windowDays}d window</span>
                      {slo.type === 'latency' && (slo.effectiveThresholdMs || slo.thresholdMs) && (
                        <>
                          <span>·</span>
                          <span className="text-cyan-300">
                            &lt;{slo.effectiveThresholdMs ?? slo.thresholdMs}ms
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="flex items-center justify-end gap-1 text-lg font-bold text-pg-text">
                      <span>{slo.currentSli !== null ? `${fmt(slo.currentSli, 2)}%` : '—'}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-pg-subtle opacity-0 transition group-hover:opacity-100" />
                    </div>
                    <div className="text-[10px] text-pg-subtle">
                      Target {fmt(slo.targetPercent, 2)}%
                    </div>
                  </div>
                </div>

                {/* Error Budget Remaining Bar */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="text-pg-muted">Error Budget Remaining</span>
                    <span className={getPolicyTextClass(tier, budgetRaw)}>
                      {slo.status === 'no_data' ? '—' : `${fmt(budgetRaw, 1)}%`}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full rounded-full transition-all ${getPolicyBarClass(
                        tier,
                        budgetRaw
                      )}`}
                      style={{ width: `${slo.status === 'no_data' ? 0 : clampedBar}%` }}
                    />
                  </div>
                </div>

                {/* Operational Stats Row */}
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                  <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-2">
                    <div className="text-[10px] text-pg-subtle">Good / Bad Events</div>
                    <div className="mt-0.5 truncate font-semibold text-pg-text">
                      <span className="text-emerald-400">{formatInt(slo.goodEvents)}</span>
                      <span className="text-pg-subtle"> / </span>
                      <span className={slo.badEvents > 0 ? 'text-rose-400' : 'text-pg-muted'}>
                        {formatInt(slo.badEvents)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-2">
                    <div className="flex items-center gap-1 text-[10px] text-pg-subtle">
                      <Clock className="h-3 w-3" />
                      <span>Time to Exhaustion</span>
                    </div>
                    <div className="mt-0.5 truncate font-semibold text-pg-text">
                      {formatHoursToExhaustion(slo.timeToExhaustionHours)}
                    </div>
                  </div>

                  <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-2">
                    <div className="text-[10px] text-pg-subtle">Coverage</div>
                    <div className="mt-0.5 truncate font-semibold text-pg-text">
                      {fmt(slo.dataCoverageHours, 1)}h / {slo.windowDays * 24}h
                    </div>
                  </div>
                </div>

                {/* Compact 7-Window Burn-Rate Matrix */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-pg-subtle">
                    <span>7-Window Burn-Rate Matrix</span>
                    <span className="font-mono normal-case text-pg-muted">
                      1x = nominal budget pace
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5 font-mono text-[11px] tabular-nums">
                    {BURN_RATE_WINDOWS.map((win) => {
                      const val = getBurnRateValue(slo, win);
                      return (
                        <div
                          key={win}
                          className="rounded-lg border border-pg-border bg-pg-bg px-1 py-1.5 text-center"
                        >
                          <div className="text-[10px] text-pg-subtle">{win}</div>
                          <div className={`mt-0.5 ${getBurnRateTextClass(val)}`}>
                            {formatBurnRate(val)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Policy Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pg-border bg-pg-bg px-3 py-2 font-mono text-[11px]">
                  <span className="text-pg-muted">
                    Policy:{' '}
                    <span className="font-semibold text-cyan-300">
                      {slo.policy?.action || slo.policyAction}
                    </span>
                  </span>
                  <span className="text-[10px] text-pg-subtle">
                    Click for trends, burn-rate rules &amp; budget math
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Detail Slide-Over Panel */}
      {deepLinkedSlo && (
        <SloDetailPanel
          slo={deepLinkedSlo}
          onClose={closeDetail}
          onEdit={(target) => {
            setEditingSlo(target);
            setWizardOpen(true);
          }}
          onDeleted={handleDeleted}
        />
      )}

      {/* Create / Edit SLO Wizard Modal */}
      <SloWizardModal
        open={wizardOpen}
        initialSlo={editingSlo}
        onClose={() => {
          setWizardOpen(false);
          setEditingSlo(null);
        }}
        onSaved={handleSaved}
      />
    </div>
  );
};
