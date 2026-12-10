import type { Express, Request, Response } from 'express';
import { SsrfError } from '../collector/ssrfGuard.js';
import {
  AiValidationError,
  buildResultPreview,
  defaultActionStore,
  defaultLlmProvider,
  defaultMcpClient,
  extractResourceLink,
  fetchProviderModels,
  getEffectiveAiSettings,
  getMaskedAiSettings,
  isToolDenylisted,
  parseToolOutputJson,
  probeProviderReachability,
  runCopilotChat,
  updateAiSettings,
  type AiActionStore,
  type CopilotChatMessage,
  type CopilotContext,
  type CopilotEntityType,
  type CopilotMcpClient,
  type LlmProvider,
  type UpdateAiSettingsInput,
} from '../engine/ai/index.js';

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 4000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 8;
const VALID_ENTITY_TYPES = new Set<CopilotEntityType>([
  'pod',
  'incident',
  'service',
  'trace',
  'monitor',
]);

export interface RegisterAiRoutesOptions {
  mcpClient?: CopilotMcpClient;
  provider?: LlmProvider;
  actionStore?: AiActionStore;
  rateLimitMaxPerMinute?: number;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function validateChatBody(raw: unknown):
  | { ok: true; messages: CopilotChatMessage[]; context?: CopilotContext }
  | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  if (!Array.isArray(raw.messages) || raw.messages.length === 0) {
    return { ok: false, error: 'messages must be a non-empty array' };
  }
  if (raw.messages.length > MAX_MESSAGES) {
    return {
      ok: false,
      error: `messages must contain at most ${MAX_MESSAGES} entries`,
    };
  }

  const messages: CopilotChatMessage[] = [];
  for (let i = 0; i < raw.messages.length; i++) {
    const item = raw.messages[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `messages[${i}] must be an object` };
    }
    if (item.role !== 'user' && item.role !== 'assistant') {
      return {
        ok: false,
        error: `messages[${i}].role must be 'user' or 'assistant'`,
      };
    }
    if (typeof item.content !== 'string' || item.content.trim().length === 0) {
      return {
        ok: false,
        error: `messages[${i}].content must be a non-empty string`,
      };
    }
    if (item.content.length > MAX_MESSAGE_CHARS) {
      return {
        ok: false,
        error: `messages[${i}].content exceeds maximum length of ${MAX_MESSAGE_CHARS} characters`,
      };
    }
    messages.push({
      role: item.role,
      content: item.content,
    });
  }

  let context: CopilotContext | undefined;
  if (raw.context !== undefined && raw.context !== null) {
    if (!isPlainObject(raw.context)) {
      return { ok: false, error: 'context must be an object' };
    }
    const parsedContext: CopilotContext = {};
    if (raw.context.page !== undefined) {
      if (typeof raw.context.page !== 'string' || raw.context.page.length > 200) {
        return { ok: false, error: 'context.page must be a string up to 200 characters' };
      }
      if (raw.context.page.trim()) {
        parsedContext.page = raw.context.page.trim();
      }
    }
    if (raw.context.entity !== undefined && raw.context.entity !== null) {
      if (!isPlainObject(raw.context.entity)) {
        return { ok: false, error: 'context.entity must be an object' };
      }
      const entityType = raw.context.entity.type;
      const entityId = raw.context.entity.id;
      if (
        typeof entityType !== 'string' ||
        !VALID_ENTITY_TYPES.has(entityType as CopilotEntityType)
      ) {
        return {
          ok: false,
          error: "context.entity.type must be 'pod', 'incident', 'service', 'trace', or 'monitor'",
        };
      }
      if (typeof entityId !== 'string' || entityId.trim().length === 0 || entityId.length > 300) {
        return {
          ok: false,
          error: 'context.entity.id must be a non-empty string up to 300 characters',
        };
      }
      parsedContext.entity = {
        type: entityType as CopilotEntityType,
        id: entityId.trim(),
      };
    }
    if (parsedContext.page !== undefined || parsedContext.entity !== undefined) {
      context = parsedContext;
    }
  }

  return { ok: true, messages, ...(context ? { context } : {}) };
}

