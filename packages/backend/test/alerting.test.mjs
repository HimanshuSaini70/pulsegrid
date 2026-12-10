import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-alerting-test-'));
process.env.DATA_DIR = tmpDataDir;

const { store, ALERTS_STATE_FILE_PATH } = await import('../dist/store.js');
const { alertEvents } = await import('../dist/engine/alertEvents.js');
const { evaluateAlerts, previewAlertRule, validateLogPattern } = await import(
  '../dist/engine/alertEngine.js'
);
const { registerAlertRoutes } = await import('../dist/routes/alertRoutes.js');
const otlpIngest = await import('../dist/collector/otlpIngest.js');
const sloRecorder = await import('../dist/engine/sloRecorder.js');

after(() => {
  sloRecorder.stopSloRecorder();
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

function resetStoreState() {
  store.incidents = [];
  store.logs = [];
  store.serviceStats = [];
  store.metricSeries = [];
  store.sloStatuses = [];
  store.uptimeMonitors = [];
  store.infraResources.clear();
  store.k8sRestartEvents = [];
  store.k8sSummary.connected = false;
  store.alertRules = store.alertRules.filter((r) => r.isBuiltin);
  for (const r of store.alertRules) {
    r.enabled = false;
  }
}

describe('AlertEngine Hysteresis (forSec & resolveAfterSec)', () => {
  beforeEach(() => {
    resetStoreState();
  });

  it('keeps incident in pending without emitting firing until forSec elapses, and cancels silently if cleared early', () => {
    const events = [];
    const onLifecycle = (ev) => events.push(ev);
    alertEvents.on('lifecycle', onLifecycle);

    try {
      store.alertRules.push({
        id: 'rule-test-forsec',
        name: 'Test Pending Rule',
        service: 'checkout-service',
        metric: 'errorRate',
        condition: '>',
        threshold: 5,
        severity: 'critical',
        enabled: true,
        description: 'forSec test',
        windowSec: 60,
        forSec: 20,
        resolveAfterSec: 30,
        isBuiltin: false,
      });

      const t0 = 1_700_000_000_000;
      store.serviceStats = [
        {
          name: 'checkout-service',
          rps: 50,
          errorRate: 12,
          p50Ms: 20,
          p95Ms: 80,
          p99Ms: 120,
          status: 'critical',
          spansCount: 100,
        },
      ];

      // t0: enters pending, no lifecycle events emitted
      evaluateAlerts(t0);
      assert.equal(store.incidents.length, 1);
      assert.equal(store.incidents[0].status, 'pending');
      assert.equal(events.length, 0);

      // t0 + 10s: still pending, no event
      evaluateAlerts(t0 + 10_000);
      assert.equal(store.incidents[0].status, 'pending');
      assert.equal(events.length, 0);

      // Breach clears at t0 + 15s (before forSec=20s) -> removed silently
      store.serviceStats[0].errorRate = 0.5;
      evaluateAlerts(t0 + 15_000);
      assert.equal(store.incidents.length, 0);
      assert.equal(events.length, 0);

      // Re-breach at t0 + 20s -> enters pending again
      store.serviceStats[0].errorRate = 10;
      evaluateAlerts(t0 + 20_000);
      assert.equal(store.incidents.length, 1);
      assert.equal(store.incidents[0].status, 'pending');
      assert.equal(events.length, 0);

      // t0 + 40s (20s elapsed) -> transitions to firing & emits once
      evaluateAlerts(t0 + 40_000);
      assert.equal(store.incidents[0].status, 'firing');
      assert.equal(events.length, 1);
      assert.equal(events[0].type, 'firing');
      assert.equal(events[0].previousStatus, 'pending');

      // Continued breach at t0 + 50s -> still firing, no duplicate emission
      evaluateAlerts(t0 + 50_000);
      assert.equal(events.length, 1);
    } finally {
      alertEvents.off('lifecycle', onLifecycle);
    }
  });

  it('waits resolveAfterSec before resolving recovered incident and emits resolved once', () => {
    const events = [];
    const onLifecycle = (ev) => events.push(ev);
    alertEvents.on('lifecycle', onLifecycle);

    try {
      store.alertRules.push({
        id: 'rule-test-resolve-hysteresis',
        name: 'Test Resolve Hysteresis',
        service: 'payments-service',
        metric: 'p95Ms',
        condition: '>',
        threshold: 300,
        severity: 'warning',
        enabled: true,
        description: 'resolveAfterSec test',
        windowSec: 60,
        forSec: 0,
        resolveAfterSec: 30,
        isBuiltin: false,
      });

      const t0 = 1_700_000_100_000;
      store.serviceStats = [
        {
          name: 'payments-service',
          rps: 40,
          errorRate: 0.1,
          p50Ms: 50,
          p95Ms: 500,
          p99Ms: 700,
          status: 'degraded',
          spansCount: 80,
        },
      ];

      // Immediate fire (forSec=0)
      evaluateAlerts(t0);
      assert.equal(store.incidents.length, 1);
      assert.equal(store.incidents[0].status, 'firing');
      assert.equal(events.length, 1);
      assert.equal(events[0].type, 'firing');

      // Recovers below threshold at t0 + 10s -> stays firing with healthySince set
      store.serviceStats[0].p95Ms = 120;
      evaluateAlerts(t0 + 10_000);
      assert.equal(store.incidents[0].status, 'firing');
      assert.ok(store.incidents[0].healthySince);
      assert.equal(events.length, 1);

      // Still recovering at t0 + 25s (only 15s < 30s) -> stays firing
      evaluateAlerts(t0 + 25_000);
      assert.equal(store.incidents[0].status, 'firing');
      assert.equal(events.length, 1);

      // Flaps back into breach at t0 + 30s -> clears healthySince
      store.serviceStats[0].p95Ms = 450;
      evaluateAlerts(t0 + 30_000);
      assert.equal(store.incidents[0].status, 'firing');
      assert.equal(store.incidents[0].healthySince, undefined);

      // Recovers again at t0 + 40s
      store.serviceStats[0].p95Ms = 110;
      evaluateAlerts(t0 + 40_000);
      assert.equal(store.incidents[0].status, 'firing');

      // Sustained recovery at t0 + 70s (30s elapsed) -> resolves & emits resolved once
      evaluateAlerts(t0 + 70_000);
      assert.equal(store.incidents[0].status, 'resolved');
      assert.ok(store.incidents[0].resolvedAt);
      assert.equal(events.length, 2);
      assert.equal(events[1].type, 'resolved');
      assert.equal(events[1].previousStatus, 'firing');

      // Next tick does not re-emit resolved
      evaluateAlerts(t0 + 80_000);
      assert.equal(events.length, 2);
    } finally {
      alertEvents.off('lifecycle', onLifecycle);
    }
  });
});

describe('AlertEngine New Metrics (logErrorCount, logPatternCount, rps, k8sPodRestarts)', () => {
  beforeEach(() => {
    resetStoreState();
  });

  it('evaluates logErrorCount and logPatternCount (substring + regex) within windowSec', () => {
    const now = 1_700_000_500_000;
    store.logs = [
      {
        id: 'l1',
        timestamp: new Date(now - 10_000).toISOString(),
        severity: 'ERROR',
        service: 'orders',
        host: 'pod-1',
        message: 'PostgreSQL deadlock detected in orders_table',
        source: 'container',
        attributes: {},
      },
      {
        id: 'l2',
        timestamp: new Date(now - 20_000).toISOString(),
        severity: 'ERROR',
        service: 'orders',
        host: 'pod-1',
        message: 'Connection timeout talking to upstream',
        source: 'container',
        attributes: {},
      },
      {
        id: 'l3',
        timestamp: new Date(now - 120_000).toISOString(), // outside 60s window
        severity: 'ERROR',
        service: 'orders',
        host: 'pod-1',
        message: 'PostgreSQL deadlock detected earlier',
        source: 'container',
        attributes: {},
      },
      {
        id: 'l4',
        timestamp: new Date(now - 5_000).toISOString(),
        severity: 'WARN',
        service: 'orders',
        host: 'pod-1',
        message: 'Retrying after Deadlock exception',
        source: 'container',
        attributes: {},
      },
    ];

    store.alertRules.push(
      {
        id: 'rule-err-count',
        name: 'Orders Error Logs',
        service: 'orders',
        metric: 'logErrorCount',
        condition: '>=',
        threshold: 2,
        severity: 'warning',
        enabled: true,
        description: '',
        windowSec: 60,
        forSec: 0,
        resolveAfterSec: 0,
      },
      {
        id: 'rule-pattern-regex',
        name: 'Deadlock Pattern',
        service: '*',
        metric: 'logPatternCount',
        condition: '>=',
        threshold: 2,
        pattern: '/deadlock|timeout/i',
        severity: 'critical',
        enabled: true,
        description: '',
        windowSec: 60,
        forSec: 0,
        resolveAfterSec: 0,
      }
    );

    evaluateAlerts(now);
    const errInc = store.incidents.find((i) => i.ruleId === 'rule-err-count');
    assert.ok(errInc);
    assert.equal(errInc.status, 'firing');
    assert.equal(errInc.value, 2);

    const patInc = store.incidents.find((i) => i.ruleId === 'rule-pattern-regex');
    assert.ok(patInc);
    assert.equal(patInc.status, 'firing');
    assert.equal(patInc.value, 3); // l1, l2, l4 within 60s

    // Validate ReDoS guard & invalid regex rejection
    assert.equal(validateLogPattern('/[unclosed/').ok, false);
    assert.equal(validateLogPattern('/(a+)+$/').ok, false);
    assert.equal(validateLogPattern('OOMKilled').ok, true);
  });

  it('evaluates rps and k8sPodRestarts', () => {
    const now = 1_700_000_600_000;
    store.metricSeries = [
      {
        ts: now - 15_000,
        time: '10:00:00',
        rps: 1200,
        p50: 10,
        p95: 30,
        p99: 60,
        errorRate: 0.1,
        cpuAvg: 30,
        memAvg: 40,
      },
      {
        ts: now - 5_000,
        time: '10:00:10',
        rps: 1400,
        p50: 10,
        p95: 30,
        p99: 60,
        errorRate: 0.1,
        cpuAvg: 30,
        memAvg: 40,
      },
    ];
    store.recordPodRestartEvent('k8s-pod-shoplite-cart-1', 'cart-abcde-12345', 'shoplite', 4, now - 10_000);

    store.alertRules.push(
      {
        id: 'rule-rps-high',
        name: 'High Cluster RPS',
        service: '*',
        metric: 'rps',
        condition: '>',
        threshold: 1000,
        severity: 'info',
        enabled: true,
        description: '',
        windowSec: 60,
        forSec: 0,
        resolveAfterSec: 0,
      },
      {
        id: 'rule-pod-restarts',
        name: 'Shoplite Pod Restarts',
        service: 'shoplite',
        metric: 'k8sPodRestarts',
        condition: '>=',
        threshold: 3,
        severity: 'critical',
        enabled: true,
        description: '',
        windowSec: 300,
        forSec: 0,
        resolveAfterSec: 0,
      }
    );

    evaluateAlerts(now);
    const rpsInc = store.incidents.find((i) => i.ruleId === 'rule-rps-high');
    assert.ok(rpsInc);
    assert.equal(rpsInc.value, 1300);

    const restartInc = store.incidents.find((i) => i.ruleId === 'rule-pod-restarts');
    assert.ok(restartInc);
    assert.equal(restartInc.value, 4);
  });
});

describe('Alert Routes CRUD, Preview, Lifecycle & Stats', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    resetStoreState();
    // Re-enable builtin rules cleanly
    for (const r of store.alertRules) {
      if (r.isBuiltin) r.enabled = true;
    }
    if (!server) {
      const app = express();
      app.use(express.json());
      registerAlertRoutes(app);
      await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    }
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('supports rule CRUD, regex validation, preview without creating incidents, and persistence', async () => {
    const listRes = await fetch(`${baseUrl}/api/alert-rules`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.ok(listBody.rules.some((r) => r.id === 'rule-service-error-log-spike'));

    // Reject invalid regex
    const badRes = await fetch(`${baseUrl}/api/alert-rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Regex',
        service: '*',
        metric: 'logPatternCount',
        condition: '>',
        threshold: 5,
        pattern: '/(a+)+/',
      }),
    });
    assert.equal(badRes.status, 400);

    // Create custom rule
    const createRes = await fetch(`${baseUrl}/api/alert-rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Checkout OOM Pattern',
        service: 'checkout',
        metric: 'logPatternCount',
        condition: '>=',
        threshold: 2,
        pattern: 'OOMKilled',
        severity: 'critical',
        windowSec: 120,
        forSec: 10,
        resolveAfterSec: 45,
        channelIds: ['chan-slack'],
      }),
    });
    assert.equal(createRes.status, 201);
    const { rule: created } = await createRes.json();
    assert.equal(created.isBuiltin, false);
    assert.equal(created.forSec, 10);
    assert.equal(created.resolveAfterSec, 45);
    assert.ok(fs.existsSync(ALERTS_STATE_FILE_PATH));

    // Update rule
    const putRes = await fetch(`${baseUrl}/api/alert-rules/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threshold: 4, forSec: 0 }),
    });
    assert.equal(putRes.status, 200);
    const { rule: updated } = await putRes.json();
    assert.equal(updated.threshold, 4);
    assert.equal(updated.forSec, 0);

    // Toggle rule
    const toggleRes = await fetch(`${baseUrl}/api/alert-rules/${created.id}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(toggleRes.status, 200);
    assert.equal((await toggleRes.json()).rule.enabled, false);

    // Preview does NOT create incidents
    store.logs.unshift(
      {
        id: 'prev-1',
        timestamp: new Date().toISOString(),
        severity: 'ERROR',
        service: 'checkout',
        host: 'p1',
        message: 'Container OOMKilled',
        source: 'container',
        attributes: {},
      },
      {
        id: 'prev-2',
        timestamp: new Date().toISOString(),
        severity: 'ERROR',
        service: 'checkout',
        host: 'p1',
        message: 'Container OOMKilled again',
        source: 'container',
        attributes: {},
      }
    );
    const beforeCount = store.incidents.length;
    const prevRes = await fetch(`${baseUrl}/api/alert-rules/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service: 'checkout',
        metric: 'logPatternCount',
        condition: '>=',
        threshold: 2,
        windowSec: 60,
        pattern: 'OOMKilled',
      }),
    });
    assert.equal(prevRes.status, 200);
    const prevBody = await prevRes.json();
    assert.equal(prevBody.currentValue, 2);
    assert.equal(prevBody.wouldTrigger, true);
    assert.equal(prevBody.matchingSamples.length, 2);
    assert.equal(store.incidents.length, beforeCount);

    // Built-in rule cannot be deleted
    const delBuiltinRes = await fetch(`${baseUrl}/api/alert-rules/rule-high-error-rate`, {
      method: 'DELETE',
    });
    assert.equal(delBuiltinRes.status, 400);

    // Custom rule can be deleted
    const delCustomRes = await fetch(`${baseUrl}/api/alert-rules/${created.id}`, {
      method: 'DELETE',
    });
    assert.equal(delCustomRes.status, 200);
  });

  it('supports incident detail, notes, assign, ack, resolve, lifecycle events, and stats', async () => {
    const lifecycleEvents = [];
    const onLifecycle = (ev) => lifecycleEvents.push(ev);
    alertEvents.on('lifecycle', onLifecycle);

    try {
      const firedAt = new Date(Date.now() - 120_000).toISOString();
      store.addIncident({
        id: 'inc-route-1',
        ruleId: 'rule-high-error-rate',
        name: 'High Service Error Rate',
        service: 'checkout',
        severity: 'critical',
        status: 'firing',
        message: 'checkout errorRate is 9.5%',
        value: 9.5,
        threshold: 3.0,
        firedAt,
        notes: [],
        timeline: [{ at: firedAt, type: 'firing', detail: 'checkout errorRate is 9.5%' }],
        labels: { service: 'checkout' },
      });

      // GET /api/alerts with filters
      const alertsRes = await fetch(`${baseUrl}/api/alerts?status=firing&severity=critical&service=checkout`);
      assert.equal(alertsRes.status, 200);
      const alertsBody = await alertsRes.json();
      assert.equal(alertsBody.incidents.length, 1);
      assert.equal(alertsBody.counts.firing, 1);
      assert.equal(alertsBody.silencedCount, 0);

      // POST /api/alerts/:id/notes
      const noteRes = await fetch(`${baseUrl}/api/alerts/inc-route-1/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: 'alice', text: 'Investigating DB pool' }),
      });
      assert.equal(noteRes.status, 201);

      // POST /api/alerts/:id/assign
      const assignRes = await fetch(`${baseUrl}/api/alerts/inc-route-1/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignee: 'bob', by: 'alice' }),
      });
      assert.equal(assignRes.status, 200);
      assert.equal((await assignRes.json()).incident.assignedTo, 'bob');

      // POST /api/alerts/:id/ack
      const ackRes = await fetch(`${baseUrl}/api/alerts/inc-route-1/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ by: 'bob', note: 'Rolling back deploy' }),
      });
      assert.equal(ackRes.status, 200);
      const acked = (await ackRes.json()).incident;
      assert.equal(acked.status, 'acknowledged');
      assert.equal(acked.acknowledgedBy, 'bob');
      assert.equal(lifecycleEvents.filter((e) => e.type === 'acknowledged').length, 1);

      // GET /api/alerts/:id
      const detailRes = await fetch(`${baseUrl}/api/alerts/inc-route-1`);
      assert.equal(detailRes.status, 200);
      const detail = await detailRes.json();
      assert.ok(detail.incident.timeline.length >= 4);
      assert.equal(detail.incident.notes.length, 2);
      assert.ok(Array.isArray(detail.deliveries));

      // POST /api/alerts/:id/resolve
      const resRes = await fetch(`${baseUrl}/api/alerts/inc-route-1/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ by: 'bob' }),
      });
      assert.equal(resRes.status, 200);
      assert.equal((await resRes.json()).incident.status, 'resolved');
      assert.equal(lifecycleEvents.filter((e) => e.type === 'resolved').length, 1);

      // GET /api/alerts/stats?range=24h
      const statsRes = await fetch(`${baseUrl}/api/alerts/stats?range=24h`);
      assert.equal(statsRes.status, 200);
      const stats = await statsRes.json();
      assert.equal(stats.totalIncidents, 1);
      assert.equal(stats.resolved, 1);
      assert.ok(typeof stats.mttaSec === 'number' && stats.mttaSec >= 100);
      assert.ok(typeof stats.mttrSec === 'number' && stats.mttrSec >= 100);
      assert.equal(stats.bySeverity.critical, 1);
      assert.equal(stats.byService.checkout, 1);
      assert.equal(stats.topNoisyRules[0].ruleId, 'rule-high-error-rate');
    } finally {
      alertEvents.off('lifecycle', onLifecycle);
    }
  });
});

describe('OTLP Log Ingestion Attribution & Container Log Parsing', () => {
  beforeEach(() => {
    store.logs = [];
  });

  it('derives service from k8s.deployment.name or k8s.pod.name and tags container source + parses JSON logs', () => {
    const out = otlpIngest.ingestOtlpLogs({
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: 'k8s.deployment.name', value: { stringValue: 'cartservice' } },
              { key: 'k8s.pod.name', value: { stringValue: 'cartservice-79b6f9d8c9-4vbwb' } },
              { key: 'log.file.path', value: { stringValue: '/var/log/pods/shoplite_cartservice/0.log' } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  body: {
                    stringValue: JSON.stringify({
                      level: 'error',
                      msg: 'Redis connection refused',
                      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
                      span_id: '00f067aa0ba902b7',
                    }),
                  },
                },
              ],
            },
          ],
        },
        {
          resource: {
            attributes: [
              { key: 'k8s.pod.name', value: { stringValue: 'frontend-855c669d56-4vbwb' } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  body: { stringValue: '2026/12/10 22:00:00 [error] upstream timed out' },
                },
              ],
            },
          ],
        },
        {
          resource: {
            attributes: [
              { key: 'k8s.pod.name', value: { stringValue: 'postgres-0' } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  body: { stringValue: 'FATAL: remaining connection slots are reserved' },
                },
              ],
            },
          ],
        },
      ],
    });

    assert.equal(out.ingested, 3);

    const pgLog = store.logs[0];
    assert.equal(pgLog.service, 'postgres');
    assert.equal(pgLog.severity, 'ERROR');
    assert.equal(pgLog.source, 'otlp');

    const feLog = store.logs[1];
    assert.equal(feLog.service, 'frontend');
    assert.equal(feLog.severity, 'ERROR');

    const cartLog = store.logs[2];
    assert.equal(cartLog.service, 'cartservice');
    assert.equal(cartLog.source, 'container');
    assert.equal(cartLog.severity, 'ERROR');
    assert.equal(cartLog.message, 'Redis connection refused');
    assert.equal(cartLog.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
    assert.equal(cartLog.spanId, '00f067aa0ba902b7');
  });
});
