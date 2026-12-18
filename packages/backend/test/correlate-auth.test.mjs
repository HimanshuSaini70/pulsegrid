import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-correlate-auth-test-'));
process.env.DATA_DIR = tmpDataDir;
delete process.env.PULSEGRID_API_TOKEN;
delete process.env.PULSEGRID_AUTH_REQUIRED;

const { store } = await import('../dist/store.js');
const authMod = await import('../dist/middleware/auth.js');
const iam = await import('../dist/engine/iam/index.js');
const { registerIamRoutes } = await import('../dist/routes/iamRoutes.js');
const { registerCorrelateRoutes } = await import('../dist/routes/correlateRoutes.js');

let server;
let baseUrl;

async function startTestApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', authMod.authMiddleware);

  // Public health & metrics endpoints mirroring index.ts
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/api/metrics', (_req, res) => {
    res.json({ series: store.metricSeries.slice(-10) });
  });

  // Register real IAM + Correlate + Public Showcase routes
  registerIamRoutes(app);
  registerCorrelateRoutes(app);

  // Stub console & mutating routes to verify auth gate & Demo Viewer read-only enforcement
  app.get('/api/overview', (_req, res) => res.json({ ok: true }));
  app.get('/api/uptime', (_req, res) => res.json({ monitors: [] }));
  app.post('/api/uptime', (_req, res) => res.status(201).json({ created: true }));
  app.post('/api/slos', (_req, res) => res.status(201).json({ created: true }));
  app.post('/api/alerts/rules', (_req, res) => res.status(201).json({ created: true }));
  app.put('/api/notifications/channels/ch-1', (_req, res) => res.json({ updated: true }));
  app.post('/api/dashboards', (_req, res) => res.status(201).json({ created: true }));
  app.post('/api/dashboards/query', (_req, res) => res.json({ series: [] }));
  app.delete('/api/dashboards/dash-1', (_req, res) => res.json({ deleted: true }));
  app.post('/api/modules/metrics/toggle', (_req, res) => res.json({ toggled: true }));
  app.put('/api/ai/settings', (_req, res) => res.json({ updated: true }));
  app.post('/api/ai/proposals/prop-1/approve', (_req, res) => res.json({ approved: true }));
  app.post('/api/ai/chat', (_req, res) => res.json({ reply: 'read-only answer' }));

  // Public OTLP ingest outside /api
  app.post('/v1/traces', (_req, res) => res.json({ accepted: true }));

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

before(async () => {
  await startTestApp();
});

