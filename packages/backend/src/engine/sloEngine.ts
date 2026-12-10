import { store } from '../store.js';
import { SloConfig, SloStatus } from '../types.js';

export function evaluateSlos(): SloStatus[] {
  const results: SloStatus[] = store.sloConfigs.map((slo: SloConfig) => {
    const svc = store.serviceStats.find((s) => s.name === slo.service);
    let currentSli = 99.95;

    if (svc) {
      if (slo.type === 'availability') {
        currentSli = Number(Math.max(0, Math.min(100, 100 - svc.errorRate)).toFixed(3));
      } else {
        const threshold = slo.thresholdMs ?? 250;
        if (svc.p95Ms <= threshold) {
          const headroom = (threshold - svc.p95Ms) / Math.max(1, threshold);
          currentSli = Number(Math.min(99.99, 99.4 + headroom * 0.55).toFixed(3));
        } else {
          const overshootRatio = (svc.p95Ms - threshold) / Math.max(1, threshold);
          currentSli = Number(Math.max(70, 99.0 - overshootRatio * 4.5).toFixed(3));
        }
      }
    }

    const allowedError = Math.max(0.01, 100 - slo.targetPercent);
    const actualError = Math.max(0, 100 - currentSli);
    const burnRate5m = Number((actualError / allowedError).toFixed(2));
    const burnRate1h = Number(Math.max(0.05, burnRate5m * 0.78).toFixed(2));
    const burnRate6h = Number(Math.max(0.05, burnRate5m * 0.45).toFixed(2));

    const budgetUsedPct = Math.min(100, burnRate1h * 11.5);
    const errorBudgetRemainingPercent = Number(Math.max(0, 100 - budgetUsedPct).toFixed(1));
    const compliant = currentSli >= slo.targetPercent;

    let policyAction = 'ALLOW NORMAL CI/CD RELEASES';
    if (burnRate5m >= 4.0) {
      policyAction = 'FREEZE DEPLOYMENTS & PAGE ON-CALL';
    } else if (burnRate5m >= 1.5) {
      policyAction = 'NOTIFY SRE CHANNEL & PAUSE CANARY';
    } else if (!compliant) {
      policyAction = 'REVIEW ERROR BUDGET CONSUMPTION';
    }

    return {
      ...slo,
      currentSli,
      compliant,
      errorBudgetRemainingPercent,
      burnRate5m,
      burnRate1h,
      burnRate6h,
      policyAction,
    };
  });

  store.sloStatuses = results;
  return results;
}
