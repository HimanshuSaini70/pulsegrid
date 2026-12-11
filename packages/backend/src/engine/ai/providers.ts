import crypto from 'node:crypto';
import { resolveApiKey } from './settings.js';
import type {
  AiSettings,
  ChatToolDefinition,
  LlmMessage,
  LlmStreamResult,
  LlmToolCall,
} from './types.js';

const THINK_DISABLE_MODEL_REGEX = /qwen3(?!.*instruct)|deepseek-r1|gpt-oss/i;

export function shouldDisableThink(model: string): boolean {
  return THINK_DISABLE_MODEL_REGEX.test(model);
}

export interface LlmChatRequest {
  settings: AiSettings;
  messages: LlmMessage[];
  tools: ChatToolDefinition[];
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface LlmProvider {
  chat(request: LlmChatRequest): Promise<LlmStreamResult>;
}

function buildCombinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeoutSignal;
  return AbortSignal.any([signal, timeoutSignal]);
}

function parseArgumentsObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { value: parsed };
    } catch {
      return {};
    }
  }
  return {};
}

function toOllamaMessage(msg: LlmMessage): Record<string, unknown> {
  if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
    return {
      role: 'assistant',
      content: msg.content || '',
      tool_calls: msg.tool_calls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: {
          name: tc.function.name,
          arguments: parseArgumentsObject(tc.function.arguments),
        },
      })),
    };
  }
  if (msg.role === 'tool') {
    return {
      role: 'tool',
      content: msg.content,
      ...(msg.name ? { tool_name: msg.name } : {}),
    };
  }
  return {
    role: msg.role,
    content: msg.content,
  };
}

function toOpenAiMessage(msg: LlmMessage): Record<string, unknown> {
  if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
    return {
      role: 'assistant',
      content: msg.content || null,
      tool_calls: msg.tool_calls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: {
          name: tc.function.name,
          arguments:
            typeof tc.function.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function.arguments ?? {}),
        },
        ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
      })),
    };
  }
  if (msg.role === 'tool') {
    return {
      role: 'tool',
      tool_call_id: msg.tool_call_id || 'call_unknown',
      content: msg.content,
    };
  }
  return {
    role: msg.role,
    content: msg.content,
  };
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 600);
  } catch {
    return '';
  }
}

