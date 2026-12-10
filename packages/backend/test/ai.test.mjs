import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-ai-test-'));
process.env.DATA_DIR = tmpDataDir;
process.env.PULSEGRID_AI_PROVIDER = 'ollama';
process.env.PULSEGRID_AI_MODEL = 'qwen3:4b-instruct-2507-q4_K_M';
process.env.PULSEGRID_AI_ALLOW_WRITE = 'false';

const aiMod = await import('../dist/engine/ai/index.js');
const { registerAiRoutes } = await import('../dist/routes/aiRoutes.js');

const {
  AiActionStore,
  PulseGridMcpClient,
  defaultActionStore,
  extractResourceLink,
  filterAllowedTools,
  getAiAuditFilePath,
  getAiSettingsFilePath,
  getEffectiveAiSettings,
  getMaskedAiSettings,
  maskApiKey,
  mcpToolToOpenAiTool,
  resolveApiKey,
  runCopilotChat,
  shouldDisableThink,
  streamOllamaChat,
  streamOpenAiChat,
  truncateToolOutput,
  updateAiSettings,
} = aiMod;

function createSampleTools() {
  return [
    {
      name: 'get_system_overview',
      description: 'Get platform KPIs and health summary',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'query_metrics',
      description: 'Query RED metrics',
      inputSchema: {
        type: 'object',
        properties: { service: { type: 'string' }, limit: { type: 'number' } },
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'search_traces',
      description: 'Search traces',
      inputSchema: {
        type: 'object',
        properties: { service: { type: 'string' }, minDurationMs: { type: 'number' } },
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'search_logs',
      description: 'Search logs',
      inputSchema: {
        type: 'object',
        properties: { severity: { type: 'string' }, query: { type: 'string' } },
      },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'list_alerts',
      description: 'List alerts',
      inputSchema: { type: 'object', properties: { status: { type: 'string' } } },
      annotations: { readOnlyHint: true },
    },
    {
      name: 'triage_alert',
      description: 'Acknowledge or resolve alert',
      inputSchema: {
        type: 'object',
        properties: { incidentId: { type: 'string' }, action: { type: 'string' } },
        required: ['incidentId', 'action'],
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'create_silence',
      description: 'Create alert silence',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, durationMinutes: { type: 'number' } },
        required: ['name', 'durationMinutes'],
      },
      annotations: { readOnlyHint: false },
    },
  ];
}

function createFakeMcpClient(toolResults = {}, extraTools = []) {
  const allTools = [...createSampleTools(), ...extraTools];
  const calls = [];
  return {
    calls,
    async listTools(options = {}) {
      return filterAllowedTools(allTools, options);
    },
    toOpenAiTools(tools) {
      return tools.map(mcpToolToOpenAiTool);
    },
    async callTool(name, args = {}, { allowWrite = false } = {}) {
      const tool = allTools.find((t) => t.name === name);
      if (!tool) throw new Error(`Unknown MCP tool: ${name}`);
      if (!allowWrite && tool.annotations?.readOnlyHint !== true) {
        throw new Error(`Tool "${name}" is blocked because AI Copilot is in read-only mode`);
      }
      calls.push({ name, args });
      const res = toolResults[name];
      if (typeof res === 'function') {
        return res(args);
      }
      return (
        res ??
        JSON.stringify({ tool: name, args, service: 'checkout-service', p95Ms: 412 })
      );
    },
  };
}

async function startHttpServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function parseSseEvents(rawText) {
  const events = [];
  const blocks = rawText.split(/\n\n+/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const rawData = dataLines.join('\n');
      try {
        events.push({ event, data: JSON.parse(rawData) });
      } catch {
        events.push({ event, data: rawData });
      }
    }
  }
  return events;
}

function resetSettingsFile() {
  const filePath = getAiSettingsFilePath();
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  const auditPath = getAiAuditFilePath();
  if (fs.existsSync(auditPath)) {
    fs.unlinkSync(auditPath);
  }
  defaultActionStore.clearPendingMemory();
}

beforeEach(() => {
  resetSettingsFile();
});

