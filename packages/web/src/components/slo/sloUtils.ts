import type {
  SloBurnRateWindow,
  SloPolicyTier,
  SloStatus,
} from './api';

export const HISTOGRAM_BOUNDS_MS = [
  25, 50, 100, 200, 250, 300, 500, 750, 1000, 1500, 2000, 2500, 5000, 10000,
] as const;

export const BURN_RATE_WINDOWS: readonly SloBurnRateWindow[] = [
  '5m',
  '30m',
  '1h',
  '2h',
  '6h',
  '24h',
  '72h',
] as const;

export interface BurnRateRuleDef {
  id: string;
  name: string;
  severity: 'page' | 'ticket';
  longWindow: SloBurnRateWindow;
  longThreshold: number;
  shortWindow: SloBurnRateWindow;
  shortThreshold: number;
  shortAltThreshold?: number;
  expression: string;
  budgetConsumedNote: string;
}

export const GOOGLE_SRE_BURN_RATE_RULES: readonly BurnRateRuleDef[] = [
  {
    id: 'fast-burn-1h',
    name: 'Fast Burn (Page)',
    severity: 'page',
    longWindow: '1h',
    longThreshold: 14.4,
    shortWindow: '5m',
    shortThreshold: 14.4,
    expression: '1h > 14.4x && 5m > 14.4x',
    budgetConsumedNote: '2% of 30d budget in 1h',
  },
  {
    id: 'medium-burn-6h',
    name: 'Medium Burn (Page)',
    severity: 'page',
    longWindow: '6h',
    longThreshold: 6,
    shortWindow: '30m',
    shortThreshold: 6,
    expression: '6h > 6x && 30m > 6x',
    budgetConsumedNote: '5% of 30d budget in 6h',
  },
  {
    id: 'slow-burn-24h',
    name: 'Elevated Burn (Ticket)',
    severity: 'ticket',
    longWindow: '24h',
    longThreshold: 3,
    shortWindow: '2h',
    shortThreshold: 3,
    shortAltThreshold: 2,
    expression: '24h > 3x && 2h > 2x/3x',
    budgetConsumedNote: '10% of 30d budget in 24h',
  },
  {
    id: 'sustained-burn-72h',
    name: 'Sustained Burn (Ticket)',
    severity: 'ticket',
    longWindow: '72h',
    longThreshold: 1,
    shortWindow: '6h',
    shortThreshold: 1,
    expression: '72h > 1x && 6h > 1x',
    budgetConsumedNote: '10% of 30d budget in 72h',
  },
] as const;

export interface PolicyTierDef {
  tier: SloPolicyTier;
  thresholdLabel: string;
  title: string;
  description: string;
}

export const ERROR_BUDGET_POLICY_TIERS: readonly PolicyTierDef[] = [
  {
    tier: 'normal',
    thresholdLabel: '>= 50% remaining',
    title: 'Normal Velocity',
    description: 'Normal development velocity; standard release cadence and feature rollouts.',
  },
  {
    tier: 'caution',
    thresholdLabel: '25% – 50% remaining',
    title: 'Caution',
    description: 'Consider postponing risky changes; increase canary scrutiny and regression checks.',
  },
  {
    tier: 'freeze_non_critical',
    thresholdLabel: '10% – 25% remaining',
    title: 'Freeze Non-Critical',
    description: 'Freeze non-critical changes; prioritize reliability hardening and error-rate reduction.',
  },
  {
    tier: 'feature_freeze',
    thresholdLabel: '< 10% remaining',
    title: 'Feature Freeze',
    description: 'Feature freeze; halt all non-emergency rollouts and focus on reliability recovery.',
  },
] as const;

/**
 * Snaps a user-entered latency threshold (ms) to the histogram bucket upper bound.
 */
export function snapLatencyThresholdMs(inputMs: number): number {
  if (!Number.isFinite(inputMs) || inputMs <= 0) {
    return HISTOGRAM_BOUNDS_MS[0];
  }
  const match = HISTOGRAM_BOUNDS_MS.find((bound) => bound >= inputMs);
  return match ?? HISTOGRAM_BOUNDS_MS[HISTOGRAM_BOUNDS_MS.length - 1];
}

