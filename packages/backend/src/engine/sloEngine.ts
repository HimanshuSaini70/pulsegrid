import { store } from '../store.js';
import {
  initSloRecorder,
  queryWindowCounts,
  snapLatencyThreshold,
} from './sloRecorder.js';
import {
  ExtendedSloConfig,
  ExtendedSloStatus,
  SloAlertState,
  SloBurnRates,
  SloHealthStatus,
  SloPolicy,
  SloPolicyTier,
  SloWindowKey,
} from './sloTypes.js';

const BURN_WINDOWS: Array<{ key: SloWindowKey; minutes: number }> = [
  { key: '5m', minutes: 5 },
  { key: '30m', minutes: 30 },
  { key: '1h', minutes: 60 },
  { key: '2h', minutes: 120 },
  { key: '6h', minutes: 360 },
  { key: '24h', minutes: 1440 },
  { key: '72h', minutes: 4320 },
];

const POLICY_DETAILS: Record<SloPolicyTier, { action: string; description: string }> = {
  normal: {
    action: 'ALLOW NORMAL RELEASES',
    description:
      'Error budget is healthy (>= 50% remaining). Proceed with normal release velocity.',
  },
  caution: {
    action: 'POSTPONE RISKY CHANGES',
    description:
      'Error budget is between 25% and 50% remaining. Postpone risky deployments and expand canary checks.',
  },
  freeze_non_critical: {
    action: 'FREEZE NON-CRITICAL CHANGES',
    description:
      'Error budget is between 10% and 25% remaining (or fast-burn paging is active). Freeze non-critical releases.',
  },
  feature_freeze: {
    action: 'FEATURE FREEZE — RELIABILITY WORK ONLY',
    description:
      'Error budget is critically depleted (< 10% remaining). Freeze feature work and prioritize reliability fixes.',
  },
};

function computeBurnRate(
  bad: number,
  total: number,
  allowedErrorRatio: number
): number | null {
  if (total < 10) return null;
  const raw = (bad / total) / allowedErrorRatio;
  return Number(raw.toFixed(2));
}

function evaluateAlertState(burnRates: SloBurnRates): {
  alertState: SloAlertState;
  alertReason?: string;
} {
  const b5m = burnRates['5m'];
  const b30m = burnRates['30m'];
  const b1h = burnRates['1h'];
  const b2h = burnRates['2h'];
  const b6h = burnRates['6h'];
  const b24h = burnRates['24h'];
  const b72h = burnRates['72h'];

  const fastPage = b1h !== null && b5m !== null && b1h > 14.4 && b5m > 14.4;
  const slowPage = b6h !== null && b30m !== null && b6h > 6 && b30m > 6;

  if (fastPage || slowPage) {
    const parts: string[] = [];
    if (fastPage) parts.push(`1h=${b1h}x & 5m=${b5m}x (>14.4x)`);
    if (slowPage) parts.push(`6h=${b6h}x & 30m=${b30m}x (>6x)`);
    return {
      alertState: 'page',
      alertReason: `Fast burn page triggered: ${parts.join('; ')}`,
    };
  }

  const fastTicket = b24h !== null && b2h !== null && b24h > 3 && b2h > 3;
  const slowTicket = b72h !== null && b6h !== null && b72h > 1 && b6h > 1;

  if (fastTicket || slowTicket) {
    const parts: string[] = [];
    if (fastTicket) parts.push(`24h=${b24h}x & 2h=${b2h}x (>3x)`);
    if (slowTicket) parts.push(`72h=${b72h}x & 6h=${b6h}x (>1x)`);
    return {
      alertState: 'ticket',
      alertReason: `Slow burn ticket triggered: ${parts.join('; ')}`,
    };
  }

  return { alertState: 'ok' };
}

function computePolicy(
  errorBudgetRemainingPercent: number,
  alertState: SloAlertState
): SloPolicy {
  let tier: SloPolicyTier;
  if (errorBudgetRemainingPercent >= 50) {
    tier = 'normal';
  } else if (errorBudgetRemainingPercent >= 25) {
    tier = 'caution';
  } else if (errorBudgetRemainingPercent >= 10) {
    tier = 'freeze_non_critical';
  } else {
    tier = 'feature_freeze';
  }

  if (alertState === 'page' && (tier === 'normal' || tier === 'caution')) {
    tier = 'freeze_non_critical';
  }

  const details = POLICY_DETAILS[tier];
  return {
    tier,
    action: details.action,
    description: details.description,
  };
}

