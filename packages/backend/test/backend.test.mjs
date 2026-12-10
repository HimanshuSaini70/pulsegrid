import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-test-'));
process.env.DATA_DIR = tmpDataDir;

const ssrfGuard = await import('../dist/collector/ssrfGuard.js');
const authMod = await import('../dist/middleware/auth.js');
const otlpIngest = await import('../dist/collector/otlpIngest.js');
const { store, MAX_INCIDENTS } = await import('../dist/store.js');
const sloRecorder = await import('../dist/engine/sloRecorder.js');
const { evaluateSlos } = await import('../dist/engine/sloEngine.js');

after(() => {
  sloRecorder.stopSloRecorder();
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('SSRF Guard (B-2)', () => {
  it('rejects non-HTTP schemes and embedded credentials', async () => {
    await assert.rejects(() => ssrfGuard.validateMonitorUrl('file:///etc/passwd'), ssrfGuard.SsrfError);
    await assert.rejects(() => ssrfGuard.validateMonitorUrl('ftp://example.com'), ssrfGuard.SsrfError);
    await assert.rejects(
      () => ssrfGuard.validateMonitorUrl('http://user:pass@example.com'),
      ssrfGuard.SsrfError
    );
  });

  it('always blocks cloud metadata and link-local IPs by default', async () => {
    const blocked = [
      'http://169.254.169.254/latest/meta-data/',
      'http://[fe80::1]/',
      'http://[fd00:ec2::254]/latest/meta-data/',
      'http://[::ffff:169.254.169.254]/',
      'http://[::ffff:a9fe:a9fe]/',
    ];
    for (const url of blocked) {
      await assert.rejects(() => ssrfGuard.validateMonitorUrl(url), ssrfGuard.SsrfError);
    }

    // DNS resolution returning metadata IP is also blocked
    const fakeLookup = async () => [{ address: '169.254.169.254', family: 4 }];
    await assert.rejects(
      () => ssrfGuard.validateMonitorUrl('https://rebind.example.com', fakeLookup),
      ssrfGuard.SsrfError
    );
  });

  it('allows private/loopback in local mode and blocks them when UPTIME_ALLOW_PRIVATE=false', async () => {
    delete process.env.UPTIME_ALLOW_PRIVATE;
    const localRes = await ssrfGuard.validateMonitorUrl('http://127.0.0.1:4101/api/health');
    assert.equal(localRes.resolvedAddress, '127.0.0.1');

    const kindRes = await ssrfGuard.validateMonitorUrl('http://172.18.0.2:30480');
    assert.equal(kindRes.resolvedAddress, '172.18.0.2');

    process.env.UPTIME_ALLOW_PRIVATE = 'false';
    try {
      await assert.rejects(
        () => ssrfGuard.validateMonitorUrl('http://127.0.0.1:4101/api/health'),
        ssrfGuard.SsrfError
      );
      await assert.rejects(
        () => ssrfGuard.validateMonitorUrl('http://10.0.0.1/'),
        ssrfGuard.SsrfError
      );
      await assert.rejects(
        () => ssrfGuard.validateMonitorUrl('http://[::1]:4101/'),
        ssrfGuard.SsrfError
      );

      const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
      const ok = await ssrfGuard.validateMonitorUrl('https://example.com', publicLookup);
      assert.equal(ok.resolvedAddress, '93.184.216.34');
    } finally {
      delete process.env.UPTIME_ALLOW_PRIVATE;
    }
  });
});

describe('Auth Middleware (B-1)', () => {
  function makeRes() {
    return {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
  }

  after(() => {
    delete process.env.PULSEGRID_API_TOKEN;
  });

  it('rejects unauthenticated requests and accepts matching Bearer token', () => {
    process.env.PULSEGRID_API_TOKEN = 'super-secret-token-123';

    let nextCalled = false;
    const res1 = makeRes();
    authMod.authMiddleware(
      { method: 'POST', path: '/chaos', headers: {}, query: {} },
      res1,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, false);
    assert.equal(res1.statusCode, 401);

    const res2 = makeRes();
    authMod.authMiddleware(
      {
        method: 'POST',
        path: '/chaos',
        headers: { authorization: 'Bearer wrong-token' },
        query: {},
      },
      res2,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, false);
    assert.equal(res2.statusCode, 401);

    const res3 = makeRes();
    authMod.authMiddleware(
      {
        method: 'POST',
        path: '/chaos',
        headers: { authorization: 'Bearer super-secret-token-123' },
        query: {},
      },
      res3,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true);
    assert.equal(res3.statusCode, 200);
  });
});

describe('OTLP Validation & Memory Bounds (B-3, B-4)', () => {
  it('clamps out-of-range nanoToMs and prevents prototype pollution in attrsToRecord', () => {
    const msHuge = otlpIngest.nanoToMs(1e30);
    assert.ok(Number.isFinite(msHuge));
    assert.doesNotThrow(() => new Date(msHuge).toISOString());

    const msNeg = otlpIngest.nanoToMs('-99999999999999999999');
    assert.ok(Number.isFinite(msNeg));
    assert.doesNotThrow(() => new Date(msNeg).toISOString());

    const attrs = otlpIngest.attrsToRecord([
      { key: '__proto__', value: { stringValue: 'polluted' } },
      { key: 'constructor', value: { stringValue: 'polluted' } },
      { key: 'prototype', value: { stringValue: 'polluted' } },
      { key: 'service.name', value: { stringValue: 'checkout' } },
    ]);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(attrs, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(attrs, 'constructor'), false);
    assert.equal(attrs['service.name'], 'checkout');

    const manyAttrs = Array.from({ length: 120 }, (_, i) => ({
      key: `k${i}`,
      value: { stringValue: `v${i}` },
    }));
    const capped = otlpIngest.attrsToRecord(manyAttrs);
    assert.equal(Object.keys(capped).length, otlpIngest.MAX_ATTRS_PER_RECORD);
  });

  it('caps log message length and handles extreme timeUnixNano in ingestOtlpLogs', () => {
    const hugeMsg = 'x'.repeat(20000);
    const beforeCount = store.logs.length;
    const out = otlpIngest.ingestOtlpLogs({
      resourceLogs: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'test-svc' } }] },
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano: 1e30,
                  severityText: 'ERROR',
                  body: { stringValue: hugeMsg },
                },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(out.ingested, 1);
    assert.ok(store.logs.length >= Math.min(1000, beforeCount + 1));
    assert.equal(store.logs[0].message.length, otlpIngest.MAX_LOG_MESSAGE_CHARS);
  });

  it('caps spans per trace at MAX_SPANS_PER_TRACE without stack overflow', () => {
    const spans = Array.from({ length: 750 }, (_, i) => ({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: i.toString(16).padStart(16, '0'),
      name: `op-${i}`,
      kind: 2,
      startTimeUnixNano: String((1700000000000 + i) * 1_000_000),
      endTimeUnixNano: String((1700000000000 + i + 5) * 1_000_000),
    }));
    const out = otlpIngest.ingestOtlpTraces({
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'bulk-svc' } }] },
          scopeSpans: [{ spans }],
        },
      ],
    });
    assert.equal(out.ingested, 750);
    const trace = store.traces.find((t) => t.traceId === '0123456789abcdef0123456789abcdef');
    assert.ok(trace);
    assert.equal(trace.spans.length, otlpIngest.MAX_SPANS_PER_TRACE);
  });
});

