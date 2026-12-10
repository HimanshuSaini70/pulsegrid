export type AiProviderType = 'ollama' | 'openai' | 'none';
export type AiMode = 'readonly' | 'plan' | 'action';
export type AiActionScope =
  | 'dashboards:write'
  | 'alerts:write'
  | 'silences:write'
  | 'uptime:write'
  | 'slos:write'
  | 'modules:write';
export type AiActionRisk = 'low' | 'medium' | 'high';
export type AiActionStatus = 'pending' | 'executed' | 'rejected' | 'blocked' | 'failed';

export interface AiActionProposal {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  scope: AiActionScope;
  risk: AiActionRisk;
  summary: string;
  mode: AiMode;
  status: AiActionStatus;
  resultPreview?: string;
  resourceLink?: string;
  error?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface AiSettings {
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  apiKey: string;
  mode: AiMode;
  scopes: AiActionScope[];
  maxActionsPerTurn: number;
  allowWrite: boolean;
  timeoutMs: number;
  mcpUrl: string;
}

export interface PersistedAiSettingsOverride {
  version: 1;
  savedAt: string;
  provider?: AiProviderType;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  mode?: AiMode;
  scopes?: AiActionScope[];
  maxActionsPerTurn?: number;
  allowWrite?: boolean;
  timeoutMs?: number;
}

export interface MaskedAiSettings {
  provider: AiProviderType;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasApiKey: boolean;
  mode: AiMode;
  scopes: AiActionScope[];
  maxActionsPerTurn: number;
  allowWrite: boolean;
  timeoutMs: number;
  mcpUrl: string;
}

export interface UpdateAiSettingsInput {
  provider?: AiProviderType;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  mode?: AiMode;
  scopes?: AiActionScope[];
  maxActionsPerTurn?: number;
  allowWrite?: boolean;
  timeoutMs?: number;
}

export interface AiStatusResponse {
  provider: AiProviderType;
  model: string;
  baseUrl: string;
  reachable: boolean;
  mcpConnected: boolean;
  toolsCount: number;
  mode: AiMode;
  scopes: AiActionScope[];
  maxActionsPerTurn: number;
  readOnly: boolean;
  pendingActionsCount: number;
}

export interface ChatToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  extra_content?: Record<string, unknown>;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string | Record<string, unknown>;
    };
    extra_content?: Record<string, unknown>;
  }>;
  tool_call_id?: string;
  name?: string;
}

export interface LlmStreamResult {
  content: string;
  toolCalls: LlmToolCall[];
}

export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
  annotations?: McpToolAnnotations;
}

export type CopilotEntityType = 'pod' | 'incident' | 'service' | 'trace' | 'monitor';

export interface CopilotContext {
  page?: string;
  entity?: {
    type: CopilotEntityType;
    id: string;
  };
}

export interface CopilotChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type CopilotSseEvent =
  | { type: 'status'; data: { message: string } }
  | { type: 'tool_call'; data: { id?: string; name: string; args: Record<string, unknown> } }
  | {
      type: 'tool_result';
      data: { id?: string; name: string; output: string; durationMs?: number; isError?: boolean };
    }
  | { type: 'action_proposal'; data: AiActionProposal }
  | { type: 'action_executed'; data: AiActionProposal }
  | { type: 'action_blocked'; data: AiActionProposal }
  | { type: 'delta'; data: { text: string } }
  | {
      type: 'done';
      data: { answer: string; toolsUsed: string[]; model: string; durationMs: number };
    }
  | { type: 'error'; data: { message: string } };

export interface CopilotChatResult {
  answer: string;
  toolsUsed: string[];
  model: string;
  durationMs: number;
}
