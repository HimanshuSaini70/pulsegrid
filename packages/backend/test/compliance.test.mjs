import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-compliance-test-'));
process.env.DATA_DIR = tmpDataDir;
delete process.env.PULSEGRID_API_TOKEN;
delete process.env.PULSEGRID_AUTH_REQUIRED;

const compliance = await import('../dist/engine/compliance/index.js');
const iam = await import('../dist/engine/iam/index.js');
const authMod = await import('../dist/middleware/auth.js');
const { store } = await import('../dist/store.js');
const { registerComplianceRoutes } = await import('../dist/routes/complianceRoutes.js');

let server;
let baseUrl;

async function startTestApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', authMod.authMiddleware);
  registerComplianceRoutes(app);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

function makeLog(id, ageDays, message = 'test log') {
  return {
    id,
    timestamp: new Date(Date.now() - ageDays * 86_400_000).toISOString(),
    severity: 'INFO',
    service: 'api-gateway',
    host: 'node-1',
    message,
    source: 'system',
    attributes: {},
  };
}

function makeTrace(traceId, ageDays) {
  return {
    traceId,
    rootService: 'api-gateway',
    rootOperation: 'GET /health',
    startTimeMs: Date.now() - ageDays * 86_400_000,
    durationMs: 12,
    spanCount: 1,
    hasError: false,
    source: 'simulator',
    services: ['api-gateway'],
    spans: [],
  };
}

function makeMetricPoint(ageDays) {
  const ts = Date.now() - ageDays * 86_400_000;
  return {
    ts,
    time: new Date(ts).toISOString(),
    rps: 100,
    p50: 10,
    p95: 20,
    p99: 30,
    errorRate: 0,
    cpuAvg: 25,
    memAvg: 40,
  };
}