describe('Store Bounds & Chaos Validation (B-3, B-4)', () => {
  it('prevents NaN chaos expiry and clamps durationSec', () => {
    const chNaN = store.setChaos('latency_spike', Number.NaN);
    assert.ok(chNaN);
    assert.ok(Number.isFinite(chNaN.expiresAt));

    const now = Date.now();
    const chHuge = store.setChaos('error_burst', 999999);
    assert.ok(chHuge);
    assert.ok(chHuge.expiresAt - now <= 3600 * 1000 + 500);
    store.setChaos('clear');
  });

  it('caps store.incidents at MAX_INCIDENTS and evicts resolved before firing', () => {
    store.incidents = [];
    for (let i = 0; i < MAX_INCIDENTS + 25; i += 1) {
      store.addIncident({
        id: `inc-test-${i}`,
        ruleId: 'rule-test',
        name: 'Test Incident',
        service: 'svc',
        severity: 'warning',
        status: i % 2 === 0 ? 'resolved' : 'firing',
        message: 'test',
        value: 1,
        threshold: 1,
        firedAt: new Date().toISOString(),
        labels: {},
      });
    }
    assert.equal(store.incidents.length, MAX_INCIDENTS);
    const firingCount = store.incidents.filter((i) => i.status === 'firing').length;
    assert.ok(firingCount > 100);
    store.incidents = [];
  });
});

describe('SLO Recorder & Burn Rate Engine (I-7)', () => {
  before(() => {
    sloRecorder.initSloRecorder();
  });

  it('snaps latency thresholds and evaluates multi-window burn rates', () => {
    const snapped = sloRecorder.snapLatencyThreshold(260);
    assert.equal(snapped.effectiveThresholdMs, 250);

    const now = Date.now();
    const svc = 'slo-unit-test-svc';
    for (let i = 0; i < 100; i += 1) {
      sloRecorder.recordRequest(svc, 40, i < 15, now - 60_000);
    }

    const summary = sloRecorder.getSloServicesSummary(now).find((s) => s.name === svc);
    assert.ok(summary);
    assert.equal(summary.eventsLast1h, 100);
    assert.equal(summary.errorRateLast1h, 15);

    store.sloConfigs.push({
      id: 'slo-unit-test',
      name: 'Unit Test Avail',
      service: svc,
      type: 'availability',
      targetPercent: 99.9,
      windowDays: 30,
    });
    const statuses = evaluateSlos(now);
    const st = statuses.find((s) => s.id === 'slo-unit-test');
    assert.ok(st);
    assert.equal(st.compliant, false);
    assert.equal(st.alertState, 'page');
  });
});
