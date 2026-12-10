import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-uptime-test-'));
process.env.DATA_DIR = tmpDataDir;

const { store } = await import('../dist/store.js');
const {
  parseExpectedStatus,
  isStatusMatch,
  evaluateKeyword,
  probeMonitor,
  triggerUptimeCheck,
  runAllUptimeProbes,
  stopUptimeRunner,
  MAX_RESPONSE_BODY_BYTES,
} = await import('../dist/collector/uptimeRunner.js');
const { registerUptimeRoutes, HEADER_MASK_SENTINEL } = await import('../dist/routes/uptimeRoutes.js');
const notif = await import('../dist/engine/notifications/index.js');
const sloRecorder = await import('../dist/engine/sloRecorder.js');

function startLocalServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

function createAppServer() {
  const app = express();
  app.use(express.json());
  registerUptimeRoutes(app);
  notif.registerNotificationRoutes(app);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

after(() => {
  stopUptimeRunner();
  notif.stopNotificationDispatcher();
  sloRecorder.stopSloRecorder();
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('parseExpectedStatus & isStatusMatch', () => {
  it('parses single codes, ranges, and comma-separated lists', () => {
    assert.deepEqual(parseExpectedStatus('200'), [{ min: 200, max: 200 }]);
    assert.deepEqual(parseExpectedStatus('200-299'), [{ min: 200, max: 299 }]);
    assert.deepEqual(parseExpectedStatus('200,201,301'), [
      { min: 200, max: 200 },
      { min: 201, max: 201 },
      { min: 301, max: 301 },
    ]);
    assert.deepEqual(parseExpectedStatus('200-204, 301, 404'), [
      { min: 200, max: 204 },
      { min: 301, max: 301 },
      { min: 404, max: 404 },
    ]);

    assert.equal(isStatusMatch(200, '200'), true);
    assert.equal(isStatusMatch(201, '200'), false);
    assert.equal(isStatusMatch(204, '200-299'), true);
    assert.equal(isStatusMatch(301, '200,201,301'), true);
    assert.equal(isStatusMatch(302, '200,201,301'), false);
  });

  it('rejects invalid status specifications and ranges', () => {
    const invalidSpecs = [
      '',
      '   ',
      'abc',
      '300-200',
      '99',
      '600',
      '200-600',
      '99-200',
      '200,,201',
      '200,',
      '200-300-400',
      '20-30',
    ];
    for (const spec of invalidSpecs) {
      assert.throws(() => parseExpectedStatus(spec), Error, `Expected error for "${spec}"`);
    }
  });
});

describe('evaluateKeyword & HTTP probe runner', () => {
  it('evaluates contains and not_contains keyword modes accurately', () => {
    assert.equal(evaluateKeyword('{"status":"ok"}', '"ok"', 'contains'), true);
    assert.equal(evaluateKeyword('{"status":"fail"}', '"ok"', 'contains'), false);
    assert.equal(evaluateKeyword('{"status":"ok"}', 'error', 'not_contains'), true);
    assert.equal(evaluateKeyword('{"status":"error"}', 'error', 'not_contains'), false);
  });

  it('checks keyword matching and enforces 1MB response body read cap', async () => {
    const padding = 'A'.repeat(MAX_RESPONSE_BODY_BYTES + 128 * 1024);
    const srv = await startLocalServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('service healthy: ready');
        return;
      }
      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`WITHIN_1MB_MARKER:${padding}:BEYOND_1MB_MARKER`);
        return;
      }
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: `${srv.baseUrl}/ok` });
        res.end('redirecting');
        return;
      }
      if (req.url === '/post-echo' && req.method === 'POST') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              receivedAuth: req.headers.authorization || null,
              body: bodyStr,
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    try {
      const baseMon = {
        id: 'mon-kw-1',
        name: 'Keyword Monitor',
        url: `${srv.baseUrl}/ok`,
        method: 'GET',
        intervalSec: 15,
        status: 'up',
        uptime24h: 100,
        avgLatencyMs: 0,
        lastStatusCode: 0,
        sslDaysRemaining: null,
        lastCheckedAt: new Date().toISOString(),
        checks: [],
      };

      // contains match -> up
      const mContainsHit = { ...baseMon, checks: [], keyword: 'healthy', keywordMode: 'contains' };
      await probeMonitor(mContainsHit);
      assert.equal(mContainsHit.status, 'up');

      const mContainsMiss = { ...baseMon, checks: [], keyword: 'missing-token', keywordMode: 'contains' };
      await probeMonitor(mContainsMiss);
      assert.equal(mContainsMiss.status, 'down');
      assert.match(mContainsMiss.checks[0].error, /not found/);

      const mNotContainsHit = { ...baseMon, checks: [], keyword: 'healthy', keywordMode: 'not_contains' };
      await probeMonitor(mNotContainsHit);
      assert.equal(mNotContainsHit.status, 'down');
      assert.match(mNotContainsHit.checks[0].error, /found in response/);

      const mNotContainsOk = { ...baseMon, checks: [], keyword: 'fatal-error', keywordMode: 'not_contains' };
      await probeMonitor(mNotContainsOk);
      assert.equal(mNotContainsOk.status, 'up');

      // 1MB cap: marker before 1MB is seen, marker after 1MB is NOT seen
      const mLargeWithin = {
        ...baseMon,
        checks: [],
        url: `${srv.baseUrl}/large`,
        keyword: 'WITHIN_1MB_MARKER',
        keywordMode: 'contains',
      };
      await probeMonitor(mLargeWithin);
      assert.equal(mLargeWithin.status, 'up');

      const mLargeBeyond = {
        ...baseMon,
        checks: [],
        url: `${srv.baseUrl}/large`,
        keyword: 'BEYOND_1MB_MARKER',
        keywordMode: 'contains',
      };
      await probeMonitor(mLargeBeyond);
      assert.equal(mLargeBeyond.status, 'down');

      // followRedirects: false returns 302 directly without following
      const mNoRedirect = {
        ...baseMon,
        checks: [],
        url: `${srv.baseUrl}/redirect`,
        followRedirects: false,
        expectedStatus: '302',
      };
      await probeMonitor(mNoRedirect);
      assert.equal(mNoRedirect.status, 'up');
      assert.equal(mNoRedirect.lastStatusCode, 302);

      // POST with custom headers, body, and expectedStatus: '201'
      const mPost = {
        ...baseMon,
        checks: [],
        url: `${srv.baseUrl}/post-echo`,
        method: 'POST',
        headers: { Authorization: 'Bearer probe-token-xyz', 'Content-Type': 'application/json' },
        body: '{"ping":true}',
        expectedStatus: '201',
        keyword: 'probe-token-xyz',
        keywordMode: 'contains',
      };
      await probeMonitor(mPost);
      assert.equal(mPost.status, 'up');
      assert.equal(mPost.lastStatusCode, 201);

      const mPostBodyCheck = {
        ...mPost,
        checks: [],
        keyword: '\\"ping\\":true',
      };
      await probeMonitor(mPostBodyCheck);
      assert.equal(mPostBodyCheck.status, 'up');
    } finally {
      await srv.close();
    }
  });

  it('skips paused monitors during periodic ticks while allowing manual triggerUptimeCheck', async () => {
    let hits = 0;
    const srv = await startLocalServer((_req, res) => {
      hits += 1;
      res.writeHead(200);
      res.end('ok');
    });

    const prevMonitors = store.uptimeMonitors;
    try {
      const paused = {
        id: 'mon-paused',
        name: 'Paused Monitor',
        url: `${srv.baseUrl}/`,
        method: 'GET',
        intervalSec: 15,
        enabled: false,
        status: 'up',
        uptime24h: 100,
        avgLatencyMs: 0,
        lastStatusCode: 0,
        sslDaysRemaining: null,
        lastCheckedAt: new Date().toISOString(),
        checks: [],
      };
      const active = {
        ...paused,
        id: 'mon-active',
        name: 'Active Monitor',
        enabled: true,
        checks: [],
      };
      store.uptimeMonitors = [paused, active];

      await runAllUptimeProbes();
      assert.equal(hits, 1);
      assert.equal(paused.checks.length, 0);
      assert.equal(active.checks.length, 1);

      await triggerUptimeCheck(paused);
      assert.equal(hits, 2);
      assert.equal(paused.checks.length, 1);
    } finally {
      store.uptimeMonitors = prevMonitors;
      await srv.close();
    }
  });
});