describe('Compliance & Retention Engine', () => {
  before(async () => {
    compliance.__resetComplianceCacheForTests();
    store.logs = [];
    store.traces = [];
    store.metricSeries = [];
    await startTestApp();
  });

  after(async () => {
    compliance.stopRetentionScheduler();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it('persists updated policy atomically with 0600 permissions', () => {
    const updated = compliance.updateRetentionPolicy(
      {
        logsRetentionDays: 30,
        tracesRetentionDays: 14,
        metricsRetentionDays: 60,
        auditRetentionDays: 400,
        activeFrameworkTargets: ['soc2', 'gdpr', 'pci-dss'],
        piiRedaction: { redactIpAddresses: true },
      },
      'admin@pulsegrid.io'
    );

    assert.equal(updated.logsRetentionDays, 30);
    assert.equal(updated.tracesRetentionDays, 14);
    assert.equal(updated.metricsRetentionDays, 60);
    assert.equal(updated.auditRetentionDays, 400);
    assert.equal(updated.piiRedaction.redactIpAddresses, true);
    assert.equal(updated.piiRedaction.redactEmails, true);
    assert.deepEqual(updated.activeFrameworkTargets, ['soc2', 'gdpr', 'pci-dss']);

    const filePath = compliance.getRetentionFilePath();
    assert.ok(fs.existsSync(filePath));
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    // Reload from disk to verify persistence
    compliance.__resetComplianceCacheForTests();
    const reloaded = compliance.getRetentionPolicy();
    assert.equal(reloaded.logsRetentionDays, 30);
    assert.equal(reloaded.auditRetentionDays, 400);
  });

  it('rejects out-of-range retention values and invalid framework targets', () => {
    assert.throws(
      () => compliance.updateRetentionPolicy({ logsRetentionDays: 0 }),
      /between 1 and 3650/
    );
    assert.throws(
      () => compliance.updateRetentionPolicy({ tracesRetentionDays: 3651 }),
      /between 1 and 3650/
    );
    assert.throws(
      () => compliance.updateRetentionPolicy({ auditRetentionDays: 15 }),
      /between 30 and 3650/
    );
    assert.throws(
      () => compliance.updateRetentionPolicy({ legalHold: 'yes' }),
      /boolean/
    );
    assert.throws(
      () => compliance.updateRetentionPolicy({ activeFrameworkTargets: ['invalid-fw'] }),
      /Unsupported compliance framework/
    );
  });

  it('prunes expired telemetry entries while keeping fresh entries', () => {
    compliance.updateRetentionPolicy({
      logsRetentionDays: 10,
      tracesRetentionDays: 7,
      metricsRetentionDays: 30,
      legalHold: false,
    });

    store.logs = [makeLog('old-1', 20), makeLog('old-2', 11), makeLog('fresh-1', 2)];
    store.traces = [makeTrace('tr-old', 12), makeTrace('tr-fresh', 1)];
    store.metricSeries = [makeMetricPoint(45), makeMetricPoint(5)];

    const result = compliance.enforceRetentionNow();
    assert.equal(result.skipped, false);
    assert.equal(result.purgedLogs, 2);
    assert.equal(result.purgedTraces, 1);
    assert.equal(result.purgedMetrics, 1);
    assert.equal(result.purgedAudit, 0);

    assert.equal(store.logs.length, 1);
    assert.equal(store.logs[0].id, 'fresh-1');
    assert.equal(store.traces.length, 1);
    assert.equal(store.traces[0].traceId, 'tr-fresh');
    assert.equal(store.metricSeries.length, 1);

    const stats = compliance.getRetentionStats();
    assert.ok(stats.lastPurgeAt);
    assert.equal(stats.totalPurgedLogs, 2);
    assert.equal(stats.totalPurgedTraces, 1);
    assert.equal(stats.totalPurgedMetrics, 1);
  });

  it('blocks deletion when legalHold is true', () => {
    compliance.updateRetentionPolicy({
      logsRetentionDays: 1,
      tracesRetentionDays: 1,
      metricsRetentionDays: 1,
      legalHold: true,
    });

    store.logs = [makeLog('hold-log', 100)];
    store.traces = [makeTrace('hold-trace', 100)];
    store.metricSeries = [makeMetricPoint(100)];

    const result = compliance.enforceRetentionNow();
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'legal_hold');
    assert.equal(result.purgedLogs, 0);
    assert.equal(store.logs.length, 1);
    assert.equal(store.traces.length, 1);
    assert.equal(store.metricSeries.length, 1);
  });

  it('redacts emails, tokens, API keys, passwords, credit cards, and optional IPs', () => {
    const sample =
      'user=alice@example.com Authorization: Bearer eyJhbGciOi.abc.def ' +
      'key=pgk_live_1234567890 openai=sk-abcdefghijklmnop1234 ' +
      'slack=xoxb-123456789012 aws=AKIAIOSFODNN7EXAMPLE ' +
      'password=supersecret {"password": "my-json-pass"} ' +
      'card=4111-1111-1111-1111 ip=192.168.10.25';

    const defaultRedacted = compliance.redactText(sample);
    assert.ok(!defaultRedacted.includes('alice@example.com'));
    assert.ok(!defaultRedacted.includes('eyJhbGciOi.abc.def'));
    assert.ok(!defaultRedacted.includes('pgk_live_1234567890'));
    assert.ok(!defaultRedacted.includes('sk-abcdefghijklmnop1234'));
    assert.ok(!defaultRedacted.includes('xoxb-123456789012'));
    assert.ok(!defaultRedacted.includes('AKIAIOSFODNN7EXAMPLE'));
    assert.ok(!defaultRedacted.includes('supersecret'));
    assert.ok(!defaultRedacted.includes('my-json-pass'));
    assert.ok(!defaultRedacted.includes('4111-1111-1111-1111'));
    // IP redaction defaults to false
    assert.ok(defaultRedacted.includes('192.168.10.25'));

    const withIpRedacted = compliance.redactText(sample, { redactIpAddresses: true });
    assert.ok(!withIpRedacted.includes('192.168.10.25'));
    assert.ok(withIpRedacted.includes('[REDACTED_IP]'));

    const disabled = compliance.redactText(sample, { enabled: false });
    assert.equal(disabled, sample);

    assert.equal(compliance.redactText(null), '');
  });

  it('evaluates honest live compliance status across all 5 frameworks', () => {
    const status = compliance.evaluateComplianceStatus();
    const frameworkIds = status.frameworks.map((f) => f.id).sort();
    assert.deepEqual(frameworkIds, ['gdpr', 'hipaa', 'iso27001', 'pci-dss', 'soc2']);

    const samlCheck = status.checks.find((c) => c.id === 'saml-xml-sig');
    assert.ok(samlCheck);
    assert.equal(samlCheck.status, 'action_required');

    const storageCheck = status.checks.find((c) => c.id === 'durable-encrypted-storage');
    assert.ok(storageCheck);
    assert.equal(storageCheck.status, 'warning');
  });

  it('serves compliance HTTP routes including evidence export and redact preview', async () => {
    const putRes = await fetch(`${baseUrl}/api/compliance/policy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        logsRetentionDays: 21,
        legalHold: true,
        piiRedaction: { enabled: true, redactEmails: true, redactIpAddresses: false },
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.policy.logsRetentionDays, 21);
    assert.equal(putBody.policy.legalHold, true);

    const getRes = await fetch(`${baseUrl}/api/compliance/policy`);
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.storage.mode, 'single-node');

    const purgeRes = await fetch(`${baseUrl}/api/compliance/purge-now`, { method: 'POST' });
    assert.equal(purgeRes.status, 200);
    const purgeBody = await purgeRes.json();
    assert.equal(purgeBody.skipped, true);
    assert.equal(purgeBody.reason, 'legal_hold');

    const statusRes = await fetch(`${baseUrl}/api/compliance/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.frameworks.length, 5);

    const exportRes = await fetch(`${baseUrl}/api/compliance/export`);
    assert.equal(exportRes.status, 200);
    assert.match(
      exportRes.headers.get('content-disposition') || '',
      /pulsegrid-compliance-evidence\.json/
    );
    const exportText = await exportRes.text();
    const bundle = JSON.parse(exportText);
    assert.equal(bundle.policy.logsRetentionDays, 21);
    assert.equal(bundle.frameworks.length, 5);
    assert.ok(typeof bundle.auditEventCount === 'number');

    const redactRes = await fetch(`${baseUrl}/api/compliance/redact-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'contact ops@pulsegrid.io with token pgk_secret123456' }),
    });
    assert.equal(redactRes.status, 200);
    const redactBody = await redactRes.json();
    assert.ok(!redactBody.redacted.includes('ops@pulsegrid.io'));
    assert.ok(!redactBody.redacted.includes('pgk_secret123456'));
  });

  it('blocks Demo Viewer mutations on /api/compliance while allowing reads', async () => {
    const login = iam.authenticateDemoViewer();
    const headers = {
      Authorization: `Bearer ${login.token}`,
      'Content-Type': 'application/json',
    };

    const readRes = await fetch(`${baseUrl}/api/compliance/status`, { headers });
    assert.equal(readRes.status, 200);

    const readPolicyRes = await fetch(`${baseUrl}/api/compliance/policy`, { headers });
    assert.equal(readPolicyRes.status, 200);

    const mutateRes = await fetch(`${baseUrl}/api/compliance/policy`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ logsRetentionDays: 5 }),
    });
    assert.equal(mutateRes.status, 403);

    const purgeRes = await fetch(`${baseUrl}/api/compliance/purge-now`, {
      method: 'POST',
      headers,
    });
    assert.equal(purgeRes.status, 403);
  });
});
