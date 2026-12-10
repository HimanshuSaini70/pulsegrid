import crypto from 'node:crypto';
import {
  buildResultPreview,
  defaultActionStore,
  extractResourceLink,
  getToolGuardrail,
  isToolDenylisted,
  isWriteToolAllowedByScope,
  parseToolOutputJson,
  type AiActionStore,
} from './guardrails.js';
import { defaultMcpClient } from './mcpClient.js';
import { defaultLlmProvider, type LlmProvider } from './providers.js';
import {
  DEFAULT_ACTION_SCOPES,
  DEFAULT_MAX_ACTIONS_PER_TURN,
  getEffectiveAiSettings,
} from './settings.js';
import type {
  AiActionScope,
  AiMode,
  AiSettings,
  ChatToolDefinition,
  CopilotChatMessage,
  CopilotChatResult,
  CopilotContext,
  CopilotSseEvent,
  LlmMessage,
  McpToolInfo,
} from './types.js';

export const MAX_CONVERSATION_MESSAGES = 10;
export const MAX_TOOL_ITERATIONS = 6;

export interface CopilotMcpClient {
  listTools(options?: {
    allowWrite?: boolean;
    mode?: AiMode;
    scopes?: readonly AiActionScope[];
    allowedToolNames?: ReadonlySet<string>;
    forceRefresh?: boolean;
    signal?: AbortSignal;
  }): Promise<McpToolInfo[]>;
  toOpenAiTools(tools: McpToolInfo[]): ChatToolDefinition[];
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: { allowWrite?: boolean; signal?: AbortSignal }
  ): Promise<string>;
}

export interface CopilotChatInput {
  messages: CopilotChatMessage[];
  context?: CopilotContext;
  signal?: AbortSignal;
  onEvent?: (event: CopilotSseEvent) => void;
}

export interface CopilotDeps {
  settings?: AiSettings;
  provider?: LlmProvider;
  mcpClient?: CopilotMcpClient;
  actionStore?: AiActionStore;
}

interface PlannedToolCall {
  name: string;
  args: Record<string, unknown>;
}

interface ExecutedToolResult {
  name: string;
  args: Record<string, unknown>;
  output: string;
  isError: boolean;
  durationMs: number;
}

export function buildSystemPrompt(
  settings: AiSettings,
  context: CopilotContext | undefined,
  availableTools: McpToolInfo[]
): string {
  const toolNames = availableTools.map((t) => t.name).join(', ') || '(none available)';
  const effectiveMode: AiMode = settings.mode ?? (settings.allowWrite ? 'action' : 'readonly');
  const effectiveScopes: readonly AiActionScope[] = settings.scopes ?? DEFAULT_ACTION_SCOPES;
  const effectiveMaxActions = settings.maxActionsPerTurn ?? DEFAULT_MAX_ACTIONS_PER_TURN;
  const scopesText = effectiveScopes.length > 0 ? effectiveScopes.join(', ') : '(none)';

  let modeRule: string;
  if (effectiveMode === 'readonly') {
    modeRule =
      '4. Active mode: READ-ONLY. You may only inspect telemetry. Do not claim to have created or modified dashboards, alerts, silences, monitors, SLOs, or modules.';
  } else if (effectiveMode === 'plan') {
    modeRule = `4. Active mode: PLAN (approval required). Enabled action scopes: [${scopesText}]. When the user asks to create or modify resources, call the appropriate write tool — PulseGrid will intercept it as a pending approval proposal rather than executing immediately. Present the proposed plan clearly so the user can approve or reject it.`;
  } else {
    modeRule = `4. Active mode: ACTION (scoped auto-execute). Enabled action scopes: [${scopesText}]. Write tools within enabled scopes execute automatically up to ${effectiveMaxActions} action(s) per turn (additional actions require human approval). Out-of-scope or destructive/denylisted actions are blocked.`;
  }

  const contextLines: string[] = [];
  if (context?.page) {
    contextLines.push(`- Active console page: ${context.page}`);
  }
  if (context?.entity) {
    contextLines.push(`- Active selected ${context.entity.type}: ${context.entity.id}`);
  }

  return [
    'You are the PulseGrid SRE Copilot — a concise, factual Site Reliability Engineering assistant.',
    '',
    'Strict grounding rules:',
    '1. Answer STRICTLY from PulseGrid MCP tool outputs. Never invent, extrapolate, or guess metrics, pod names, trace IDs, alert IDs, timestamps, or log lines.',
    '2. Quote exact service names, Kubernetes pod names/namespaces, metric values, timestamps, and IDs directly from tool outputs.',
    '3. If a tool returns empty data, an error, or a needed tool is unavailable, state clearly what data is missing.',
    modeRule,
    '5. When linking to PulseGrid UI views, ONLY use clickable markdown links matching these exact console routes:',
    '   - /console/traces?traceId=<traceId>',
    '   - /console/logs',
    '   - /console/infra?tab=k8s&pod=<ns>/<name>',
    '   - /console/alerts?incident=<id>',
    '   - /console/alerts?tab=rules',
    '   - /console/alerts?tab=silences',
    '   - /console/uptime',
    '   - /console/slo',
    '   - /console/dashboards/<id>',
    '',
    `Available MCP tools: ${toolNames}`,
    ...(contextLines.length > 0 ? ['', 'Current UI context:', ...contextLines] : []),
  ].join('\n');
}

