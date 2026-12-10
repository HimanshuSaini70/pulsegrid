import http from 'node:http';
import https from 'node:https';
import type { Request, Response } from 'express';
import { LogLine } from '../types.js';
import { getK8sPodDetail, getK8sRequestConfig, K8sClientConfig } from './k8sCollector.js';

const LOG_FETCH_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_STREAMS = 10;
const STREAM_PING_INTERVAL_MS = 15_000;
const STREAM_MAX_DURATION_MS = 15 * 60 * 1000;

let activeLogStreams = 0;

export class K8sLogsError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function classifyLogLevel(
  rawText: string,
  jsonObj?: Record<string, unknown>
): LogLine['level'] {
  if (jsonObj) {
    const rawLevel = jsonObj.level ?? jsonObj.severity ?? jsonObj.severityText;
    if (typeof rawLevel === 'string' && rawLevel.trim()) {
      const upper = rawLevel.trim().toUpperCase();
      if (/ERROR|FATAL|CRIT|PANIC|ERR/.test(upper)) return 'ERROR';
      if (/WARN/.test(upper)) return 'WARN';
      if (/DEBUG|TRACE/.test(upper)) return 'DEBUG';
      if (/INFO/.test(upper)) return 'INFO';
    }
  }

  if (/error|fatal|exception|panic/i.test(rawText)) return 'ERROR';
  if (/warn/i.test(rawText)) return 'WARN';
  if (/debug|trace/i.test(rawText)) return 'DEBUG';
  if (/info/i.test(rawText)) return 'INFO';
  return 'UNKNOWN';
}

export function parseK8sLogLine(rawLine: string): LogLine {
  const cleaned = rawLine.replace(/\r$/, '');
  const tsMatch =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+(.*)$/.exec(
      cleaned
    );

  const ts = tsMatch ? tsMatch[1] : new Date().toISOString();
  const content = tsMatch ? tsMatch[2] : cleaned;
  const trimmed = content.trim();

  let jsonObj: Record<string, unknown> | undefined;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        jsonObj = parsed as Record<string, unknown>;
      }
    } catch {
      // Plain text or malformed JSON line; treat as raw text.
    }
  }

  let traceId: string | undefined;
  if (jsonObj) {
    const rawTraceId = jsonObj.trace_id ?? jsonObj.traceId;
    if (typeof rawTraceId === 'string' && rawTraceId.trim().length > 0) {
      traceId = rawTraceId.trim();
    }
  }

  const level = classifyLogLevel(content, jsonObj);

  return {
    ts,
    line: content,
    level,
    ...(traceId ? { traceId } : {}),
    ...(jsonObj ? { json: jsonObj } : {}),
  };
}

function buildK8sLogPath(options: {
  namespace: string;
  name: string;
  container?: string;
  tailLines: number;
  sinceSeconds?: number;
  follow?: boolean;
}): string {
  const params = new URLSearchParams({
    timestamps: 'true',
    tailLines: String(options.tailLines),
  });
  if (options.container) {
    params.set('container', options.container);
  }
  if (options.sinceSeconds !== undefined && options.sinceSeconds > 0) {
    params.set('sinceSeconds', String(options.sinceSeconds));
  }
  if (options.follow) {
    params.set('follow', 'true');
  }
  return `/api/v1/namespaces/${encodeURIComponent(options.namespace)}/pods/${encodeURIComponent(options.name)}/log?${params.toString()}`;
}

function resolveContainerName(
  namespace: string,
  name: string,
  requestedContainer?: string
): string {
  const trimmed = (requestedContainer || '').trim();
  if (trimmed) return trimmed;
  const detail = getK8sPodDetail(namespace, name);
  return detail?.pod.containers[0]?.name || '';
}

function buildUpstreamRequest(
  config: K8sClientConfig,
  apiPath: string,
  timeoutMs: number | undefined,
  onResponse: (res: http.IncomingMessage) => void
): http.ClientRequest {
  const targetUrl = new URL(`${config.baseUrl}${apiPath}`);
  const isHttps = targetUrl.protocol === 'https:';
  const transport = isHttps ? https : http;

  const headers: Record<string, string> = {
    Accept: 'text/plain, */*',
  };
  if (config.readToken) {
    const token = config.readToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  return transport.request(
    targetUrl,
    {
      method: 'GET',
      headers,
      ...(timeoutMs ? { timeout: timeoutMs } : {}),
      ...(isHttps && config.caCert ? { ca: config.caCert } : {}),
    },
    onResponse
  );
}

function extractK8sErrorMessage(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: string };
    if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Ignore non-JSON error body
  }
  return body.trim().slice(0, 240) || `Kubernetes API returned HTTP ${status}`;
}

