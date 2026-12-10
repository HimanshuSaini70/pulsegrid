import React, { useState } from 'react';
import { Bot, Play, Sparkles, Terminal } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import type { McpExecuteResult } from '../types';

interface McpToolDef {
  name: string;
  description: string;
  defaultArgs: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  { name: 'get_platform_overview', description: 'Global KPIs, active chaos state, and services summary', defaultArgs: {} },
  { name: 'list_services_health', description: 'Microservices RPS, error rates, and latency percentiles', defaultArgs: {} },
  { name: 'get_service_topology', description: 'Upstream/downstream service dependency edges', defaultArgs: {} },
  { name: 'query_metrics', description: 'Query RED time-series metrics for a service', defaultArgs: { service: 'checkout-service', limit: 15 } },
  { name: 'search_traces', description: 'Search distributed traces with filters', defaultArgs: { errorsOnly: false, limit: 10 } },
  { name: 'get_trace_details', description: 'Retrieve full nested span waterfall for a traceId', defaultArgs: { traceId: '' } },
  { name: 'search_logs', description: 'Search correlated structured logs', defaultArgs: { severity: 'ERROR', limit: 20 } },
  { name: 'list_infra_resources', description: 'List live host VM, K8s pods, Docker, Redis & PostgreSQL', defaultArgs: { type: 'all' } },
  { name: 'list_uptime_monitors', description: 'Get synthetic HTTP monitor statuses & latencies', defaultArgs: {} },
  { name: 'run_uptime_check', description: 'Execute an immediate live HTTP probe for a monitor id', defaultArgs: { id: 'mon-api' } },
  { name: 'get_slo_status', description: 'Check SLO error budgets & 5m/1h/6h burn rates', defaultArgs: {} },
  { name: 'list_active_alerts', description: 'List firing, acked, and resolved alert incidents', defaultArgs: {} },
  { name: 'analyze_root_cause', description: 'Run causal AI root cause analysis across anomalies', defaultArgs: {} },
  { name: 'inject_chaos_fault', description: 'Inject or clear chaos faults (latency_spike, error_burst, clear)', defaultArgs: { fault: 'latency_spike' } },
];

type ClientTab = 'antigravity' | 'claude' | 'cursor' | 'windsurf';

const CLIENT_CONFIGS: Record<ClientTab, { title: string; code: string }> = {
  antigravity: {
    title: 'Antigravity (~/.gemini/antigravity/mcp_config.json)',
    code: `{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": [
        "/home/himanshu/.gemini/antigravity/scratch/pulsegrid/packages/mcp-server/dist/index.js"
      ],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`,
  },
  claude: {
    title: 'Claude Desktop (claude_desktop_config.json)',
    code: `{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": [
        "/home/himanshu/.gemini/antigravity/scratch/pulsegrid/packages/mcp-server/dist/index.js"
      ],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`,
  },
  cursor: {
    title: 'Cursor (.cursor/mcp.json)',
    code: `{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": [
        "/home/himanshu/.gemini/antigravity/scratch/pulsegrid/packages/mcp-server/dist/index.js"
      ],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`,
  },
  windsurf: {
    title: 'Windsurf (~/.codeium/windsurf/mcp_config.json)',
    code: `{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": [
        "/home/himanshu/.gemini/antigravity/scratch/pulsegrid/packages/mcp-server/dist/index.js"
      ],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`,
  },
};

