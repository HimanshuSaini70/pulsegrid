import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPulseGridCapabilities, TOOL_CATALOG } from '../dist/tools.js';

describe('MCP Server Tool Catalog & Capabilities (I-9)', () => {
  it('exposes 28 tools including read-only dashboard/TSDB tools and 4 write action tools', () => {
    assert.equal(TOOL_CATALOG.length, 28);

    const listDashboards = TOOL_CATALOG.find((t) => t.name === 'list_dashboards');
    assert.ok(listDashboards);
    assert.equal(listDashboards.readOnly, true);
    assert.equal(listDashboards.method, 'GET');
    assert.equal(listDashboards.endpoint, '/api/dashboards');

    const queryTs = TOOL_CATALOG.find((t) => t.name === 'query_timeseries');
    assert.ok(queryTs);
    assert.equal(queryTs.readOnly, true);
    assert.equal(queryTs.method, 'POST');
    assert.equal(queryTs.endpoint, '/api/dashboards/query');

    const expectedWriteTools = [
      { name: 'create_dashboard', endpoint: '/api/dashboards' },
      { name: 'create_alert_rule', endpoint: '/api/alert-rules' },
      { name: 'create_uptime_monitor', endpoint: '/api/uptime' },
      { name: 'create_slo', endpoint: '/api/slos' },
    ];
    for (const expected of expectedWriteTools) {
      const entry = TOOL_CATALOG.find((t) => t.name === expected.name);
      assert.ok(entry, `Expected tool ${expected.name} in TOOL_CATALOG`);
      assert.equal(entry.readOnly, false);
      assert.equal(entry.method, 'POST');
      assert.equal(entry.endpoint, expected.endpoint);
    }
  });

  it('marks check_uptime_monitors read-only and separates trigger_uptime_check as non-readOnly', () => {
    const checkTool = TOOL_CATALOG.find((t) => t.name === 'check_uptime_monitors');
    assert.ok(checkTool);
    assert.equal(checkTool.readOnly, true);
    assert.equal(checkTool.method, 'GET');

    const triggerTool = TOOL_CATALOG.find((t) => t.name === 'trigger_uptime_check');
    assert.ok(triggerTool);
    assert.equal(triggerTool.readOnly, false);
    assert.equal(triggerTool.method, 'POST');
  });

  it('registers all 28 capabilities cleanly on an McpServer instance with readOnlyHint: false on new action tools', () => {
    const registered = new Map();
    const server = new McpServer({ name: 'pulsegrid-test', version: '1.0.0' });
    const origRegisterTool = server.registerTool.bind(server);
    server.registerTool = (name, config, cb) => {
      registered.set(name, config);
      return origRegisterTool(name, config, cb);
    };

    assert.doesNotThrow(() => registerPulseGridCapabilities(server));
    assert.equal(registered.size, 28);

    for (const name of [
      'create_dashboard',
      'create_alert_rule',
      'create_uptime_monitor',
      'create_slo',
    ]) {
      const cfg = registered.get(name);
      assert.ok(cfg, `Expected registered tool ${name}`);
      assert.equal(cfg.annotations?.readOnlyHint, false);
      assert.equal(cfg.annotations?.destructiveHint, false);
      assert.equal(cfg.annotations?.idempotentHint, false);
    }
  });
});