after(() => {
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('AI Settings, SSRF Guard, & API Key Masking', () => {
  it('uses safe local Ollama defaults without paid cloud models', () => {
    const settings = getEffectiveAiSettings();
    assert.equal(settings.provider, 'ollama');
    assert.equal(settings.baseUrl, 'http://localhost:11434');
    assert.equal(settings.model, 'qwen3:4b-instruct-2507-q4_K_M');
    assert.equal(settings.allowWrite, false);
    assert.equal(settings.timeoutMs, 180_000);
    assert.equal(settings.mcpUrl, 'http://localhost:4102/mcp');
  });

  it('persists ai-settings.json atomically with 0600 mode and masks/preserves apiKey', async () => {
    process.env.TEST_AI_OPENAI_KEY = 'sk-env-resolved-value-9999';
    try {
      // Raw API key masking & preservation
      const saved = await updateAiSettings({
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-proj-secret-1234',
      });
      assert.equal(saved.apiKey, '****1234');
      assert.equal(saved.hasApiKey, true);

      const stat = fs.statSync(getAiSettingsFilePath());
      assert.equal(stat.mode & 0o777, 0o600);

      // Submitting masked sentinel preserves existing raw key
      const updated = await updateAiSettings({
        model: 'gpt-4o',
        apiKey: '****1234',
      });
      assert.equal(updated.model, 'gpt-4o');
      assert.equal(updated.apiKey, '****1234');
      assert.equal(getEffectiveAiSettings().apiKey, 'sk-proj-secret-1234');

      // ${env:VAR} is preserved unmasked on GET and resolved at request time
      const envSaved = await updateAiSettings({
        apiKey: '${env:TEST_AI_OPENAI_KEY}',
      });
      assert.equal(envSaved.apiKey, '${env:TEST_AI_OPENAI_KEY}');
      assert.equal(maskApiKey('${env:TEST_AI_OPENAI_KEY}'), '${env:TEST_AI_OPENAI_KEY}');
      assert.equal(resolveApiKey(getEffectiveAiSettings().apiKey), 'sk-env-resolved-value-9999');
    } finally {
      delete process.env.TEST_AI_OPENAI_KEY;
    }
  });

  it('blocks cloud metadata/link-local IPs and non-HTTP schemes while allowing localhost & 172.18.0.1', async () => {
    // Allowed local/kind targets
    const kindRes = await updateAiSettings({ baseUrl: 'http://172.18.0.1:11434' });
    assert.equal(kindRes.baseUrl, 'http://172.18.0.1:11434');

    const localRes = await updateAiSettings({ baseUrl: 'http://localhost:11434' });
    assert.equal(localRes.baseUrl, 'http://localhost:11434');

    // Blocked targets
    await assert.rejects(
      () => updateAiSettings({ baseUrl: 'http://169.254.169.254/latest/meta-data/' }),
      /link-local|metadata/i
    );
    await assert.rejects(
      () => updateAiSettings({ baseUrl: 'http://[fe80::1]/' }),
      /link-local|metadata/i
    );
    await assert.rejects(
      () => updateAiSettings({ baseUrl: 'file:///etc/passwd' }),
      /http:|https:/i
    );
  });
});

describe('MCP Client Read-Only Gate, Schema Conversion, & Truncation', () => {
  it('filters out mutating tools unless allowWrite=true', () => {
    const all = createSampleTools();
    const readOnly = filterAllowedTools(all, false);
    assert.equal(readOnly.some((t) => t.name === 'triage_alert'), false);
    assert.equal(readOnly.some((t) => t.name === 'create_silence'), false);
    assert.equal(readOnly.some((t) => t.name === 'list_alerts'), true);

    const withWrite = filterAllowedTools(all, true);
    assert.equal(withWrite.length, all.length);
  });

  it('refuses callTool on mutating tool when read-only', async () => {
    const fakeMcp = createFakeMcpClient();
    await assert.rejects(
      () => fakeMcp.callTool('triage_alert', { incidentId: 'inc-1', action: 'ack' }, { allowWrite: false }),
      /read-only/i
    );
  });

  it('truncates long tool outputs cleanly at 3500 chars and notes truncation', () => {
    const longText = 'x'.repeat(5000);
    const truncated = truncateToolOutput(longText);
    assert.ok(truncated.length <= 3500);
    assert.match(truncated, /truncated/i);
  });

  it('connects to a real Streamable HTTP MCP server with Bearer auth and enforces read-only gate', async () => {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
    const { StreamableHTTPServerTransport } = await import(
      '@modelcontextprotocol/sdk/server/streamableHttp.js'
    );
    const { z } = await import('zod');

    let observedAuth = '';
    const mcpSrv = new McpServer({ name: 'test-mcp', version: '1.0.0' });
    mcpSrv.registerTool(
      'get_system_overview',
      {
        description: 'Overview',
        annotations: { readOnlyHint: true },
      },
      async () => ({ content: [{ type: 'text', text: '{"status":"healthy","rps":120}' }] })
    );
    mcpSrv.registerTool(
      'long_logs',
      {
        description: 'Long logs',
        inputSchema: { query: z.string().optional() },
        annotations: { readOnlyHint: true },
      },
      async () => ({ content: [{ type: 'text', text: 'L'.repeat(4500) }] })
    );
    mcpSrv.registerTool(
      'triage_alert',
      {
        description: 'Mutating alert triage',
        inputSchema: { incidentId: z.string() },
        annotations: { readOnlyHint: false },
      },
      async () => ({ content: [{ type: 'text', text: 'mutated' }] })
    );

    const app = express();
    app.use(express.json());
    app.post('/mcp', async (req, res) => {
      observedAuth = req.headers.authorization || '';
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
      });
      await mcpSrv.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    const srv = await startHttpServer(app);
    const prevMcpUrl = process.env.PULSEGRID_MCP_URL;
    const prevToken = process.env.PULSEGRID_API_TOKEN;
    process.env.PULSEGRID_MCP_URL = `${srv.url}/mcp`;
    process.env.PULSEGRID_API_TOKEN = 'mcp-secret-token';

    const client = new PulseGridMcpClient();
    try {
      const tools = await client.listTools({ allowWrite: false });
      assert.deepEqual(
        tools.map((t) => t.name).sort(),
        ['get_system_overview', 'long_logs']
      );
      assert.equal(observedAuth, 'Bearer mcp-secret-token');

      const openAiTools = client.toOpenAiTools(tools);
      assert.equal(openAiTools[0].type, 'function');
      assert.equal(openAiTools[0].function.parameters.type, 'object');

      const overviewOut = await client.callTool('get_system_overview', {}, { allowWrite: false });
      assert.match(overviewOut, /healthy/);

      const longOut = await client.callTool('long_logs', {}, { allowWrite: false });
      assert.ok(longOut.length <= 3500);
      assert.match(longOut, /truncated/i);

      await assert.rejects(
        () => client.callTool('triage_alert', { incidentId: 'inc-1' }, { allowWrite: false }),
        /read-only/i
      );
    } finally {
      await client.reset();
      await srv.close();
      if (prevMcpUrl === undefined) delete process.env.PULSEGRID_MCP_URL;
      else process.env.PULSEGRID_MCP_URL = prevMcpUrl;
      if (prevToken === undefined) delete process.env.PULSEGRID_API_TOKEN;
      else process.env.PULSEGRID_API_TOKEN = prevToken;
    }
  });
});

describe('Ollama & OpenAI Providers + Copilot Agent Loop', () => {
  it('computes think:false rule accurately and retries without think on HTTP 400', async () => {
    assert.equal(shouldDisableThink('qwen3:4b-instruct-2507-q4_K_M'), false);
    assert.equal(shouldDisableThink('llama3.2:3b'), false);
    assert.equal(shouldDisableThink('qwen3:8b'), true);
    assert.equal(shouldDisableThink('deepseek-r1:7b'), true);
    assert.equal(shouldDisableThink('gpt-oss:20b'), true);

    const observedBodies = [];
    const srv = await startHttpServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const parsed = JSON.parse(raw);
      observedBodies.push(parsed);
      if (parsed.think !== undefined) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unknown field "think"' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.end(JSON.stringify({ message: { role: 'assistant', content: 'Retried OK' }, done: true }) + '\n');
    });

    try {
      const result = await streamOllamaChat({
        settings: {
          provider: 'ollama',
          baseUrl: srv.url,
          model: 'qwen3:8b',
          apiKey: '',
          allowWrite: false,
          timeoutMs: 10_000,
          mcpUrl: 'http://localhost:4102/mcp',
        },
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
      });
      assert.equal(observedBodies.length, 2);
      assert.equal(observedBodies[0].think, false);
      assert.equal('think' in observedBodies[1], false);
      assert.equal(result.content, 'Retried OK');
    } finally {
      await srv.close();
    }
  });

  it('runs multi-turn streaming NDJSON tool call loop against fake Ollama HTTP server', async () => {
    const requests = [];
    const srv = await startHttpServer(async (req, res) => {
      if (req.url === '/api/chat' && req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw);
        requests.push(body);

        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        if (requests.length === 1) {
          // Verify mutating tools were stripped
          const toolNames = (body.tools || []).map((t) => t.function.name);
          assert.equal(toolNames.includes('triage_alert'), false);
          assert.equal('think' in body, false); // default qwen3:4b-instruct-2507-q4_K_M must NOT send think

          res.write(
            JSON.stringify({
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_alerts_1',
                    function: { name: 'list_alerts', arguments: { status: 'firing' } },
                  },
                ],
              },
              done: true,
            }) + '\n'
          );
          res.end();
        } else {
          res.write(
            JSON.stringify({
              message: { role: 'assistant', content: 'Active alert `inc-42` ' },
              done: false,
            }) + '\n'
          );
          res.write(
            JSON.stringify({
              message: { role: 'assistant', content: 'on `checkout-service`.' },
              done: true,
            }) + '\n'
          );
          res.end();
        }
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const fakeMcp = createFakeMcpClient({
      list_alerts: JSON.stringify({
        incidents: [{ id: 'inc-42', service: 'checkout-service', status: 'firing', severity: 'critical' }],
      }),
    });

    try {
      const events = [];
      const result = await runCopilotChat(
        {
          messages: [{ role: 'user', content: 'Are there any firing alerts?' }],
          context: { page: 'alerts', entity: { type: 'incident', id: 'inc-42' } },
          onEvent: (ev) => events.push(ev),
        },
        {
          settings: {
            provider: 'ollama',
            baseUrl: srv.url,
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            apiKey: '',
            allowWrite: false,
            timeoutMs: 10_000,
            mcpUrl: 'http://localhost:4102/mcp',
          },
          mcpClient: fakeMcp,
        }
      );

      assert.equal(requests.length, 2);
      assert.equal(result.answer, 'Active alert `inc-42` on `checkout-service`.');
      assert.deepEqual(result.toolsUsed, ['list_alerts']);
      assert.ok(events.some((e) => e.type === 'tool_call' && e.data.name === 'list_alerts'));
      assert.ok(events.some((e) => e.type === 'tool_result' && e.data.name === 'list_alerts'));
      assert.equal(
        events
          .filter((e) => e.type === 'delta')
          .map((e) => e.data.text)
          .join(''),
        'Active alert `inc-42` on `checkout-service`.'
      );
    } finally {
      await srv.close();
    }
  });

  it('triggers grounding fallback router when LLM returns 0 tool calls on first turn', async () => {
    let callCount = 0;
    const srv = await startHttpServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      callCount += 1;

      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      if (callCount === 1) {
        // LLM forgets to call tools
        res.write(
          JSON.stringify({
            message: { role: 'assistant', content: 'I guess latency is fine.' },
            done: true,
          }) + '\n'
        );
        res.end();
      } else {
        // Second turn must contain injected telemetry outputs from fallback router
        const groundedUser = body.messages.find(
          (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('### Tool:')
        );
        assert.ok(groundedUser && groundedUser.content.includes('query_metrics'));
        res.write(
          JSON.stringify({
            message: { role: 'assistant', content: 'Grounded: checkout-service p95 is 412ms.' },
            done: true,
          }) + '\n'
        );
        res.end();
      }
    });

    const fakeMcp = createFakeMcpClient();

    try {
      const events = [];
      const result = await runCopilotChat(
        {
          messages: [{ role: 'user', content: 'Why is latency slow on checkout-service?' }],
          context: { entity: { type: 'service', id: 'checkout-service' } },
          onEvent: (ev) => events.push(ev),
        },
        {
          settings: {
            provider: 'ollama',
            baseUrl: srv.url,
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            apiKey: '',
            allowWrite: false,
            timeoutMs: 10_000,
            mcpUrl: 'http://localhost:4102/mcp',
          },
          mcpClient: fakeMcp,
        }
      );

      assert.equal(callCount, 2);
      assert.equal(result.answer, 'Grounded: checkout-service p95 is 412ms.');
      assert.ok(result.toolsUsed.includes('query_metrics'));
      assert.ok(result.toolsUsed.includes('search_traces'));
      // Speculative turn 1 text ("I guess latency is fine.") must NOT leak into streamed deltas
      const streamed = events
        .filter((e) => e.type === 'delta')
        .map((e) => e.data.text)
        .join('');
      assert.equal(streamed, 'Grounded: checkout-service p95 is 412ms.');
    } finally {
      await srv.close();
    }
  });

  it('streams OpenAI SSE tool_calls fragments and substitutes ${env:VAR} API key', async () => {
    process.env.TEST_OPENAI_BEARER = 'sk-test-sse-secret';
    let seenAuth = '';
    const srv = await startHttpServer(async (req, res) => {
      seenAuth = req.headers.authorization || '';
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_1', function: { name: 'query_', arguments: '{"ser' } },
                ],
              },
            },
          ],
        })}\n\n`
      );
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, function: { name: 'metrics', arguments: 'vice":"api"}' } },
                ],
              },
            },
          ],
        })}\n\n`
      );
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'Done!' } }] })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
    });

    try {
      let deltaText = '';
      const res = await streamOpenAiChat({
        settings: {
          provider: 'openai',
          baseUrl: srv.url,
          model: 'gpt-4o-mini',
          apiKey: '${env:TEST_OPENAI_BEARER}',
          allowWrite: false,
          timeoutMs: 10_000,
          mcpUrl: 'http://localhost:4102/mcp',
        },
        messages: [{ role: 'user', content: 'Check api metrics' }],
        tools: [],
        onDelta: (t) => {
          deltaText += t;
        },
      });
      assert.equal(seenAuth, 'Bearer sk-test-sse-secret');
      assert.equal(deltaText, 'Done!');
      assert.equal(res.toolCalls.length, 1);
      assert.equal(res.toolCalls[0].id, 'call_1');
      assert.equal(res.toolCalls[0].name, 'query_metrics');
      assert.deepEqual(res.toolCalls[0].arguments, { service: 'api' });
    } finally {
      delete process.env.TEST_OPENAI_BEARER;
      await srv.close();
    }
  });

  it('handles provider=none deterministically using MCP grounding without calling LLM', async () => {
    const fakeMcp = createFakeMcpClient({
      search_logs: JSON.stringify({ logs: [{ severity: 'ERROR', message: 'DB timeout' }] }),
      list_alerts: JSON.stringify({ incidents: [] }),
    });
    const events = [];
    const result = await runCopilotChat(
      {
        messages: [{ role: 'user', content: 'Show recent errors' }],
        onEvent: (ev) => events.push(ev),
      },
      {
        settings: {
          provider: 'none',
          baseUrl: '',
          model: '',
          apiKey: '',
          allowWrite: false,
          timeoutMs: 10_000,
          mcpUrl: 'http://localhost:4102/mcp',
        },
        provider: {
          async chat() {
            throw new Error('LLM should not be called when provider=none');
          },
        },
        mcpClient: fakeMcp,
      }
    );

    assert.equal(result.model, 'none');
    assert.ok(result.toolsUsed.includes('search_logs'));
    assert.ok(result.toolsUsed.includes('list_alerts'));
    assert.match(result.answer, /DB timeout/);
    assert.ok(events.some((e) => e.type === 'delta'));
  });
});

