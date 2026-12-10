import crypto from 'node:crypto';
import fs from 'node:fs';
import { CONFIG_FILE_PATH, store } from '../store.js';
import {
  AlertCondition,
  AlertIncident,
  AlertMetric,
  AlertRule,
  AlertSeverity,
} from '../types.js';
import { alertEvents } from './alertEvents.js';
import { ExtendedSloStatus } from './sloTypes.js';

let sloRulesInitialized = false;

let isSilencedImpl: (incident: AlertIncident) => boolean = () => false;
try {
  const notifSpec = './notifications/index.js';
  const notifMod = (await import(notifSpec)) as {
    isSilenced?: (incident: AlertIncident) => boolean;
  };
  if (typeof notifMod.isSilenced === 'function') {
    isSilencedImpl = notifMod.isSilenced;
  }
} catch {
  // Notifications module may not be built yet in isolated unit test runs
}

function safeIsSilenced(incident: AlertIncident): boolean {
  try {
    return Boolean(isSilencedImpl(incident));
  } catch {
    return false;
  }
}

export const VALID_ALERT_METRICS = new Set<AlertMetric>([
  'errorRate',
  'p95Ms',
  'cpuPercent',
  'memoryPercent',
  'uptimeDown',
  'burnRate',
  'k8sPodCrashLoop',
  'k8sNodeNotReady',
  'logErrorCount',
  'logPatternCount',
  'rps',
  'k8sPodRestarts',
]);

export const VALID_ALERT_CONDITIONS = new Set<AlertCondition>(['>', '>=', '<', '<=', '==']);
export const VALID_ALERT_SEVERITIES = new Set<AlertSeverity>(['critical', 'warning', 'info']);

const NESTED_QUANTIFIER_RE =
  /(\([^)]*(?:\+|\*|\{\d+,?\d*\})[^)]*\)\s*(?:\+|\*|\?|\{\d+,?\d*\})|(?:\+|\*|\{\d+,?\d*\})\s*(?:\+|\*))/;
const MAX_PATTERN_CHARS = 256;

export interface ParsedPatternResult {
  ok: true;
  pattern: string;
  matcher: (text: string) => boolean;
}

export interface ParsedPatternError {
  ok: false;
  error: string;
}

