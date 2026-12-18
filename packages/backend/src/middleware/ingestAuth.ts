import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { verifyApiKeyToken } from '../engine/iam/index.js';

/**
 * Optional authentication for the OTLP ingest endpoints (`/v1/traces`, `/v1/logs`, `/v1/metrics`).
 *
 * Disabled by default so existing agents/collectors keep working. Enable with
 * `PULSEGRID_INGEST_AUTH=true`; requests must then carry either
 *   - `Authorization: Bearer <token>`, or
 *   - `x-pulsegrid-key: <token>`
 * where `<token>` is the static `PULSEGRID_INGEST_TOKEN` value or a valid, unexpired
 * scoped IAM API key (`pgk_...`).
 */

export const INGEST_AUTH_ERROR = 'Ingest authentication required';
export const INGEST_KEY_HEADER = 'x-pulsegrid-key';

/** Positive API-key verifications are cached briefly so high-rate exporters don't hit IAM state on every batch. */
const API_KEY_CACHE_TTL_MS = 30_000;
const API_KEY_CACHE_MAX_ENTRIES = 1_000;
const apiKeyCache = new Map<string, number>();

let startupWarningEmitted = false;

export function isIngestAuthEnabled(): boolean {
  return process.env.PULSEGRID_INGEST_AUTH?.trim().toLowerCase() === 'true';
}

function getStaticIngestToken(): string | null {
  const token = process.env.PULSEGRID_INGEST_TOKEN?.trim();
  return token && token.length > 0 ? token : null;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf-8').digest();
}

/** Constant-time comparison that does not leak the expected token length. */
function tokensEqual(provided: string, expected: string): boolean {
  return crypto.timingSafeEqual(sha256(provided), sha256(expected));
}

export function extractIngestToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1] && match[1].trim()) {
      return match[1].trim();
    }
  }

  const keyHeader = req.headers[INGEST_KEY_HEADER];
  const rawKey = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
  if (typeof rawKey === 'string' && rawKey.trim()) {
    return rawKey.trim();
  }

  return null;
}

function verifyApiKeyCached(token: string): boolean {
  const cacheKey = sha256(token).toString('hex');
  const now = Date.now();
  const cachedUntil = apiKeyCache.get(cacheKey);
  if (cachedUntil !== undefined) {
    if (cachedUntil > now) return true;
    apiKeyCache.delete(cacheKey);
  }

  if (!verifyApiKeyToken(token)) {
    return false;
  }

  if (apiKeyCache.size >= API_KEY_CACHE_MAX_ENTRIES) {
    for (const [key, expiry] of apiKeyCache) {
      if (expiry <= now) apiKeyCache.delete(key);
    }
    if (apiKeyCache.size >= API_KEY_CACHE_MAX_ENTRIES) {
      const oldest = apiKeyCache.keys().next().value;
      if (oldest !== undefined) apiKeyCache.delete(oldest);
    }
  }
  apiKeyCache.set(cacheKey, now + API_KEY_CACHE_TTL_MS);
  return true;
}

export function verifyIngestToken(token: string | null): boolean {
  if (!token) return false;

  const staticToken = getStaticIngestToken();
  if (staticToken && tokensEqual(token, staticToken)) {
    return true;
  }

  if (token.startsWith('pgk_')) {
    try {
      return verifyApiKeyCached(token);
    } catch (err) {
      console.error('[PulseGrid Ingest] API key verification failed:', err);
      return false;
    }
  }

  return false;
}

/** Clears cached API-key verifications (e.g. after key rotation in tests or admin tooling). */
export function resetIngestAuthCache(): void {
  apiKeyCache.clear();
}

export function ingestAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isIngestAuthEnabled()) {
    next();
    return;
  }

  if (verifyIngestToken(extractIngestToken(req))) {
    next();
    return;
  }

  res.setHeader('WWW-Authenticate', 'Bearer realm="pulsegrid-ingest"');
  res.status(401).json({ error: INGEST_AUTH_ERROR });
}

/** Emits one-time startup diagnostics about the ingest auth posture. */
export function logIngestAuthPosture(): void {
  if (startupWarningEmitted) return;
  startupWarningEmitted = true;

  if (!isIngestAuthEnabled()) {
    if (process.env.PULSEGRID_AUTH_REQUIRED === 'true') {
      console.warn(
        '[PulseGrid Ingest] WARNING: PULSEGRID_AUTH_REQUIRED=true but OTLP ingest (/v1/traces, /v1/logs, /v1/metrics) ' +
          'is unauthenticated. Set PULSEGRID_INGEST_AUTH=true and PULSEGRID_INGEST_TOKEN (or use pgk_ API keys) to protect it.'
      );
    }
    return;
  }

  if (!getStaticIngestToken()) {
    console.warn(
      '[PulseGrid Ingest] PULSEGRID_INGEST_AUTH=true without PULSEGRID_INGEST_TOKEN: only scoped pgk_ API keys are accepted for OTLP ingest.'
    );
  }
}