describe('AI HTTP Routes (/api/ai/*)', () => {
  let ollamaSrv;
  let apiSrv;
  let fakeMcp;

  before(async () => {
    let chatTurn = 0;
    ollamaSrv = await startHttpServer(async (req, res) => {
      if (req.url === '/api/tags' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: [
              { name: 'qwen3:4b-instruct-2507-q4_K_M' },
              { name: 'llama3.2:3b' },
            ],
          })
        );
        return;
      }
      if (req.url === '/api/chat' && req.method === 'POST') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        chatTurn += 1;
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        if (chatTurn % 2 === 1) {
          res.write(
            JSON.stringify({
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [{ id: 'c1', function: { name: 'get_system_overview', arguments: {} } }],
              },
              done: true,
            }) + '\n'
          );
        } else {
          res.write(
            JSON.stringify({
              message: { role: 'assistant', content: 'System is healthy (RPS 250).' },
              done: true,
            }) + '\n'
          );
        }
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    fakeMcp = createFakeMcpClient({
      get_system_overview: JSON.stringify({ rps: 250, errorRate: 0.1 }),
    });

    const app = express();
    app.use(express.json());
    registerAiRoutes(app, { mcpClient: fakeMcp });
    apiSrv = await startHttpServer(app);
  });

  after(async () => {
    await apiSrv.close();
    await ollamaSrv.close();
  });

  it('serves status, models, settings GET/PUT with SSRF rejection & key preservation', async () => {
    // Point settings at fake Ollama server
    const putRes = await fetch(`${apiSrv.url}/api/ai/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: ollamaSrv.url,
        model: 'qwen3:4b-instruct-2507-q4_K_M',
        apiKey: 'secret-token-abcd',
      }),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.settings.apiKey, '****abcd');

    // GET /api/ai/settings returns masked key
    const getSettingsRes = await fetch(`${apiSrv.url}/api/ai/settings`);
    assert.equal(getSettingsRes.status, 200);
    const getSettingsJson = await getSettingsRes.json();
    assert.equal(getSettingsJson.settings.apiKey, '****abcd');

    // SSRF metadata blocked with 400
    const ssrfRes = await fetch(`${apiSrv.url}/api/ai/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'http://169.254.169.254/latest/meta-data/' }),
    });
    assert.equal(ssrfRes.status, 400);

    // GET /api/ai/status
    const statusRes = await fetch(`${apiSrv.url}/api/ai/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.provider, 'ollama');
    assert.equal(statusJson.reachable, true);
    assert.equal(statusJson.mcpConnected, true);
    assert.equal(statusJson.toolsCount, 5); // 7 total - 2 mutating
    assert.equal(statusJson.readOnly, true);

    // GET /api/ai/models
    const modelsRes = await fetch(`${apiSrv.url}/api/ai/models`);
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.deepEqual(modelsJson.models, ['qwen3:4b-instruct-2507-q4_K_M', 'llama3.2:3b']);
  });

  it('validates chat payloads, streams SSE events, and enforces 8 req/min rate limit', async () => {
    await updateAiSettings({
      provider: 'ollama',
      baseUrl: ollamaSrv.url,
      model: 'qwen3:4b-instruct-2507-q4_K_M',
    });

    // Invalid body: empty messages
    const bad1 = await fetch(`${apiSrv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [] }),
    });
    assert.equal(bad1.status, 400);

    // Invalid body: > 4000 chars
    const bad2 = await fetch(`${apiSrv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'a'.repeat(4001) }] }),
    });
    assert.equal(bad2.status, 400);

    // Invalid body: > 20 messages
    const bad3 = await fetch(`${apiSrv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: Array.from({ length: 21 }, () => ({ role: 'user', content: 'hi' })),
      }),
    });
    assert.equal(bad3.status, 400);

    // Valid SSE chat request (#1 of 8)
    const chatRes = await fetch(`${apiSrv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'System overview?' }] }),
    });
    assert.equal(chatRes.status, 200);
    assert.match(chatRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await chatRes.text();
    const events = parseSseEvents(sseText);
    assert.ok(events.some((e) => e.event === 'status'));
    assert.ok(events.some((e) => e.event === 'tool_call' && e.data.name === 'get_system_overview'));
    assert.ok(events.some((e) => e.event === 'tool_result' && e.data.name === 'get_system_overview'));
    assert.ok(events.some((e) => e.event === 'delta'));
    const doneEv = events.find((e) => e.event === 'done');
    assert.ok(doneEv);
    assert.equal(doneEv.data.answer, 'System is healthy (RPS 250).');

    // Send 7 more valid requests (total 8 valid requests in window), then 9th must return 429
    for (let i = 0; i < 7; i++) {
      const r = await fetch(`${apiSrv.url}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'ping' }] }),
      });
      assert.equal(r.status, 200);
      await r.text();
    }

    const rateLimited = await fetch(`${apiSrv.url}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'over limit' }] }),
    });
    assert.equal(rateLimited.status, 429);
    const rlJson = await rateLimited.json();
    assert.match(rlJson.error, /rate limit/i);
  });

  it('aborts upstream LLM fetch when SSE client disconnects mid-request', async () => {
    let upstreamAborted = false;
    const slowOllama = await startHttpServer(async (req, res) => {
      if (req.url === '/api/chat' && req.method === 'POST') {
        for await (const _chunk of req) {
          // drain POST body first
        }
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.flushHeaders?.();
        res.on('close', () => {
          if (!res.writableEnded) {
            upstreamAborted = true;
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const app = express();
    app.use(express.json());
    registerAiRoutes(app, { mcpClient: fakeMcp });
    const srv = await startHttpServer(app);

    await updateAiSettings({
      provider: 'ollama',
      baseUrl: slowOllama.url,
      model: 'qwen3:4b-instruct-2507-q4_K_M',
    });

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 80);
    try {
      const resp = await fetch(`${srv.url}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hang test' }] }),
        signal: ac.signal,
      });
      await assert.rejects(() => resp.text(), /abort/i);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(upstreamAborted, true);
    } finally {
      clearTimeout(timer);
      srv.server.closeAllConnections?.();
      slowOllama.server.closeAllConnections?.();
      await srv.close();
      await slowOllama.close();
    }
  });
});

