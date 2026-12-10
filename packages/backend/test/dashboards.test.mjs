import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-dashboards-test-'));
process.env.DATA_DIR = tmpDataDir;

const { store } = await import('../dist/store.js');
const {
  BUFFER_LEN,
  BUILTIN_DASHBOARDS,
  dashboardsStore,
  EVICTION_IDLE_MS,
  getCatalog,
  getSeriesForTest,
  MAX_SERIES,
  METRIC_CATALOG,
  queryTimeseries,
  readRingValue,
  recordMetricSample,
  registerDashboardRoutes,
  resetTsdbForTest,
  sampleNow,
  startTsdbRecorder,
  STEP_MS,
  stopTsdbRecorder,
} = await import('../dist/engine/dashboards/index.js');
const sloRecorder = await import('../dist/engine/sloRecorder.js');

after(() => {
  stopTsdbRecorder();
  sloRecorder.stopSloRecorder();
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

function resetTestState() {
  stopTsdbRecorder();
  resetTsdbForTest();
  dashboardsStore.resetCacheForTest();
  const dashFile = path.join(tmpDataDir, 'dashboards.json');
  if (fs.existsSync(dashFile)) {
    fs.unlinkSync(dashFile);
  }
  store.serviceStats = [];
  store.logs = [];
  store.incidents = [];
  store.uptimeMonitors = [];
  store.sloStatuses = [];
  store.infraResources.clear();
  store.k8sSummary = {
    connected: false,
    mode: 'disabled',
    cluster: {
      name: 'test-cluster',
      provider: 'kind',
      version: '1.30',
      nodeCount: 0,
      namespaceCount: 0,
      podCount: 0,
      runningPods: 0,
      deploymentCount: 0,
    },
    namespaces: [],
    lastSyncAt: null,
  };
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  registerDashboardRoutes(app);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('TSDB Ring Buffer & Query Engine', () => {
  beforeEach(() => {
    resetTestState();
  });

  it('handles ring buffer wrapping beyond 2160 samples and fills skipped epochs with NaN', () => {
    const baseMs = 1_700_000_000_000; // aligned to 10s
    const baseEpoch = Math.floor(baseMs / STEP_MS);

    // Write 2200 consecutive points (wraps around 2160-slot ring buffer)
    for (let i = 0; i < 2200; i += 1) {
      recordMetricSample('service.rps', { service: 'wrap-svc' }, baseMs + i * STEP_MS, i);
    }

    const seriesMap = getSeriesForTest();
    assert.equal(seriesMap.size, 1);
    const series = Array.from(seriesMap.values())[0];

    // Oldest 40 samples (0..39) were overwritten by wrapping
    assert.ok(Number.isNaN(readRingValue(series, baseEpoch + 0)));
    assert.ok(Number.isNaN(readRingValue(series, baseEpoch + 39)));
    // Sample 40..2199 remain exact
    assert.equal(readRingValue(series, baseEpoch + 40), 40);
    assert.equal(readRingValue(series, baseEpoch + 2199), 2199);

    // Now simulate a 30s gap (skip epochs 2200, 2201, write 2202)
    const gapTs = baseMs + 2202 * STEP_MS;
    recordMetricSample('service.rps', { service: 'wrap-svc' }, gapTs, 9999);
    assert.ok(Number.isNaN(readRingValue(series, baseEpoch + 2200)));
    assert.ok(Number.isNaN(readRingValue(series, baseEpoch + 2201)));
    assert.equal(readRingValue(series, baseEpoch + 2202), 9999);

    // Query 5m range at gapTs: NaN gaps are omitted cleanly
    const res = queryTimeseries({
      metric: 'service.rps',
      filters: { service: 'wrap-svc' },
      range: '5m',
      nowMs: gapTs,
    });
    assert.equal(res.stepSec, 10);
    assert.equal(res.series.length, 1);
    const points = res.series[0].points;
    assert.equal(points[points.length - 1][0], gapTs);
    assert.equal(points[points.length - 1][1], 9999);
    const gapTimestamps = new Set(points.map(([ts]) => ts));
    assert.equal(gapTimestamps.has(baseMs + 2200 * STEP_MS), false);
    assert.equal(gapTimestamps.has(baseMs + 2201 * STEP_MS), false);
  });

  it('downsamples by bucket average when stepSec > 10 for 1h/3h/6h and explicit stepSec', () => {
    // Align to 120s boundary so all 6 samples fall cleanly into two 30s buckets and one 60s/120s bucket
    const bucket0 = Math.floor(1_700_000_000_000 / 120_000) * 120_000;
    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 0, 10);
    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 10_000, 20);
    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 20_000, 30);

    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 30_000, 40);
    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 40_000, 50);
    recordMetricSample('host.cpu_percent', { host: 'node-1' }, bucket0 + 50_000, 60);

    const res1h = queryTimeseries({
      metric: 'host.cpu_percent',
      range: '1h',
      nowMs: bucket0 + 50_000,
    });
    assert.equal(res1h.stepSec, 30);
    assert.equal(res1h.series.length, 1);
    assert.deepEqual(res1h.series[0].points, [
      [bucket0, 20],
      [bucket0 + 30_000, 50],
    ]);

    const res3h = queryTimeseries({
      metric: 'host.cpu_percent',
      range: '3h',
      nowMs: bucket0 + 50_000,
    });
    assert.equal(res3h.stepSec, 60);
    assert.deepEqual(res3h.series[0].points, [[bucket0, 35]]);

    const res6h = queryTimeseries({
      metric: 'host.cpu_percent',
      range: '6h',
      nowMs: bucket0 + 50_000,
    });
    assert.equal(res6h.stepSec, 120);
    assert.deepEqual(res6h.series[0].points, [[bucket0, 35]]);
  });

  it('supports groupBy, wildcard filters, and avg/sum/max/min aggregations', () => {
    const t0 = 1_700_000_100_000;
    recordMetricSample('k8s.pod.cpu_millicores', { namespace: 'shop', pod: 'web-1' }, t0, 100);
    recordMetricSample('k8s.pod.cpu_millicores', { namespace: 'shop', pod: 'web-2' }, t0, 300);
    recordMetricSample('k8s.pod.cpu_millicores', { namespace: 'auth', pod: 'auth-1' }, t0, 50);

    // Wildcard '*' and '' match all
    const allShop = queryTimeseries({
      metric: 'k8s.pod.cpu_millicores',
      filters: { namespace: 'shop', pod: '*' },
      groupBy: ['namespace'],
      agg: 'sum',
      range: '5m',
      nowMs: t0,
    });
    assert.equal(allShop.series.length, 1);
    assert.deepEqual(allShop.series[0].labels, { namespace: 'shop' });
    assert.equal(allShop.series[0].points[0][1], 400);

    const avgAll = queryTimeseries({
      metric: 'k8s.pod.cpu_millicores',
      filters: { namespace: '' },
      groupBy: [],
      agg: 'avg',
      range: '5m',
      nowMs: t0,
    });
    assert.deepEqual(avgAll.series[0].labels, {});
    assert.equal(avgAll.series[0].points[0][1], 150);

    const maxAll = queryTimeseries({
      metric: 'k8s.pod.cpu_millicores',
      groupBy: [],
      agg: 'max',
      range: '5m',
      nowMs: t0,
    });
    assert.equal(maxAll.series[0].points[0][1], 300);

    const minAll = queryTimeseries({
      metric: 'k8s.pod.cpu_millicores',
      groupBy: [],
      agg: 'min',
      range: '5m',
      nowMs: t0,
    });
    assert.equal(minAll.series[0].points[0][1], 50);
  });

  it('evicts series idle for 30 minutes and enforces the 1500-series hard cap by oldest lastUpdatedAt', () => {
    const t0 = 1_700_000_000_000;
    recordMetricSample('service.rps', { service: 'stale-svc' }, t0, 42);
    recordMetricSample('service.rps', { service: 'fresh-svc' }, t0 + 10_000, 99);

    // Touch fresh-svc at t0 + 20m, leave stale-svc untouched
    recordMetricSample('service.rps', { service: 'fresh-svc' }, t0 + 20 * 60_000, 101);

    // Sample at t0 + 30m -> stale-svc evicted (>= 30m idle), fresh-svc retained
    sampleNow(t0 + EVICTION_IDLE_MS);
    const map = getSeriesForTest();
    const keys = Array.from(map.values()).map((s) => `${s.metric}:${s.labels.service || ''}`);
    assert.equal(keys.includes('service.rps:stale-svc'), false);
    assert.equal(keys.includes('service.rps:fresh-svc'), true);

    // Reset and fill to 1500 series, verifying oldest lastUpdatedAt is evicted first
    resetTsdbForTest();
    for (let i = 0; i < MAX_SERIES; i += 1) {
      recordMetricSample('service.rps', { service: `svc-${String(i).padStart(4, '0')}` }, t0 + i * 10, i);
    }
    assert.equal(getSeriesForTest().size, MAX_SERIES);

    // Add 2 more series -> svc-0000 and svc-0001 (oldest lastUpdatedAt) should be evicted
    recordMetricSample('service.rps', { service: 'svc-new-1' }, t0 + 20_000, 1);
    recordMetricSample('service.rps', { service: 'svc-new-2' }, t0 + 20_010, 2);
    assert.equal(getSeriesForTest().size, MAX_SERIES);

    const remainingServices = new Set(
      Array.from(getSeriesForTest().values()).map((s) => s.labels.service)
    );
    assert.equal(remainingServices.has('svc-0000'), false);
    assert.equal(remainingServices.has('svc-0001'), false);
    assert.equal(remainingServices.has('svc-0002'), true);
    assert.equal(remainingServices.has('svc-new-1'), true);
    assert.equal(remainingServices.has('svc-new-2'), true);
  });

  it('deduplicates logs.count deltas accurately across prepend and append mutations', () => {
    const t0 = 1_700_000_000_000;
    store.addLog({
      id: 'log-1',
      timestamp: new Date(t0).toISOString(),
      severity: 'ERROR',
      service: 'checkout',
      host: 'h1',
      message: 'err 1',
      source: 'otlp',
      attributes: {},
    });
    store.addLog({
      id: 'log-2',
      timestamp: new Date(t0 + 1000).toISOString(),
      severity: 'ERROR',
      service: 'checkout',
      host: 'h1',
      message: 'err 2',
      source: 'otlp',
      attributes: {},
    });

    sampleNow(t0);
    // No new logs on next tick -> delta should be 0
    sampleNow(t0 + STEP_MS);
    // Add 1 more log via addLog (unshift at index 0) and 1 via push (at end)
    store.addLog({
      id: 'log-3',
      timestamp: new Date(t0 + 15_000).toISOString(),
      severity: 'ERROR',
      service: 'checkout',
      host: 'h1',
      message: 'err 3',
      source: 'otlp',
      attributes: {},
    });
    store.logs.push({
      id: 'log-4',
      timestamp: new Date(t0 + 16_000).toISOString(),
      severity: 'INFO',
      service: 'checkout',
      host: 'h1',
      message: 'info 4',
      source: 'otlp',
      attributes: {},
    });
    sampleNow(t0 + 2 * STEP_MS);

    const errSeries = queryTimeseries({
      metric: 'logs.count',
      filters: { service: 'checkout', level: 'ERROR' },
      range: '5m',
      nowMs: t0 + 2 * STEP_MS,
    });
    assert.deepEqual(errSeries.series[0].points, [
      [t0, 2],
      [t0 + STEP_MS, 0],
      [t0 + 2 * STEP_MS, 1],
    ]);

    const infoSeries = queryTimeseries({
      metric: 'logs.count',
      filters: { service: 'checkout', level: 'INFO' },
      range: '5m',
      nowMs: t0 + 2 * STEP_MS,
    });
    assert.deepEqual(infoSeries.series[0].points, [[t0 + 2 * STEP_MS, 1]]);
  });

  it('samples all telemetry domains from store cleanly on startTsdbRecorder()', () => {
    store.serviceStats = [
      {
        name: 'api-gateway',
        rps: 120,
        errorRate: 0.5,
        p50Ms: 12,
        p95Ms: 45,
        p99Ms: 90,
        status: 'healthy',
        spansCount: 500,
      },
    ];
    store.hostMetrics = {
      hostname: 'test-host',
      cpuPercent: 33.5,
      memoryPercent: 55.2,
      diskPercent: 40.1,
      loadAvg: [1.25, 1.1, 0.9],
      totalMemGb: 16,
      freeMemGb: 7,
      uptimeSec: 1000,
    };
    store.k8sSummary = {
      connected: true,
      mode: 'proxy',
      cluster: {
        name: 'kind-test',
        provider: 'kind',
        version: '1.30',
        nodeCount: 1,
        namespaceCount: 1,
        podCount: 1,
        runningPods: 1,
        deploymentCount: 1,
      },
      namespaces: [{ name: 'shoplite', pods: 1, runningPods: 1, deployments: 1 }],
      lastSyncAt: new Date().toISOString(),
    };
    store.infraResources.set('k8s-node-1', {
      id: 'k8s-node-1',
      name: 'kind-control-plane',
      type: 'k8s',
      subtype: 'node',
      region: 'kind',
      status: 'healthy',
      cpuPercent: 25,
      memoryPercent: 45,
      diskPercent: 20,
      networkMbps: 10,
      uptimeSec: 5000,
      labels: {},
      metrics: { ready: 'Ready' },
      lastSeen: new Date().toISOString(),
    });
    store.infraResources.set('k8s-pod-shoplite-web', {
      id: 'k8s-pod-shoplite-web',
      name: 'web-0',
      type: 'k8s',
      subtype: 'pod',
      region: 'kind',
      status: 'healthy',
      cpuPercent: 10,
      memoryPercent: 20,
      diskPercent: 5,
      networkMbps: 2,
      uptimeSec: 200,
      labels: { namespace: 'shoplite' },
      metrics: { cpuMillicores: 150, memoryMi: 256, restarts: 2, phase: 'Running' },
      lastSeen: new Date().toISOString(),
    });
    store.uptimeMonitors = [
      {
        id: 'mon-1',
        name: 'Edge API',
        url: 'https://example.com',
        method: 'GET',
        intervalSec: 15,
        status: 'up',
        uptime24h: 100,
        avgLatencyMs: 42,
        lastStatusCode: 200,
        sslDaysRemaining: 60,
        lastCheckedAt: new Date().toISOString(),
        checks: [{ timestamp: new Date().toISOString(), status: 'up', latencyMs: 38, statusCode: 200 }],
      },
    ];
    store.sloStatuses = [
      {
        id: 'slo-1',
        name: 'Gateway Availability',
        service: 'api-gateway',
        type: 'availability',
        targetPercent: 99.9,
        windowDays: 30,
        currentSli: 99.95,
        compliant: true,
        errorBudgetRemainingPercent: 85,
        burnRate5m: 0.4,
        burnRate1h: 0.5,
        burnRate6h: 0.2,
        policyAction: 'ALLOW',
      },
    ];
    store.incidents = [
      {
        id: 'inc-1',
        ruleId: 'r-1',
        name: 'Crit',
        service: 'api-gateway',
        severity: 'critical',
        status: 'firing',
        message: 'boom',
        value: 10,
        threshold: 3,
        firedAt: new Date().toISOString(),
        labels: {},
      },
    ];

    startTsdbRecorder();
    stopTsdbRecorder();

    const catalog = getCatalog();
    assert.equal(catalog.metrics.length, METRIC_CATALOG.length);
    assert.ok(catalog.labelValues.service.includes('api-gateway'));
    assert.ok(catalog.labelValues.namespace.includes('shoplite'));
    assert.ok(catalog.labelValues.pod.includes('web-0'));
    assert.ok(catalog.labelValues.host.includes('test-host'));
    assert.ok(catalog.labelValues.monitor.includes('Edge API'));
    assert.ok(catalog.labelValues.slo.includes('Gateway Availability'));

    assert.equal(queryTimeseries({ metric: 'service.rps', range: '5m' }).series[0].points[0][1], 120);
    assert.equal(queryTimeseries({ metric: 'k8s.cluster.nodes_ready', range: '5m' }).series[0].points[0][1], 1);
    assert.equal(queryTimeseries({ metric: 'k8s.pod.cpu_millicores', range: '5m' }).series[0].points[0][1], 150);
    assert.equal(queryTimeseries({ metric: 'uptime.latency_ms', range: '5m' }).series[0].points[0][1], 38);
    assert.equal(queryTimeseries({ metric: 'uptime.up', range: '5m' }).series[0].points[0][1], 1);
    assert.equal(queryTimeseries({ metric: 'slo.budget_remaining_percent', range: '5m' }).series[0].points[0][1], 85);
    assert.equal(
      queryTimeseries({ metric: 'alerts.firing', filters: { severity: 'critical' }, range: '5m' }).series[0].points[0][1],
      1
    );
  });
});