export const McpStudioPage: React.FC = () => {
  const [clientTab, setClientTab] = useState<ClientTab>('antigravity');
  const [selectedTool, setSelectedTool] = useState<string>(MCP_TOOLS[0].name);
  const [argsText, setArgsText] = useState<string>(JSON.stringify(MCP_TOOLS[0].defaultArgs, null, 2));
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<McpExecuteResult | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const handleSelectTool = (toolName: string) => {
    setSelectedTool(toolName);
    const def = MCP_TOOLS.find((t) => t.name === toolName);
    setArgsText(JSON.stringify(def?.defaultArgs ?? {}, null, 2));
    setExecError(null);
  };

  const handleExecute = async () => {
    setExecError(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = argsText.trim() ? JSON.parse(argsText) : {};
    } catch (err) {
      setExecError(err instanceof Error ? `Invalid JSON args: ${err.message}` : 'Invalid JSON');
      return;
    }

    setRunning(true);
    try {
      const res = await api.executeMcpTool(selectedTool, parsedArgs);
      setResult(res);
    } catch (err) {
      setExecError(err instanceof Error ? err.message : 'Execution failed');
    } finally {
      setRunning(false);
    }
  };

  const activeToolDef = MCP_TOOLS.find((t) => t.name === selectedTool);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Bot className="h-5 w-5 text-cyan-400" />
            <span>AI SRE MCP Server Studio</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Connect Antigravity, Claude Desktop, Cursor, or Windsurf — and test all 14 live MCP
            tools directly in-browser
          </p>
        </div>
        <Badge status="live" label="14 MCP TOOLS READY" pulse />
      </div>

      {/* Client Connection Guide */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">MCP Client Connection Configs</h2>
            <p className="text-[11px] text-zinc-400">
              Drop-in JSON configuration for your AI coding &amp; SRE agent
            </p>
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg border border-white/[0.08] bg-[#09090b] p-1">
            {(
              [
                { id: 'antigravity', label: 'Antigravity' },
                { id: 'claude', label: 'Claude Desktop' },
                { id: 'cursor', label: 'Cursor' },
                { id: 'windsurf', label: 'Windsurf' },
              ] as Array<{ id: ClientTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setClientTab(t.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  clientTab === t.id
                    ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-300'
                    : 'border border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <CodeBlock
          title={CLIENT_CONFIGS[clientTab].title}
          language="json"
          code={CLIENT_CONFIGS[clientTab].code}
        />
      </div>

      {/* Interactive Tool Playground */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Tool Picker */}
        <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <span>Select MCP Tool (14)</span>
          </div>
          <div className="max-h-[460px] space-y-1.5 overflow-y-auto pr-1">
            {MCP_TOOLS.map((tool) => {
              const active = selectedTool === tool.name;
              return (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => handleSelectTool(tool.name)}
                  className={`w-full rounded-lg border p-2.5 text-left transition ${
                    active
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-white/[0.06] bg-[#09090b] hover:border-white/15'
                  }`}
                >
                  <div className="font-mono text-xs font-semibold text-emerald-300">
                    {tool.name}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">{tool.description}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* JSON Args Editor + Result */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-mono text-sm font-bold text-white">{selectedTool}</div>
                <div className="text-[11px] text-zinc-400">{activeToolDef?.description}</div>
              </div>
              <button
                type="button"
                disabled={running}
                onClick={handleExecute}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{running ? 'Executing...' : 'Execute MCP Tool'}</span>
              </button>
            </div>

            <label className="mb-1.5 block font-mono text-[11px] text-zinc-400">
              Arguments (JSON)
            </label>
            <textarea
              rows={5}
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              spellCheck={false}
              className="w-full rounded-lg border border-white/10 bg-[#09090b] p-3 font-mono text-xs text-cyan-200 outline-none focus:border-emerald-500/50"
            />

            {execError && (
              <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 font-mono text-xs text-rose-300">
                {execError}
              </div>
            )}
          </div>

          <div className="flex-1 rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Terminal className="h-3.5 w-3.5 text-cyan-400" />
                <span>MCP Tool Output</span>
              </div>
              {result?.durationMs !== undefined && (
                <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                  {result.durationMs} ms
                </span>
              )}
            </div>

            {result ? (
              <CodeBlock
                title={`${result.tool} response`}
                language="json"
                code={JSON.stringify(result.result ?? result, null, 2)}
                maxHeight="max-h-[340px]"
              />
            ) : (
              <div className="rounded-lg border border-white/[0.06] bg-[#09090b] py-12 text-center text-xs text-zinc-500">
                Click <strong>Execute MCP Tool</strong> to invoke{' '}
                <code className="text-emerald-300">{selectedTool}</code> against the live backend.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