export async function streamOllamaChat(request: LlmChatRequest): Promise<LlmStreamResult> {
  const { settings, messages, tools, signal, onDelta } = request;
  const baseUrl = settings.baseUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/api/chat`;
  const combinedSignal = buildCombinedSignal(signal, settings.timeoutMs);

  const buildPayload = (includeThinkFalse: boolean): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      model: settings.model,
      messages: messages.map(toOllamaMessage),
      stream: true,
      options: {
        temperature: 0.2,
        num_ctx: 8192,
      },
    };
    if (tools.length > 0) {
      payload.tools = tools;
    }
    if (includeThinkFalse) {
      payload.think = false;
    }
    return payload;
  };

  let useThinkFalse = shouldDisableThink(settings.model);
  let res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildPayload(useThinkFalse)),
    signal: combinedSignal,
  });

  if (!res.ok && res.status === 400 && useThinkFalse) {
    const errBody = await readErrorBody(res);
    if (/think/i.test(errBody)) {
      useThinkFalse = false;
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(false)),
        signal: combinedSignal,
      });
    } else {
      throw new Error(`Ollama API error (HTTP 400): ${errBody || res.statusText}`);
    }
  }

  if (!res.ok) {
    const errBody = await readErrorBody(res);
    throw new Error(`Ollama API error (HTTP ${res.status}): ${errBody || res.statusText}`);
  }

  if (!res.body) {
    throw new Error('Ollama response body was empty');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  const toolCalls: LlmToolCall[] = [];

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof parsed.error === 'string' && parsed.error) {
      throw new Error(`Ollama error: ${parsed.error}`);
    }

    const msg = parsed.message as Record<string, unknown> | undefined;
    if (msg && typeof msg === 'object') {
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        content += msg.content;
        onDelta?.(msg.content);
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const rawTc of msg.tool_calls) {
          if (!rawTc || typeof rawTc !== 'object') continue;
          const tc = rawTc as Record<string, unknown>;
          const fn = tc.function as Record<string, unknown> | undefined;
          const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
          if (!name) continue;
          const id =
            typeof tc.id === 'string' && tc.id
              ? tc.id
              : `call_${crypto.randomBytes(6).toString('hex')}`;
          const args = parseArgumentsObject(fn?.arguments);
          toolCalls.push({ id, name, arguments: args });
        }
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return { content, toolCalls };
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error('Request aborted'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Request aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function streamOpenAiChat(request: LlmChatRequest): Promise<LlmStreamResult> {
  const { settings, messages, tools, signal, onDelta } = request;
  const baseUrl = settings.baseUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/chat/completions`;
  const combinedSignal = buildCombinedSignal(signal, settings.timeoutMs);

  const apiKey = resolveApiKey(settings.apiKey);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const payload: Record<string, unknown> = {
    model: settings.model,
    messages: messages.map(toOpenAiMessage),
    stream: true,
    temperature: 0.2,
  };
  if (tools.length > 0) {
    payload.tools = tools;
  }

  const serializedPayload = JSON.stringify(payload);
  let res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: serializedPayload,
    signal: combinedSignal,
  });

  if (res.status === 503) {
    await res.body?.cancel().catch(() => {});
    await sleepWithSignal(2000, combinedSignal);
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: serializedPayload,
      signal: combinedSignal,
    });
  }

  if (res.status === 429 && baseUrl.includes('generativelanguage.googleapis.com') && settings.model !== 'gemini-flash-lite-latest') {
    await res.body?.cancel().catch(() => {});
    const fallbackPayload = JSON.stringify({ ...payload, model: 'gemini-flash-lite-latest' });
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: fallbackPayload,
      signal: combinedSignal,
    });
  }

  if (!res.ok) {
    const errBody = await readErrorBody(res);
    if (res.status === 429) {
      throw new Error(
        `LLM provider rate/quota limit exceeded (HTTP 429). Switch model or provider in AI Settings (e.g., gemini-flash-lite-latest, local Ollama, or 'none' for deterministic telemetry).`
      );
    }
    throw new Error(`OpenAI API error (HTTP ${res.status}): ${errBody || res.statusText}`);
  }

  if (!res.body) {
    throw new Error('OpenAI response body was empty');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let doneMarker = false;

  const toolAcc = new Map<
    number,
    {
      id: string;
      name: string;
      argsRaw: string;
      argsObj?: Record<string, unknown>;
      extra_content?: Record<string, unknown>;
    }
  >();
  const idToSlot = new Map<string, number>();
  let nextSlot = 0;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') {
      doneMarker = true;
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }

    if (parsed.error && typeof parsed.error === 'object') {
      const errObj = parsed.error as Record<string, unknown>;
      throw new Error(
        `OpenAI stream error: ${typeof errObj.message === 'string' ? errObj.message : JSON.stringify(errObj)}`
      );
    }

    const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
    const first = Array.isArray(choices) ? choices[0] : undefined;
    const delta = first?.delta as Record<string, unknown> | undefined;
    if (!delta || typeof delta !== 'object') return;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      onDelta?.(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const rawFrag of delta.tool_calls) {
        if (!rawFrag || typeof rawFrag !== 'object') continue;
        const frag = rawFrag as Record<string, unknown>;
        const fragId = typeof frag.id === 'string' && frag.id ? frag.id : '';
        const rawIdx = typeof frag.index === 'number' ? frag.index : undefined;

        let slot: number;
        if (fragId && idToSlot.has(fragId)) {
          slot = idToSlot.get(fragId)!;
        } else if (rawIdx !== undefined) {
          const atIdx = toolAcc.get(rawIdx);
          if (atIdx && fragId && atIdx.id && atIdx.id !== fragId) {
            // Provider (e.g. Gemini) reused index=0 for distinct parallel tool calls
            slot = nextSlot++;
            while (toolAcc.has(slot)) slot = nextSlot++;
          } else {
            slot = rawIdx;
            if (slot >= nextSlot) nextSlot = slot + 1;
          }
        } else {
          // Omitted index: new tool call if fragId is present, else append to latest slot
          if (fragId || toolAcc.size === 0) {
            slot = nextSlot++;
          } else {
            slot = Math.max(0, nextSlot - 1);
          }
        }

        const existing = toolAcc.get(slot) ?? { id: '', name: '', argsRaw: '' };
        if (fragId) {
          existing.id = fragId;
          idToSlot.set(fragId, slot);
        }
        if (frag.extra_content && typeof frag.extra_content === 'object' && !Array.isArray(frag.extra_content)) {
          existing.extra_content = frag.extra_content as Record<string, unknown>;
        }
        const fn = frag.function as Record<string, unknown> | undefined;
        if (fn && typeof fn === 'object') {
          if (typeof fn.name === 'string') {
            existing.name += fn.name;
          }
          if (typeof fn.arguments === 'string') {
            existing.argsRaw += fn.arguments;
          } else if (fn.arguments && typeof fn.arguments === 'object' && !Array.isArray(fn.arguments)) {
            existing.argsObj = fn.arguments as Record<string, unknown>;
          }
        }
        toolAcc.set(slot, existing);
      }
    }
  };

  try {
    while (!doneMarker) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        if (doneMarker) break;
        newlineIdx = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (!doneMarker && buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls: LlmToolCall[] = Array.from(toolAcc.entries())
    .sort(([a], [b]) => a - b)
    .filter(([, entry]) => entry.name.trim().length > 0)
    .map(([, entry]) => ({
      id: entry.id || `call_${crypto.randomBytes(6).toString('hex')}`,
      name: entry.name.trim(),
      arguments: entry.argsObj ?? parseArgumentsObject(entry.argsRaw),
      ...(entry.extra_content ? { extra_content: entry.extra_content } : {}),
    }));

  return { content, toolCalls };
}

export const defaultLlmProvider: LlmProvider = {
  async chat(request: LlmChatRequest): Promise<LlmStreamResult> {
    if (request.settings.provider === 'ollama') {
      return streamOllamaChat(request);
    }
    if (request.settings.provider === 'openai') {
      return streamOpenAiChat(request);
    }
    return { content: '', toolCalls: [] };
  },
};

export async function probeProviderReachability(settings: AiSettings): Promise<boolean> {
  if (settings.provider === 'none' || !settings.baseUrl) {
    return false;
  }
  const baseUrl = settings.baseUrl.replace(/\/+$/, '');
  try {
    if (settings.provider === 'ollama') {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    }
    if (settings.provider === 'openai') {
      const headers: Record<string, string> = {};
      const apiKey = resolveApiKey(settings.apiKey);
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    }
    return false;
  } catch {
    return false;
  }
}

export async function fetchProviderModels(settings: AiSettings): Promise<string[]> {
  if (settings.provider === 'none' || !settings.baseUrl) {
    return [];
  }
  const baseUrl = settings.baseUrl.replace(/\/+$/, '');
  try {
    if (settings.provider === 'ollama') {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      const list = Array.isArray(data.models) ? data.models : [];
      const names = list
        .map((m) => (typeof m.name === 'string' ? m.name : typeof m.model === 'string' ? m.model : ''))
        .filter((s) => s.length > 0);
      return Array.from(new Set(names));
    }
    if (settings.provider === 'openai') {
      const headers: Record<string, string> = {};
      const apiKey = resolveApiKey(settings.apiKey);
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        data?: Array<{ id?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      };
      const items = Array.isArray(data.data)
        ? data.data.map((m) => m.id || '')
        : Array.isArray(data.models)
          ? data.models.map((m) => m.id || m.name || '')
          : [];
      return Array.from(new Set(items.filter((s) => s.length > 0)));
    }
    return [];
  } catch {
    return [];
  }
}
