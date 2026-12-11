import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  type AuthenticatedPrincipal,
  type IamPermission,
  recordAuditEvent,
  verifyApiKeyToken,
  verifySessionToken,
} from '../engine/iam/index.js';

export interface AuthedRequest extends Request {
  iamUser?: AuthenticatedPrincipal;
}

export function getConfiguredApiToken(): string | null {
  const token = process.env.PULSEGRID_API_TOKEN?.trim();
  return token && token.length > 0 ? token : null;
}

export function isAuthRequired(): boolean {
  return process.env.PULSEGRID_AUTH_REQUIRED === 'true' || Boolean(getConfiguredApiToken());
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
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

function isPublicAuthPath(pathname: string): boolean {
  const p = pathname.startsWith('/api/') ? pathname.slice(4) : pathname;
  return (
    p === '/health' ||
    p === '/auth/check' ||
    p === '/auth/me' ||
    p === '/auth/login' ||
    p === '/auth/register' ||
    p === '/auth/logout' ||
    p.startsWith('/auth/oauth/') ||
    p.startsWith('/auth/saml/')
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

export function resolveIamPrincipal(req: Request): AuthenticatedPrincipal | null {
  const authed = req as AuthedRequest;
  if (authed.iamUser) return authed.iamUser;

  const headers = req.headers || {};
  const authHeader = headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1]) {
      const bearer = match[1].trim();
      if (bearer.startsWith('pgk_')) {
        const principal = verifyApiKeyToken(bearer);
        if (principal) {
          authed.iamUser = principal;
          return principal;
        }
      } else if (bearer.split('.').length === 3) {
        const principal = verifySessionToken(bearer);
        if (principal) {
          authed.iamUser = principal;
          return principal;
        }
      }
    }
  }

  const sessionCookie = parseCookieValue(headers.cookie, 'pg_session');
  if (sessionCookie) {
    const principal = verifySessionToken(sessionCookie);
    if (principal) {
      authed.iamUser = principal;
      return principal;
    }
  }

  return null;
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  try {
    resolveIamPrincipal(req);
  } catch {
    // Ignore malformed credentials during passive resolution
  }

  if (req.method === 'OPTIONS') {
    next();
    return;
  }

  if (isPublicAuthPath(req.path || '')) {
    next();
    return;
  }

  const authed = req as AuthedRequest;
  const expected = getConfiguredApiToken();

  if (expected) {
    if (isRequestAuthenticated(req, expected) || authed.iamUser) {
      next();
      return;
    }
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  if (process.env.PULSEGRID_AUTH_REQUIRED === 'true') {
    if (authed.iamUser) {
      next();
      return;
    }
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  next();
}

export function requirePermission(permission: IamPermission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authed = req as AuthedRequest;
    let principal: AuthenticatedPrincipal | null = authed.iamUser ?? null;
    if (!principal) {
      try {
        principal = resolveIamPrincipal(req);
      } catch {
        principal = null;
      }
    }

    if (principal) {
      if (principal.permissions.includes(permission)) {
        next();
        return;
      }
      recordAuditEvent({
        actorEmail: principal.user.email,
        actorId: principal.user.id,
        action: 'permission.denied',
        target: permission,
        detail: `Denied ${req.method} ${req.originalUrl || req.path}: missing '${permission}'`,
        ip: req.ip,
        status: 'denied',
      });
      res.status(403).json({
        error: 'forbidden',
        requiredPermission: permission,
      });
      return;
    }

    const expected = getConfiguredApiToken();
    if (expected && isRequestAuthenticated(req, expected)) {
      next();
      return;
    }

    if (process.env.PULSEGRID_AUTH_REQUIRED === 'true') {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }

    next();
  };
}