describe('Uptime HTTP Routes: masking, secret preservation on PUT, SSRF guard, toggle & silences PUT', () => {
  beforeEach(() => {
    store.uptimeMonitors = [];
    notif.notificationStore.silences = [];
  });

  it('masks sensitive headers on GET, preserves raw secrets on masked PUT, blocks SSRF on PUT, and toggles', async () => {
    let seenHeaders = null;
    const probeSrv = await startLocalServer((req, res) => {
      seenHeaders = { ...req.headers };
      res.writeHead(200);
      res.end('healthy-ok');
    });
    const apiSrv = await createAppServer();

    try {
      // Create monitor with sensitive and non-sensitive headers
      const createRes = await fetch(`${apiSrv.baseUrl}/api/uptime`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Auth Service',
          url: `${probeSrv.baseUrl}/health`,
          method: 'GET',
          expectedStatus: '200',
          keyword: 'healthy-ok',
          headers: {
            Authorization: 'Bearer super-secret-999',
            'X-Api-Key': 'key-secret-123',
            Accept: 'application/json',
          },
          tags: ['prod', 'core'],
          description: 'Primary health endpoint',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdJson = await createRes.json();
      const monId = createdJson.monitor.id;

      // Sensitive headers are masked in response
      assert.equal(createdJson.monitor.headers.Authorization, HEADER_MASK_SENTINEL);
      assert.equal(createdJson.monitor.headers['X-Api-Key'], HEADER_MASK_SENTINEL);
      assert.equal(createdJson.monitor.headers.Accept, 'application/json');

      // GET /api/uptime masks headers
      const listRes = await fetch(`${apiSrv.baseUrl}/api/uptime`);
      assert.equal(listRes.status, 200);
      const listJson = await listRes.json();
      assert.equal(listJson.monitors.length, 1);
      assert.equal(listJson.monitors[0].headers.Authorization, HEADER_MASK_SENTINEL);
      assert.equal(listJson.monitors[0].headers['X-Api-Key'], HEADER_MASK_SENTINEL);
      assert.equal(listJson.monitors[0].headers.Accept, 'application/json');

      // GET /api/uptime/:id masks headers
      const singleRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}`);
      assert.equal(singleRes.status, 200);
      const singleJson = await singleRes.json();
      assert.equal(singleJson.monitor.headers.Authorization, HEADER_MASK_SENTINEL);

      // PUT /api/uptime/:id sending **** sentinel back preserves raw secret in store
      const putRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Auth Service Updated',
          headers: {
            Authorization: HEADER_MASK_SENTINEL,
            'X-Api-Key': 'updated-key-456',
            Accept: 'application/json',
          },
        }),
      });
      assert.equal(putRes.status, 200);
      const putJson = await putRes.json();
      assert.equal(putJson.monitor.name, 'Auth Service Updated');
      assert.equal(putJson.monitor.headers.Authorization, HEADER_MASK_SENTINEL);
      assert.equal(putJson.monitor.headers['X-Api-Key'], HEADER_MASK_SENTINEL);

      // Trigger manual check and confirm preserved Authorization and updated X-Api-Key are sent
      const checkRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}/check`, {
        method: 'POST',
      });
      assert.equal(checkRes.status, 200);
      assert.equal(seenHeaders.authorization, 'Bearer super-secret-999');
      assert.equal(seenHeaders['x-api-key'], 'updated-key-456');

      // SSRF blocking on PUT when updating URL to cloud metadata
      const ssrfRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'http://169.254.169.254/latest/meta-data/',
        }),
      });
      assert.equal(ssrfRes.status, 400);
      const ssrfJson = await ssrfRes.json();
      assert.match(ssrfJson.error, /metadata|link-local/i);

      // Toggle off explicitly, then toggle back on with omitted body
      const toggleOffRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      assert.equal(toggleOffRes.status, 200);
      assert.equal((await toggleOffRes.json()).monitor.enabled, false);

      const toggleOnRes = await fetch(`${apiSrv.baseUrl}/api/uptime/${monId}/toggle`, {
        method: 'POST',
      });
      assert.equal(toggleOnRes.status, 200);
      assert.equal((await toggleOnRes.json()).monitor.enabled, true);
    } finally {
      await apiSrv.close();
      await probeSrv.close();
    }
  });

  it('handles PUT /api/silences/:id for 404, validation errors, and valid extension', async () => {
    const apiSrv = await createAppServer();

    try {
      // 404 for unknown silence
      const missingRes = await fetch(`${apiSrv.baseUrl}/api/silences/sil-missing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Does not exist' }),
      });
      assert.equal(missingRes.status, 404);

      // Create a silence
      const startIso = new Date(Date.now() - 60_000).toISOString();
      const endIso = new Date(Date.now() + 10 * 60_000).toISOString();
      const createRes = await fetch(`${apiSrv.baseUrl}/api/silences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Deploy Window',
          reason: 'Rolling upgrade',
          match: { service: 'api-gateway', severity: 'warning' },
          startsAt: startIso,
          endsAt: endIso,
        }),
      });
      assert.equal(createRes.status, 201);
      const { silence } = await createRes.json();

      // 400 when endsAt <= startsAt
      const badTimeRes = await fetch(`${apiSrv.baseUrl}/api/silences/${silence.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startsAt: endIso,
          endsAt: startIso,
        }),
      });
      assert.equal(badTimeRes.status, 400);

      // Valid extend & update
      const extendedEndIso = new Date(Date.now() + 60 * 60_000).toISOString();
      const updateRes = await fetch(`${apiSrv.baseUrl}/api/silences/${silence.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Extended Deploy Window',
          reason: 'Extended rollout',
          match: { service: 'api-gateway', severity: 'critical' },
          endsAt: extendedEndIso,
        }),
      });
      assert.equal(updateRes.status, 200);
      const updatedJson = await updateRes.json();
      assert.equal(updatedJson.silence.id, silence.id);
      assert.equal(updatedJson.silence.name, 'Extended Deploy Window');
      assert.equal(updatedJson.silence.reason, 'Extended rollout');
      assert.equal(updatedJson.silence.match.severity, 'critical');
      assert.equal(updatedJson.silence.endsAt, extendedEndIso);
    } finally {
      await apiSrv.close();
    }
  });
});