export function registerAiRoutes(app: Express, options?: RegisterAiRoutesOptions): void {
  const mcpClient = options?.mcpClient ?? defaultMcpClient;
  const provider = options?.provider ?? defaultLlmProvider;
  const actionStore = options?.actionStore ?? defaultActionStore;
  const maxRequestsPerMinute = options?.rateLimitMaxPerMinute ?? DEFAULT_RATE_LIMIT_MAX;

  const rateLimitBuckets = new Map<string, number[]>();

  const checkRateLimit = (ip: string): { allowed: boolean; retryAfterSec: number } => {
    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    const timestamps = (rateLimitBuckets.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (timestamps.length >= maxRequestsPerMinute) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
      rateLimitBuckets.set(ip, timestamps);
      return { allowed: false, retryAfterSec };
    }
    timestamps.push(now);
    rateLimitBuckets.set(ip, timestamps);

    // Opportunistic cleanup to keep map bounded
    if (rateLimitBuckets.size > 1000) {
      for (const [k, list] of rateLimitBuckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          rateLimitBuckets.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  };

  app.get('/api/ai/status', async (_req: Request, res: Response) => {
    const settings = getEffectiveAiSettings();
    const [reachable, mcpInfo] = await Promise.all([
      probeProviderReachability(settings),
      (async () => {
        try {
          const tools = await mcpClient.listTools({
            allowWrite: settings.allowWrite,
            mode: settings.mode,
            scopes: settings.scopes,
            signal: AbortSignal.timeout(2500),
          });
          return { mcpConnected: true, toolsCount: tools.length };
        } catch {
          return { mcpConnected: false, toolsCount: 0 };
        }
      })(),
    ]);

    res.json({
      provider: settings.provider,
      model: settings.model,
      baseUrl: settings.baseUrl,
      reachable,
      mcpConnected: mcpInfo.mcpConnected,
      toolsCount: mcpInfo.toolsCount,
      mode: settings.mode,
      scopes: settings.scopes,
      maxActionsPerTurn: settings.maxActionsPerTurn,
      readOnly: settings.mode === 'readonly',
      pendingActionsCount: actionStore.getPendingCount(),
    });
  });

  app.get('/api/ai/models', async (_req: Request, res: Response) => {
    const settings = getEffectiveAiSettings();
    const models = await fetchProviderModels(settings);
    res.json({ models });
  });

  app.get('/api/ai/settings', (_req: Request, res: Response) => {
    res.json({ settings: getMaskedAiSettings() });
  });

  app.put('/api/ai/settings', async (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }

    const body = req.body;
    const input: UpdateAiSettingsInput = {
      ...(body.provider !== undefined ? { provider: body.provider as UpdateAiSettingsInput['provider'] } : {}),
      ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl as string } : {}),
      ...(body.model !== undefined ? { model: body.model as string } : {}),
      ...(body.apiKey !== undefined ? { apiKey: body.apiKey as string } : {}),
      ...(body.mode !== undefined ? { mode: body.mode as UpdateAiSettingsInput['mode'] } : {}),
      ...(body.scopes !== undefined ? { scopes: body.scopes as UpdateAiSettingsInput['scopes'] } : {}),
      ...(body.maxActionsPerTurn !== undefined
        ? { maxActionsPerTurn: body.maxActionsPerTurn as number }
        : {}),
      ...(body.allowWrite !== undefined ? { allowWrite: body.allowWrite as boolean } : {}),
      ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs as number } : {}),
    };

    try {
      const settings = await updateAiSettings(input);
      res.json({ settings });
    } catch (err) {
      if (err instanceof SsrfError) {
        res.status(400).json({ error: err.message, field: 'baseUrl' });
        return;
      }
      if (err instanceof AiValidationError) {
        res.status(400).json({ error: err.message, ...(err.field ? { field: err.field } : {}) });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update AI settings',
      });
    }
  });

  app.get('/api/ai/actions', (_req: Request, res: Response) => {
    res.json({
      pending: actionStore.listPending(),
      audit: actionStore.listAudit(),
    });
  });

  app.post('/api/ai/actions/:id/approve', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const proposal = actionStore.getPending(id);
    if (!proposal) {
      res.status(404).json({ error: `Pending action not found or expired: ${id}` });
      return;
    }
    if (isToolDenylisted(proposal.tool)) {
      const rejected = actionStore.resolvePending(id, {
        status: 'failed',
        error: `Tool "${proposal.tool}" is on the hard safety denylist`,
      });
      res.status(403).json({
        ok: false,
        action: rejected,
        error: `Tool "${proposal.tool}" is on the hard safety denylist`,
      });
      return;
    }

    try {
      const output = await mcpClient.callTool(proposal.tool, proposal.args, {
        allowWrite: true,
        signal: AbortSignal.timeout(30_000),
      });
      const isError = output.startsWith('[Tool Error]');
      if (isError) {
        const failed = actionStore.resolvePending(id, {
          status: 'failed',
          resultPreview: buildResultPreview(output),
          error: output,
        });
        res.status(500).json({
          ok: false,
          action: failed,
          output,
          resourceLink: undefined,
        });
        return;
      }

      const parsed = parseToolOutputJson(output);
      const resourceLink = extractResourceLink(proposal.tool, parsed);
      const executed = actionStore.resolvePending(id, {
        status: 'executed',
        resultPreview: buildResultPreview(output),
        ...(resourceLink ? { resourceLink } : {}),
      });
      res.json({
        ok: true,
        action: executed,
        output,
        resourceLink,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failed = actionStore.resolvePending(id, {
        status: 'failed',
        error: message,
      });
      res.status(500).json({
        ok: false,
        action: failed,
        output: `[Tool Error] ${message}`,
        resourceLink: undefined,
      });
    }
  });

  app.post('/api/ai/actions/:id/reject', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const rejected = actionStore.resolvePending(id, { status: 'rejected' });
    if (!rejected) {
      res.status(404).json({ error: `Pending action not found or expired: ${id}` });
      return;
    }
    res.json({ ok: true, action: rejected });
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const validated = validateChatBody(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const clientIp = getClientIp(req);
    const rateCheck = checkRateLimit(clientIp);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded. Maximum ${maxRequestsPerMinute} AI chat requests per minute.`,
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let closed = false;

    const handleDisconnect = () => {
      if (closed) return;
      if (!res.writableEnded) {
        closed = true;
        abortController.abort(new Error('Client disconnected'));
      }
    };

    req.on('aborted', handleDisconnect);
    res.on('close', handleDisconnect);
    res.on('error', handleDisconnect);

    const sendSse = (event: string, data: unknown) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        handleDisconnect();
      }
    };

    try {
      const result = await runCopilotChat(
        {
          messages: validated.messages,
          context: validated.context,
          signal: abortController.signal,
          onEvent: (ev) => {
            sendSse(ev.type, ev.data);
          },
        },
        {
          mcpClient,
          provider,
          actionStore,
        }
      );

      if (!closed && !res.writableEnded) {
        sendSse('done', result);
      }
    } catch (err) {
      if (!closed && !res.writableEnded && !abortController.signal.aborted) {
        const message = err instanceof Error ? err.message : String(err);
        sendSse('error', { message });
      }
    } finally {
      req.off('aborted', handleDisconnect);
      res.off('close', handleDisconnect);
      res.off('error', handleDisconnect);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });
}
