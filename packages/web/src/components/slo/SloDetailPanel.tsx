import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Calculator,
  CheckCircle2,
  Clock,
  Edit3,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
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
import { useChartTheme } from '../../theme/useChartTheme';
import type { AlertIncident } from '../../types';
import { fmt, fmtTime } from '../../utils/format';
import { Badge } from '../Badge';
import {
  deleteSlo,
  getSloHistory,
  listSloAlerts,
  type SloHistoryPoint,
  type SloHistoryRange,
  type SloStatus,
} from './api';
import {
  ERROR_BUDGET_POLICY_TIERS,
  GOOGLE_SRE_BURN_RATE_RULES,
  calculateErrorBudgetAllowance,
  evaluateBurnRateRule,
  formatBurnRate,
  formatHoursToExhaustion,
  formatInt,
  getBurnRateTextClass,
  getPolicyBarClass,
  getPolicyTextClass,
} from './sloUtils';

interface SloDetailPanelProps {
  slo: SloStatus;
  onClose: () => void;
  onEdit: (slo: SloStatus) => void;
  onDeleted: (deletedId: string) => void;
}

const RANGE_OPTIONS: readonly SloHistoryRange[] = ['1h', '24h', '7d', '30d'] as const;

function resolveSeriesColor(
  series: unknown,
  preferredKeys: string[],
  index: number,
  fallback: string
): string {
  if (Array.isArray(series)) {
    const val = series[index];
    return typeof val === 'string' && val.length > 0 ? val : fallback;
  }
  if (series && typeof series === 'object') {
    const rec = series as Record<string, unknown>;
    for (const key of preferredKeys) {
      if (typeof rec[key] === 'string' && (rec[key] as string).length > 0) {
        return rec[key] as string;
      }
    }
    const vals = Object.values(rec).filter((v): v is string => typeof v === 'string');
    if (vals[index]) return vals[index];
    if (vals[0]) return vals[0];
  }
  return fallback;
}