export function validateLogPattern(rawPattern: unknown): ParsedPatternResult | ParsedPatternError {
  if (typeof rawPattern !== 'string' || rawPattern.trim() === '') {
    return { ok: false, error: 'pattern must be a non-empty string' };
  }
  const trimmed = rawPattern.trim();
  if (trimmed.length > MAX_PATTERN_CHARS) {
    return { ok: false, error: `pattern must be at most ${MAX_PATTERN_CHARS} characters` };
  }

  const regexLiteralMatch = trimmed.match(/^\/(.+)\/([a-zA-Z]*)$/);
  if (regexLiteralMatch) {
    const [, body, rawFlags] = regexLiteralMatch;
    const seenFlags = new Set<string>();
    const safeFlags: string[] = [];
    for (const ch of rawFlags) {
      if (seenFlags.has(ch)) {
        return { ok: false, error: `Duplicate regex flag '${ch}' in pattern` };
      }
      seenFlags.add(ch);
      if (ch === 'g' || ch === 'y') continue;
      if (ch === 'i' || ch === 'm' || ch === 's' || ch === 'u') {
        safeFlags.push(ch);
      } else {
        return { ok: false, error: `Unsupported regex flag '${ch}' in pattern` };
      }
    }

    if (NESTED_QUANTIFIER_RE.test(body)) {
      return {
        ok: false,
        error: 'Regex pattern rejected due to unsafe nested quantifiers (ReDoS guard)',
      };
    }

    try {
      const regex = new RegExp(body, safeFlags.join(''));
      return {
        ok: true,
        pattern: trimmed,
        matcher: (text: string) => regex.test(text),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Invalid regex pattern: ${msg}` };
    }
  }

  const needle = trimmed.toLowerCase();
  return {
    ok: true,
    pattern: trimmed,
    matcher: (text: string) => text.toLowerCase().includes(needle),
  };
}

function readPersistedRuleToggleMap(): Record<string, boolean> {
  try {
    if (!fs.existsSync(CONFIG_FILE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE_PATH, 'utf-8')) as {
      alertRules?: Record<string, boolean>;
    };
    return parsed.alertRules && typeof parsed.alertRules === 'object'
      ? parsed.alertRules
      : {};
  } catch {
    return {};
  }
}

export function ensureSloAlertRules(): void {
  const legacyIdx = store.alertRules.findIndex((r) => r.id === 'rule-slo-burn-rate');
  const legacyEnabled =
    legacyIdx >= 0 ? store.alertRules[legacyIdx].enabled : true;
  if (legacyIdx >= 0) {
    store.alertRules.splice(legacyIdx, 1);
  }

  const hasPage = store.alertRules.some((r) => r.id === 'rule-slo-burn-page');
  const hasTicket = store.alertRules.some((r) => r.id === 'rule-slo-burn-ticket');

  if (!hasPage || !hasTicket) {
    const persistedToggles = !sloRulesInitialized ? readPersistedRuleToggleMap() : {};
    const pageRule: AlertRule = {
      id: 'rule-slo-burn-page',
      name: 'SLO Fast Burn — Page',
      service: 'slo',
      metric: 'burnRate',
      condition: '>',
      threshold: 14.4,
      severity: 'critical',
      enabled:
        typeof persistedToggles['rule-slo-burn-page'] === 'boolean'
          ? persistedToggles['rule-slo-burn-page']
          : legacyEnabled,
      description:
        'Triggers critical page when multi-window burn rate exceeds (1h > 14.4x AND 5m > 14.4x) or (6h > 6x AND 30m > 6x).',
      windowSec: 300,
      forSec: 0,
      resolveAfterSec: 30,
      isBuiltin: true,
    };
    const ticketRule: AlertRule = {
      id: 'rule-slo-burn-ticket',
      name: 'SLO Slow Burn — Ticket',
      service: 'slo',
      metric: 'burnRate',
      condition: '>',
      threshold: 3.0,
      severity: 'warning',
      enabled:
        typeof persistedToggles['rule-slo-burn-ticket'] === 'boolean'
          ? persistedToggles['rule-slo-burn-ticket']
          : legacyEnabled,
      description:
        'Triggers warning ticket when multi-window burn rate exceeds (24h > 3x AND 2h > 3x) or (72h > 1x AND 6h > 1x).',
      windowSec: 3600,
      forSec: 0,
      resolveAfterSec: 30,
      isBuiltin: true,
    };

    const insertAt = legacyIdx >= 0 ? legacyIdx : store.alertRules.length;
    const toInsert: AlertRule[] = [];
    if (!hasPage) toInsert.push(pageRule);
    if (!hasTicket) toInsert.push(ticketRule);
    store.alertRules.splice(insertAt, 0, ...toInsert);
  }

  sloRulesInitialized = true;
}

ensureSloAlertRules();

export function matchesCondition(
  value: number,
  condition: AlertCondition,
  threshold: number
): boolean {
  switch (condition) {
    case '>':
      return value > threshold;
    case '>=':
      return value >= threshold;
    case '<':
      return value < threshold;
    case '<=':
      return value <= threshold;
    case '==':
      return value === threshold;
    default:
      return false;
  }
}

function makeRuleSnapshot(rule: AlertRule): Partial<AlertRule> {
  return {
    id: rule.id,
    name: rule.name,
    service: rule.service,
    metric: rule.metric,
    condition: rule.condition,
    threshold: rule.threshold,
    severity: rule.severity,
    windowSec: rule.windowSec,
    forSec: rule.forSec,
    resolveAfterSec: rule.resolveAfterSec,
    ...(rule.pattern ? { pattern: rule.pattern } : {}),
    ...(rule.channelIds ? { channelIds: [...rule.channelIds] } : {}),
  };
}

function appendTimeline(
  incident: AlertIncident,
  type: string,
  detail: string,
  at: string,
  actor?: string
): void {
  if (!Array.isArray(incident.timeline)) {
    incident.timeline = [];
  }
  incident.timeline.push({
    at,
    type,
    ...(actor ? { actor } : {}),
    detail,
  });
  if (incident.timeline.length > 200) {
    incident.timeline.splice(0, incident.timeline.length - 200);
  }
}

function handleBreach(
  rule: AlertRule,
  service: string,
  value: number,
  message: string,
  labels: Record<string, string>,
  nowMs: number
): void {
  const nowIso = new Date(nowMs).toISOString();
  const forSec = Math.max(0, Number(rule.forSec ?? 0));
  const existing = store.incidents.find(
    (inc) => inc.ruleId === rule.id && inc.service === service && inc.status !== 'resolved'
  );

  if (existing) {
    existing.value = Number(value.toFixed(2));
    existing.threshold = rule.threshold;
    existing.severity = rule.severity;
    existing.name = rule.name;
    existing.message = message;
    existing.labels = labels;
    existing.healthySince = undefined;

    if (existing.status === 'pending') {
      const pendingSinceMs = Date.parse(existing.pendingSince || existing.firedAt);
      if (Number.isFinite(pendingSinceMs) && nowMs - pendingSinceMs >= forSec * 1000) {
        existing.status = 'firing';
        existing.firedAt = nowIso;
        existing.silenced = safeIsSilenced(existing);
        appendTimeline(
          existing,
          'firing',
          forSec > 0 ? `Condition held for ${forSec}s; incident firing` : message,
          nowIso
        );
        alertEvents.emit('lifecycle', {
          type: 'firing',
          incident: existing,
          rule,
          previousStatus: 'pending',
        });
      }
    }
    return;
  }

  if (forSec > 0) {
    const incident: AlertIncident = {
      id: `inc-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
      ruleId: rule.id,
      name: rule.name,
      service,
      severity: rule.severity,
      status: 'pending',
      message,
      value: Number(value.toFixed(2)),
      threshold: rule.threshold,
      firedAt: nowIso,
      pendingSince: nowIso,
      notes: [],
      timeline: [
        {
          at: nowIso,
          type: 'pending',
          detail: `Threshold breached; waiting ${forSec}s before firing (${message})`,
        },
      ],
      ruleSnapshot: makeRuleSnapshot(rule),
      labels,
    };
    store.addIncident(incident);
    return;
  }

  const incident: AlertIncident = {
    id: `inc-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
    ruleId: rule.id,
    name: rule.name,
    service,
    severity: rule.severity,
    status: 'firing',
    message,
    value: Number(value.toFixed(2)),
    threshold: rule.threshold,
    firedAt: nowIso,
    notes: [],
    timeline: [
      {
        at: nowIso,
        type: 'firing',
        detail: message,
      },
    ],
    ruleSnapshot: makeRuleSnapshot(rule),
    labels,
  };
  incident.silenced = safeIsSilenced(incident);
  store.addIncident(incident);
  alertEvents.emit('lifecycle', {
    type: 'firing',
    incident,
    rule,
  });
}

function handleRecovery(
  inc: AlertIncident,
  rule: AlertRule | undefined,
  nowMs: number,
  immediate = false,
  reason?: string
): boolean {
  if (inc.status === 'resolved') return false;
  if (inc.status === 'pending') {
    // Silent removal of transient pending alert without emitting lifecycle events
    return true;
  }

  const nowIso = new Date(nowMs).toISOString();
  if (immediate) {
    const previousStatus = inc.status;
    inc.status = 'resolved';
    inc.resolvedAt = nowIso;
    inc.healthySince = undefined;
    appendTimeline(inc, 'resolved', reason || 'Alert rule disabled or removed', nowIso);
    alertEvents.emit('lifecycle', {
      type: 'resolved',
      incident: inc,
      rule,
      previousStatus,
    });
    return false;
  }

  const resolveAfterSec = Math.max(0, Number(rule?.resolveAfterSec ?? 30));
  if (!inc.healthySince) {
    inc.healthySince = nowIso;
  }
  const healthySinceMs = Date.parse(inc.healthySince);
  if (!Number.isFinite(healthySinceMs) || nowMs - healthySinceMs >= resolveAfterSec * 1000) {
    const previousStatus = inc.status;
    inc.status = 'resolved';
    inc.resolvedAt = nowIso;
    inc.healthySince = undefined;
    appendTimeline(
      inc,
      'resolved',
      resolveAfterSec > 0
        ? `Metric recovered for ${resolveAfterSec}s`
        : 'Metric recovered within threshold',
      nowIso
    );
    alertEvents.emit('lifecycle', {
      type: 'resolved',
      incident: inc,
      rule,
      previousStatus,
    });
  }
  return false;
}

interface MetricTargetEvaluation {
  service: string;
  value: number;
  message: string;
  labels: Record<string, string>;
  samples?: Array<Record<string, unknown>>;
}

function evaluateRuleTargets(
  rule: Pick<AlertRule, 'id' | 'service' | 'metric' | 'condition' | 'threshold' | 'severity' | 'windowSec' | 'pattern'>,
  nowMs: number
): MetricTargetEvaluation[] {
  const windowSec = Math.max(1, Number(rule.windowSec || 60));
  const cutoffMs = nowMs - windowSec * 1000;
  const targets: MetricTargetEvaluation[] = [];

  if (rule.metric === 'errorRate' || rule.metric === 'p95Ms') {
    const matching =
      rule.service === '*'
        ? store.serviceStats
        : store.serviceStats.filter((s) => s.name === rule.service);

    for (const svc of matching) {
      const val = rule.metric === 'errorRate' ? svc.errorRate : svc.p95Ms;
      const unit = rule.metric === 'errorRate' ? '%' : 'ms';
      targets.push({
        service: svc.name,
        value: val,
        message: `${svc.name} ${rule.metric} is ${val.toFixed(1)}${unit} (threshold ${rule.condition} ${rule.threshold}${unit})`,
        labels: { service: svc.name, metric: rule.metric, severity: rule.severity },
        samples: [{ service: svc.name, errorRate: svc.errorRate, p95Ms: svc.p95Ms, rps: svc.rps }],
      });
    }
    return targets;
  }

  if (rule.metric === 'rps') {
    if (rule.service === '*' || rule.service === 'all') {
      const inWindow = store.metricSeries.filter((pt) => pt.ts >= cutoffMs && pt.ts <= nowMs + 60_000);
      const val =
        inWindow.length > 0
          ? Number(
              (inWindow.reduce((sum, pt) => sum + pt.rps, 0) / inWindow.length).toFixed(2)
            )
          : Number(
              store.serviceStats.reduce((sum, s) => sum + s.rps, 0).toFixed(2)
            );
      targets.push({
        service: '*',
        value: val,
        message: `Cluster aggregate rps is ${val.toFixed(2)} req/s over ${windowSec}s (threshold ${rule.condition} ${rule.threshold})`,
        labels: { service: '*', metric: 'rps', severity: rule.severity },
        samples: inWindow.slice(-5).map((pt) => ({ time: pt.time, rps: pt.rps })),
      });
    } else {
      const svc = store.serviceStats.find((s) => s.name === rule.service);
      const val = svc ? svc.rps : 0;
      targets.push({
        service: rule.service,
        value: val,
        message: `${rule.service} rps is ${val.toFixed(2)} req/s (threshold ${rule.condition} ${rule.threshold})`,
        labels: { service: rule.service, metric: 'rps', severity: rule.severity },
        samples: svc ? [{ service: svc.name, rps: svc.rps }] : [],
      });
    }
    return targets;
  }

  if (rule.metric === 'cpuPercent' || rule.metric === 'memoryPercent') {
    for (const res of store.infraResources.values()) {
      if (
        rule.service !== '*' &&
        rule.service !== 'infra' &&
        res.name !== rule.service &&
        res.id !== rule.service &&
        res.labels?.app !== rule.service &&
        res.labels?.namespace !== rule.service
      ) {
        continue;
      }
      const val = rule.metric === 'cpuPercent' ? res.cpuPercent : res.memoryPercent;
      targets.push({
        service: res.name,
        value: val,
        message: `Infra node ${res.name} ${rule.metric} at ${val.toFixed(1)}% (threshold ${rule.condition} ${rule.threshold}%)`,
        labels: { resourceId: res.id, type: res.type, region: res.region },
        samples: [{ id: res.id, name: res.name, cpuPercent: res.cpuPercent, memoryPercent: res.memoryPercent }],
      });
    }
    return targets;
  }

  if (rule.metric === 'burnRate') {
    const targetAlertState =
      rule.id === 'rule-slo-burn-page'
        ? 'page'
        : rule.id === 'rule-slo-burn-ticket'
          ? 'ticket'
          : null;

    for (const rawSlo of store.sloStatuses) {
      const slo = rawSlo as ExtendedSloStatus;
      if (
        rule.service !== '*' &&
        rule.service !== 'slo' &&
        slo.service !== rule.service
      ) {
        continue;
      }

      if (targetAlertState) {
        if (slo.alertState !== targetAlertState) continue;

        const b = slo.burnRates ?? {
          '5m': slo.burnRate5m,
          '30m': null,
          '1h': slo.burnRate1h,
          '2h': null,
          '6h': slo.burnRate6h,
          '24h': null,
          '72h': null,
        };

        let val = slo.burnRate5m;
        let fallbackReason = `5m=${b['5m'] ?? 0}x, 1h=${b['1h'] ?? 0}x`;
        if (targetAlertState === 'page') {
          if (b['1h'] !== null && b['5m'] !== null && b['1h'] > 14.4 && b['5m'] > 14.4) {
            val = b['5m'];
            fallbackReason = `1h=${b['1h']}x & 5m=${b['5m']}x (>14.4x)`;
          } else if (b['6h'] !== null && b['30m'] !== null && b['6h'] > 6 && b['30m'] > 6) {
            val = b['30m'];
            fallbackReason = `6h=${b['6h']}x & 30m=${b['30m']}x (>6x)`;
          }
        } else {
          if (b['24h'] !== null && b['2h'] !== null && b['24h'] > 3 && b['2h'] > 3) {
            val = b['2h'];
            fallbackReason = `24h=${b['24h']}x & 2h=${b['2h']}x (>3x)`;
          } else if (b['72h'] !== null && b['6h'] !== null && b['72h'] > 1 && b['6h'] > 1) {
            val = b['6h'];
            fallbackReason = `72h=${b['72h']}x & 6h=${b['6h']}x (>1x)`;
          }
        }

        const tier = slo.policy?.tier ?? 'normal';
        const detail = slo.alertReason ?? fallbackReason;
        targets.push({
          service: slo.service,
          value: val,
          message: `SLO "${slo.name}" (${slo.service}) ${detail}`,
          labels: { sloId: slo.id, service: slo.service, tier },
          samples: [{ sloId: slo.id, service: slo.service, burnRate5m: slo.burnRate5m }],
        });
      } else {
        targets.push({
          service: slo.service,
          value: slo.burnRate5m,
          message: `SLO "${slo.name}" burn rate is ${slo.burnRate5m}x (threshold ${rule.condition} ${rule.threshold}x)`,
          labels: { sloId: slo.id, service: slo.service, tier: slo.policy?.tier ?? 'normal' },
          samples: [{ sloId: slo.id, service: slo.service, burnRate5m: slo.burnRate5m }],
        });
      }
    }
    return targets;
  }

  if (rule.metric === 'uptimeDown') {
    for (const mon of store.uptimeMonitors) {
      if (
        rule.service !== '*' &&
        rule.service !== 'uptime' &&
        mon.name !== rule.service &&
        mon.id !== rule.service
      ) {
        continue;
      }
      const isDown = mon.status === 'down' && mon.checks.length >= 2 ? 1 : 0;
      targets.push({
        service: mon.name,
        value: isDown,
        message: `Uptime monitor "${mon.name}" (${mon.url}) is DOWN (status ${mon.lastStatusCode})`,
        labels: { monitorId: mon.id, url: mon.url },
        samples: [{ id: mon.id, name: mon.name, status: mon.status, lastStatusCode: mon.lastStatusCode }],
      });
    }
    return targets;
  }

  if (rule.metric === 'k8sPodCrashLoop') {
    if (!store.k8sSummary.connected) return targets;
    for (const res of store.infraResources.values()) {
      if (
        res.type !== 'k8s' ||
        res.subtype !== 'pod' ||
        res.labels?.source !== 'kubernetes-api'
      ) {
        continue;
      }
      if (
        rule.service !== '*' &&
        rule.service !== 'k8s' &&
        res.labels.namespace !== rule.service &&
        res.name !== rule.service
      ) {
        continue;
      }
      const recentDelta = store.getRecentPodRestartDelta(res.id, nowMs);
      const isTriggered = res.status === 'critical' || recentDelta > 0;
      const val = isTriggered
        ? Math.max(1, Number(res.metrics.restarts || 0), recentDelta)
        : 0;
      const ns = res.labels.namespace || 'default';
      targets.push({
        service: res.name,
        value: val,
        message: `Kubernetes pod ${ns}/${res.name} is ${res.metrics.phase || res.status} (restarts=${res.metrics.restarts ?? 0}, 5m delta=${recentDelta})`,
        labels: {
          resourceId: res.id,
          namespace: ns,
          pod: res.name,
          phase: String(res.metrics.phase || ''),
          restarts: String(res.metrics.restarts ?? 0),
        },
      });
    }
    return targets;
  }

  if (rule.metric === 'k8sNodeNotReady') {
    if (!store.k8sSummary.connected) return targets;
    for (const res of store.infraResources.values()) {
      if (
        res.type !== 'k8s' ||
        res.subtype !== 'node' ||
        res.labels?.source !== 'kubernetes-api'
      ) {
        continue;
      }
      if (rule.service !== '*' && rule.service !== 'k8s' && res.name !== rule.service) {
        continue;
      }
      const notReady = res.metrics.ready !== 'Ready' ? 1 : 0;
      targets.push({
        service: res.name,
        value: notReady,
        message: `Kubernetes node ${res.name} is NotReady`,
        labels: {
          resourceId: res.id,
          node: res.name,
          cluster: res.labels.cluster || '',
        },
      });
    }
    return targets;
  }

  if (rule.metric === 'k8sPodRestarts') {
    const podDeltas = new Map<string, { podName: string; namespace: string; delta: number }>();
    for (const ev of store.k8sRestartEvents) {
      if (ev.ts < cutoffMs || ev.ts > nowMs + 60_000) continue;
      if (
        rule.service !== '*' &&
        rule.service !== 'k8s' &&
        ev.namespace !== rule.service &&
        ev.podName !== rule.service
      ) {
        continue;
      }
      const prev = podDeltas.get(ev.podId) ?? {
        podName: ev.podName,
        namespace: ev.namespace,
        delta: 0,
      };
      prev.delta += ev.delta;
      podDeltas.set(ev.podId, prev);
    }

    const seenPods = new Set<string>();
    for (const res of store.infraResources.values()) {
      if (res.type !== 'k8s' || (res.subtype !== 'pod' && !res.id.startsWith('k8s-pod-'))) {
        continue;
      }
      const ns = res.labels?.namespace || 'default';
      if (
        rule.service !== '*' &&
        rule.service !== 'k8s' &&
        ns !== rule.service &&
        res.name !== rule.service &&
        res.labels?.app !== rule.service
      ) {
        continue;
      }
      seenPods.add(res.id);
      const recentDelta = podDeltas.get(res.id)?.delta ?? 0;
      const totalRestarts = Number(res.metrics.restarts || 0);
      const val = Math.max(recentDelta, totalRestarts);
      targets.push({
        service: res.name,
        value: val,
        message: `Kubernetes pod ${ns}/${res.name} restarts=${val} (delta=${recentDelta}, total=${totalRestarts})`,
        labels: {
          resourceId: res.id,
          namespace: ns,
          pod: res.name,
          restarts: String(val),
        },
        samples: [{ pod: res.name, namespace: ns, restarts: val, delta: recentDelta }],
      });
    }

    for (const [podId, info] of podDeltas.entries()) {
      if (seenPods.has(podId)) continue;
      targets.push({
        service: info.podName,
        value: info.delta,
        message: `Kubernetes pod ${info.namespace}/${info.podName} restarted ${info.delta} times in ${windowSec}s`,
        labels: {
          resourceId: podId,
          namespace: info.namespace,
          pod: info.podName,
          restarts: String(info.delta),
        },
        samples: [{ pod: info.podName, namespace: info.namespace, restarts: info.delta }],
      });
    }
    return targets;
  }

  if (rule.metric === 'logErrorCount') {
    const matchedLogs = store.logs.filter((log) => {
      if (rule.service !== '*' && log.service !== rule.service) return false;
      const sev = String(log.severity || '').toUpperCase();
      if (sev !== 'ERROR' && sev !== 'FATAL') return false;
      const logMs = Date.parse(log.timestamp);
      return Number.isFinite(logMs) && logMs >= cutoffMs && logMs <= nowMs + 60_000;
    });
    targets.push({
      service: rule.service,
      value: matchedLogs.length,
      message: `${rule.service === '*' ? 'All services' : rule.service} emitted ${matchedLogs.length} error logs in ${windowSec}s (threshold ${rule.condition} ${rule.threshold})`,
      labels: { service: rule.service, metric: 'logErrorCount', windowSec: String(windowSec) },
      samples: matchedLogs.slice(0, 10).map((l) => ({
        timestamp: l.timestamp,
        service: l.service,
        severity: l.severity,
        message: l.message,
      })),
    });
    return targets;
  }

  if (rule.metric === 'logPatternCount') {
    const parsed = validateLogPattern(rule.pattern ?? '');
    if (!parsed.ok) {
      return targets;
    }
    const matchedLogs = store.logs.filter((log) => {
      if (rule.service !== '*' && log.service !== rule.service) return false;
      const logMs = Date.parse(log.timestamp);
      if (!Number.isFinite(logMs) || logMs < cutoffMs || logMs > nowMs + 60_000) return false;
      return parsed.matcher(log.message);
    });
    targets.push({
      service: rule.service,
      value: matchedLogs.length,
      message: `Log pattern "${parsed.pattern}" matched ${matchedLogs.length} logs for ${rule.service} in ${windowSec}s (threshold ${rule.condition} ${rule.threshold})`,
      labels: {
        service: rule.service,
        metric: 'logPatternCount',
        pattern: parsed.pattern,
        windowSec: String(windowSec),
      },
      samples: matchedLogs.slice(0, 10).map((l) => ({
        timestamp: l.timestamp,
        service: l.service,
        severity: l.severity,
        message: l.message,
      })),
    });
    return targets;
  }

  return targets;
}

export function evaluateAlerts(nowMs = Date.now()): AlertIncident[] {
  ensureSloAlertRules();
  const activeKeys = new Set<string>();
  const ruleById = new Map<string, AlertRule>();
  for (const rule of store.alertRules) {
    ruleById.set(rule.id, rule);
  }

  const pendingToRemove = new Set<AlertIncident>();

  for (const rule of store.alertRules) {
    if (!rule.enabled) {
      for (const inc of store.incidents) {
        if (inc.ruleId === rule.id && inc.status !== 'resolved') {
          const remove = handleRecovery(inc, rule, nowMs, true, 'Alert rule disabled');
          if (remove) pendingToRemove.add(inc);
        }
      }
      continue;
    }

    const targets = evaluateRuleTargets(rule, nowMs);
    for (const target of targets) {
      const key = `${rule.id}::${target.service}`;
      // For built-in SLO burnRate page/ticket rules, alertState already encodes the breach
      const isBuiltinSloRule =
        rule.metric === 'burnRate' &&
        (rule.id === 'rule-slo-burn-page' || rule.id === 'rule-slo-burn-ticket');
      const breached = isBuiltinSloRule
        ? true
        : matchesCondition(target.value, rule.condition, rule.threshold);

      if (breached) {
        activeKeys.add(key);
        handleBreach(rule, target.service, target.value, target.message, target.labels, nowMs);
      }
    }
  }

  for (const inc of store.incidents) {
    if (inc.status === 'resolved' || inc.ruleId.startsWith('am-')) continue;
    const rule = ruleById.get(inc.ruleId);
    if (!rule || !rule.enabled) continue;
    const key = `${inc.ruleId}::${inc.service}`;
    if (!activeKeys.has(key)) {
      const remove = handleRecovery(inc, rule, nowMs, false);
      if (remove) pendingToRemove.add(inc);
    }
  }

  if (pendingToRemove.size > 0) {
    store.incidents = store.incidents.filter((inc) => !pendingToRemove.has(inc));
  }

  return store.incidents;
}

export interface AlertPreviewInput {
  service: string;
  metric: AlertMetric;
  condition: AlertCondition;
  threshold: number;
  windowSec?: number;
  pattern?: string;
}

export interface AlertPreviewResult {
  currentValue: number;
  threshold: number;
  condition: AlertCondition;
  wouldTrigger: boolean;
  matchingSamples: Array<Record<string, unknown>>;
  evaluatedAt: string;
}

export function previewAlertRule(
  input: AlertPreviewInput,
  nowMs = Date.now()
): AlertPreviewResult {
  const targets = evaluateRuleTargets(
    {
      id: 'preview',
      service: input.service,
      metric: input.metric,
      condition: input.condition,
      threshold: input.threshold,
      severity: 'warning',
      windowSec: input.windowSec ?? 60,
      pattern: input.pattern,
    },
    nowMs
  );

  let currentValue = 0;
  let wouldTrigger = false;
  const matchingSamples: Array<Record<string, unknown>> = [];

  if (targets.length > 0) {
    const breachingTargets = targets.filter((t) =>
      matchesCondition(t.value, input.condition, input.threshold)
    );
    wouldTrigger = breachingTargets.length > 0;

    if (input.condition === '<' || input.condition === '<=') {
      currentValue = Math.min(...targets.map((t) => t.value));
    } else {
      currentValue = Math.max(...targets.map((t) => t.value));
    }
    currentValue = Number(currentValue.toFixed(2));

    const sampleSource = breachingTargets.length > 0 ? breachingTargets : targets;
    for (const t of sampleSource) {
      if (t.samples && t.samples.length > 0) {
        for (const s of t.samples) {
          if (matchingSamples.length >= 10) break;
          matchingSamples.push(s);
        }
      } else if (matchingSamples.length < 10) {
        matchingSamples.push({
          service: t.service,
          value: t.value,
          message: t.message,
        });
      }
      if (matchingSamples.length >= 10) break;
    }
  } else {
    wouldTrigger = matchesCondition(0, input.condition, input.threshold);
  }

  return {
    currentValue,
    threshold: input.threshold,
    condition: input.condition,
    wouldTrigger,
    matchingSamples,
    evaluatedAt: new Date(nowMs).toISOString(),
  };
}

export function ingestAlertmanagerWebhook(payload: unknown): { received: number } {
  const body = (payload ?? {}) as {
    alerts?: Array<{
      status?: string;
      labels?: Record<string, string>;
      annotations?: Record<string, string>;
      startsAt?: string;
      endsAt?: string;
    }>;
  };

  const alerts = Array.isArray(body.alerts) ? body.alerts : [];
  let received = 0;

  for (const al of alerts) {
    const labels = al.labels ?? {};
    const annotations = al.annotations ?? {};
    const alertName = labels.alertname || 'ExternalAlertmanagerAlert';
    const service = labels.service || labels.job || 'external-target';
    const sevRaw = (labels.severity || 'warning').toLowerCase();
    const severity: AlertSeverity =
      sevRaw === 'critical' ? 'critical' : sevRaw === 'info' ? 'info' : 'warning';
    const status = al.status === 'resolved' ? 'resolved' : 'firing';

    if (status === 'resolved') {
      const resolvedAt = al.endsAt || new Date().toISOString();
      for (const inc of store.incidents) {
        if (inc.ruleId === `am-${alertName}` && inc.service === service && inc.status !== 'resolved') {
          const previousStatus = inc.status;
          inc.status = 'resolved';
          inc.resolvedAt = resolvedAt;
          appendTimeline(inc, 'resolved', 'Resolved via Alertmanager webhook', resolvedAt);
          alertEvents.emit('lifecycle', {
            type: 'resolved',
            incident: inc,
            previousStatus,
          });
        }
      }
    } else {
      const existing = store.incidents.find(
        (inc) => inc.ruleId === `am-${alertName}` && inc.service === service && inc.status !== 'resolved'
      );
      if (!existing) {
        const firedAt = al.startsAt || new Date().toISOString();
        const message =
          annotations.summary ||
          annotations.description ||
          `Alertmanager alert ${alertName} firing for ${service}`;
        const incident: AlertIncident = {
          id: `am-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          ruleId: `am-${alertName}`,
          name: alertName,
          service,
          severity,
          status: 'firing',
          message,
          value: 1,
          threshold: 1,
          firedAt,
          notes: [],
          timeline: [{ at: firedAt, type: 'firing', detail: message }],
          labels,
        };
        incident.silenced = safeIsSilenced(incident);
        store.addIncident(incident);
        alertEvents.emit('lifecycle', {
          type: 'firing',
          incident,
        });
      }
    }
    received += 1;
  }

  return { received };
}
