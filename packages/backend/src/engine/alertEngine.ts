import crypto from 'node:crypto';
import { store } from '../store.js';
import { AlertIncident, AlertRule, AlertSeverity } from '../types.js';

function matchesCondition(value: number, condition: AlertRule['condition'], threshold: number): boolean {
  if (condition === '>') return value > threshold;
  if (condition === '>=') return value >= threshold;
  return value < threshold;
}

function upsertIncident(
  rule: AlertRule,
  service: string,
  value: number,
  message: string,
  labels: Record<string, string>
): void {
  const existing = store.incidents.find(
    (inc) => inc.ruleId === rule.id && inc.service === service && inc.status !== 'resolved'
  );
  if (existing) {
    existing.value = Number(value.toFixed(2));
    existing.message = message;
    return;
  }

  const incident: AlertIncident = {
    id: `inc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    ruleId: rule.id,
    name: rule.name,
    service,
    severity: rule.severity,
    status: 'firing',
    message,
    value: Number(value.toFixed(2)),
    threshold: rule.threshold,
    firedAt: new Date().toISOString(),
    labels,
  };
  store.incidents.unshift(incident);
  if (store.incidents.length > 100) {
    // Keep all non-resolved incidents + newest resolved ones
    const active = store.incidents.filter((i) => i.status !== 'resolved');
    const resolved = store.incidents.filter((i) => i.status === 'resolved').slice(0, 60);
    store.incidents = [...active, ...resolved];
  }
}

function resolveForRuleKey(ruleId: string, service: string): void {
  const nowIso = new Date().toISOString();
  for (const inc of store.incidents) {
    if (inc.ruleId === ruleId && inc.service === service && inc.status === 'firing') {
      inc.status = 'resolved';
      inc.resolvedAt = nowIso;
    }
  }
}

export function evaluateAlerts(): AlertIncident[] {
  const activeKeys = new Set<string>();

  for (const rule of store.alertRules) {
    if (!rule.enabled) {
      for (const inc of store.incidents) {
        if (inc.ruleId === rule.id && inc.status === 'firing') {
          inc.status = 'resolved';
          inc.resolvedAt = new Date().toISOString();
        }
      }
      continue;
    }

    if (rule.metric === 'errorRate' || rule.metric === 'p95Ms') {
      const targets =
        rule.service === '*'
          ? store.serviceStats
          : store.serviceStats.filter((s) => s.name === rule.service);

      for (const svc of targets) {
        const val = rule.metric === 'errorRate' ? svc.errorRate : svc.p95Ms;
        const key = `${rule.id}::${svc.name}`;
        if (matchesCondition(val, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          const unit = rule.metric === 'errorRate' ? '%' : 'ms';
          upsertIncident(
            rule,
            svc.name,
            val,
            `${svc.name} ${rule.metric} is ${val.toFixed(1)}${unit} (threshold ${rule.condition} ${rule.threshold}${unit})`,
            { service: svc.name, metric: rule.metric, severity: rule.severity }
          );
        } else {
          resolveForRuleKey(rule.id, svc.name);
        }
      }
    } else if (rule.metric === 'cpuPercent' || rule.metric === 'memoryPercent') {
      for (const res of store.infraResources.values()) {
        const val = rule.metric === 'cpuPercent' ? res.cpuPercent : res.memoryPercent;
        const key = `${rule.id}::${res.name}`;
        if (matchesCondition(val, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          upsertIncident(
            rule,
            res.name,
            val,
            `Infra node ${res.name} ${rule.metric} at ${val.toFixed(1)}% (threshold ${rule.threshold}%)`,
            { resourceId: res.id, type: res.type, region: res.region }
          );
        } else {
          resolveForRuleKey(rule.id, res.name);
        }
      }
    } else if (rule.metric === 'burnRate') {
      for (const slo of store.sloStatuses) {
        const key = `${rule.id}::${slo.service}`;
        if (matchesCondition(slo.burnRate5m, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          upsertIncident(
            rule,
            slo.service,
            slo.burnRate5m,
            `SLO "${slo.name}" burn rate is ${slo.burnRate5m}x (threshold ${rule.threshold}x)`,
            { sloId: slo.id, service: slo.service }
          );
        }
      }
    } else if (rule.metric === 'uptimeDown') {
      for (const mon of store.uptimeMonitors) {
        const isDown = mon.status === 'down' && mon.checks.length >= 2 ? 1 : 0;
        const key = `${rule.id}::${mon.name}`;
        if (matchesCondition(isDown, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          upsertIncident(
            rule,
            mon.name,
            1,
            `Uptime monitor "${mon.name}" (${mon.url}) is DOWN (status ${mon.lastStatusCode})`,
            { monitorId: mon.id, url: mon.url }
          );
        } else {
          resolveForRuleKey(rule.id, mon.name);
        }
      }
    } else if (rule.metric === 'k8sPodCrashLoop') {
      if (!store.k8sSummary.connected) continue;
      for (const res of store.infraResources.values()) {
        if (
          res.type !== 'k8s' ||
          res.subtype !== 'pod' ||
          res.labels?.source !== 'kubernetes-api'
        ) {
          continue;
        }
        const recentDelta = store.getRecentPodRestartDelta(res.id);
        const isTriggered = res.status === 'critical' || recentDelta > 0;
        const val = isTriggered
          ? Math.max(1, Number(res.metrics.restarts || 0), recentDelta)
          : 0;
        const key = `${rule.id}::${res.name}`;
        if (matchesCondition(val, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          const ns = res.labels.namespace || 'default';
          upsertIncident(
            rule,
            res.name,
            val,
            `Kubernetes pod ${ns}/${res.name} is ${res.metrics.phase || res.status} (restarts=${res.metrics.restarts ?? 0}, 5m delta=${recentDelta})`,
            {
              resourceId: res.id,
              namespace: ns,
              pod: res.name,
              phase: String(res.metrics.phase || ''),
              restarts: String(res.metrics.restarts ?? 0),
            }
          );
        } else {
          resolveForRuleKey(rule.id, res.name);
        }
      }
    } else if (rule.metric === 'k8sNodeNotReady') {
      if (!store.k8sSummary.connected) continue;
      for (const res of store.infraResources.values()) {
        if (
          res.type !== 'k8s' ||
          res.subtype !== 'node' ||
          res.labels?.source !== 'kubernetes-api'
        ) {
          continue;
        }
        const notReady = res.metrics.ready !== 'Ready' ? 1 : 0;
        const key = `${rule.id}::${res.name}`;
        if (matchesCondition(notReady, rule.condition, rule.threshold)) {
          activeKeys.add(key);
          upsertIncident(
            rule,
            res.name,
            1,
            `Kubernetes node ${res.name} is NotReady`,
            {
              resourceId: res.id,
              node: res.name,
              cluster: res.labels.cluster || '',
            }
          );
        } else {
          resolveForRuleKey(rule.id, res.name);
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  for (const inc of store.incidents) {
    if (
      inc.status === 'firing' &&
      !inc.ruleId.startsWith('am-') &&
      !activeKeys.has(`${inc.ruleId}::${inc.service}`)
    ) {
      inc.status = 'resolved';
      inc.resolvedAt = nowIso;
    }
  }

  return store.incidents;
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
      for (const inc of store.incidents) {
        if (inc.ruleId === `am-${alertName}` && inc.service === service && inc.status !== 'resolved') {
          inc.status = 'resolved';
          inc.resolvedAt = al.endsAt || new Date().toISOString();
        }
      }
    } else {
      const existing = store.incidents.find(
        (inc) => inc.ruleId === `am-${alertName}` && inc.service === service && inc.status !== 'resolved'
      );
      if (!existing) {
        store.incidents.unshift({
          id: `am-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          ruleId: `am-${alertName}`,
          name: alertName,
          service,
          severity,
          status: 'firing',
          message: annotations.summary || annotations.description || `Alertmanager alert ${alertName} firing for ${service}`,
          value: 1,
          threshold: 1,
          firedAt: al.startsAt || new Date().toISOString(),
          labels,
        });
      }
    }
    received += 1;
  }

  return { received };
}