export function buildFallbackToolPlan(
  userQuery: string,
  context: CopilotContext | undefined,
  availableTools: McpToolInfo[]
): PlannedToolCall[] {
  const availableSet = new Set(availableTools.map((t) => t.name));
  const planned: PlannedToolCall[] = [];
  const seenKeys = new Set<string>();

  const addIfAvailable = (name: string, args: Record<string, unknown> = {}) => {
    if (!availableSet.has(name)) return;
    const key = `${name}:${JSON.stringify(args)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    planned.push({ name, args });
  };

  const q = userQuery.toLowerCase();
  const serviceHint = context?.entity?.type === 'service' ? context.entity.id : undefined;

  // Entity-specific context enrichment
  if (context?.entity) {
    const { type, id } = context.entity;
    if (type === 'pod' && id.includes('/')) {
      const slash = id.indexOf('/');
      const namespace = id.slice(0, slash);
      const name = id.slice(slash + 1);
      if (namespace && name) {
        addIfAvailable('get_pod_details', { namespace, name });
        if (/\b(log|logs|error|crash|restart)\b/i.test(q)) {
          addIfAvailable('get_pod_logs', { namespace, name, tailLines: 100 });
        }
      }
    } else if (type === 'trace' && id) {
      addIfAvailable('get_trace_details', { traceId: id });
    } else if (type === 'incident') {
      addIfAvailable('list_alerts', {});
    } else if (type === 'monitor') {
      addIfAvailable('check_uptime_monitors', {});
    }
  }

  // Keyword -> MCP tool routing
  if (/\b(latency|slow|p95|p99|duration|timeout)\b/i.test(q)) {
    addIfAvailable('query_metrics', serviceHint ? { service: serviceHint } : {});
    addIfAvailable('search_traces', {
      ...(serviceHint ? { service: serviceHint } : {}),
      minDurationMs: 200,
      limit: 20,
    });
  }

  if (/\b(error|errors|5xx|fail|failed|failing|exception|broken)\b/i.test(q)) {
    addIfAvailable('search_logs', {
      severity: 'ERROR',
      ...(serviceHint ? { service: serviceHint } : {}),
      limit: 30,
    });
    addIfAvailable('list_alerts', {});
  }

  if (/\b(log|logs)\b/i.test(q)) {
    addIfAvailable('search_logs', {
      ...(serviceHint ? { service: serviceHint } : {}),
      limit: 30,
    });
  }

  if (/\b(trace|traces|span|spans|waterfall)\b/i.test(q)) {
    addIfAvailable('search_traces', {
      ...(serviceHint ? { service: serviceHint } : {}),
      limit: 20,
    });
  }

  if (/\b(pod|pods|k8s|kubernetes|restart|restarts|crash|crashloop|deployment|deployments|node|nodes|namespace)\b/i.test(q)) {
    addIfAvailable('get_kubernetes_overview', {});
  }

  if (/\b(alert|alerts|incident|incidents|firing|page|paged)\b/i.test(q)) {
    addIfAvailable('list_alerts', {});
  }

  if (/\b(uptime|down|synthetic|probe|monitor|monitors|ssl|tls|cert|certificate)\b/i.test(q)) {
    addIfAvailable('check_uptime_monitors', {});
  }

  if (/\b(slo|slos|sli|budget|burn)\b/i.test(q)) {
    addIfAvailable('get_slo_status', {});
  }

  if (/\b(why|root\s*cause|rca|diagnose|investigate)\b/i.test(q)) {
    addIfAvailable('run_root_cause_analysis', {});
  }

  if (/\b(dashboard|dashboards|trend|trends|timeseries)\b/i.test(q)) {
    if (availableSet.has('query_timeseries')) {
      addIfAvailable('query_timeseries', serviceHint ? { service: serviceHint } : {});
    } else {
      addIfAvailable('query_metrics', serviceHint ? { service: serviceHint } : {});
    }
  }

  if (planned.length === 0) {
    addIfAvailable('get_system_overview', {});
  }

  return planned.slice(0, 5);
}

function summarizeJsonPreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '_No data returned._';
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const highlights: string[] = [];
      for (const [k, v] of Object.entries(obj)) {
        if (v === null || v === undefined) continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          highlights.push(`- **${k}**: \`${String(v)}\``);
        } else if (Array.isArray(v)) {
          highlights.push(`- **${k}**: ${v.length} item(s)`);
        }
        if (highlights.length >= 8) break;
      }
      if (highlights.length > 0) {
        const snippet =
          trimmed.length > 900 ? `${trimmed.slice(0, 900)}\n...` : trimmed;
        return `${highlights.join('\n')}\n\n\`\`\`json\n${snippet}\n\`\`\``;
      }
    }
  } catch {
    // Plain text output
  }
  const snippet = trimmed.length > 1000 ? `${trimmed.slice(0, 1000)}\n...` : trimmed;
  return `\`\`\`\n${snippet}\n\`\`\``;
}

