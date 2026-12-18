import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { CodeBlock } from '../components/CodeBlock';
import { pageButtonPrimary, pageButtonSecondary } from '../components/PageHeader';
import type { McpExecuteResult, McpToolInfo } from '../types';

/**
 * Settings → AI agents & MCP.
 *
 * Connection snippets for external AI agents (built from the current origin and
 * pointing at the Streamable HTTP MCP endpoint) plus an in-browser tool tester.
 */

/** Sensible starting arguments for the tool tester, keyed by tool name. */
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

/** Tools that change data rather than only reading it. */
const WRITE_TOOLS = new Set([
  'acknowledge_or_resolve_alert',
  'inject_chaos_fault',
  'send_test_notification',
  'create_silence',
]);

const TOKEN_PLACEHOLDER = 'YOUR_PULSEGRID_API_TOKEN';

type ClientId = 'claude-desktop' | 'claude-code' | 'cursor' | 'vscode' | 'windsurf' | 'antigravity';

interface ClientSnippet {
  label: string;
  title: string;
  language: 'json' | 'bash';
  code: string;
}

function getOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin.replace(/\/+$/, '');
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function buildClientSnippets(mcpUrl: string, withToken: boolean): Record<ClientId, ClientSnippet> {
  const headers = withToken ? { headers: { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` } } : {};
  return {
    'claude-desktop': {
      label: 'Claude Desktop',
      title: 'claude_desktop_config.json',
      language: 'json',
      code: json({
        mcpServers: {
          pulsegrid: {
            command: 'npx',
            args: [
              '-y',
              'mcp-remote',
              mcpUrl,
              ...(withToken ? ['--header', `Authorization:Bearer ${TOKEN_PLACEHOLDER}`] : []),
            ],
          },
        },
      }),
    },
    'claude-code': {
      label: 'Claude Code',
      title: 'Terminal',
      language: 'bash',
      code: `claude mcp add --transport http pulsegrid ${mcpUrl}${
        withToken ? ` \\\n  --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"` : ''
      }`,
    },
    cursor: {
      label: 'Cursor',
      title: '.cursor/mcp.json',
      language: 'json',
      code: json({ mcpServers: { pulsegrid: { url: mcpUrl, ...headers } } }),
    },
    vscode: {
      label: 'VS Code',
      title: '.vscode/mcp.json',
      language: 'json',
      code: json({ servers: { pulsegrid: { type: 'http', url: mcpUrl, ...headers } } }),
    },
    windsurf: {
      label: 'Windsurf',
      title: '~/.codeium/windsurf/mcp_config.json',
      language: 'json',
      code: json({ mcpServers: { pulsegrid: { serverUrl: mcpUrl, ...headers } } }),
    },
    antigravity: {
      label: 'Antigravity',
      title: 'mcp_config.json',
      language: 'json',
      code: json({ mcpServers: { pulsegrid: { serverUrl: mcpUrl, ...headers } } }),
    },
  };
}

function buildStdioSnippet(origin: string, withToken: boolean): string {
  return json({
    mcpServers: {
      pulsegrid: {
        command: 'node',
        args: ['/path/to/pulsegrid/packages/mcp-server/dist/index.js'],
        env: {
          PULSEGRID_API_URL: origin,
          ...(withToken ? { PULSEGRID_API_TOKEN: TOKEN_PLACEHOLDER } : {}),
        },
      },
    },
  });
}

const CLIENT_ORDER: ClientId[] = [
  'claude-desktop',
  'claude-code',
  'cursor',
  'vscode',
  'windsurf',
  'antigravity',
];

export const McpSettingsPanel: React.FC = () => {
  const origin = useMemo(getOrigin, []);
  const mcpUrl = `${origin}/mcp`;

  const [clientId, setClientId] = useState<ClientId>('claude-desktop');
  const [withToken, setWithToken] = useState(false);

  const [tools, setTools] = useState<McpToolInfo[]>([]);
  const [toolsLoading, setToolsLoading] = useState(true);
  const [toolsError, setToolsError] = useState<string | null>(null);

  const [selectedTool, setSelectedTool] = useState<string>('');
  const [argsText, setArgsText] = useState<string>('{}');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<McpExecuteResult | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const snippets = useMemo(() => buildClientSnippets(mcpUrl, withToken), [mcpUrl, withToken]);
  const stdioSnippet = useMemo(() => buildStdioSnippet(origin, withToken), [origin, withToken]);
  const activeSnippet = snippets[clientId];

  // Reset the argument editor to sensible defaults whenever a different tool is picked.
  useEffect(() => {
    setArgsText(JSON.stringify(DEFAULT_ARGS_MAP[selectedTool] ?? {}, null, 2));
    setExecError(null);
    setResult(null);
  }, [selectedTool]);

  const loadTools = useCallback(async () => {
    setToolsLoading(true);
    setToolsError(null);
    try {
      const list = await api.getMcpTools();
      setTools(list);
      setSelectedTool((current) =>
        current && list.some((t) => t.name === current) ? current : (list[0]?.name ?? '')
      );
    } catch (err) {
      setTools([]);
      setToolsError(err instanceof Error ? err.message : 'Could not load the tool list');
    } finally {
      setToolsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTools();
  }, [loadTools]);

  const handleExecute = async () => {
    if (!selectedTool) return;
    setExecError(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      const parsed: unknown = argsText.trim() ? JSON.parse(argsText) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setExecError('Arguments must be a JSON object, for example {"limit": 10}.');
        return;
      }
      parsedArgs = parsed as Record<string, unknown>;
    } catch (err) {
      setExecError(err instanceof Error ? `Arguments are not valid JSON: ${err.message}` : 'Arguments are not valid JSON');
      return;
    }

    setRunning(true);
    try {
      const res = await api.executeMcpTool(selectedTool, parsedArgs);
      setResult(res);
    } catch (err) {
      setResult(null);
      setExecError(err instanceof Error ? err.message : 'The tool could not be run');
    } finally {
      setRunning(false);
    }
  };

  const activeToolDef = tools.find((t) => t.name === selectedTool);

  return (
    <div className="space-y-8">
      <p className="max-w-3xl text-sm text-pg-muted">
        Connect AI assistants such as Claude, Cursor or VS Code to PulseGrid using the Model Context
        Protocol (MCP). Once connected they can look up metrics, logs, traces and alerts for you.
      </p>

      {/* Connect an agent */}
      <section className="space-y-4 rounded-lg border border-pg-border bg-pg-surface p-4 sm:p-5">
        <div>
          <h2 className="text-sm font-semibold text-pg-text">Connect an AI agent</h2>
          <p className="mt-0.5 text-xs text-pg-muted">
            Add this server address to your AI tool. It uses MCP over Streamable HTTP.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-pg-muted">Server address</span>
          <code className="w-full overflow-x-auto rounded-md border border-pg-border bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text">
            {mcpUrl}
          </code>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="AI client"
            className="flex flex-wrap gap-1 rounded-lg border border-pg-border bg-pg-bg p-1"
          >
            {CLIENT_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={clientId === id}
                onClick={() => setClientId(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  clientId === id
                    ? 'bg-pg-surface text-pg-text shadow-sm ring-1 ring-pg-border'
                    : 'text-pg-muted hover:text-pg-text'
                }`}
              >
                {snippets[id].label}
              </button>
            ))}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-pg-muted">
            <input
              type="checkbox"
              checked={withToken}
              onChange={(e) => setWithToken(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--pg-accent)]"
            />
            <span>Include access token</span>
          </label>
        </div>

        <CodeBlock title={activeSnippet.title} language={activeSnippet.language} code={activeSnippet.code} />

        <p className="text-xs text-pg-subtle">
          {withToken
            ? `Replace ${TOKEN_PLACEHOLDER} with the API token your administrator configured for the MCP server.`
            : 'If your administrator protected the MCP server with an API token, turn on "Include access token".'}
        </p>

        <details className="group rounded-lg border border-pg-border bg-pg-bg">
          <summary className="cursor-pointer list-none px-3.5 py-2.5 text-xs font-medium text-pg-text select-none">
            <span className="text-pg-subtle group-open:hidden">Show </span>
            <span className="hidden text-pg-subtle group-open:inline">Hide </span>
            local option for self-hosted developers
          </summary>
          <div className="space-y-2 border-t border-pg-border p-3.5">
            <p className="text-xs text-pg-muted">
              If you build PulseGrid from source, an AI tool on the same machine can start the MCP
              server directly over stdio. Replace the path with the location of your PulseGrid
              checkout. Most teams should use the server address above instead.
            </p>
            <CodeBlock title="Local stdio server" language="json" code={stdioSnippet} />
          </div>
        </details>
      </section>

      {/* Tool tester */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-pg-text">Try a tool</h2>
            <p className="mt-0.5 text-xs text-pg-muted">
              Run a tool against your live data to see exactly what an AI agent would get back.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadTools()}
            disabled={toolsLoading}
            className={`${pageButtonSecondary} cursor-pointer`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${toolsLoading ? 'animate-spin' : ''}`} />
            <span>Reload tools</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Tool picker */}
          <div className="rounded-lg border border-pg-border bg-pg-surface p-3 lg:col-span-5">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs font-medium text-pg-muted">Tools</span>
              {!toolsLoading && !toolsError && (
                <span className="text-xs tabular-nums text-pg-subtle">{tools.length}</span>
              )}
            </div>
            {toolsLoading ? (
              <div className="px-2 py-10 text-center text-xs text-pg-muted">Loading tools…</div>
            ) : toolsError ? (
              <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-400">
                {toolsError}
              </div>
            ) : tools.length === 0 ? (
              <div className="px-2 py-10 text-center text-xs text-pg-muted">No tools are available.</div>
            ) : (
              <div className="max-h-[460px] space-y-1 overflow-y-auto pr-1">
                {tools.map((tool) => {
                  const active = selectedTool === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => setSelectedTool(tool.name)}
                      aria-pressed={active}
                      className={`w-full rounded-md border px-2.5 py-2 text-left transition cursor-pointer ${
                        active
                          ? 'border-pg-accent/30 bg-pg-accent/10'
                          : 'border-transparent hover:bg-pg-hover'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium text-pg-text">
                          {tool.name}
                        </span>
                        {WRITE_TOOLS.has(tool.name) && (
                          <span className="shrink-0 text-[10px] text-amber-400">Makes changes</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-pg-muted">{tool.description}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Arguments + output */}
          <div className="flex flex-col gap-4 lg:col-span-7">
            <div className="rounded-lg border border-pg-border bg-pg-surface p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate font-mono text-sm font-medium text-pg-text">
                    {selectedTool || 'Select a tool'}
                  </div>
                  {activeToolDef && (
                    <div className="mt-0.5 text-xs text-pg-muted">{activeToolDef.description}</div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={running || !selectedTool}
                  onClick={() => void handleExecute()}
                  className={`${pageButtonPrimary} pg-btn-primary cursor-pointer`}
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{running ? 'Running…' : 'Run tool'}</span>
                </button>
              </div>

              <label htmlFor="mcp-tool-args" className="mb-1.5 block text-xs font-medium text-pg-muted">
                Arguments (JSON)
              </label>
              <textarea
                id="mcp-tool-args"
                rows={5}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                spellCheck={false}
                className="w-full rounded-md border border-pg-border bg-pg-bg p-3 font-mono text-xs text-pg-text outline-none focus:border-pg-accent/50"
              />

              {execError && (
                <div role="alert" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {execError}
                </div>
              )}
            </div>

            <div className="flex-1 rounded-lg border border-pg-border bg-pg-surface p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-medium text-pg-muted">Result</span>
                {result?.durationMs !== undefined && (
                  <span className="text-xs tabular-nums text-pg-subtle">{result.durationMs} ms</span>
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
                <div className="rounded-md border border-dashed border-pg-border bg-pg-bg py-12 text-center text-xs text-pg-muted">
                  Choose a tool and select <strong className="font-medium text-pg-text">Run tool</strong> to
                  see its output here.
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

/** @deprecated Use Settings → AI agents & MCP (`/console/settings?tab=mcp`). */
export const McpStudioPage = McpSettingsPanel;

export default McpSettingsPanel;