export async function fetchK8sPodLogs(options: {
  namespace: string;
  name: string;
  container?: string;
  tailLines?: number;
  sinceSeconds?: number;
}): Promise<{ container: string; lines: LogLine[] }> {
  const config = getK8sRequestConfig();
  if (config.mode === 'disabled') {
    throw new K8sLogsError(503, 'Kubernetes collector is disabled or unreachable');
  }

  const resolvedContainer = resolveContainerName(
    options.namespace,
    options.name,
    options.container
  );
  const tailLines = Math.min(5000, Math.max(1, Math.floor(options.tailLines ?? 200)));
  const sinceSeconds =
    options.sinceSeconds !== undefined && Number.isFinite(options.sinceSeconds)
      ? Math.max(1, Math.floor(options.sinceSeconds))
      : undefined;

  const apiPath = buildK8sLogPath({
    namespace: options.namespace,
    name: options.name,
    container: resolvedContainer || undefined,
    tailLines,
    sinceSeconds,
    follow: false,
  });

  const rawText = await new Promise<string>((resolve, reject) => {
    let req: http.ClientRequest;
    try {
      req = buildUpstreamRequest(config, apiPath, LOG_FETCH_TIMEOUT_MS, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            const msg = extractK8sErrorMessage(status, body);
            reject(new K8sLogsError(status === 404 ? 404 : status >= 400 && status < 500 ? status : 502, msg));
            return;
          }
          resolve(body);
        });
      });
    } catch (err) {
      reject(new K8sLogsError(500, (err as Error).message));
      return;
    }

    req.on('timeout', () => {
      req.destroy(new K8sLogsError(504, 'Kubernetes pod logs request timed out'));
    });
    req.on('error', (err) => {
      if (err instanceof K8sLogsError) {
        reject(err);
      } else {
        reject(new K8sLogsError(502, err.message));
      }
    });
    req.end();
  });

  const lines = rawText
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map(parseK8sLogLine);

  return {
    container: resolvedContainer,
    lines,
  };
}

export function streamK8sPodLogs(
  req: Request,
  res: Response,
  options: {
    namespace: string;
    name: string;
    container?: string;
    tailLines?: number;
  }
): void {
  const config = getK8sRequestConfig();
  if (config.mode === 'disabled') {
    res.status(503).json({ error: 'Kubernetes collector is disabled or unreachable' });
    return;
  }

  if (activeLogStreams >= MAX_CONCURRENT_STREAMS) {
    res.status(429).json({ error: 'Too many active log streams' });
    return;
  }

  const resolvedContainer = resolveContainerName(
    options.namespace,
    options.name,
    options.container
  );
  const tailLines = Math.min(500, Math.max(1, Math.floor(options.tailLines ?? 50)));
  const apiPath = buildK8sLogPath({
    namespace: options.namespace,
    name: options.name,
    container: resolvedContainer || undefined,
    tailLines,
    follow: true,
  });

  activeLogStreams += 1;
  let cleanedUp = false;
  let sseStarted = false;
  let upstreamReq: http.ClientRequest | null = null;
  let pingTimer: NodeJS.Timeout | null = null;
  let maxDurationTimer: NodeJS.Timeout | null = null;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    activeLogStreams = Math.max(0, activeLogStreams - 1);
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (upstreamReq && !upstreamReq.destroyed) {
      upstreamReq.destroy();
    }
  };

  req.on('close', () => {
    cleanup();
  });

  try {
    upstreamReq = buildUpstreamRequest(config, apiPath, undefined, (upstreamRes) => {
      const status = upstreamRes.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        const chunks: Buffer[] = [];
        upstreamRes.on('data', (c: Buffer) => chunks.push(c));
        upstreamRes.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf-8');
          const msg = extractK8sErrorMessage(status, body);
          cleanup();
          if (!res.headersSent) {
            res
              .status(status === 404 ? 404 : status >= 400 && status < 500 ? status : 502)
              .json({ error: msg });
          }
        });
        return;
      }

      if (cleanedUp) {
        upstreamRes.destroy();
        return;
      }

      sseStarted = true;
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      let lineBuffer = '';

      const emitLine = (rawLine: string) => {
        if (!rawLine || cleanedUp) return;
        const parsed = parseK8sLogLine(rawLine);
        res.write(`event: log\ndata: ${JSON.stringify(parsed)}\n\n`);
      };

      upstreamRes.on('data', (chunk: Buffer) => {
        if (cleanedUp) return;
        lineBuffer += chunk.toString('utf-8');
        let nlIdx = lineBuffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = lineBuffer.slice(0, nlIdx);
          lineBuffer = lineBuffer.slice(nlIdx + 1);
          emitLine(line);
          nlIdx = lineBuffer.indexOf('\n');
        }
      });

      upstreamRes.on('end', () => {
        if (cleanedUp) return;
        if (lineBuffer.trim().length > 0) {
          emitLine(lineBuffer);
          lineBuffer = '';
        }
        res.write('event: end\ndata: {"reason":"stream_ended"}\n\n');
        cleanup();
        res.end();
      });

      upstreamRes.on('error', () => {
        if (cleanedUp) return;
        res.write('event: end\ndata: {"reason":"upstream_error"}\n\n');
        cleanup();
        res.end();
      });

      pingTimer = setInterval(() => {
        if (!cleanedUp) {
          res.write('event: ping\ndata: {}\n\n');
        }
      }, STREAM_PING_INTERVAL_MS);

      maxDurationTimer = setTimeout(() => {
        if (!cleanedUp) {
          res.write('event: end\ndata: {"reason":"max_duration_reached"}\n\n');
          cleanup();
          res.end();
        }
      }, STREAM_MAX_DURATION_MS);
    });
  } catch (err) {
    cleanup();
    if (!res.headersSent) {
      res.status(500).json({ error: (err as Error).message });
    }
    return;
  }

  upstreamReq.on('error', (err) => {
    if (cleanedUp) return;
    cleanup();
    if (!sseStarted && !res.headersSent) {
      res.status(502).json({ error: err.message });
    } else if (sseStarted && !res.writableEnded) {
      res.write('event: end\ndata: {"reason":"upstream_error"}\n\n');
      res.end();
    }
  });

  upstreamReq.end();
}