export interface ErrorBudgetAllowance {
  errorBudgetPercent: number;
  allowedMinutes: number;
  formattedDowntime: string;
  allowedBadPerMillion: number;
}

/**
 * Calculates allowed downtime / bad-event budget from SLO target % and compliance window.
 */
export function calculateErrorBudgetAllowance(
  targetPercent: number,
  windowDays: number
): ErrorBudgetAllowance {
  const safeTarget = Number.isFinite(targetPercent)
    ? Math.max(50, Math.min(99.999, targetPercent))
    : 99.9;
  const safeDays = Number.isFinite(windowDays) && windowDays > 0 ? windowDays : 28;
  const errorFraction = Math.max(0, (100 - safeTarget) / 100);
  const totalMinutes = safeDays * 24 * 60;
  const allowedMinutes = errorFraction * totalMinutes;

  let formattedDowntime: string;
  if (allowedMinutes >= 120) {
    formattedDowntime = `${(allowedMinutes / 60).toFixed(1)}h`;
  } else if (allowedMinutes >= 1) {
    formattedDowntime = `${allowedMinutes.toFixed(1)}m`;
  } else {
    formattedDowntime = `${(allowedMinutes * 60).toFixed(1)}s`;
  }

  return {
    errorBudgetPercent: 100 - safeTarget,
    allowedMinutes,
    formattedDowntime,
    allowedBadPerMillion: Math.round(errorFraction * 1_000_000),
  };
}

export function getBurnRateValue(
  slo: Pick<SloStatus, 'burnRates' | 'burnRate5m' | 'burnRate1h' | 'burnRate6h'>,
  win: SloBurnRateWindow
): number | null {
  if (slo.burnRates && win in slo.burnRates) {
    return slo.burnRates[win] ?? null;
  }
  if (win === '5m') return slo.burnRate5m ?? null;
  if (win === '1h') return slo.burnRate1h ?? null;
  if (win === '6h') return slo.burnRate6h ?? null;
  return null;
}

export function evaluateBurnRateRule(
  slo: SloStatus,
  rule: BurnRateRuleDef
): {
  longValue: number | null;
  shortValue: number | null;
  active: boolean;
  hasData: boolean;
} {
  const longValue = getBurnRateValue(slo, rule.longWindow);
  const shortValue = getBurnRateValue(slo, rule.shortWindow);
  if (longValue === null || shortValue === null) {
    return { longValue, shortValue, active: false, hasData: false };
  }
  const shortCutoff =
    rule.shortAltThreshold !== undefined && slo.alertState === 'ticket'
      ? rule.shortAltThreshold
      : rule.shortThreshold;
  const active = longValue > rule.longThreshold && shortValue > shortCutoff;
  return { longValue, shortValue, active, hasData: true };
}

export function formatBurnRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—';
  return `${rate.toFixed(2)}x`;
}

export function formatHoursToExhaustion(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours <= 0) {
    return 'No active burn';
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  if (hours < 48) {
    return `${hours.toFixed(1)}h`;
  }
  return `${(hours / 24).toFixed(1)}d`;
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString();
}

export function getBurnRateTextClass(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return 'text-pg-subtle';
  if (rate >= 14.4) return 'text-rose-400 font-semibold';
  if (rate >= 6) return 'text-rose-400';
  if (rate >= 1) return 'text-amber-300';
  return 'text-emerald-400';
}

export function getPolicyBarClass(tier: SloPolicyTier | undefined, budgetPercent: number): string {
  if (tier === 'feature_freeze' || budgetPercent < 10) return 'bg-rose-500';
  if (tier === 'freeze_non_critical' || budgetPercent < 25) return 'bg-amber-500';
  if (tier === 'caution' || budgetPercent < 50) return 'bg-amber-400';
  return 'bg-emerald-400';
}

export function getPolicyTextClass(tier: SloPolicyTier | undefined, budgetPercent: number): string {
  if (tier === 'feature_freeze' || budgetPercent < 10) return 'text-rose-400 font-semibold';
  if (tier === 'freeze_non_critical' || budgetPercent < 25) return 'text-amber-400 font-semibold';
  if (tier === 'caution' || budgetPercent < 50) return 'text-amber-300';
  return 'text-emerald-400';
}