export function evaluateSingleSlo(
  slo: ExtendedSloConfig,
  nowMs = Date.now()
): ExtendedSloStatus {
  initSloRecorder();

  const windowDays = slo.windowDays || 28;
  const windowMinutes = Math.max(1, windowDays * 24 * 60);
  const allowedErrorRatio = Math.max(1e-9, 1 - slo.targetPercent / 100);

  let effectiveThresholdMs: number | undefined;
  let latencyBucketIdx = 0;
  if (slo.type === 'latency') {
    const snapped = snapLatencyThreshold(slo.thresholdMs ?? 250);
    effectiveThresholdMs = snapped.effectiveThresholdMs;
    latencyBucketIdx = snapped.bucketIndex;
  }

  const windowCounts = queryWindowCounts(
    slo.service,
    windowMinutes,
    slo.type,
    latencyBucketIdx,
    nowMs
  );

  const totalEvents = windowCounts.total;
  const goodEvents = windowCounts.good;
  const badEvents = windowCounts.bad;
  const allowedBadEvents = Number((totalEvents * allowedErrorRatio).toFixed(2));

  const currentSli =
    totalEvents > 0
      ? Number(((goodEvents / totalEvents) * 100).toFixed(3))
      : 100;
  const compliant = totalEvents === 0 ? true : currentSli >= slo.targetPercent;

  let errorBudgetRemainingPercent = 100;
  if (totalEvents > 0) {
    if (allowedBadEvents > 0) {
      const remaining = (1 - badEvents / allowedBadEvents) * 100;
      errorBudgetRemainingPercent = Number(
        Math.max(0, Math.min(100, remaining)).toFixed(2)
      );
    } else {
      errorBudgetRemainingPercent = badEvents > 0 ? 0 : 100;
    }
  }
  const errorBudgetConsumedPercent = Number(
    Math.max(0, Math.min(100, 100 - errorBudgetRemainingPercent)).toFixed(2)
  );

  const burnRates: SloBurnRates = {
    '5m': null,
    '30m': null,
    '1h': null,
    '2h': null,
    '6h': null,
    '24h': null,
    '72h': null,
  };

  for (const w of BURN_WINDOWS) {
    const counts = queryWindowCounts(
      slo.service,
      w.minutes,
      slo.type,
      latencyBucketIdx,
      nowMs
    );
    burnRates[w.key] = computeBurnRate(counts.bad, counts.total, allowedErrorRatio);
  }

  const burnRate5m = burnRates['5m'] ?? 0;
  const burnRate1h = burnRates['1h'] ?? 0;
  const burnRate6h = burnRates['6h'] ?? 0;

  let timeToExhaustionHours: number | null = null;
  if (totalEvents > 0 && burnRates['1h'] !== null && burnRates['1h'] > 0) {
    if (errorBudgetRemainingPercent <= 0) {
      timeToExhaustionHours = 0;
    } else {
      const remainingBudgetHours =
        (errorBudgetRemainingPercent / 100) * (windowDays * 24);
      timeToExhaustionHours = Number(
        (remainingBudgetHours / burnRates['1h']).toFixed(2)
      );
    }
  }

  const endMin = Math.floor(nowMs / 60_000);
  const dataCoverageHours =
    totalEvents > 0 && windowCounts.earliestMin !== null
      ? Number(
          Math.min(
            windowDays * 24,
            Math.max(1, endMin - windowCounts.earliestMin + 1) / 60
          ).toFixed(2)
        )
      : 0;

  const { alertState, alertReason } = evaluateAlertState(burnRates);
  const policy = computePolicy(errorBudgetRemainingPercent, alertState);

  let status: SloHealthStatus;
  if (totalEvents === 0) {
    status = 'no_data';
  } else if (currentSli < slo.targetPercent) {
    status = 'breaching';
  } else if (alertState !== 'ok' || errorBudgetRemainingPercent < 25) {
    status = 'at_risk';
  } else {
    status = 'healthy';
  }

  return {
    ...slo,
    windowDays,
    ...(slo.description !== undefined ? { description: slo.description } : {}),
    ...(slo.createdAt !== undefined ? { createdAt: slo.createdAt } : {}),
    ...(effectiveThresholdMs !== undefined ? { effectiveThresholdMs } : {}),
    currentSli,
    compliant,
    errorBudgetRemainingPercent,
    burnRate5m,
    burnRate1h,
    burnRate6h,
    policyAction: policy.action,
    burnRates,
    totalEvents,
    goodEvents,
    badEvents,
    allowedBadEvents,
    errorBudgetConsumedPercent,
    timeToExhaustionHours,
    dataCoverageHours,
    status,
    alertState,
    ...(alertReason ? { alertReason } : {}),
    policy,
  };
}

export function evaluateSlos(): ExtendedSloStatus[] {
  initSloRecorder();
  const nowMs = Date.now();
  const results: ExtendedSloStatus[] = (store.sloConfigs as ExtendedSloConfig[]).map(
    (slo) => evaluateSingleSlo(slo, nowMs)
  );
  store.sloStatuses = results;
  return results;
}