describe('Dashboards CRUD, Built-in Protection, Validation & 0600 Persistence', () => {
  beforeEach(() => {
    resetTestState();
  });

  it('lists 7 valid built-ins first and protects them from PUT/DELETE with HTTP 400', async () => {
    assert.equal(BUILTIN_DASHBOARDS.length, 7);
    const srv = await startTestServer();
    try {
      const listRes = await fetch(`${srv.baseUrl}/api/dashboards`);
      assert.equal(listRes.status, 200);
      const listBody = await listRes.json();
      assert.equal(listBody.dashboards.length, 7);
      assert.ok(listBody.dashboards.every((d) => d.isBuiltin === true));

      const putRes = await fetch(`${srv.baseUrl}/api/dashboards/builtin-service-overview`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Mutated' }),
      });
      assert.equal(putRes.status, 400);
      const putErr = await putRes.json();
      assert.equal(putErr.error, 'Built-in dashboards are read-only; duplicate to customize');

      const delRes = await fetch(`${srv.baseUrl}/api/dashboards/builtin-service-overview`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 400);
      const delErr = await delRes.json();
      assert.equal(delErr.error, 'Built-in dashboards cannot be deleted');
    } finally {
      await srv.close();
    }
  });

  it('supports create, get, update, duplicate, import, delete, and 0600 atomic persistence across reload', async () => {
    const srv = await startTestServer();
    try {
      // Create
      const createRes = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Checkout Latency Board',
          description: 'Custom SLO board',
          tags: ['checkout', 'slo'],
          variables: { service: true },
          defaultRange: '15m',
          refreshSec: 15,
          panels: [
            {
              id: 'p1',
              title: 'Checkout RPS',
              type: 'timeseries',
              w: 6,
              h: 2,
              query: {
                metric: 'service.rps',
                filters: { service: '$service' },
                groupBy: ['service'],
                agg: 'avg',
              },
            },
            {
              id: 'p2',
              title: 'Runbook Notes',
              type: 'text',
              w: 6,
              h: 1,
              text: 'Check downstream Redis latency if p95 > 250ms.',
            },
          ],
        }),
      });
      assert.equal(createRes.status, 201);
      const { dashboard: created } = await createRes.json();
      assert.equal(created.isBuiltin, false);
      assert.equal(created.panels.length, 2);

      // Verify dashboards.json file exists with mode 0600
      const dashFile = path.join(tmpDataDir, 'dashboards.json');
      assert.equal(fs.existsSync(dashFile), true);
      const stat = fs.statSync(dashFile);
      assert.equal(stat.mode & 0o777, 0o600);

      // Verify GET by id
      const getRes = await fetch(`${srv.baseUrl}/api/dashboards/${created.id}`);
      assert.equal(getRes.status, 200);
      const getBody = await getRes.json();
      assert.equal(getBody.dashboard.title, 'Checkout Latency Board');

      // Update
      const updateRes = await fetch(`${srv.baseUrl}/api/dashboards/${created.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Checkout Latency Board v2', refreshSec: 30 }),
      });
      assert.equal(updateRes.status, 200);
      const updatedBody = await updateRes.json();
      assert.equal(updatedBody.dashboard.title, 'Checkout Latency Board v2');
      assert.equal(updatedBody.dashboard.refreshSec, 30);
      assert.equal(updatedBody.dashboard.panels.length, 2);

      // Duplicate built-in
      const dupRes = await fetch(
        `${srv.baseUrl}/api/dashboards/builtin-host/duplicate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'My Host Board' }),
        }
      );
      assert.equal(dupRes.status, 201);
      const { dashboard: duplicated } = await dupRes.json();
      assert.equal(duplicated.isBuiltin, false);
      assert.equal(duplicated.title, 'My Host Board');
      assert.notEqual(duplicated.id, 'builtin-host');

      // Import
      const importRes = await fetch(`${srv.baseUrl}/api/dashboards/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'should-be-replaced',
          isBuiltin: true,
          title: 'Imported K8s View',
          defaultRange: '3h',
          refreshSec: 60,
          panels: [
            {
              id: 'imp-1',
              title: 'Nodes Ready',
              type: 'stat',
              w: 4,
              h: 1,
              query: { metric: 'k8s.cluster.nodes_ready', agg: 'avg' },
            },
          ],
        }),
      });
      assert.equal(importRes.status, 201);
      const { dashboard: imported } = await importRes.json();
      assert.equal(imported.isBuiltin, false);
      assert.notEqual(imported.id, 'should-be-replaced');

      // Simulate cold reload from disk
      dashboardsStore.resetCacheForTest();
      const reloadedList = await (await fetch(`${srv.baseUrl}/api/dashboards`)).json();
      // 7 builtins first, then 3 custom dashboards
      assert.equal(reloadedList.dashboards.length, 10);
      assert.equal(reloadedList.dashboards[0].isBuiltin, true);
      assert.equal(reloadedList.dashboards[6].isBuiltin, true);
      assert.equal(reloadedList.dashboards[7].isBuiltin, false);
      assert.ok(reloadedList.dashboards.some((d) => d.id === created.id && d.title === 'Checkout Latency Board v2'));
      assert.ok(reloadedList.dashboards.some((d) => d.id === duplicated.id));
      assert.ok(reloadedList.dashboards.some((d) => d.id === imported.id));

      // Delete custom dashboard
      const delRes = await fetch(`${srv.baseUrl}/api/dashboards/${created.id}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
      assert.deepEqual(await delRes.json(), { deleted: true });

      const missingRes = await fetch(`${srv.baseUrl}/api/dashboards/${created.id}`);
      assert.equal(missingRes.status, 404);
    } finally {
      await srv.close();
    }
  });

  it('rejects unknown metrics, invalid panel specs, >40 panels, >50 dashboards, and text >4000 chars', async () => {
    const srv = await startTestServer();
    try {
      // Unknown metric on query endpoint
      const badQuery = await fetch(`${srv.baseUrl}/api/dashboards/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metric: 'does.not.exist' }),
      });
      assert.equal(badQuery.status, 400);

      // Invalid panel width
      const badWidth = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Bad Width',
          panels: [{ title: 'P', type: 'stat', w: 5, h: 1 }],
        }),
      });
      assert.equal(badWidth.status, 400);

      // Text > 4000 chars
      const badText = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Long Text',
          panels: [{ title: 'Notes', type: 'text', w: 12, h: 1, text: 'a'.repeat(4001) }],
        }),
      });
      assert.equal(badText.status, 400);

      // > 40 panels
      const tooManyPanels = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Too Many Panels',
          panels: Array.from({ length: 41 }, (_, idx) => ({
            title: `P${idx}`,
            type: 'stat',
            w: 3,
            h: 1,
          })),
        }),
      });
      assert.equal(tooManyPanels.status, 400);

      // Unknown metric inside panel query
      const badPanelMetric = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Bad Panel Metric',
          panels: [
            {
              title: 'P',
              type: 'timeseries',
              w: 6,
              h: 2,
              query: { metric: 'invalid.metric' },
            },
          ],
        }),
      });
      assert.equal(badPanelMetric.status, 400);

      // Catalog endpoint
      const catalogRes = await fetch(`${srv.baseUrl}/api/dashboards/catalog`);
      assert.equal(catalogRes.status, 200);
      const catalog = await catalogRes.json();
      assert.equal(catalog.metrics.length, METRIC_CATALOG.length);
      assert.ok(Array.isArray(catalog.labelValues.severity));

      // Max 50 custom dashboards
      for (let i = 0; i < 50; i += 1) {
        const res = await fetch(`${srv.baseUrl}/api/dashboards`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: `D-${i}`, panels: [] }),
        });
        assert.equal(res.status, 201);
      }
      const overCap = await fetch(`${srv.baseUrl}/api/dashboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'D-51', panels: [] }),
      });
      assert.equal(overCap.status, 400);
    } finally {
      await srv.close();
    }
  });
});
