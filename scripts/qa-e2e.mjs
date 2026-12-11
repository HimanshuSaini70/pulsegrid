#!/usr/bin/env node
/**
 * PulseGrid Full-Stack Functional E2E QA Suite (Zero-Dependency Node 22 ESM)
 *
 * Exercises all 13 functional subsystems against any live PulseGrid deployment
 * (kind cluster or host), cleaning up every synthetic resource it creates so
 * the live environment remains spotless.
 *
 * Usage:
 *   BASE_URL=http://172.18.0.2:30410 MCP_URL=http://172.18.0.2:30412 node scripts/qa-e2e.mjs
 *   BASE_URL=http://localhost:4101   MCP_URL=http://localhost:4102   node scripts/qa-e2e.mjs
 */

import { performance } from 'node:perf_hooks';

const BASE_URL = (process.env.BASE_URL || 'http://172.18.0.2:30410').replace(/\/+$/, '');
const MCP_URL = (process.env.MCP_URL || 'http://172.18.0.2:30412').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = Number(process.env.QA_TIMEOUT_MS || 15000);

const results = [];
let adminJwt = null;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function httpRequest(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    token = adminJwt,
    expectJson = true,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options;

  const finalHeaders = { ...headers };
  if (token && !finalHeaders.Authorization && !finalHeaders.authorization) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }
  let payload;
  if (body !== undefined) {
    if (!finalHeaders['Content-Type'] && !finalHeaders['content-type']) {
      finalHeaders['Content-Type'] = 'application/json';
    }
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const res = await fetch(url, {
    method,
    headers: finalHeaders,
    body: payload,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  let json = null;
  if (expectJson && text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: res.status, headers: res.headers, text, json };
}

function api(path, options = {}) {
  return httpRequest(`${BASE_URL}${path}`, options);
}

async function safeDelete(path, label) {
  try {
    const res = await api(path, { method: 'DELETE' });
    if (res.status !== 200 && res.status !== 204 && res.status !== 404) {
      console.error(`  [cleanup-warn] DELETE ${path} (${label}) returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.error(`  [cleanup-warn] DELETE ${path} (${label}) failed: ${err.message}`);
  }
}

async function runSubsystem(id, name, fn) {
  const start = performance.now();
  try {
    const detail = await fn();
    const durationMs = Math.round(performance.now() - start);
    results.push({ id, name, status: 'PASS', durationMs, detail: detail || 'ok' });
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ id, name, status: 'FAIL', durationMs, detail });
  }
}

// ---------------------------------------------------------------------------
// 1. Health & Prometheus Metrics
// ---------------------------------------------------------------------------
async function testHealthAndMetrics() {
  const health = await api('/api/health', { token: null });
  assert(health.status === 200, `GET /api/health returned ${health.status}`);
  assert(health.json?.status === 'ok', `Expected status='ok', got ${JSON.stringify(health.json?.status)}`);

  const metrics = await api('/metrics', { token: null, expectJson: false });
  assert(metrics.status === 200, `GET /metrics returned ${metrics.status}`);
  assert(metrics.text.includes('pulsegrid_'), 'GET /metrics body missing pulsegrid_ metric prefix');

  const metricLines = metrics.text.split('\n').filter((l) => l.startsWith('pulsegrid_')).length;
  return `health=ok, uptime=${health.json.uptimeSec}s, ${metricLines} pulsegrid_* metric lines`;
}

// ---------------------------------------------------------------------------
// 2. Native Auth, JWT & RBAC
// ---------------------------------------------------------------------------
async function testAuthJwtRbac() {
  const login = await api('/api/auth/login', {
    method: 'POST',
    token: null,
    body: { email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' },
  });
  assert(login.status === 200, `POST /api/auth/login returned ${login.status}: ${login.text}`);
  assert(typeof login.json?.token === 'string' && login.json.token.split('.').length === 3, 'Expected valid JWT token');
  adminJwt = login.json.token;

  const me = await api('/api/auth/me');
  assert(me.status === 200, `GET /api/auth/me returned ${me.status}`);
  assert(me.json?.authenticated === true, 'Expected authenticated=true');
  assert(
    Array.isArray(me.json?.permissions) && me.json.permissions.length === 20,
    `Expected 20 permissions, got ${me.json?.permissions?.length}`
  );

  const rolesRes = await api('/api/iam/roles');
  assert(rolesRes.status === 200, `GET /api/iam/roles returned ${rolesRes.status}`);
  const builtinRoles = (rolesRes.json?.roles || []).filter((r) => r.isBuiltin);
  assert(builtinRoles.length === 5, `Expected 5 built-in roles, got ${builtinRoles.length}`);

  // Create & delete custom role
  let createdRoleId = null;
  try {
    const createRole = await api('/api/iam/roles', {
      method: 'POST',
      body: {
        name: `QA E2E Role ${Date.now()}`,
        description: 'Temporary role created by qa-e2e.mjs',
        permissions: ['telemetry:read', 'dashboards:read'],
      },
    });
    assert(createRole.status === 201, `POST /api/iam/roles returned ${createRole.status}: ${createRole.text}`);
    createdRoleId = createRole.json?.role?.id;
    assert(typeof createdRoleId === 'string' && createdRoleId.length > 0, 'Created role missing id');

    const delRole = await api(`/api/iam/roles/${encodeURIComponent(createdRoleId)}`, {
      method: 'DELETE',
    });
    assert(delRole.status === 200, `DELETE /api/iam/roles/${createdRoleId} returned ${delRole.status}`);
    createdRoleId = null;
  } finally {
    if (createdRoleId) {
      await safeDelete(`/api/iam/roles/${encodeURIComponent(createdRoleId)}`, 'custom role');
    }
  }

  // Verify PUT on built-in owner role returns 400
  const mutateOwner = await api('/api/iam/roles/owner', {
    method: 'PUT',
    body: { name: 'Hacked Owner', permissions: ['telemetry:read'] },
  });
  assert(
    mutateOwner.status === 400,
    `Expected PUT /api/iam/roles/owner to return 400, got ${mutateOwner.status}`
  );

  return `JWT ok, perms=${me.json.permissions.length}, builtins=${builtinRoles.length}, role CRUD + owner-400 ok`;
}

// ---------------------------------------------------------------------------
// 3. OAuth 2.0, SAML 2.0 & Scoped API Keys
// ---------------------------------------------------------------------------
async function testSsoAndApiKeys() {
  const ssoRes = await api('/api/iam/sso-providers');
  assert(ssoRes.status === 200, `GET /api/iam/sso-providers returned ${ssoRes.status}`);
  const providers = ssoRes.json?.providers || [];
  assert(providers.length > 0, 'Expected at least 1 SSO provider');
  for (const p of providers) {
    if (typeof p.clientSecret === 'string' && p.clientSecret.length > 0) {
      assert(
        p.clientSecret.includes('*') || p.clientSecret.includes('•'),
        `SSO provider ${p.id} clientSecret appears unmasked`
      );
    }
  }

  const samlMeta = await api('/api/auth/saml/sso-okta-saml/metadata.xml', {
    token: null,
    expectJson: false,
  });
  assert(samlMeta.status === 200, `GET SAML metadata returned ${samlMeta.status}`);
  assert(
    samlMeta.text.includes('AssertionConsumerService'),
    'SAML metadata XML missing AssertionConsumerService'
  );

  // Create scoped API key -> authenticate /api/auth/me -> revoke
  let apiKeyId = null;
  try {
    const createKey = await api('/api/iam/api-keys', {
      method: 'POST',
      body: {
        name: `QA E2E Key ${Date.now()}`,
        roleId: 'viewer',
      },
    });
    assert(createKey.status === 201, `POST /api/iam/api-keys returned ${createKey.status}: ${createKey.text}`);
    const rawKey = createKey.json?.key || createKey.json?.rawKey || createKey.json?.token;
    apiKeyId = createKey.json?.apiKey?.id || createKey.json?.id;
    assert(typeof rawKey === 'string' && rawKey.startsWith('pgk_'), `Expected pgk_ key, got ${String(rawKey).slice(0, 12)}`);
    assert(typeof apiKeyId === 'string' && apiKeyId.length > 0, 'Created API key missing id');

    const keyMe = await api('/api/auth/me', { token: rawKey });
    assert(keyMe.status === 200, `GET /api/auth/me with pgk_ key returned ${keyMe.status}`);
    assert(keyMe.json?.authenticated === true, 'pgk_ key failed to authenticate /api/auth/me');

    const delKey = await api(`/api/iam/api-keys/${encodeURIComponent(apiKeyId)}`, {
      method: 'DELETE',
    });
    assert(delKey.status === 200, `DELETE /api/iam/api-keys/${apiKeyId} returned ${delKey.status}`);
    apiKeyId = null;
  } finally {
    if (apiKeyId) {
      await safeDelete(`/api/iam/api-keys/${encodeURIComponent(apiKeyId)}`, 'API key');
    }
  }

  const auditRes = await api('/api/iam/audit');
  assert(auditRes.status === 200, `GET /api/iam/audit returned ${auditRes.status}`);
  assert(Array.isArray(auditRes.json?.events) && auditRes.json.events.length > 0, 'Expected non-empty IAM audit events');

  return `sso=${providers.length} (masked), saml-meta=200, pgk_ auth+revoke ok, audit=${auditRes.json.events.length}`;
}

// ---------------------------------------------------------------------------
// 4. Overview, Service Topology & Changes
// ---------------------------------------------------------------------------
async function testOverviewTopologyChanges() {
  const [overview, topology, changes] = await Promise.all([
    api('/api/overview'),
    api('/api/topology'),
    api('/api/changes'),
  ]);

  assert(overview.status === 200, `GET /api/overview returned ${overview.status}`);
  assert(overview.json?.kpis && typeof overview.json.kpis.rps === 'number', 'Overview missing kpis.rps');
  assert(Array.isArray(overview.json?.services), 'Overview missing services array');

  assert(topology.status === 200, `GET /api/topology returned ${topology.status}`);
  assert(Array.isArray(topology.json?.nodes) && Array.isArray(topology.json?.edges), 'Topology missing nodes/edges');

  assert(changes.status === 200, `GET /api/changes returned ${changes.status}`);
  const changesList = changes.json?.changes ?? changes.json?.events ?? [];
  assert(Array.isArray(changesList), 'Changes response missing array');

  return `services=${overview.json.services.length}, nodes=${topology.json.nodes.length}, edges=${topology.json.edges.length}, changes=${changesList.length}`;
}

// ---------------------------------------------------------------------------
// 5. Kubernetes Explorer & Realistic Pod Logs
// ---------------------------------------------------------------------------
async function testKubernetesExplorer() {
  const summary = await api('/api/k8s/summary');
  assert(summary.status === 200, `GET /api/k8s/summary returned ${summary.status}`);
  assert(summary.json?.connected === true, `Expected k8s connected=true, got ${summary.json?.connected}`);
  const podCount = summary.json?.cluster?.podCount ?? 0;
  assert(podCount > 0, `Expected cluster.podCount > 0, got ${podCount}`);

  const infraRes = await api('/api/infra?type=k8s');
  assert(infraRes.status === 200, `GET /api/infra?type=k8s returned ${infraRes.status}`);
  const k8sResources = infraRes.json?.resources || [];
  const apiPod =
    k8sResources.find(
      (r) =>
        typeof r.id === 'string' &&
        r.id.startsWith('k8s-pod-shoplite-') &&
        typeof r.name === 'string' &&
        r.name.startsWith('shoplite-api') &&
        r.status === 'healthy'
    ) ||
    k8sResources.find(
      (r) =>
        typeof r.id === 'string' &&
        r.id.startsWith('k8s-pod-shoplite-') &&
        typeof r.name === 'string' &&
        r.name.startsWith('shoplite-api')
    );
  assert(apiPod, 'No shoplite-api pod found in shoplite namespace via /api/infra?type=k8s');

  const podDetail = await api(`/api/k8s/pods/shoplite/${encodeURIComponent(apiPod.name)}`);
  assert(podDetail.status === 200, `GET pod detail returned ${podDetail.status}`);
  const detailName = podDetail.json?.pod?.name ?? podDetail.json?.resource?.name ?? podDetail.json?.name;
  assert(detailName === apiPod.name, `Pod detail name mismatch: expected ${apiPod.name}, got ${detailName}`);

  const podLogs = await api(
    `/api/k8s/pods/shoplite/${encodeURIComponent(apiPod.name)}/logs?tail=20`
  );
  assert(podLogs.status === 200, `GET pod logs returned ${podLogs.status}: ${podLogs.text}`);
  const lines = podLogs.json?.lines || [];
  assert(Array.isArray(lines) && lines.length > 0, 'Expected non-empty pod log lines');
  const nonEmptyLines = lines.filter((l) => {
    const txt = typeof l === 'string' ? l : l?.line;
    return typeof txt === 'string' && txt.trim().length > 0;
  });
  assert(nonEmptyLines.length > 0, 'Pod log lines were all empty');

  return `pods=${podCount}, pod=${apiPod.name}, logLines=${nonEmptyLines.length}`;
}

// ---------------------------------------------------------------------------
// 6. Distributed Tracing
// ---------------------------------------------------------------------------
async function testDistributedTracing() {
  const tracesRes = await api('/api/traces?limit=10');
  assert(tracesRes.status === 200, `GET /api/traces returned ${tracesRes.status}`);
  const traces = tracesRes.json?.traces;
  assert(Array.isArray(traces), 'GET /api/traces missing traces array');

  if (traces.length > 0) {
    const traceId = traces[0].traceId;
    assert(typeof traceId === 'string' && traceId.length > 0, 'First trace missing traceId');
    const detail = await api(`/api/traces/${encodeURIComponent(traceId)}`);
    assert(detail.status === 200, `GET /api/traces/${traceId} returned ${detail.status}`);
    const spans = detail.json?.trace?.spans;
    assert(Array.isArray(spans) && spans.length > 0, 'Trace waterfall missing spans');
    return `traces=${traces.length}, waterfall(${traceId.slice(0, 8)}…)=${spans.length} spans`;
  }

  return 'traces=0 (empty buffer, endpoint healthy)';
}

// ---------------------------------------------------------------------------
// 7. Structured Logs & Log Patterns
// ---------------------------------------------------------------------------
async function testStructuredLogsAndPatterns() {
  const [logsRes, patternsRes] = await Promise.all([
    api('/api/logs?limit=25'),
    api('/api/logs/patterns'),
  ]);

  assert(logsRes.status === 200, `GET /api/logs returned ${logsRes.status}`);
  assert(Array.isArray(logsRes.json?.logs), 'GET /api/logs missing logs array');

  assert(patternsRes.status === 200, `GET /api/logs/patterns returned ${patternsRes.status}`);
  assert(Array.isArray(patternsRes.json?.patterns), 'GET /api/logs/patterns missing patterns array');

  return `logs=${logsRes.json.logs.length}, patterns=${patternsRes.json.patterns.length}`;
}

// ---------------------------------------------------------------------------
// 8. Synthetic Uptime CRUD + Advanced Checks
// ---------------------------------------------------------------------------
async function testSyntheticUptimeCrud() {
  let monitorId = null;
  try {
    const createRes = await api('/api/uptime', {
      method: 'POST',
      body: {
        name: `QA E2E Monitor ${Date.now()}`,
        url: 'https://example.com',
        method: 'GET',
        intervalSec: 60,
        timeoutMs: 5000,
        expectedStatus: '200',
        keyword: 'Example Domain',
        keywordMode: 'contains',
        enabled: true,
      },
    });
    assert(createRes.status === 201, `POST /api/uptime returned ${createRes.status}: ${createRes.text}`);
    const mon = createRes.json?.monitor;
    monitorId = mon?.id;
    assert(typeof monitorId === 'string' && monitorId.length > 0, 'Created monitor missing id');
    assert(mon.expectedStatus === '200', `Expected expectedStatus='200', got ${mon.expectedStatus}`);
    assert(mon.keyword === 'Example Domain', `Expected keyword='Example Domain', got ${mon.keyword}`);

    const updateRes = await api(`/api/uptime/${encodeURIComponent(monitorId)}`, {
      method: 'PUT',
      body: {
        name: `QA E2E Monitor Updated ${Date.now()}`,
        expectedStatus: '200-299',
        keyword: 'Example Domain',
      },
    });
    assert(updateRes.status === 200, `PUT /api/uptime/${monitorId} returned ${updateRes.status}: ${updateRes.text}`);
    assert(updateRes.json?.monitor?.expectedStatus === '200-299', 'Updated expectedStatus mismatch');

    const toggleRes = await api(`/api/uptime/${encodeURIComponent(monitorId)}/toggle`, {
      method: 'POST',
      body: { enabled: false },
    });
    assert(toggleRes.status === 200, `POST /api/uptime/${monitorId}/toggle returned ${toggleRes.status}`);
    assert(toggleRes.json?.monitor?.enabled === false, 'Expected monitor to be paused (enabled=false)');

    const delRes = await api(`/api/uptime/${encodeURIComponent(monitorId)}`, {
      method: 'DELETE',
    });
    assert(delRes.status === 200, `DELETE /api/uptime/${monitorId} returned ${delRes.status}`);
    monitorId = null;

    return 'POST (expectedStatus+keyword) -> PUT -> toggle(pause) -> DELETE ok';
  } finally {
    if (monitorId) {
      await safeDelete(`/api/uptime/${encodeURIComponent(monitorId)}`, 'uptime monitor');
    }
  }
}

// ---------------------------------------------------------------------------
// 9. Google SRE SLOs
// ---------------------------------------------------------------------------
async function testGoogleSreSlos() {
  const listRes = await api('/api/slos');
  assert(listRes.status === 200, `GET /api/slos returned ${listRes.status}`);
  assert(Array.isArray(listRes.json?.slos), 'GET /api/slos missing slos array');

  let sloId = null;
  try {
    const createRes = await api('/api/slos', {
      method: 'POST',
      body: {
        name: `QA E2E SLO ${Date.now()}`,
        service: 'shoplite-api',
        type: 'availability',
        targetPercent: 99.9,
        windowDays: 28,
        description: 'Temporary QA E2E SLO',
      },
    });
    assert(createRes.status === 201, `POST /api/slos returned ${createRes.status}: ${createRes.text}`);
    sloId = createRes.json?.slo?.id;
    assert(typeof sloId === 'string' && sloId.length > 0, 'Created SLO missing id');

    const histRes = await api(`/api/slos/${encodeURIComponent(sloId)}/history`);
    assert(histRes.status === 200, `GET /api/slos/${sloId}/history returned ${histRes.status}`);
    assert(
      Array.isArray(histRes.json?.points) || Array.isArray(histRes.json?.history),
      'SLO history response missing points/history array'
    );

    const delRes = await api(`/api/slos/${encodeURIComponent(sloId)}`, {
      method: 'DELETE',
    });
    assert(delRes.status === 200, `DELETE /api/slos/${sloId} returned ${delRes.status}`);
    sloId = null;

    return `existing=${listRes.json.slos.length}, POST -> history -> DELETE ok`;
  } finally {
    if (sloId) {
      await safeDelete(`/api/slos/${encodeURIComponent(sloId)}`, 'SLO');
    }
  }
}

// ---------------------------------------------------------------------------
// 10. Stateful Alerting, Rules & Editable Silences
// ---------------------------------------------------------------------------
async function testAlertingRulesAndSilences() {
  const [alertsRes, statsRes] = await Promise.all([
    api('/api/alerts'),
    api('/api/alerts/stats?range=24h'),
  ]);
  assert(alertsRes.status === 200, `GET /api/alerts returned ${alertsRes.status}`);
  assert(Array.isArray(alertsRes.json?.incidents), 'GET /api/alerts missing incidents array');
  assert(statsRes.status === 200, `GET /api/alerts/stats?range=24h returned ${statsRes.status}`);

  const previewRes = await api('/api/alert-rules/preview', {
    method: 'POST',
    body: {
      name: 'QA Preview Rule',
      service: '*',
      metric: 'errorRate',
      condition: '>',
      threshold: 99.9,
      windowSec: 60,
    },
  });
  assert(previewRes.status === 200, `POST /api/alert-rules/preview returned ${previewRes.status}: ${previewRes.text}`);

  let ruleId = null;
  let silenceId = null;
  try {
    const createRule = await api('/api/alert-rules', {
      method: 'POST',
      body: {
        name: `QA E2E Rule ${Date.now()}`,
        service: 'qa-e2e-noop-service',
        metric: 'errorRate',
        condition: '>',
        threshold: 99.9,
        severity: 'info',
        enabled: false,
        description: 'Temporary QA E2E rule',
      },
    });
    assert(createRule.status === 201, `POST /api/alert-rules returned ${createRule.status}: ${createRule.text}`);
    ruleId = createRule.json?.rule?.id;
    assert(typeof ruleId === 'string' && ruleId.length > 0, 'Created alert rule missing id');

    const delRule = await api(`/api/alert-rules/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
    });
    assert(delRule.status === 200, `DELETE /api/alert-rules/${ruleId} returned ${delRule.status}`);
    ruleId = null;

    const createSilence = await api('/api/silences', {
      method: 'POST',
      body: {
        name: `QA E2E Silence ${Date.now()}`,
        reason: 'Automated QA check',
        match: { service: 'qa-e2e-noop-service' },
        durationMinutes: 15,
      },
    });
    assert(createSilence.status === 201, `POST /api/silences returned ${createSilence.status}: ${createSilence.text}`);
    silenceId = createSilence.json?.silence?.id;
    assert(typeof silenceId === 'string' && silenceId.length > 0, 'Created silence missing id');

    const extendSilence = await api(`/api/silences/${encodeURIComponent(silenceId)}`, {
      method: 'PUT',
      body: {
        durationMinutes: 45,
        reason: 'Extended by QA E2E',
      },
    });
    assert(extendSilence.status === 200, `PUT /api/silences/${silenceId} returned ${extendSilence.status}: ${extendSilence.text}`);
    assert(extendSilence.json?.silence?.reason === 'Extended by QA E2E', 'Extended silence reason mismatch');

    const delSilence = await api(`/api/silences/${encodeURIComponent(silenceId)}`, {
      method: 'DELETE',
    });
    assert(delSilence.status === 200, `DELETE /api/silences/${silenceId} returned ${delSilence.status}`);
    silenceId = null;

    return `incidents=${alertsRes.json.incidents.length}, preview+rule CRUD + silence create/extend/delete ok`;
  } finally {
    if (ruleId) {
      await safeDelete(`/api/alert-rules/${encodeURIComponent(ruleId)}`, 'alert rule');
    }
    if (silenceId) {
      await safeDelete(`/api/silences/${encodeURIComponent(silenceId)}`, 'silence');
    }
  }
}

// ---------------------------------------------------------------------------
// 11. Multi-Channel Notifications
// ---------------------------------------------------------------------------
async function testMultiChannelNotifications() {
  const [typesRes, policiesRes, statsRes] = await Promise.all([
    api('/api/notifications/channel-types'),
    api('/api/notifications/policies'),
    api('/api/notifications/stats'),
  ]);

  assert(typesRes.status === 200, `GET /api/notifications/channel-types returned ${typesRes.status}`);
  const channelTypes = typesRes.json?.channelTypes || [];
  assert(channelTypes.length === 9, `Expected 9 notification providers, got ${channelTypes.length}`);

  assert(policiesRes.status === 200, `GET /api/notifications/policies returned ${policiesRes.status}`);
  assert(Array.isArray(policiesRes.json?.policies), 'GET /api/notifications/policies missing policies array');

  assert(statsRes.status === 200, `GET /api/notifications/stats returned ${statsRes.status}`);

  return `providers=${channelTypes.length}, policies=${policiesRes.json.policies.length}, stats=200`;
}

// ---------------------------------------------------------------------------
// 12. Grafana-Style Dashboards & TSDB
// ---------------------------------------------------------------------------
async function testDashboardsAndTsdb() {
  const listRes = await api('/api/dashboards');
  assert(listRes.status === 200, `GET /api/dashboards returned ${listRes.status}`);
  const builtins = (listRes.json?.dashboards || []).filter((d) => d.isBuiltin);
  assert(builtins.length === 7, `Expected 7 built-in dashboards, got ${builtins.length}`);
  for (const d of builtins) {
    assert(
      typeof d.panelCount === 'number' && d.panelCount > 0,
      `Built-in dashboard ${d.id} has panelCount=${d.panelCount}`
    );
  }

  const mutateBuiltin = await api('/api/dashboards/builtin-service-overview', {
    method: 'PUT',
    body: { title: 'Should Fail' },
  });
  assert(
    mutateBuiltin.status === 400,
    `Expected PUT /api/dashboards/builtin-service-overview to return 400, got ${mutateBuiltin.status}`
  );

  const catalogRes = await api('/api/dashboards/catalog');
  assert(catalogRes.status === 200, `GET /api/dashboards/catalog returned ${catalogRes.status}`);
  const metrics = catalogRes.json?.metrics || [];
  assert(metrics.length === 24, `Expected 24 catalog metrics, got ${metrics.length}`);

  const queryRes = await api('/api/dashboards/query', {
    method: 'POST',
    body: { metric: 'service.p95_ms', range: '15m' },
  });
  assert(queryRes.status === 200, `POST /api/dashboards/query returned ${queryRes.status}: ${queryRes.text}`);
  assert(Array.isArray(queryRes.json?.series), 'TSDB query response missing series array');

  let dupId = null;
  try {
    const dupRes = await api('/api/dashboards/builtin-service-overview/duplicate', {
      method: 'POST',
      body: { title: `QA E2E Duplicate ${Date.now()}` },
    });
    assert(dupRes.status === 201, `POST duplicate returned ${dupRes.status}: ${dupRes.text}`);
    dupId = dupRes.json?.dashboard?.id;
    assert(typeof dupId === 'string' && dupId.length > 0, 'Duplicated dashboard missing id');

    const delRes = await api(`/api/dashboards/${encodeURIComponent(dupId)}`, {
      method: 'DELETE',
    });
    assert(delRes.status === 200, `DELETE /api/dashboards/${dupId} returned ${delRes.status}`);
    dupId = null;
  } finally {
    if (dupId) {
      await safeDelete(`/api/dashboards/${encodeURIComponent(dupId)}`, 'duplicated dashboard');
    }
  }

  return `builtins=${builtins.length} (all panelCount>0), catalog=${metrics.length}, tsdbSeries=${queryRes.json.series.length}, dup+del ok`;
}

// ---------------------------------------------------------------------------
// 13. AI Copilot Guardrails & MCP Server (28 tools)
// ---------------------------------------------------------------------------
async function testAiCopilotAndMcp() {
  const [statusRes, settingsRes, actionsRes, mcpHealthRes] = await Promise.all([
    api('/api/ai/status'),
    api('/api/ai/settings'),
    api('/api/ai/actions'),
    httpRequest(`${MCP_URL}/health`, { token: null }),
  ]);

  assert(statusRes.status === 200, `GET /api/ai/status returned ${statusRes.status}`);
  assert(statusRes.json?.mcpConnected === true, `Expected mcpConnected=true, got ${statusRes.json?.mcpConnected}`);

  assert(settingsRes.status === 200, `GET /api/ai/settings returned ${settingsRes.status}`);
  const settings = settingsRes.json?.settings;
  assert(settings && typeof settings === 'object', 'GET /api/ai/settings missing settings object');
  if (typeof settings.apiKey === 'string' && settings.apiKey.length > 0) {
    assert(
      settings.apiKey.includes('*') || settings.apiKey.includes('•'),
      'AI settings apiKey appears unmasked'
    );
  }

  assert(actionsRes.status === 200, `GET /api/ai/actions returned ${actionsRes.status}`);
  assert(Array.isArray(actionsRes.json?.pending) && Array.isArray(actionsRes.json?.audit), 'GET /api/ai/actions missing pending/audit arrays');

  assert(mcpHealthRes.status === 200, `GET ${MCP_URL}/health returned ${mcpHealthRes.status}`);
  assert(
    mcpHealthRes.json?.toolsCount === 28,
    `Expected MCP toolsCount === 28, got ${mcpHealthRes.json?.toolsCount}`
  );

  return `mcpConnected=true, mode=${statusRes.json.mode}, mcpTools=${mcpHealthRes.json.toolsCount}`;
}

// ---------------------------------------------------------------------------
// Runner & Summary Printer
// ---------------------------------------------------------------------------
function printSummary(totalMs) {
  const pad = (str, len) => {
    const s = String(str);
    return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
  };

  console.log('');
  console.log(`PulseGrid Full-Stack E2E QA Report`);
  console.log(`  BASE_URL : ${BASE_URL}`);
  console.log(`  MCP_URL  : ${MCP_URL}`);
  console.log('');

  const header = `| #  | Subsystem                                        | Status | Time     | Details`;
  const sep = `|----|--------------------------------------------------|--------|----------|${'-'.repeat(56)}`;
  console.log(header);
  console.log(sep);

  for (const r of results) {
    const idx = String(r.id).padStart(2, ' ');
    const name = pad(r.name, 48);
    const st = pad(r.status, 6);
    const ms = `${r.durationMs}ms`.padStart(8, ' ');
    console.log(`| ${idx} | ${name} | ${st} | ${ms} | ${r.detail}`);
  }

  console.log(sep);
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`Summary: ${passed}/${results.length} PASSED, ${failed} FAILED  (total: ${totalMs}ms)`);
  console.log('');
  return failed;
}

async function main() {
  const suiteStart = performance.now();

  await runSubsystem(1, 'Health & Prometheus Metrics', testHealthAndMetrics);
  await runSubsystem(2, 'Native Auth, JWT & RBAC', testAuthJwtRbac);
  await runSubsystem(3, 'OAuth 2.0, SAML 2.0 & Scoped API Keys', testSsoAndApiKeys);
  await runSubsystem(4, 'Overview, Service Topology & Changes', testOverviewTopologyChanges);
  await runSubsystem(5, 'Kubernetes Explorer & Realistic Pod Logs', testKubernetesExplorer);
  await runSubsystem(6, 'Distributed Tracing', testDistributedTracing);
  await runSubsystem(7, 'Structured Logs & Log Patterns', testStructuredLogsAndPatterns);
  await runSubsystem(8, 'Synthetic Uptime CRUD + Advanced Checks', testSyntheticUptimeCrud);
  await runSubsystem(9, 'Google SRE SLOs', testGoogleSreSlos);
  await runSubsystem(10, 'Stateful Alerting, Rules & Editable Silences', testAlertingRulesAndSilences);
  await runSubsystem(11, 'Multi-Channel Notifications', testMultiChannelNotifications);
  await runSubsystem(12, 'Grafana-Style Dashboards & TSDB', testDashboardsAndTsdb);
  await runSubsystem(13, 'AI Copilot Guardrails & MCP Server (28 tools)', testAiCopilotAndMcp);

  const totalMs = Math.round(performance.now() - suiteStart);
  const failed = printSummary(totalMs);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('[qa-e2e] Fatal runner error:', err);
  process.exit(1);
});
