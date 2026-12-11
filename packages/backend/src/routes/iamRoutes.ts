import express, { type Express, type Request, type Response } from 'express';
import { SsrfError } from '../collector/ssrfGuard.js';
import {
  authenticateDemoViewer,
  authenticateNative,
  buildSamlAuthnRequestUrl,
  buildSpMetadataXml,
  createApiKey,
  createRole,
  createSsoProvider,
  createUser,
  deleteApiKey,
  deleteRole,
  deleteSsoProvider,
  deleteUser,
  getOrganization,
  getSsoProvider,
  handleOAuthCallback,
  IamError,
  listApiKeys,
  listAuditEvents,
  listPublicEnabledSsoProviders,
  listRoles,
  listSsoProviders,
  listUsers,
  parseSamlResponse,
  PERMISSION_CATALOG,
  recordAuditEvent,
  registerNativeUser,
  startOAuthFlow,
  updateOrganization,
  updateRole,
  updateSsoProvider,
  updateUser,
  type AuditActor,
  type PermissionCategory,
} from '../engine/iam/index.js';
import {
  type AuthedRequest,
  isAuthRequired,
  requirePermission,
  resolveIamPrincipal,
} from '../middleware/auth.js';

const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;

function setSessionCookie(req: Request, res: Response, token: string): void {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isSecure = req.secure || forwardedProto === 'https';
  const parts = [
    `pg_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', 'pg_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}

function getPublicBaseUrl(req: Request): string {
  const envUrl = process.env.PULSEGRID_PUBLIC_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHeader || req.protocol || 'http';
  const hostHeader = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = hostHeader || req.headers.host || `localhost:${process.env.PORT || 4101}`;
  return `${proto}://${host}`;
}

function getActor(req: Request): AuditActor {
  const principal = resolveIamPrincipal(req);
  return {
    actorEmail: principal?.user.email || 'admin@pulsegrid.io',
    ...(principal?.user.id ? { actorId: principal.user.id } : {}),
    ...(req.ip ? { ip: req.ip } : {}),
  };
}

function handleIamError(res: Response, err: unknown): void {
  if (err instanceof IamError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof SsrfError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal IAM error';
  res.status(500).json({ error: message });
}

function getParamId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : raw || '';
}

export function registerIamRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // Public Authentication Routes (/api/auth/*)
  // -------------------------------------------------------------------------
  app.get('/api/auth/me', (req: Request, res: Response) => {
    const principal = resolveIamPrincipal(req);
    res.json({
      authenticated: Boolean(principal),
      authRequired: isAuthRequired(),
      user: principal?.user ?? null,
      role: principal?.role ?? null,
      permissions: principal?.permissions ?? [],
      organization: getOrganization(),
      ssoProviders: listPublicEnabledSsoProviders(),
    });
  });

  const handlePublicProviders = (_req: Request, res: Response) => {
    const org = getOrganization();
    res.json({
      providers: listPublicEnabledSsoProviders(),
      organization: org,
      ssoEnforced: Boolean(org?.ssoEnforced),
    });
  };
  app.get('/api/auth/providers', handlePublicProviders);
  app.get('/api/auth/sso/providers', handlePublicProviders);

  app.post('/api/auth/login', (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const email = typeof body.email === 'string' ? body.email : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const result = authenticateNative(email, password, req.ip);
      setSessionCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.post('/api/auth/demo', (req: Request, res: Response) => {
    try {
      const result = authenticateDemoViewer(req.ip);
      setSessionCookie(req, res, result.token);
      res.json({
        ...result,
        demo: true,
      });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = registerNativeUser(
        {
          name: typeof body.name === 'string' ? body.name : '',
          email: typeof body.email === 'string' ? body.email : '',
          password: typeof body.password === 'string' ? body.password : '',
          orgName: typeof body.orgName === 'string' ? body.orgName : undefined,
        },
        req.ip
      );
      setSessionCookie(req, res, result.token);
      res.status(201).json(result);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const principal = (req as AuthedRequest).iamUser || resolveIamPrincipal(req);
    clearSessionCookie(res);
    if (principal) {
      recordAuditEvent({
        actorEmail: principal.user.email,
        actorId: principal.user.id,
        action: 'auth.logout',
        target: principal.user.email,
        detail: 'Signed out and cleared session cookie',
        ip: req.ip,
        status: 'success',
      });
    }
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // OAuth 2.0 / OIDC SSO Routes
  // -------------------------------------------------------------------------
  app.get('/api/auth/oauth/:id/start', async (req: Request, res: Response) => {
    try {
      const id = getParamId(req);
      const provider = getSsoProvider(id);
      if (!provider) {
        res.status(404).json({ error: `SSO provider not found: ${id}` });
        return;
      }
      const baseUrl = getPublicBaseUrl(req);
      const callbackUrl = `${baseUrl}/api/auth/oauth/${encodeURIComponent(provider.id)}/callback`;
      const result = await startOAuthFlow(provider, callbackUrl);

      if (req.query.redirect === '1' || req.query.redirect === 'true') {
        res.redirect(302, result.authorizationUrl);
        return;
      }
      res.json(result);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.get('/api/auth/oauth/:id/callback', async (req: Request, res: Response) => {
    try {
      const id = getParamId(req);
      const provider = getSsoProvider(id);
      if (!provider) {
        res.status(404).json({ error: `SSO provider not found: ${id}` });
        return;
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const baseUrl = getPublicBaseUrl(req);
      const callbackUrl = `${baseUrl}/api/auth/oauth/${encodeURIComponent(provider.id)}/callback`;

      const session = await handleOAuthCallback(provider, code, state, callbackUrl, req.ip);
      setSessionCookie(req, res, session.token);

      if (req.query.format === 'json' || req.headers.accept?.includes('application/json')) {
        res.json(session);
        return;
      }
      res.redirect(302, '/console');
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // -------------------------------------------------------------------------
  // SAML 2.0 Service Provider Routes
  // -------------------------------------------------------------------------
  app.get('/api/auth/saml/:id/metadata.xml', (req: Request, res: Response) => {
    try {
      const id = getParamId(req);
      const provider = getSsoProvider(id);
      if (!provider) {
        res.status(404).json({ error: `SSO provider not found: ${id}` });
        return;
      }
      const xml = buildSpMetadataXml(provider, getPublicBaseUrl(req));
      res.setHeader('Content-Type', 'application/samlmetadata+xml; charset=utf-8');
      res.status(200).send(xml);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.get('/api/auth/saml/:id/start', async (req: Request, res: Response) => {
    try {
      const id = getParamId(req);
      const provider = getSsoProvider(id);
      if (!provider) {
        res.status(404).json({ error: `SSO provider not found: ${id}` });
        return;
      }
      const relayState =
        typeof req.query.relayState === 'string' && req.query.relayState.startsWith('/')
          ? req.query.relayState
          : '/console';
      const result = await buildSamlAuthnRequestUrl(provider, getPublicBaseUrl(req), relayState);

      if (req.query.redirect === '1' || req.query.redirect === 'true') {
        res.redirect(302, result.redirectUrl);
        return;
      }
      res.json(result);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.post(
    '/api/auth/saml/:id/acs',
    express.urlencoded({ extended: false, limit: '2mb' }),
    (req: Request, res: Response) => {
      try {
        const id = getParamId(req);
        const provider = getSsoProvider(id);
        if (!provider) {
          res.status(404).json({ error: `SSO provider not found: ${id}` });
          return;
        }
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
        const samlResponse =
          typeof body.SAMLResponse === 'string'
            ? body.SAMLResponse
            : typeof body.samlResponse === 'string'
              ? body.samlResponse
              : '';

        const session = parseSamlResponse(samlResponse, provider, req.ip);
        setSessionCookie(req, res, session.token);

        if (
          req.query.format === 'json' ||
          req.headers.accept?.includes('application/json') ||
          req.is('application/json')
        ) {
          res.json(session);
          return;
        }
        const relayState =
          typeof body.RelayState === 'string' && body.RelayState.startsWith('/')
            ? body.RelayState
            : '/console';
        res.redirect(302, relayState);
      } catch (err) {
        handleIamError(res, err);
      }
    }
  );

  // -------------------------------------------------------------------------
  // IAM Management Routes (/api/iam/*)
  // -------------------------------------------------------------------------
  app.get('/api/iam/permissions', (_req: Request, res: Response) => {
    const categories: PermissionCategory[] = [
      'Observability',
      'Alerting & SLOs',
      'AI Copilot',
      'Administration',
    ];
    const grouped = categories.map((category) => ({
      category,
      permissions: PERMISSION_CATALOG.filter((p) => p.category === category),
    }));
    res.json({
      permissions: PERMISSION_CATALOG,
      categories: grouped,
    });
  });

  app.get('/api/iam/organization', requirePermission('users:read'), (_req: Request, res: Response) => {
    res.json({ organization: getOrganization() });
  });

  app.put('/api/iam/organization', requirePermission('sso:manage'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const updated = updateOrganization(
        {
          ...(body.name !== undefined ? { name: body.name as string } : {}),
          ...(body.slug !== undefined ? { slug: body.slug as string } : {}),
          ...(body.plan !== undefined ? { plan: body.plan as OrganizationPlanParam } : {}),
          ...(body.ssoEnforced !== undefined ? { ssoEnforced: Boolean(body.ssoEnforced) } : {}),
          ...(body.allowedDomains !== undefined ? { allowedDomains: body.allowedDomains as string[] } : {}),
          ...(body.seatLimit !== undefined ? { seatLimit: body.seatLimit as number } : {}),
        },
        getActor(req)
      );
      res.json({ organization: updated });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // Users
  app.get('/api/iam/users', requirePermission('users:read'), (_req: Request, res: Response) => {
    res.json({ users: listUsers() });
  });

  app.post('/api/iam/users', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const user = createUser(
        {
          email: typeof body.email === 'string' ? body.email : '',
          name: typeof body.name === 'string' ? body.name : '',
          roleId: typeof body.roleId === 'string' ? body.roleId : undefined,
          status: typeof body.status === 'string' ? (body.status as 'active' | 'invited' | 'disabled') : undefined,
          password: typeof body.password === 'string' ? body.password : undefined,
          mfaEnabled: typeof body.mfaEnabled === 'boolean' ? body.mfaEnabled : undefined,
        },
        getActor(req)
      );
      res.status(201).json({ user });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.put('/api/iam/users/:id', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const user = updateUser(
        getParamId(req),
        {
          ...(body.name !== undefined ? { name: body.name as string } : {}),
          ...(body.roleId !== undefined ? { roleId: body.roleId as string } : {}),
          ...(body.status !== undefined ? { status: body.status as 'active' | 'invited' | 'disabled' } : {}),
          ...(body.password !== undefined ? { password: body.password as string } : {}),
          ...(body.mfaEnabled !== undefined ? { mfaEnabled: Boolean(body.mfaEnabled) } : {}),
        },
        getActor(req)
      );
      res.json({ user });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.delete('/api/iam/users/:id', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      deleteUser(getParamId(req), getActor(req));
      res.json({ ok: true });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // Roles
  app.get('/api/iam/roles', requirePermission('users:read'), (_req: Request, res: Response) => {
    res.json({ roles: listRoles() });
  });

  app.post('/api/iam/roles', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const role = createRole(
        {
          id: typeof body.id === 'string' ? body.id : undefined,
          name: typeof body.name === 'string' ? body.name : '',
          description: typeof body.description === 'string' ? body.description : undefined,
          permissions: (body.permissions as never) ?? [],
        },
        getActor(req)
      );
      res.status(201).json({ role });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.put('/api/iam/roles/:id', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const role = updateRole(
        getParamId(req),
        {
          ...(body.name !== undefined ? { name: body.name as string } : {}),
          ...(body.description !== undefined ? { description: body.description as string } : {}),
          ...(body.permissions !== undefined ? { permissions: body.permissions as never } : {}),
        },
        getActor(req)
      );
      res.json({ role });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.delete('/api/iam/roles/:id', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      deleteRole(getParamId(req), getActor(req));
      res.json({ ok: true });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // SSO Providers
  app.get('/api/iam/sso-providers', requirePermission('sso:manage'), (_req: Request, res: Response) => {
    res.json({ providers: listSsoProviders(true) });
  });

  app.post('/api/iam/sso-providers', requirePermission('sso:manage'), async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const provider = await createSsoProvider(body as never, getActor(req));
      res.status(201).json({ provider });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.put('/api/iam/sso-providers/:id', requirePermission('sso:manage'), async (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const provider = await updateSsoProvider(getParamId(req), body as never, getActor(req));
      res.json({ provider });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.delete('/api/iam/sso-providers/:id', requirePermission('sso:manage'), (req: Request, res: Response) => {
    try {
      deleteSsoProvider(getParamId(req), getActor(req));
      res.json({ ok: true });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // Scoped API Keys
  app.get('/api/iam/api-keys', requirePermission('users:read'), (_req: Request, res: Response) => {
    res.json({ apiKeys: listApiKeys() });
  });

  app.post('/api/iam/api-keys', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = createApiKey(
        {
          name: typeof body.name === 'string' ? body.name : '',
          roleId: typeof body.roleId === 'string' ? body.roleId : undefined,
          permissions: Array.isArray(body.permissions) ? (body.permissions as never) : undefined,
          expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : undefined,
        },
        getActor(req)
      );
      res.status(201).json(result);
    } catch (err) {
      handleIamError(res, err);
    }
  });

  app.delete('/api/iam/api-keys/:id', requirePermission('users:write'), (req: Request, res: Response) => {
    try {
      deleteApiKey(getParamId(req), getActor(req));
      res.json({ ok: true });
    } catch (err) {
      handleIamError(res, err);
    }
  });

  // Audit Log
  app.get('/api/iam/audit', requirePermission('audit:read'), (req: Request, res: Response) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 100;
    res.json({ events: listAuditEvents(limit) });
  });
}

type OrganizationPlanParam = 'community' | 'starter' | 'pro' | 'enterprise';
