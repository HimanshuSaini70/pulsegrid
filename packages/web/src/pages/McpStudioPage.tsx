import React, { useEffect, useState } from 'react';
import { Bot, Play, Sparkles, Terminal } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import type { McpExecuteResult, McpToolInfo } from '../types';

interface McpToolDef extends McpToolInfo {
  defaultArgs: Record<string, unknown>;
}

const DEFAULT_ARGS_MAP: Record<string, Record<string, unknown>> = {
  get_cluster_overview: {},
  query_service_metrics: { service: 'shoplite-api', limit: 15 },
  run_promql_query: { query: 'up' },
  search_logs: { severity: 'ERROR', limit: 20 },
  search_traces: { errorsOnly: false, limit: 10 },
  get_trace_by_id: { traceId: '' },
  get_service_topology: {},
  list_infra_resources: { type: 'all' },
  get_uptime_status: {},
  get_slo_burn_rates: {},
  list_active_alerts: {},
  acknowledge_or_resolve_alert: { action: 'ack' },
  run_root_cause_analysis: {},
  inject_chaos_fault: { type: 'latency_spike', durationSec: 120 },
};

const FALLBACK_TOOLS: McpToolDef[] = [
  { name: 'get_cluster_overview', description: 'Get cluster KPIs, service health, active alerts, and RCA summary', defaultArgs: {} },
  { name: 'query_service_metrics', description: 'Fetch RED metrics time-series and per-service p50/p95/p99 latency', defaultArgs: DEFAULT_ARGS_MAP.query_service_metrics },
  { name: 'run_promql_query', description: 'Execute a PromQL query against Prometheus or PulseGrid fallback', defaultArgs: DEFAULT_ARGS_MAP.run_promql_query },
  { name: 'search_logs', description: 'Search structured logs by query, severity, service, or traceId', defaultArgs: DEFAULT_ARGS_MAP.search_logs },
  { name: 'search_traces', description: 'List distributed traces filtered by service, duration, or errors', defaultArgs: DEFAULT_ARGS_MAP.search_traces },
  { name: 'get_trace_by_id', description: 'Inspect full span waterfall and correlated logs for a traceId', defaultArgs: DEFAULT_ARGS_MAP.get_trace_by_id },
  { name: 'get_service_topology', description: 'Get live microservice dependency graph nodes and edges', defaultArgs: {} },
  { name: 'list_infra_resources', description: 'Inspect VMs, Kubernetes pods, Docker, Redis, Postgres, and Cloud nodes', defaultArgs: DEFAULT_ARGS_MAP.list_infra_resources },
  { name: 'get_uptime_status', description: 'Retrieve synthetic HTTP monitor statuses and run optional probe check', defaultArgs: {} },
  { name: 'get_slo_burn_rates', description: 'Evaluate all SLOs, error budgets, and 5m/1h/6h burn rates', defaultArgs: {} },
  { name: 'list_active_alerts', description: 'List firing, acknowledged, and resolved alerts plus alert rules', defaultArgs: {} },
  { name: 'acknowledge_or_resolve_alert', description: 'Acknowledge or resolve an active alert incident by id', defaultArgs: DEFAULT_ARGS_MAP.acknowledge_or_resolve_alert },
  { name: 'run_root_cause_analysis', description: 'Run automated multi-signal Root Cause Analysis across metrics/traces/logs/infra', defaultArgs: {} },
  { name: 'inject_chaos_fault', description: 'Inject or clear a chaos engineering fault scenario', defaultArgs: DEFAULT_ARGS_MAP.inject_chaos_fault },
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
  const [tools, setTools] = useState<McpToolDef[]>(FALLBACK_TOOLS);
  const [clientTab, setClientTab] = useState<ClientTab>('antigravity');
  const [selectedTool, setSelectedTool] = useState<string>(FALLBACK_TOOLS[0].name);
  const [argsText, setArgsText] = useState<string>(
    JSON.stringify(FALLBACK_TOOLS[0].defaultArgs, null, 2)
  );
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<McpExecuteResult | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getMcpTools()
      .then((list) => {
        if (list.length > 0) {
          setTools(
            list.map((t) => ({
              ...t,
              defaultArgs: DEFAULT_ARGS_MAP[t.name] ?? {},
            }))
          );
        }
      })
      .catch(() => {
        // retain fallback catalog
      });
  }, []);

  const handleSelectTool = (toolName: string) => {
    setSelectedTool(toolName);
    const def = tools.find((t) => t.name === toolName);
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

  const activeToolDef = tools.find((t) => t.name === selectedTool);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Bot className="h-5 w-5 text-cyan-400" />
            <span>AI SRE MCP Server Studio</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Connect Antigravity, Claude Desktop, Cursor, or Windsurf — and test all {tools.length}{' '}
            live MCP tools directly in-browser
          </p>
        </div>
        <Badge status="live" label={`${tools.length} MCP TOOLS READY`} pulse />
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
            <span>Select MCP Tool ({tools.length})</span>
          </div>
          <div className="max-h-[460px] space-y-1.5 overflow-y-auto pr-1">
            {tools.map((tool) => {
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