function buildDeterministicSummary(
  userQuery: string,
  context: CopilotContext | undefined,
  results: ExecutedToolResult[],
  mcpError: string | null
): string {
  const lines: string[] = [
    '### PulseGrid Telemetry Summary (LLM disabled: `provider=none`)',
    '',
    `Query: "${userQuery.trim()}"`,
  ];
  if (context?.page || context?.entity) {
    const parts = [
      context.page ? `page=${context.page}` : null,
      context.entity ? `${context.entity.type}=${context.entity.id}` : null,
    ].filter(Boolean);
    lines.push(`Context: ${parts.join(', ')}`);
  }
  lines.push('');

  if (results.length === 0) {
    lines.push(
      mcpError
        ? `Unable to retrieve live telemetry from MCP server: ${mcpError}`
        : 'No matching read-only MCP tools were available to query.'
    );
    return lines.join('\n');
  }

  for (const res of results) {
    lines.push(`#### \`${res.name}\` (${res.durationMs}ms${res.isError ? ', error' : ''})`);
    lines.push(summarizeJsonPreview(res.output));
    lines.push('');
  }

  return lines.join('\n').trim();
}

export async function runCopilotChat(
  input: CopilotChatInput,
  deps?: CopilotDeps
): Promise<CopilotChatResult> {
  const startedAt = Date.now();
  const settings = deps?.settings ?? getEffectiveAiSettings();
  const provider = deps?.provider ?? defaultLlmProvider;
  const mcpClient = deps?.mcpClient ?? defaultMcpClient;
  const actionStore = deps?.actionStore ?? defaultActionStore;
  const emit = input.onEvent ?? (() => {});

  const effectiveMode: AiMode = settings.mode ?? (settings.allowWrite ? 'action' : 'readonly');
  const effectiveScopes: readonly AiActionScope[] = settings.scopes ?? DEFAULT_ACTION_SCOPES;
  const effectiveMaxActions = settings.maxActionsPerTurn ?? DEFAULT_MAX_ACTIONS_PER_TURN;

  const recentMessages = input.messages.slice(-MAX_CONVERSATION_MESSAGES);
  const latestUserMessage =
    [...recentMessages].reverse().find((m) => m.role === 'user')?.content ?? '';

  emit({ type: 'status', data: { message: 'Loading PulseGrid MCP tools...' } });

  let availableTools: McpToolInfo[] = [];
  let mcpError: string | null = null;
  try {
    availableTools = await mcpClient.listTools({
      allowWrite: effectiveMode !== 'readonly',
      mode: effectiveMode,
      scopes: effectiveScopes,
      signal: input.signal,
    });
  } catch (err) {
    mcpError = err instanceof Error ? err.message : String(err);
  }

  const toolByName = new Map<string, McpToolInfo>(availableTools.map((t) => [t.name, t]));
  const toolsUsedSet = new Set<string>();
  const toolsUsed: string[] = [];
  const recordToolUsed = (name: string) => {
    if (!toolsUsedSet.has(name)) {
      toolsUsedSet.add(name);
      toolsUsed.push(name);
    }
  };

  let actionsThisTurn = 0;

  const isWriteTool = (name: string): boolean => {
    if (isToolDenylisted(name)) return true;
    if (getToolGuardrail(name) !== undefined) return true;
    const info = toolByName.get(name);
    if (info && info.annotations?.readOnlyHint !== true) return true;
    return false;
  };

  const executeToolCall = async (
    name: string,
    args: Record<string, unknown>,
    id?: string
  ): Promise<ExecutedToolResult> => {
    const callId = id || `call_${crypto.randomBytes(6).toString('hex')}`;
    emit({ type: 'tool_call', data: { id: callId, name, args } });
    recordToolUsed(name);

    const t0 = Date.now();

    if (isWriteTool(name)) {
      const denylisted = isToolDenylisted(name);
      const guardrail = getToolGuardrail(name);
      const scopeAllowed = !denylisted && isWriteToolAllowedByScope(name, effectiveScopes);

      if (denylisted || effectiveMode === 'readonly' || !scopeAllowed) {
        let reason: string;
        if (denylisted) {
          reason = `Tool "${name}" is on the hard safety denylist and cannot be executed by AI Copilot.`;
        } else if (effectiveMode === 'readonly') {
          reason = `Tool "${name}" is blocked because AI Copilot is in READ-ONLY mode.`;
        } else if (!guardrail) {
          reason = `Tool "${name}" is not registered in the AI write guardrail allowlist.`;
        } else {
          reason = `Tool "${name}" requires scope "${guardrail.scope}", which is disabled in AI Settings.`;
        }

        const blockedProposal = actionStore.createProposal({
          tool: name,
          args,
          mode: effectiveMode,
          status: 'blocked',
          error: reason,
        });
        emit({ type: 'action_blocked', data: blockedProposal });
        const output = `[Guardrail Blocked] ${reason}`;
        const durationMs = Date.now() - t0;
        emit({
          type: 'tool_result',
          data: { id: callId, name, output, durationMs, isError: true },
        });
        return { name, args, output, isError: true, durationMs };
      }

      if (effectiveMode === 'plan' || actionsThisTurn >= effectiveMaxActions) {
        const proposal = actionStore.createProposal({
          tool: name,
          args,
          mode: effectiveMode,
          status: 'pending',
        });
        emit({ type: 'action_proposal', data: proposal });
        const output = `Proposed action ${proposal.id} (${name}) for human approval. Present this plan clearly to the user.`;
        const durationMs = Date.now() - t0;
        emit({
          type: 'tool_result',
          data: { id: callId, name, output, durationMs, isError: false },
        });
        return { name, args, output, isError: false, durationMs };
      }

      // ACTION mode: scoped auto-execute within maxActionsPerTurn
      actionsThisTurn += 1;
      try {
        const output = await mcpClient.callTool(name, args, {
          allowWrite: true,
          signal: input.signal,
        });
        const durationMs = Date.now() - t0;
        const isError = output.startsWith('[Tool Error]');
        if (isError) {
          actionStore.createProposal({
            tool: name,
            args,
            mode: effectiveMode,
            status: 'failed',
            error: output,
            resultPreview: buildResultPreview(output),
          });
        } else {
          const parsed = parseToolOutputJson(output);
          const resourceLink = extractResourceLink(name, parsed);
          const executedProposal = actionStore.createProposal({
            tool: name,
            args,
            mode: effectiveMode,
            status: 'executed',
            resultPreview: buildResultPreview(output),
            ...(resourceLink ? { resourceLink } : {}),
          });
          emit({ type: 'action_executed', data: executedProposal });
        }
        emit({
          type: 'tool_result',
          data: { id: callId, name, output, durationMs, isError },
        });
        return { name, args, output, isError, durationMs };
      } catch (err) {
        const durationMs = Date.now() - t0;
        const message = err instanceof Error ? err.message : String(err);
        const output = `[Tool Error] ${message}`;
        actionStore.createProposal({
          tool: name,
          args,
          mode: effectiveMode,
          status: 'failed',
          error: message,
        });
        emit({
          type: 'tool_result',
          data: { id: callId, name, output, durationMs, isError: true },
        });
        return { name, args, output, isError: true, durationMs };
      }
    }

    try {
      const output = await mcpClient.callTool(name, args, {
        allowWrite: false,
        signal: input.signal,
      });
      const durationMs = Date.now() - t0;
      const isError = output.startsWith('[Tool Error]');
      emit({
        type: 'tool_result',
        data: { id: callId, name, output, durationMs, isError },
      });
      return { name, args, output, isError, durationMs };
    } catch (err) {
      const durationMs = Date.now() - t0;
      const message = err instanceof Error ? err.message : String(err);
      const output = `[Tool Error] ${message}`;
      emit({
        type: 'tool_result',
        data: { id: callId, name, output, durationMs, isError: true },
      });
      return { name, args, output, isError: true, durationMs };
    }
  };

  // Provider === 'none': deterministic grounded summary without LLM
  if (settings.provider === 'none') {
    emit({ type: 'status', data: { message: 'Querying live telemetry (LLM disabled)...' } });
    const plan = buildFallbackToolPlan(latestUserMessage, input.context, availableTools);
    const results: ExecutedToolResult[] = [];
    for (const step of plan) {
      if (input.signal?.aborted) break;
      results.push(await executeToolCall(step.name, step.args));
    }
    const answer = buildDeterministicSummary(latestUserMessage, input.context, results, mcpError);
    emit({ type: 'delta', data: { text: answer } });
    const durationMs = Date.now() - startedAt;
    return {
      answer,
      toolsUsed,
      model: 'none',
      durationMs,
    };
  }

  const systemPrompt = buildSystemPrompt(settings, input.context, availableTools);
  const openAiTools = mcpClient.toOpenAiTools(availableTools);

  const llmMessages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    ...recentMessages.map((m) => ({ role: m.role, content: m.content })),
  ];

  let finalAnswer = '';
  let fallbackExecuted = false;
  let completed = false;

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
    if (input.signal?.aborted) {
      throw new Error('Request aborted');
    }

    const isFirstTurn = iteration === 0;
    const bufferedTurn1Deltas: string[] = [];
    let streamedDeltaCount = 0;

    emit({
      type: 'status',
      data: {
        message: isFirstTurn
          ? `Thinking with ${settings.model}...`
          : 'Synthesizing telemetry findings...',
      },
    });

    const result = await provider.chat({
      settings,
      messages: llmMessages,
      tools: openAiTools,
      signal: input.signal,
      onDelta: (text) => {
        if (isFirstTurn) {
          bufferedTurn1Deltas.push(text);
        } else {
          streamedDeltaCount += 1;
          emit({ type: 'delta', data: { text } });
        }
      },
    });

    if (result.toolCalls.length > 0) {
      llmMessages.push({
        role: 'assistant',
        content: result.content || '',
        tool_calls: result.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function' as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
          ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
        })),
      });

      for (const tc of result.toolCalls) {
        const execResult = await executeToolCall(tc.name, tc.arguments, tc.id);
        llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.name,
          content: execResult.output,
        });
      }
      continue;
    }

    // First turn returned 0 tool calls -> run Grounding Fallback Router if tools exist
    if (isFirstTurn && !fallbackExecuted && availableTools.length > 0) {
      fallbackExecuted = true;
      const plan = buildFallbackToolPlan(latestUserMessage, input.context, availableTools);
      if (plan.length > 0) {
        emit({ type: 'status', data: { message: 'Fetching grounded PulseGrid telemetry...' } });
        const sections: string[] = [];
        for (const step of plan) {
          const callId = `fallback_${crypto.randomBytes(4).toString('hex')}`;
          const execResult = await executeToolCall(step.name, step.args, callId);
          sections.push(`### Tool: ${step.name} (${JSON.stringify(step.args)})\n${execResult.output}`);
        }
        llmMessages.push({
          role: 'user',
          content: `Here is live PulseGrid telemetry fetched via MCP for my question above. Answer concisely using ONLY these real numbers and names:\n\n${sections.join('\n\n')}`,
        });
        continue;
      }
    }

    // Final non-tool answer
    if (isFirstTurn) {
      for (const chunk of bufferedTurn1Deltas) {
        emit({ type: 'delta', data: { text: chunk } });
      }
      if (bufferedTurn1Deltas.length === 0 && result.content) {
        emit({ type: 'delta', data: { text: result.content } });
      }
    } else if (streamedDeltaCount === 0 && result.content) {
      emit({ type: 'delta', data: { text: result.content } });
    }
    finalAnswer = result.content;
    completed = true;
    break;
  }

  // If max iterations were consumed purely by tool calls, force one final summary turn without tools
  if (!completed) {
    emit({ type: 'status', data: { message: 'Finalizing grounded summary...' } });
    const summaryResult = await provider.chat({
      settings,
      messages: llmMessages,
      tools: [],
      signal: input.signal,
      onDelta: (text) => emit({ type: 'delta', data: { text } }),
    });
    finalAnswer = summaryResult.content;
  }

  return {
    answer: finalAnswer,
    toolsUsed,
    model: settings.model,
    durationMs: Date.now() - startedAt,
  };
}
