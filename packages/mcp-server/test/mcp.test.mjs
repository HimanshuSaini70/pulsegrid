import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPulseGridCapabilities, TOOL_CATALOG } from '../dist/tools.js';

describe('MCP Server Tool Catalog & Capabilities (I-9)', () => {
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

  it('registers all capabilities cleanly on an McpServer instance', () => {
    const server = new McpServer({ name: 'pulsegrid-test', version: '1.0.0' });
    assert.doesNotThrow(() => registerPulseGridCapabilities(server));
  });
});
