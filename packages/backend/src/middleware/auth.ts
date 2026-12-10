import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function getConfiguredApiToken(): string | null {
  const token = process.env.PULSEGRID_API_TOKEN?.trim();
  return token && token.length > 0 ? token : null;
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      const val = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

function isSseRoute(req: Request): boolean {
  if (req.method !== 'GET') return false;
  return (
    req.path === '/stream' ||
    /^\/k8s\/pods\/[^/]+\/[^/]+\/logs\/stream$/.test(req.path)
  );
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  const cookieToken = parseCookieValue(req.headers.cookie, 'pg_token');
  if (cookieToken) {
    return cookieToken;
  }

  if (isSseRoute(req)) {
    const queryToken = req.query.token;
    if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
      return queryToken.trim();
    }
  }

  return null;
}

export function isRequestAuthenticated(req: Request, expectedToken: string): boolean {
  const provided = extractTokenFromRequest(req);
  if (!provided) return false;
  return timingSafeEquals(provided, expectedToken);
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const expected = getConfiguredApiToken();
  if (!expected) {
    next();
    return;
  }

  if (req.method === 'OPTIONS') {
    next();
    return;
  }

  if (req.path === '/health' || req.path === '/auth/check') {
    next();
    return;
  }

  if (isRequestAuthenticated(req, expected)) {
    next();
    return;
  }

  res.status(401).json({ error: 'unauthorized' });
}