after(async () => {
  delete process.env.PULSEGRID_API_TOKEN;
  delete process.env.PULSEGRID_AUTH_REQUIRED;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('Timestamp Window Correlation API (GET /api/correlate)', () => {
  it('validates from/to query parameters and rejects invalid windows with 400', async () => {
    delete process.env.PULSEGRID_AUTH_REQUIRED;

    const r1 = await fetch(`${baseUrl}/api/correlate`);
    assert.equal(r1.status, 400);

    const r2 = await fetch(`${baseUrl}/api/correlate?from=not-a-date&to=2026-01-01T00:01:00Z`);
    assert.equal(r2.status, 400);

    const r3 = await fetch(`${baseUrl}/api/correlate?from=2000000&to=1000000`);
    assert.equal(r3.status, 400);

    const r4 = await fetch(`${baseUrl}/api/correlate?from=1700000000000&to=1700000000000`);
    assert.equal(r4.status, 400);
  });

  it('correlates traces, logs, pre-spike changes, alerts, and summary percentiles accurately', async () => {
    delete process.env.PULSEGRID_AUTH_REQUIRED;

    const baseTs = Date.now() - 300_000;
    const fromMs = baseTs;
    const toMs = baseTs + 60_000;

    // Seed deterministic telemetry in store
    store.traces = [
      {
        traceId: 'tr-err-slow',
        rootService: 'checkout-service',
        rootOperation: 'POST /checkout',
        startTimeMs: fromMs + 10_000,
        durationMs: 820.4,
        spanCount: 6,
        hasError: true,
        source: 'otlp',
        services: ['api-gateway', 'checkout-service'],
        spans: [],
      },
      {
        traceId: 'tr-ok-slow',
        rootService: 'checkout-service',
        rootOperation: 'POST /checkout',
        startTimeMs: fromMs + 15_000,
        durationMs: 950.2,
        spanCount: 4,
        hasError: false,
        source: 'otlp',
        services: ['checkout-service'],
        spans: [],
      },
      {
        traceId: 'tr-err-fast',
        rootService: 'checkout-service',
        rootOperation: 'GET /cart',
        startTimeMs: fromMs + 20_000,
        durationMs: 120.0,
        spanCount: 2,
        hasError: true,
        source: 'otlp',
        services: ['checkout-service'],
        spans: [],
      },
      {
        traceId: 'tr-other-svc',
        rootService: 'auth-service',
        rootOperation: 'POST /verify',
        startTimeMs: fromMs + 25_000,
        durationMs: 45.0,
        spanCount: 2,
        hasError: false,
        source: 'otlp',
        services: ['auth-service'],
        spans: [],
      },
      {
        traceId: 'tr-outside-window',
        rootService: 'checkout-service',
        rootOperation: 'POST /checkout',
        startTimeMs: fromMs - 500_000,
        durationMs: 50.0,
        spanCount: 1,
        hasError: true,
        source: 'otlp',
        services: ['checkout-service'],
        spans: [],
      },
    ];

    store.logs = [
      {
        id: 'log-info-1',
        timestamp: new Date(fromMs + 12_000).toISOString(),
        severity: 'INFO',
        service: 'checkout-service',
        host: 'pod-1',
        message: 'Checkout request received',
        source: 'otlp',
        attributes: {},
      },
      {
        id: 'log-warn-1',
        timestamp: new Date(fromMs + 14_000).toISOString(),
        severity: 'WARN',
        service: 'checkout-service',
        host: 'pod-1',
        message: 'Redis pool nearing saturation',
        source: 'otlp',
        attributes: {},
      },
      {
        id: 'log-err-1',
        timestamp: new Date(fromMs + 10_500).toISOString(),
        severity: 'ERROR',
        service: 'checkout-service',
        host: 'pod-1',
        traceId: 'tr-err-slow',
        message: 'Database connection timeout',
        source: 'otlp',
        attributes: {},
      },
      {
        id: 'log-outside',
        timestamp: new Date(toMs + 120_000).toISOString(),
        severity: 'ERROR',
        service: 'checkout-service',
        host: 'pod-1',
        message: 'Outside window error',
        source: 'otlp',
        attributes: {},
      },
    ];

    store.changeEvents = [
      {
        id: 'chg-pre-spike',
        ts: fromMs - 90_000, // 90s BEFORE spike -> MUST be caught by [fromMs - 120s, toMs + 60s]
        type: 'deployment',
        namespace: 'prod',
        name: 'checkout-service',
        summary: 'Rolled out checkout-service v2.4.1',
        details: { image: 'checkout:2.4.1' },
      },
      {
        id: 'chg-too-old',
        ts: fromMs - 300_000,
        type: 'deployment',
        namespace: 'prod',
        name: 'checkout-service',
        summary: 'Old deploy',
        details: {},
      },
    ];

    store.incidents = [
      {
        id: 'inc-overlap',
        ruleId: 'rule-high-error-rate',
        name: 'High Service Error Rate',
        service: 'checkout-service',
        severity: 'critical',
        status: 'firing',
        message: 'Error rate exceeded 3%',
        value: 12.5,
        threshold: 3,
        firedAt: new Date(fromMs + 5_000).toISOString(),
        labels: { service: 'checkout-service' },
      },
      {
        id: 'inc-past-resolved',
        ruleId: 'rule-high-p95-latency',
        name: 'Old Latency Alert',
        service: 'checkout-service',
        severity: 'warning',
        status: 'resolved',
        message: 'Resolved long ago',
        value: 400,
        threshold: 350,
        firedAt: new Date(fromMs - 400_000).toISOString(),
        resolvedAt: new Date(fromMs - 200_000).toISOString(),
        labels: { service: 'checkout-service' },
      },
    ];

    const res = await fetch(
      `${baseUrl}/api/correlate?from=${encodeURIComponent(new Date(fromMs).toISOString())}&to=${toMs}&service=checkout-service`
    );
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.window.fromMs, fromMs);
    assert.equal(body.window.toMs, toMs);
    assert.equal(body.window.durationSec, 60);
    assert.equal(body.service, 'checkout-service');

    // Traces: error-first then slowest durationMs desc
    assert.equal(body.traces.length, 3);
    assert.equal(body.traces[0].traceId, 'tr-err-slow');
    assert.equal(body.traces[0].status, 'error');
    assert.equal(body.traces[1].traceId, 'tr-err-fast');
    assert.equal(body.traces[2].traceId, 'tr-ok-slow');
    assert.equal(body.traces[2].status, 'ok');

    // Logs: ERROR -> WARN -> INFO
    assert.equal(body.logs.length, 3);
    assert.equal(body.logs[0].level, 'ERROR');
    assert.equal(body.logs[0].traceId, 'tr-err-slow');
    assert.equal(body.logs[1].level, 'WARN');
    assert.equal(body.logs[2].level, 'INFO');

    // Pre-spike deployment caught
    assert.equal(body.changes.length, 1);
    assert.equal(body.changes[0].id, 'chg-pre-spike');

    // Overlapping alert caught, past resolved excluded
    assert.equal(body.alerts.length, 1);
    assert.equal(body.alerts[0].id, 'inc-overlap');

    // Summary stats
    assert.equal(body.summary.requestCount, 3);
    assert.equal(body.summary.errorCount, 2);
    assert.equal(body.summary.errorRatePct, 66.67);
    assert.equal(body.summary.maxMs, 950.2);
  });

  it('falls back to metricSeries samples when no traces exist in the window', async () => {
    delete process.env.PULSEGRID_AUTH_REQUIRED;

    const fromMs = Date.now() - 120_000;
    const toMs = fromMs + 30_000;
    store.traces = [];
    store.metricSeries = [
      {
        ts: fromMs + 5_000,
        time: '10:00:05',
        rps: 100,
        p50: 25,
        p95: 180,
        p99: 310,
        errorRate: 2.0,
        cpuAvg: 30,
        memAvg: 50,
      },
      {
        ts: fromMs + 15_000,
        time: '10:00:15',
        rps: 120,
        p50: 30,
        p95: 240,
        p99: 420,
        errorRate: 4.0,
        cpuAvg: 35,
        memAvg: 52,
      },
    ];

    const res = await fetch(`${baseUrl}/api/correlate?from=${fromMs}&to=${toMs}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.traces.length, 0);
    assert.ok(body.summary.requestCount > 0, 'fallback should compute requestCount');
    assert.equal(body.summary.errorRatePct, 3);
    assert.equal(body.summary.p95Ms, 240);
    assert.equal(body.summary.maxMs, 420);
  });
});

describe('Public Sanitized Showcase (GET /api/public/showcase)', () => {
  it('returns only safe telemetry fields even when PULSEGRID_AUTH_REQUIRED=true', async () => {
    process.env.PULSEGRID_AUTH_REQUIRED = 'true';
    store.serviceStats = [
      { name: 'api-gateway', rps: 120, errorRate: 0.4, p50Ms: 18, p95Ms: 85, p99Ms: 140, status: 'healthy', spansCount: 50 },
      { name: 'checkout-service', rps: 60, errorRate: 1.2, p50Ms: 32, p95Ms: 155, p99Ms: 260, status: 'healthy', spansCount: 40 },
    ];
    store.metricSeries = Array.from({ length: 30 }, (_, idx) => ({
      ts: Date.now() - (30 - idx) * 5_000,
      time: `10:00:${String(idx).padStart(2, '0')}`,
      rps: 100 + idx,
      p50: 20,
      p95: 90 + idx,
      p99: 160 + idx,
      errorRate: 0.5,
      cpuAvg: 25,
      memAvg: 48,
    }));
    // A failing external uptime probe must NOT influence the public availability figure
    const previousMonitors = store.uptimeMonitors;
    store.uptimeMonitors = [
      { id: 'mon-ext', name: 'example.com', url: 'https://example.com', uptime24h: 50, status: 'down' },
    ];

    const res = await fetch(`${baseUrl}/api/public/showcase`);
    store.uptimeMonitors = previousMonitors;
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.status, 'operational');
    assert.equal(body.servicesCount, 2);
    assert.equal(typeof body.activePods, 'number');
    assert.equal(body.avgP95Ms, 120);
    assert.equal(body.errorRatePct, 0.8);
    // 100 - rps-weighted error rate: (0.4*120 + 1.2*60) / 180 = 0.6667 -> 99.33
    assert.equal(body.availabilityPct, 99.33);
    assert.equal(typeof body.openIncidents, 'number');
    assert.equal(body.series.length, 24, 'should return at most 24 recent points');

    // Ensure no sensitive data leaks
    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes('admin@pulsegrid.io'));
    assert.ok(!serialized.includes('passwordHash'));
    assert.ok(!serialized.includes('host'));
    assert.equal(Object.keys(body.series[0]).sort().join(','), 'errorRate,p50,p95,p99,rps,ts');
  });
});

describe('1-Click Demo Viewer Auth (POST /api/auth/demo) & Strict Auth Gate', () => {
  it('enforces 401 AUTH_REQUIRED on protected APIs while allowing public routes when PULSEGRID_AUTH_REQUIRED=true', async () => {
    process.env.PULSEGRID_AUTH_REQUIRED = 'true';

    // Public routes allowed without credentials
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/metrics`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/public/showcase`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/me`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/v1/traces`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status,
      200
    );

    // Protected routes MUST return 401 with { error: 'Authentication required', code: 'AUTH_REQUIRED' }
    for (const urlPath of ['/api/overview', '/api/uptime', '/api/correlate?from=1000&to=2000']) {
      const res = await fetch(`${baseUrl}${urlPath}`);
      assert.equal(res.status, 401, `expected 401 for ${urlPath}`);
      const body = await res.json();
      assert.equal(body.error, 'Authentication required');
      assert.equal(body.code, 'AUTH_REQUIRED');
    }
  });

  it('issues read-only Demo Viewer session cookie via POST /api/auth/demo and blocks mutating APIs with 403', async () => {
    process.env.PULSEGRID_AUTH_REQUIRED = 'true';

    // Built-in viewer@pulsegrid.io also supports native login with pulsegrid-viewer
    const nativeViewerRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'viewer@pulsegrid.io', password: 'pulsegrid-viewer' }),
    });
    assert.equal(nativeViewerRes.status, 200);

    // 1-click Demo Viewer login (no credentials required)
    const demoRes = await fetch(`${baseUrl}/api/auth/demo`, { method: 'POST' });
    assert.equal(demoRes.status, 200);
    const setCookie = demoRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('pg_session='), 'should set pg_session cookie');
    assert.ok(setCookie.includes('HttpOnly'), 'cookie must be HttpOnly');

    const demoBody = await demoRes.json();
    assert.equal(demoBody.demo, true);
    assert.equal(demoBody.user.email, 'viewer@pulsegrid.io');
    assert.equal(demoBody.user.name, 'Demo Viewer');
    assert.equal(demoBody.user.roleId, 'viewer');
    assert.equal(demoBody.user.passwordHash, undefined);
    assert.ok(Array.isArray(demoBody.permissions));
    assert.ok(demoBody.permissions.includes('telemetry:read'));
    assert.ok(!demoBody.permissions.includes('alerts:write'));

    const viewerCookie = setCookie.split(';')[0];

    // Demo Viewer can read console APIs + POST /api/ai/chat + POST /api/dashboards/query
    assert.equal(
      (await fetch(`${baseUrl}/api/overview`, { headers: { Cookie: viewerCookie } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/uptime`, { headers: { Cookie: viewerCookie } })).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/correlate?from=1000&to=2000`, {
          headers: { Cookie: viewerCookie },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'status?' }] }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/dashboards/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
          body: JSON.stringify({ metric: 'service_p95_ms' }),
        })
      ).status,
      200
    );

    // Demo Viewer is BLOCKED (403) on mutating routes across protected domains
    const blockedMutations = [
      { method: 'POST', path: '/api/uptime' },
      { method: 'POST', path: '/api/slos' },
      { method: 'POST', path: '/api/alerts/rules' },
      { method: 'PUT', path: '/api/notifications/channels/ch-1' },
      { method: 'POST', path: '/api/dashboards' },
      { method: 'DELETE', path: '/api/dashboards/dash-1' },
      { method: 'POST', path: '/api/iam/users' },
      { method: 'POST', path: '/api/modules/metrics/toggle' },
      { method: 'PUT', path: '/api/ai/settings' },
      { method: 'POST', path: '/api/ai/proposals/prop-1/approve' },
    ];

    for (const reqSpec of blockedMutations) {
      const res = await fetch(`${baseUrl}${reqSpec.path}`, {
        method: reqSpec.method,
        headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 403, `expected 403 for Demo Viewer ${reqSpec.method} ${reqSpec.path}`);
      const body = await res.json();
      assert.equal(
        body.error,
        'Read-only Demo Viewer cannot modify resources. Sign in as Admin or SRE.'
      );
    }

    // Admin user CAN perform mutations when PULSEGRID_AUTH_REQUIRED=true
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    }).then((r) => r.json());

    const adminCreate = await fetch(`${baseUrl}/api/uptime`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLogin.token}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(adminCreate.status, 201);

    // Scoped pgk_ API key is also accepted when PULSEGRID_AUTH_REQUIRED=true
    const { key: apiKey } = iam.createApiKey(
      { name: 'SRE Automation Key', roleId: 'sre' },
      { actorEmail: 'admin@pulsegrid.io' }
    );
    const keyRes = await fetch(`${baseUrl}/api/overview`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(keyRes.status, 200);
  });
});