function formatAxisTs(ts: number | string, range: SloHistoryRange): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '—';
  if (range === '1h' || range === '24h') {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${date.toLocaleTimeString(
    [],
    { hour: '2-digit', minute: '2-digit', hour12: false }
  )}`;
}

function statusBadgeProps(status: SloStatus['status']): {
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

function alertBadgeProps(alertState: SloStatus['alertState']): {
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

export const SloDetailPanel: React.FC<SloDetailPanelProps> = ({
  slo,
  onClose,
  onEdit,
  onDeleted,
}) => {
  const chartTheme = useChartTheme();
  const budgetGradientId = useId();

  const [range, setRange] = useState<SloHistoryRange>('24h');
  const [historyPoints, setHistoryPoints] = useState<SloHistoryPoint[]>([]);
  const [historyStepSec, setHistoryStepSec] = useState<number>(0);
  const [historyLoading, setHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [relatedAlerts, setRelatedAlerts] = useState<AlertIncident[]>([]);
  const [alertsLoading, setAlertsLoading] = useState<boolean>(true);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadDetailData = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    setAlertsLoading(true);

    try {
      const [hist, alerts] = await Promise.all([
        getSloHistory(slo.id, range),
        listSloAlerts(slo.id).catch(() => [] as AlertIncident[]),
      ]);
      setHistoryPoints(hist.points ?? []);
      setHistoryStepSec(hist.stepSec ?? 0);
      setRelatedAlerts(alerts);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to load SLO history');
    } finally {
      setHistoryLoading(false);
      setAlertsLoading(false);
    }
  }, [slo.id, range]);

  useEffect(() => {
    loadDetailData();
  }, [loadDetailData]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteOpen, onClose]);

  const handleConfirmDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSlo(slo.id);
      onDeleted(slo.id);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete SLO');
      setDeleting(false);
    }
  };

  const chartData = useMemo(
    () =>
      historyPoints.map((pt) => ({
        ...pt,
        label: formatAxisTs(pt.ts, range),
      })),
    [historyPoints, range]
  );

  const sliDomain = useMemo<[number, number]>(() => {
    const vals = historyPoints
      .map((p) => p.sli)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const minVal = vals.length > 0 ? Math.min(...vals, slo.targetPercent) : slo.targetPercent;
    const lower = Math.max(0, Math.floor((minVal - 0.5) * 10) / 10);
    return [Math.min(lower, slo.targetPercent - 0.5), 100];
  }, [historyPoints, slo.targetPercent]);

  const budgetDomain = useMemo<[number, number]>(() => {
    const vals = historyPoints
      .map((p) => p.errorBudgetRemainingPercent)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const minVal = vals.length > 0 ? Math.min(...vals, 0) : 0;
    return [Math.min(0, Math.floor(minVal)), 100];
  }, [historyPoints]);

  const sliColor = resolveSeriesColor(chartTheme.series, ['emerald', 'primary', 'cyan'], 0, chartTheme.text);
  const targetLineColor = resolveSeriesColor(
    chartTheme.series,
    ['amber', 'warning', 'secondary'],
    2,
    chartTheme.mutedText
  );
  const budgetColor = resolveSeriesColor(
    chartTheme.series,
    ['cyan', 'secondary', 'emerald'],
    1,
    chartTheme.text
  );
  const dangerLineColor = resolveSeriesColor(
    chartTheme.series,
    ['rose', 'danger', 'critical'],
    3,
    chartTheme.mutedText
  );

  const budgetRemaining = Number.isFinite(slo.errorBudgetRemainingPercent)
    ? slo.errorBudgetRemainingPercent
    : 0;
  const clampedBudgetBar = Math.max(0, Math.min(100, budgetRemaining));
  const allowance = calculateErrorBudgetAllowance(slo.targetPercent, slo.windowDays);

  const statusProps = statusBadgeProps(slo.status);
  const alertProps = alertBadgeProps(slo.alertState);
  const activeTier = slo.policy?.tier;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="slo-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex h-full w-full max-w-5xl flex-col overflow-y-auto border-l border-pg-border-strong bg-pg-bg shadow-2xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-4 border-b border-pg-border bg-pg-surface px-6 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="slo-detail-title" className="truncate text-lg font-bold text-pg-text">
                {slo.name}
              </h2>
              <Badge
                status={statusProps.badgeStatus}
                label={statusProps.label}
                pulse={statusProps.pulse}
              />
              <Badge
                status={alertProps.badgeStatus}
                label={`ALERT: ${alertProps.label}`}
                pulse={alertProps.pulse}
              />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-pg-muted">
              <span className="text-pg-text">{slo.service}</span>
              <span>·</span>
              <span className="uppercase">{slo.type}</span>
              <span>·</span>
              <span>{slo.windowDays}d rolling window</span>
              {slo.type === 'latency' && (slo.effectiveThresholdMs || slo.thresholdMs) && (
                <>
                  <span>·</span>
                  <span className="text-cyan-300">
                    &lt;{slo.effectiveThresholdMs ?? slo.thresholdMs}ms
                    {slo.thresholdMs &&
                    slo.effectiveThresholdMs &&
                    slo.thresholdMs !== slo.effectiveThresholdMs
                      ? ` (from ${slo.thresholdMs}ms)`
                      : ''}
                  </span>
                </>
              )}
            </div>
            {slo.description && (
              <p className="mt-1.5 text-xs text-pg-subtle">{slo.description}</p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDetailData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => onEdit(slo)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-pg-border-strong hover:bg-pg-hover"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null);
                setConfirmDeleteOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail panel"
              className="rounded-lg p-1.5 text-pg-muted transition hover:bg-pg-hover hover:text-pg-text"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="space-y-6 p-6">
          {/* Active Alert Reason Callout */}
          {slo.alertReason && slo.alertState !== 'ok' && (
            <div
              className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs ${
                slo.alertState === 'page'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              }`}
            >
              <ShieldAlert
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  slo.alertState === 'page' ? 'text-rose-400' : 'text-amber-400'
                }`}
              />
              <div>
                <div className="font-semibold uppercase tracking-wide">
                  {slo.alertState === 'page' ? 'Paging Alert Active' : 'Ticket Alert Active'}
                </div>
                <div className="mt-0.5">{slo.alertReason}</div>
              </div>
            </div>
          )}

          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
              <div className="text-[11px] text-pg-muted">Current SLI</div>
              <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-xl font-bold text-pg-text">
                  {slo.currentSli !== null ? `${fmt(slo.currentSli, 3)}%` : '—'}
                </span>
                <span className="text-[11px] text-pg-subtle">
                  Target {fmt(slo.targetPercent, 2)}%
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
              <div className="text-[11px] text-pg-muted">Error Budget Remaining</div>
              <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
                <span className={`text-xl font-bold ${getPolicyTextClass(activeTier, budgetRemaining)}`}>
                  {fmt(budgetRemaining, 1)}%
                </span>
                <span className="text-[11px] text-pg-subtle">
                  {fmt(slo.errorBudgetConsumedPercent, 1)}% consumed
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all ${getPolicyBarClass(
                    activeTier,
                    budgetRemaining
                  )}`}
                  style={{ width: `${clampedBudgetBar}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
              <div className="text-[11px] text-pg-muted">Time to Exhaustion</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-xl font-bold text-pg-text tabular-nums">
                <Clock className="h-4 w-4 text-pg-subtle" />
                <span>{formatHoursToExhaustion(slo.timeToExhaustionHours)}</span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">
                At current burn velocity
              </div>
            </div>

            <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
              <div className="text-[11px] text-pg-muted">Data Coverage</div>
              <div className="mt-1 font-mono text-xl font-bold text-pg-text tabular-nums">
                {fmt(slo.dataCoverageHours, 1)}h
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">
                of {slo.windowDays * 24}h window ({formatInt(slo.totalEvents)} events)
              </div>
            </div>
          </div>

          {/* Trend & Burn-Down Charts */}
          <div className="rounded-xl border border-pg-border bg-pg-surface p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-pg-text">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  <span>SLI Trend &amp; Error Budget Burn-Down</span>
                </h3>
                <p className="text-[11px] text-pg-muted">
                  Historical telemetry buckets{' '}
                  {historyStepSec > 0 ? `(step: ${historyStepSec}s)` : ''}
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-pg-border bg-pg-bg p-0.5 font-mono text-xs">
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setRange(opt)}
                    className={`rounded-md px-2.5 py-1 transition ${
                      range === opt
                        ? 'bg-pg-elevated text-emerald-300 font-semibold'
                        : 'text-pg-muted hover:text-pg-text'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            {historyError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {historyError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* SLI Trend Chart */}
              <div className="min-w-0 rounded-xl border border-pg-border bg-pg-bg p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-pg-text">SLI Compliance (%)</span>
                  <span className="font-mono text-[11px] text-amber-300">
                    Target: {fmt(slo.targetPercent, 2)}%
                  </span>
                </div>
                <div className="h-64 w-full min-w-0">
                  {historyLoading && chartData.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-pg-subtle">
                      Loading SLI series...
                    </div>
                  ) : chartData.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-pg-subtle">
                      No historical samples in selected range
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                        <XAxis
                          dataKey="label"
                          stroke={chartTheme.axis}
                          tick={{ fill: chartTheme.mutedText, fontSize: 10 }}
                          minTickGap={24}
                        />
                        <YAxis
                          domain={sliDomain}
                          stroke={chartTheme.axis}
                          tick={{ fill: chartTheme.mutedText, fontSize: 10 }}
                          tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                          width={48}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: chartTheme.tooltipBg,
                            borderColor: chartTheme.tooltipBorder,
                            color: chartTheme.text,
                            fontSize: '12px',
                            borderRadius: '8px',
                          }}
                          formatter={(value: unknown) =>
                            typeof value === 'number' ? [`${value.toFixed(3)}%`, 'SLI'] : ['—', 'SLI']
                          }
                        />
                        <ReferenceLine
                          y={slo.targetPercent}
                          stroke={targetLineColor}
                          strokeDasharray="4 4"
                          label={{
                            value: `Target ${slo.targetPercent}%`,
                            position: 'insideTopRight',
                            fill: targetLineColor,
                            fontSize: 10,
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="sli"
                          name="SLI %"
                          stroke={sliColor}
                          strokeWidth={2}
                          dot={false}
                          connectNulls={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              {/* Error Budget Burn-Down Chart */}
              <div className="min-w-0 rounded-xl border border-pg-border bg-pg-bg p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-pg-text">Error Budget Burn-Down (%)</span>
                  <span className="font-mono text-[11px] text-cyan-300">
                    Remaining: {fmt(budgetRemaining, 1)}%
                  </span>
                </div>
                <div className="h-64 w-full min-w-0">
                  {historyLoading && chartData.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-pg-subtle">
                      Loading burn-down series...
                    </div>
                  ) : chartData.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-pg-subtle">
                      No error budget samples in selected range
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id={budgetGradientId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={budgetColor} stopOpacity={0.35} />
                            <stop offset="95%" stopColor={budgetColor} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                        <XAxis
                          dataKey="label"
                          stroke={chartTheme.axis}
                          tick={{ fill: chartTheme.mutedText, fontSize: 10 }}
                          minTickGap={24}
                        />
                        <YAxis
                          domain={budgetDomain}
                          stroke={chartTheme.axis}
                          tick={{ fill: chartTheme.mutedText, fontSize: 10 }}
                          tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                          width={44}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: chartTheme.tooltipBg,
                            borderColor: chartTheme.tooltipBorder,
                            color: chartTheme.text,
                            fontSize: '12px',
                            borderRadius: '8px',
                          }}
                          formatter={(value: unknown) =>
                            typeof value === 'number'
                              ? [`${value.toFixed(1)}%`, 'Remaining Budget']
                              : ['—', 'Remaining Budget']
                          }
                        />
                        <ReferenceLine
                          y={10}
                          stroke={targetLineColor}
                          strokeDasharray="3 3"
                          label={{
                            value: 'Freeze 10%',
                            position: 'insideTopRight',
                            fill: targetLineColor,
                            fontSize: 10,
                          }}
                        />
                        <ReferenceLine y={0} stroke={dangerLineColor} strokeDasharray="4 4" />
                        <Area
                          type="monotone"
                          dataKey="errorBudgetRemainingPercent"
                          name="Remaining Budget %"
                          stroke={budgetColor}
                          strokeWidth={2}
                          fill={`url(#${budgetGradientId})`}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Window Burn-Rate Rule Table */}
          <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-pg-text">
                  Google SRE Multi-Window Burn-Rate Rules
                </h3>
                <p className="text-[11px] text-pg-muted">
                  Dual-window evaluation pairs long-window consumption with short-window confirmation to suppress false positives
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border font-mono text-[11px] text-pg-subtle">
                    <th className="py-2 pr-3 font-medium">Rule</th>
                    <th className="py-2 pr-3 font-medium">Condition</th>
                    <th className="py-2 pr-3 font-medium">Current Windows</th>
                    <th className="py-2 pr-3 font-medium">Severity</th>
                    <th className="py-2 text-right font-medium">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {GOOGLE_SRE_BURN_RATE_RULES.map((rule) => {
                    const evalResult = evaluateBurnRateRule(slo, rule);
                    return (
                      <tr key={rule.id} className="transition hover:bg-pg-hover">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-pg-text">{rule.name}</div>
                          <div className="text-[11px] text-pg-subtle">{rule.budgetConsumedNote}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-pg-muted">
                          {rule.expression}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums">
                          <span className="text-pg-subtle">{rule.longWindow}: </span>
                          <span className={getBurnRateTextClass(evalResult.longValue)}>
                            {formatBurnRate(evalResult.longValue)}
                          </span>
                          <span className="mx-1.5 text-pg-subtle">|</span>
                          <span className="text-pg-subtle">{rule.shortWindow}: </span>
                          <span className={getBurnRateTextClass(evalResult.shortValue)}>
                            {formatBurnRate(evalResult.shortValue)}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge
                            status={rule.severity === 'page' ? 'critical' : 'warning'}
                            label={rule.severity.toUpperCase()}
                          />
                        </td>
                        <td className="py-2.5 text-right">
                          {!evalResult.hasData ? (
                            <Badge status="neutral" label="NO DATA" />
                          ) : evalResult.active ? (
                            <Badge status="firing" label="FIRING" pulse />
                          ) : (
                            <Badge status="ok" label="OK" />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Error Budget Policy Guidance + Error Budget Math Breakdown */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Error Budget Policy Guidance Table */}
            <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-pg-text">Error Budget Policy Tiers</h3>
                <p className="text-[11px] text-pg-muted">
                  Current action:{' '}
                  <span className="font-mono font-semibold text-cyan-300">
                    {slo.policy?.action || slo.policyAction}
                  </span>
                </p>
              </div>
              <div className="space-y-2">
                {ERROR_BUDGET_POLICY_TIERS.map((tierDef) => {
                  const isCurrent = activeTier === tierDef.tier;
                  return (
                    <div
                      key={tierDef.tier}
                      className={`rounded-lg border p-3 transition ${
                        isCurrent
                          ? 'border-cyan-500/50 bg-cyan-500/10'
                          : 'border-pg-border bg-pg-bg opacity-80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-pg-text">
                            {tierDef.title}
                          </span>
                          <span className="font-mono text-[10px] text-pg-subtle">
                            ({tierDef.thresholdLabel})
                          </span>
                        </div>
                        {isCurrent && <Badge status="live" label="ACTIVE TIER" />}
                      </div>
                      <p className="mt-1 text-[11px] text-pg-muted">{tierDef.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Error Budget Math Breakdown */}
            <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
              <div className="mb-3 flex items-center gap-2">
                <Calculator className="h-4 w-4 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-semibold text-pg-text">Error Budget Math Breakdown</h3>
                  <p className="text-[11px] text-pg-muted">
                    Event-based budget accounting across the {slo.windowDays}-day compliance window
                  </p>
                </div>
              </div>

              <dl className="divide-y divide-pg-border font-mono text-xs tabular-nums">
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Objective Target</dt>
                  <dd className="font-semibold text-pg-text">{fmt(slo.targetPercent, 3)}%</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Compliance Window</dt>
                  <dd className="text-pg-text">
                    {slo.windowDays} days ({allowance.formattedDowntime} max bad time)
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Total Events Observed</dt>
                  <dd className="font-semibold text-pg-text">{formatInt(slo.totalEvents)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Good Events</dt>
                  <dd className="font-semibold text-emerald-400">{formatInt(slo.goodEvents)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Bad Events</dt>
                  <dd
                    className={`font-semibold ${
                      slo.badEvents > slo.allowedBadEvents ? 'text-rose-400' : 'text-amber-300'
                    }`}
                  >
                    {formatInt(slo.badEvents)}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Allowed Bad Events</dt>
                  <dd className="text-pg-text">{formatInt(slo.allowedBadEvents)}</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Error Budget Consumed</dt>
                  <dd className="text-pg-text">{fmt(slo.errorBudgetConsumedPercent, 2)}%</dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Error Budget Remaining</dt>
                  <dd className={getPolicyTextClass(activeTier, budgetRemaining)}>
                    {fmt(budgetRemaining, 2)}%
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-pg-muted">Time to Exhaustion</dt>
                  <dd className="text-pg-text">
                    {formatHoursToExhaustion(slo.timeToExhaustionHours)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Related Alerts */}
          <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-pg-text">Related SLO Alerts</h3>
              </div>
              <span className="font-mono text-[11px] text-pg-subtle">
                {relatedAlerts.length} incident{relatedAlerts.length === 1 ? '' : 's'}
              </span>
            </div>

            {alertsLoading ? (
              <div className="py-4 text-center text-xs text-pg-subtle">Loading alerts...</div>
            ) : relatedAlerts.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-3.5 py-3 text-xs text-pg-muted">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>No alerts fired for this SLO (`labels.sloId === {slo.id}`).</span>
              </div>
            ) : (
              <div className="space-y-2">
                {relatedAlerts.map((inc) => (
                  <div
                    key={inc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pg-border bg-pg-bg px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-pg-text">{inc.name}</span>
                        <Badge status={inc.severity} label={inc.severity} />
                        <Badge
                          status={inc.status}
                          label={inc.status}
                          pulse={inc.status === 'firing'}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-pg-muted">{inc.message}</p>
                    </div>
                    <div className="text-right font-mono text-[11px] text-pg-subtle tabular-nums">
                      <div>
                        val {fmt(inc.value, 2)} / thr {fmt(inc.threshold, 2)}
                      </div>
                      <div>{fmtTime(inc.firedAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Delete Confirmation Dialog */}
        {confirmDeleteOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-pg-border-strong bg-pg-surface p-5 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-pg-text">Delete Service Level Objective?</h4>
                  <p className="mt-1 text-xs text-pg-muted">
                    This will permanently remove{' '}
                    <strong className="text-pg-text">{slo.name}</strong> ({slo.service}) and stop
                    burn-rate evaluation for this objective.
                  </p>
                </div>
              </div>

              {deleteError && (
                <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {deleteError}
                </div>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                  className="rounded-lg border border-pg-border px-3.5 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : 'Delete SLO'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