describe('AI Plan & Action Mode, Scoped Permissions, Guardrails, & Audit Log', () => {
  const actionTools = [
    {
      name: 'create_dashboard',
      description: 'Create observability dashboard',
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, panels: { type: 'array' } },
        required: ['title'],
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'create_alert_rule',
      description: 'Create alert rule',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, service: { type: 'string' } },
        required: ['name', 'service'],
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'toggle_feature_module',
      description: 'Toggle PulseGrid feature module',
      inputSchema: {
        type: 'object',
        properties: { moduleId: { type: 'string' }, enabled: { type: 'boolean' } },
        required: ['moduleId', 'enabled'],
      },
      annotations: { readOnlyHint: false },
    },
    {
      name: 'inject_chaos_fault',
      description: 'Inject chaos fault (denylisted)',
      inputSchema: { type: 'object', properties: { fault: { type: 'string' } } },
      annotations: { readOnlyHint: false },
    },
  ];

  it('intercepts create_dashboard in plan mode, emits action_proposal, executes on approve, and supports reject', async () => {
    const actionStore = new AiActionStore();
    const fakeMcp = createFakeMcpClient(
      {
        create_dashboard: (args) =>
          JSON.stringify({
            dashboard: { id: 'dash-checkout-1', title: args.title },
          }),
      },
      actionTools
    );

    let llmTurn = 0;
    const fakeProvider = {
      async chat() {
        llmTurn += 1;
        if (llmTurn === 1) {
          return {
            content: '',
            toolCalls: [
              {
                id: 'tc_dash_1',
                name: 'create_dashboard',
                arguments: { title: 'Checkout Golden Signals' },
              },
            ],
          };
        }
        return {
          content: 'I have proposed creating the Checkout Golden Signals dashboard for your approval.',
          toolCalls: [],
        };
      },
    };

    const app = express();
    app.use(express.json());
    registerAiRoutes(app, { mcpClient: fakeMcp, provider: fakeProvider, actionStore });
    const srv = await startHttpServer(app);

    try {
      // Configure plan mode via PUT /api/ai/settings
      const putRes = await fetch(`${srv.url}/api/ai/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          mode: 'plan',
          maxActionsPerTurn: 3,
        }),
      });
      assert.equal(putRes.status, 200);
      const putJson = await putRes.json();
      assert.equal(putJson.settings.mode, 'plan');
      assert.equal(putJson.settings.allowWrite, true);

      // Chat triggers create_dashboard -> intercepted as proposal, NOT executed on MCP
      const chatRes = await fetch(`${srv.url}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Create a dashboard for checkout latency' }],
        }),
      });
      assert.equal(chatRes.status, 200);
      const sseText = await chatRes.text();
      const events = parseSseEvents(sseText);

      const proposalEv = events.find((e) => e.event === 'action_proposal');
      assert.ok(proposalEv, 'Expected action_proposal SSE event');
      assert.equal(proposalEv.data.tool, 'create_dashboard');
      assert.equal(proposalEv.data.scope, 'dashboards:write');
      assert.equal(proposalEv.data.status, 'pending');
      assert.equal(fakeMcp.calls.length, 0, 'MCP write tool must NOT run before human approval');

      // GET /api/ai/status reports pendingActionsCount = 1 and mode = plan
      const statusRes = await fetch(`${srv.url}/api/ai/status`);
      const statusJson = await statusRes.json();
      assert.equal(statusJson.mode, 'plan');
      assert.equal(statusJson.readOnly, false);
      assert.equal(statusJson.pendingActionsCount, 1);

      // GET /api/ai/actions lists pending and audit entries
      const actionsRes = await fetch(`${srv.url}/api/ai/actions`);
      const actionsJson = await actionsRes.json();
      assert.equal(actionsJson.pending.length, 1);
      assert.equal(actionsJson.pending[0].id, proposalEv.data.id);

      // Approve the proposal -> executes MCP tool and records resourceLink
      const approveRes = await fetch(`${srv.url}/api/ai/actions/${proposalEv.data.id}/approve`, {
        method: 'POST',
      });
      assert.equal(approveRes.status, 200);
      const approveJson = await approveRes.json();
      assert.equal(approveJson.ok, true);
      assert.equal(approveJson.action.status, 'executed');
      assert.equal(approveJson.resourceLink, '/console/dashboards/dash-checkout-1');
      assert.equal(fakeMcp.calls.length, 1);
      assert.equal(fakeMcp.calls[0].name, 'create_dashboard');

      // Verify ai-audit.json persisted with 0600 permissions
      const auditPath = getAiAuditFilePath();
      assert.equal(fs.existsSync(auditPath), true);
      const stat = fs.statSync(auditPath);
      assert.equal(stat.mode & 0o777, 0o600);

      // Verify reject workflow
      const rejectProposal = actionStore.createProposal({
        tool: 'create_alert_rule',
        args: { name: 'High 5xx', service: 'checkout' },
        mode: 'plan',
        status: 'pending',
      });
      const rejectRes = await fetch(`${srv.url}/api/ai/actions/${rejectProposal.id}/reject`, {
        method: 'POST',
      });
      assert.equal(rejectRes.status, 200);
      const rejectJson = await rejectRes.json();
      assert.equal(rejectJson.ok, true);
      assert.equal(rejectJson.action.status, 'rejected');
      assert.equal(actionStore.getPendingCount(), 0);
    } finally {
      await srv.close();
    }
  });

  it('auto-executes scoped tools in action mode, blocks out-of-scope & denylist tools, and enforces maxActionsPerTurn', async () => {
    const actionStore = new AiActionStore();
    const fakeMcp = createFakeMcpClient(
      {
        create_dashboard: (args) =>
          JSON.stringify({ dashboard: { id: 'dash-auto-1', title: args.title } }),
        create_alert_rule: (args) => JSON.stringify({ rule: { id: 'rule-1', name: args.name } }),
      },
      actionTools
    );

    // Verify listTools in action mode excludes out-of-scope toggle_feature_module and denylisted inject_chaos_fault
    const exposedTools = await fakeMcp.listTools({
      mode: 'action',
      scopes: ['dashboards:write', 'alerts:write'],
    });
    const exposedNames = exposedTools.map((t) => t.name);
    assert.equal(exposedNames.includes('create_dashboard'), true);
    assert.equal(exposedNames.includes('create_alert_rule'), true);
    assert.equal(exposedNames.includes('toggle_feature_module'), false);
    assert.equal(exposedNames.includes('inject_chaos_fault'), false);

    // Simulate LLM calling 4 write tools in one turn with maxActionsPerTurn=1:
    // 1) create_dashboard (in-scope, within limit) -> auto-executed
    // 2) create_alert_rule (in-scope, exceeds maxActionsPerTurn=1) -> downgraded to pending proposal
    // 3) toggle_feature_module (out-of-scope: modules:write not enabled) -> blocked
    // 4) inject_chaos_fault (hard denylist) -> blocked
    let turn = 0;
    const fakeProvider = {
      async chat() {
        turn += 1;
        if (turn === 1) {
          return {
            content: '',
            toolCalls: [
              { id: 'c1', name: 'create_dashboard', arguments: { title: 'Auto Dash' } },
              { id: 'c2', name: 'create_alert_rule', arguments: { name: 'Slow P95', service: 'api' } },
              { id: 'c3', name: 'toggle_feature_module', arguments: { moduleId: 'ebpf', enabled: true } },
              { id: 'c4', name: 'inject_chaos_fault', arguments: { fault: 'latency' } },
            ],
          };
        }
        return { content: 'Completed scoped actions and reported guardrail results.', toolCalls: [] };
      },
    };

    const events = [];
    const result = await runCopilotChat(
      {
        messages: [{ role: 'user', content: 'Set up monitoring and run chaos' }],
        onEvent: (ev) => events.push(ev),
      },
      {
        settings: {
          provider: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          apiKey: '',
          mode: 'action',
          scopes: ['dashboards:write', 'alerts:write'],
          maxActionsPerTurn: 1,
          allowWrite: true,
          timeoutMs: 10_000,
          mcpUrl: 'http://localhost:4102/mcp',
        },
        provider: fakeProvider,
        mcpClient: fakeMcp,
        actionStore,
      }
    );

    assert.equal(result.answer, 'Completed scoped actions and reported guardrail results.');
    // Only create_dashboard executed via MCP
    assert.equal(fakeMcp.calls.length, 1);
    assert.equal(fakeMcp.calls[0].name, 'create_dashboard');

    const executedEvents = events.filter((e) => e.type === 'action_executed');
    assert.equal(executedEvents.length, 1);
    assert.equal(executedEvents[0].data.tool, 'create_dashboard');
    assert.equal(executedEvents[0].data.resourceLink, '/console/dashboards/dash-auto-1');

    const proposalEvents = events.filter((e) => e.type === 'action_proposal');
    assert.equal(proposalEvents.length, 1);
    assert.equal(proposalEvents[0].data.tool, 'create_alert_rule');

    const blockedEvents = events.filter((e) => e.type === 'action_blocked');
    assert.equal(blockedEvents.length, 2);
    assert.deepEqual(
      blockedEvents.map((e) => e.data.tool).sort(),
      ['inject_chaos_fault', 'toggle_feature_module']
    );

    // Verify extractResourceLink mappings
    assert.equal(extractResourceLink('create_alert_rule', {}), '/console/alerts?tab=rules');
    assert.equal(extractResourceLink('create_silence', {}), '/console/alerts?tab=silences');
    assert.equal(extractResourceLink('create_uptime_monitor', {}), '/console/uptime');
    assert.equal(extractResourceLink('create_slo', {}), '/console/slo');
  });

  it('retries once on HTTP 503 and returns a helpful error message on HTTP 429 in streamOpenAiChat', async () => {
    let attempts503 = 0;
    const srv503 = await startHttpServer((_req, res) => {
      attempts503 += 1;
      if (attempts503 === 1) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'high demand' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Recovered!' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });

    const srv429 = await startHttpServer((_req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'rate limit' }));
    });

    try {
      const recovered = await streamOpenAiChat({
        settings: {
          provider: 'openai',
          baseUrl: srv503.url,
          model: 'gpt-4o-mini',
          apiKey: '',
          mode: 'plan',
          scopes: ['dashboards:write'],
          maxActionsPerTurn: 3,
          allowWrite: true,
          timeoutMs: 10_000,
          mcpUrl: 'http://localhost:4102/mcp',
        },
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
      });
      assert.equal(attempts503, 2);
      assert.equal(recovered.content, 'Recovered!');

      await assert.rejects(
        () =>
          streamOpenAiChat({
            settings: {
              provider: 'openai',
              baseUrl: srv429.url,
              model: 'gpt-4o-mini',
              apiKey: '',
              mode: 'plan',
              scopes: ['dashboards:write'],
              maxActionsPerTurn: 3,
              allowWrite: true,
              timeoutMs: 10_000,
              mcpUrl: 'http://localhost:4102/mcp',
            },
            messages: [{ role: 'user', content: 'hi' }],
            tools: [],
          }),
        /rate\/quota limit.*AI Settings/i
      );
    } finally {
      await srv503.close();
      await srv429.close();
    }
  });
});
