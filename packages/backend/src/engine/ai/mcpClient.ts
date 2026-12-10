import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { isToolDenylisted, isWriteToolAllowedByScope } from './guardrails.js';
import { DEFAULT_ACTION_SCOPES, DEFAULT_MCP_URL } from './settings.js';
import type { AiActionScope, AiMode, ChatToolDefinition, McpToolInfo } from './types.js';

export const MCP_TOOLS_CACHE_TTL_MS = 60_000;
export const MAX_TOOL_OUTPUT_CHARS = 3500;

export function getConfiguredMcpUrl(): string {
  const raw = process.env.PULSEGRID_MCP_URL?.trim() || DEFAULT_MCP_URL;
  return raw.replace(/\/+$/, '');
}

function sanitizeSchemaNode(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return { type: 'object', properties: {} };
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (key === '$schema') continue;
    if (key === 'properties' && val && typeof val === 'object' && !Array.isArray(val)) {
      const props: Record<string, unknown> = {};
      for (const [propKey, propVal] of Object.entries(val as Record<string, unknown>)) {
        props[propKey] = sanitizeSchemaNode(propVal);
      }
      out.properties = props;
    } else if (key === 'items' && val && typeof val === 'object' && !Array.isArray(val)) {
      out.items = sanitizeSchemaNode(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function mcpToolToOpenAiTool(tool: McpToolInfo): ChatToolDefinition {
  const schema = sanitizeSchemaNode(tool.inputSchema);
  if (schema.type !== 'object') {
    schema.type = 'object';
  }
  if (!schema.properties || typeof schema.properties !== 'object') {
    schema.properties = {};
  }
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || tool.title || tool.name,
      parameters: schema,
    },
  };
}

export interface FilterToolsOptions {
  allowWrite?: boolean;
  mode?: AiMode;
  scopes?: readonly AiActionScope[];
  allowedToolNames?: ReadonlySet<string>;
}

export function filterAllowedTools(
  tools: McpToolInfo[],
  allowWriteOrOptions: boolean | FilterToolsOptions
): McpToolInfo[] {
  const opts: FilterToolsOptions =
    typeof allowWriteOrOptions === 'boolean'
      ? { allowWrite: allowWriteOrOptions }
      : allowWriteOrOptions;

  return tools.filter((tool) => {
    if (isToolDenylisted(tool.name)) {
      return false;
    }
    if (tool.annotations?.readOnlyHint === true) {
      return true;
    }
    if (opts.allowedToolNames) {
      return opts.allowedToolNames.has(tool.name);
    }
    if (opts.mode !== undefined) {
      if (opts.mode === 'readonly') {
        return false;
      }
      return isWriteToolAllowedByScope(tool.name, opts.scopes ?? DEFAULT_ACTION_SCOPES);
    }
    return Boolean(opts.allowWrite);
  });
}

export function truncateToolOutput(text: string, maxChars = MAX_TOOL_OUTPUT_CHARS): string {
  if (text.length <= maxChars) return text;
  const approxPrefix = Math.max(0, maxChars - 64);
  const notice = `\n... [truncated ${text.length - approxPrefix} of ${text.length} chars]`;
  const sliceLen = Math.max(0, maxChars - notice.length);
  const finalNotice = `\n... [truncated ${text.length - sliceLen} of ${text.length} chars]`;
  if (sliceLen + finalNotice.length <= maxChars) {
    return `${text.slice(0, sliceLen)}${finalNotice}`;
  }
  return `${text.slice(0, Math.max(0, maxChars - 16))}\n... [truncated]`;
}

export class PulseGridMcpClient {
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;
  private connectedUrl: string | null = null;
  private connectPromise: Promise<Client> | null = null;

  private cachedRawTools: McpToolInfo[] | null = null;
  private cacheFetchedAt = 0;
  private cacheUrl: string | null = null;

  public isConnected(): boolean {
    return this.client !== null && this.connectedUrl === getConfiguredMcpUrl();
  }

  public async reset(): Promise<void> {
    const oldTransport = this.transport;
    const oldClient = this.client;
    this.client = null;
    this.transport = null;
    this.connectedUrl = null;
    this.connectPromise = null;
    try {
      await oldClient?.close();
    } catch {
      // ignore close errors
    }
    try {
      await oldTransport?.close();
    } catch {
      // ignore transport close errors
    }
  }

  public clearCache(): void {
    this.cachedRawTools = null;
    this.cacheFetchedAt = 0;
    this.cacheUrl = null;
  }

  private async ensureConnected(signal?: AbortSignal): Promise<Client> {
    const targetUrl = getConfiguredMcpUrl();
    if (this.client && this.connectedUrl === targetUrl) {
      return this.client;
    }

    if (this.connectedUrl && this.connectedUrl !== targetUrl) {
      await this.reset();
      this.clearCache();
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = (async () => {
      const token = process.env.PULSEGRID_API_TOKEN?.trim();
      const requestInit: RequestInit | undefined = token
        ? { headers: { Authorization: `Bearer ${token}` } }
        : undefined;

      const transport = new StreamableHTTPClientTransport(
        new URL(targetUrl),
        requestInit ? { requestInit } : undefined
      );
      const client = new Client({
        name: 'pulsegrid-ai-copilot',
        version: '1.0.0',
      });

      transport.onerror = () => {
        if (this.transport === transport) {
          this.client = null;
          this.transport = null;
          this.connectedUrl = null;
        }
      };
      transport.onclose = () => {
        if (this.transport === transport) {
          this.client = null;
          this.transport = null;
          this.connectedUrl = null;
        }
      };

      await client.connect(transport, signal ? { signal } : undefined);
      this.client = client;
      this.transport = transport;
      this.connectedUrl = targetUrl;
      return client;
    })();

    try {
      return await this.connectPromise;
    } catch (err) {
      this.client = null;
      this.transport = null;
      this.connectedUrl = null;
      throw err;
    } finally {
      this.connectPromise = null;
    }
  }

  private async withReconnect<T>(
    operation: (client: Client) => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    const client = await this.ensureConnected(signal);
    try {
      return await operation(client);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      // Reset and retry once on transport/session failure
      await this.reset();
      const reconnected = await this.ensureConnected(signal);
      return await operation(reconnected);
    }
  }

  private async listRawTools(options?: {
    forceRefresh?: boolean;
    signal?: AbortSignal;
  }): Promise<McpToolInfo[]> {
    const targetUrl = getConfiguredMcpUrl();
    const now = Date.now();
    if (
      !options?.forceRefresh &&
      this.cachedRawTools !== null &&
      this.cacheUrl === targetUrl &&
      now - this.cacheFetchedAt < MCP_TOOLS_CACHE_TTL_MS
    ) {
      return this.cachedRawTools;
    }

    const result = await this.withReconnect(
      (client) => client.listTools(undefined, options?.signal ? { signal: options.signal } : undefined),
      options?.signal
    );

    const tools: McpToolInfo[] = (result.tools || []).map((t) => ({
      name: t.name,
      ...(t.title ? { title: t.title } : {}),
      ...(t.description ? { description: t.description } : {}),
      inputSchema: (t.inputSchema ?? { type: 'object', properties: {} }) as McpToolInfo['inputSchema'],
      ...(t.annotations ? { annotations: t.annotations } : {}),
    }));

    this.cachedRawTools = tools;
    this.cacheFetchedAt = Date.now();
    this.cacheUrl = targetUrl;
    return tools;
  }

  public async listTools(options?: {
    allowWrite?: boolean;
    mode?: AiMode;
    scopes?: readonly AiActionScope[];
    allowedToolNames?: ReadonlySet<string>;
    forceRefresh?: boolean;
    signal?: AbortSignal;
  }): Promise<McpToolInfo[]> {
    const raw = await this.listRawTools({
      forceRefresh: options?.forceRefresh,
      signal: options?.signal,
    });
    return filterAllowedTools(raw, {
      allowWrite: options?.allowWrite,
      mode: options?.mode,
      scopes: options?.scopes,
      allowedToolNames: options?.allowedToolNames,
    });
  }

  public toOpenAiTools(tools: McpToolInfo[]): ChatToolDefinition[] {
    return tools.map(mcpToolToOpenAiTool);
  }

  public async callTool(
    name: string,
    args: Record<string, unknown> = {},
    options?: { allowWrite?: boolean; signal?: AbortSignal }
  ): Promise<string> {
    if (isToolDenylisted(name)) {
      throw new Error(`Tool "${name}" is blocked by PulseGrid AI safety denylist`);
    }
    const allowWrite = Boolean(options?.allowWrite);
    const rawTools = await this.listRawTools({ signal: options?.signal });
    const tool = rawTools.find((t) => t.name === name);
    if (!tool) {
      throw new Error(`Unknown MCP tool: ${name}`);
    }
    if (!allowWrite && tool.annotations?.readOnlyHint !== true) {
      throw new Error(`Tool "${name}" is blocked because AI Copilot is in read-only mode`);
    }

    const result = await this.withReconnect(
      (client) =>
        client.callTool(
          { name, arguments: args },
          undefined,
          options?.signal ? { signal: options.signal } : undefined
        ),
      options?.signal
    );

    const chunks: string[] = [];
    if (Array.isArray(result.content)) {
      for (const block of result.content) {
        if (block && typeof block === 'object') {
          if (block.type === 'text' && typeof block.text === 'string') {
            chunks.push(block.text);
          } else if (
            block.type === 'resource' &&
            'resource' in block &&
            block.resource &&
            typeof block.resource === 'object' &&
            'text' in block.resource &&
            typeof block.resource.text === 'string'
          ) {
            chunks.push(block.resource.text);
          } else {
            chunks.push(JSON.stringify(block));
          }
        }
      }
    } else if ('toolResult' in result) {
      chunks.push(
        typeof result.toolResult === 'string'
          ? result.toolResult
          : JSON.stringify(result.toolResult, null, 2)
      );
    }

    let joined = chunks.join('\n').trim();
    if (!joined && 'structuredContent' in result && result.structuredContent) {
      joined = JSON.stringify(result.structuredContent, null, 2);
    }
    if (result.isError) {
      joined = joined ? `[Tool Error] ${joined}` : `[Tool Error] Tool ${name} failed`;
    }
    return truncateToolOutput(joined || '(empty tool output)');
  }
}

export const defaultMcpClient = new PulseGridMcpClient();
