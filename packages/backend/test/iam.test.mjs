import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-iam-test-'));
process.env.DATA_DIR = tmpDataDir;
delete process.env.PULSEGRID_API_TOKEN;
delete process.env.PULSEGRID_AUTH_REQUIRED;

const iam = await import('../dist/engine/iam/index.js');
const authMod = await import('../dist/middleware/auth.js');
const { registerIamRoutes } = await import('../dist/routes/iamRoutes.js');

let server;
let baseUrl;
let mockOidcServer;
let mockOidcUrl;
let lastTokenRequestBody = '';

async function startTestApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', authMod.authMiddleware);
  registerIamRoutes(app);

  // Test-only protected route to verify requirePermission
  app.get('/api/test/billing', authMod.requirePermission('billing:manage'), (_req, res) => {
    res.json({ ok: true, scope: 'billing' });
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function startMockOidcServer() {
  mockOidcServer = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/token') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        lastTokenRequestBody = body;
        const params = new URLSearchParams(body);
        if (params.get('code') !== 'valid-auth-code') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        if (params.get('client_secret') !== 'resolved-oidc-secret-xyz') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_client' }));
          return;
        }
        if (!params.get('code_verifier')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'missing_pkce_verifier' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'mock-oidc-access-token', token_type: 'Bearer' }));
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/userinfo') {
      if (req.headers.authorization !== 'Bearer mock-oidc-access-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          sub: 'oidc-sub-991',
          email: 'alice.sso@corp.example.com',
          name: 'Alice OIDC',
          groups: ['platform-sre'],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => {
    mockOidcServer.listen(0, '127.0.0.1', resolve);
  });
  const addr = mockOidcServer.address();
  mockOidcUrl = `http://127.0.0.1:${addr.port}`;
}

before(async () => {
  await startTestApp();
  await startMockOidcServer();
});

after(async () => {
  delete process.env.PULSEGRID_API_TOKEN;
  delete process.env.PULSEGRID_AUTH_REQUIRED;
  delete process.env.TEST_OIDC_SECRET;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (mockOidcServer) {
    await new Promise((resolve) => mockOidcServer.close(resolve));
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('IAM Crypto (scrypt & JWT)', () => {
  it('hashes and verifies passwords with random salts and rejects wrong passwords', () => {
    const h1 = iam.hashPassword('s3cr3t-pass!');
    const h2 = iam.hashPassword('s3cr3t-pass!');
    assert.notEqual(h1, h2, 'each hash should use a unique random salt');
    assert.equal(iam.verifyPassword('s3cr3t-pass!', h1), true);
    assert.equal(iam.verifyPassword('s3cr3t-pass!', h2), true);
    assert.equal(iam.verifyPassword('wrong-pass', h1), false);
    assert.equal(iam.verifyPassword('', h1), false);
    assert.equal(iam.verifyPassword('s3cr3t-pass!', 'not-a-valid-hash'), false);
  });

  it('signs and verifies compact HS256 JWTs and rejects tampered or expired tokens', () => {
    const secret = 'test-jwt-secret-key-256';
    const token = iam.signJwt(
      { sub: 'u1', email: 'a@b.io', orgId: 'org-default', roleId: 'owner' },
      secret,
      3600
    );
    const verified = iam.verifyJwt(token, secret);
    assert.ok(verified);
    assert.equal(verified.sub, 'u1');
    assert.equal(verified.roleId, 'owner');

    // Tamper payload
    const [h, p, s] = token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sub: 'u1', email: 'a@b.io', orgId: 'org-default', roleId: 'admin', iat: verified.iat, exp: verified.exp })
    ).toString('base64url');
    assert.equal(iam.verifyJwt(`${h}.${tamperedPayload}.${s}`, secret), null);

    // Wrong secret
    assert.equal(iam.verifyJwt(token, 'other-secret'), null);

    // Expired token
    const expired = iam.signJwt(
      { sub: 'u1', email: 'a@b.io', orgId: 'org-default', roleId: 'owner' },
      secret,
      -10
    );
    assert.equal(iam.verifyJwt(expired, secret), null);
  });
});

describe('Native Auth Flow (register, login, me, logout, RBAC)', () => {
  it('supports seeded admin login, /api/auth/me with cookie, registration, and logout', async () => {
    // Unauthenticated /api/auth/me
    const meAnon = await fetch(`${baseUrl}/api/auth/me`).then((r) => r.json());
    assert.equal(meAnon.authenticated, false);
    assert.equal(meAnon.authRequired, false);
    assert.equal(meAnon.user, null);
    assert.equal(meAnon.organization.id, 'org-default');

    // Seeded admin login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('pg_session='), 'should set pg_session cookie');
    assert.ok(setCookie.includes('HttpOnly'), 'cookie should be HttpOnly');
    const loginBody = await loginRes.json();
    assert.equal(loginBody.user.email, 'admin@pulsegrid.io');
    assert.equal(loginBody.role.id, 'owner');
    assert.equal(loginBody.permissions.length, 20);
    assert.equal(loginBody.user.passwordHash, undefined, 'passwordHash must never leak');

    // /api/auth/me using session cookie
    const cookiePair = setCookie.split(';')[0];
    const meAuthed = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    }).then((r) => r.json());
    assert.equal(meAuthed.authenticated, true);
    assert.equal(meAuthed.user.email, 'admin@pulsegrid.io');

    // Register a new developer user
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Dev',
        email: 'newdev@pulsegrid.io',
        password: 'dev-password-123',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.user.email, 'newdev@pulsegrid.io');
    assert.equal(regBody.role.id, 'developer');

    // Developer is denied billing:manage (403) while owner is allowed (200)
    const devBilling = await fetch(`${baseUrl}/api/test/billing`, {
      headers: { Authorization: `Bearer ${regBody.token}` },
    });
    assert.equal(devBilling.status, 403);
    const devBillingJson = await devBilling.json();
    assert.equal(devBillingJson.requiredPermission, 'billing:manage');

    const ownerBilling = await fetch(`${baseUrl}/api/test/billing`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(ownerBilling.status, 200);

    // Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
  });
});

describe('Roles, Users & Scoped API Keys', () => {
  it('protects built-in roles and supports custom role CRUD', async () => {
    const loginBody = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    }).then((r) => r.json());
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    };

    // Built-in delete rejected with 400
    const delBuiltin = await fetch(`${baseUrl}/api/iam/roles/owner`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delBuiltin.status, 400);

    // Built-in rename rejected with 400
    const renameBuiltin = await fetch(`${baseUrl}/api/iam/roles/sre`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Super SRE' }),
    });
    assert.equal(renameBuiltin.status, 400);

    // Custom role create / update / delete
    const createRes = await fetch(`${baseUrl}/api/iam/roles`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Incident Responder',
        description: 'Handles alerts and silences',
        permissions: ['telemetry:read', 'alerts:read', 'alerts:write', 'silences:write'],
      }),
    });
    assert.equal(createRes.status, 201);
    const { role } = await createRes.json();
    assert.equal(role.isBuiltin, false);
    assert.equal(role.permissions.length, 4);

    const updRes = await fetch(`${baseUrl}/api/iam/roles/${role.id}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        permissions: ['telemetry:read', 'alerts:read'],
      }),
    });
    assert.equal(updRes.status, 200);
    const updated = await updRes.json();
    assert.equal(updated.role.permissions.length, 2);

    const delRes = await fetch(`${baseUrl}/api/iam/roles/${role.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);

    // Protect deleting last active owner
    const delOwner = await fetch(`${baseUrl}/api/iam/users/usr-owner-default`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delOwner.status, 400);
  });

  it('creates, authenticates, enforces scopes, and revokes API keys', async () => {
    const loginBody = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    }).then((r) => r.json());
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    };

    const createKeyRes = await fetch(`${baseUrl}/api/iam/api-keys`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'CI ReadOnly Key',
        roleId: 'viewer',
        permissions: ['telemetry:read', 'users:read'],
      }),
    });
    assert.equal(createKeyRes.status, 201);
    const { apiKey, key: rawKey } = await createKeyRes.json();
    assert.ok(rawKey.startsWith('pgk_'));
    assert.equal(apiKey.prefix, rawKey.slice(0, 10));
    assert.equal(apiKey.keyHash, undefined);

    // List does not expose raw key or hash
    const listRes = await fetch(`${baseUrl}/api/iam/api-keys`, { headers: authHeaders }).then((r) =>
      r.json()
    );
    const listed = listRes.apiKeys.find((k) => k.id === apiKey.id);
    assert.ok(listed);
    assert.equal(listed.keyHash, undefined);
    assert.equal(listed.key, undefined);

    // API key can read users (users:read)
    const usersOk = await fetch(`${baseUrl}/api/iam/users`, {
      headers: { Authorization: `Bearer ${rawKey}` },
    });
    assert.equal(usersOk.status, 200);

    // API key is denied billing:manage (403)
    const billingDenied = await fetch(`${baseUrl}/api/test/billing`, {
      headers: { Authorization: `Bearer ${rawKey}` },
    });
    assert.equal(billingDenied.status, 403);

    // Revoke key -> no longer authenticates
    const revRes = await fetch(`${baseUrl}/api/iam/api-keys/${apiKey.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(revRes.status, 200);

    const meAfterRevoke = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${rawKey}` },
    }).then((r) => r.json());
    assert.equal(meAfterRevoke.authenticated, false);
  });
});

describe('OAuth 2.0 / OIDC Flow & Secret Masking', () => {
  it('masks clientSecret, preserves on masked PUT, validates SSRF, and completes PKCE flow', async () => {
    process.env.TEST_OIDC_SECRET = 'resolved-oidc-secret-xyz';
    const loginBody = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    }).then((r) => r.json());
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    };

    // SSRF metadata IP is rejected
    const ssrfRes = await fetch(`${baseUrl}/api/iam/sso-providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Bad SSRF Provider',
        protocol: 'oauth2',
        vendor: 'custom_oidc',
        enabled: true,
        oauth: {
          clientId: 'c1',
          clientSecret: 's1',
          authorizationUrl: 'http://169.254.169.254/latest/meta-data/',
          tokenUrl: `${mockOidcUrl}/token`,
          userInfoUrl: `${mockOidcUrl}/userinfo`,
          scopes: 'openid email profile',
        },
      }),
    });
    assert.equal(ssrfRes.status, 400);

    // Create provider with raw secret -> GET masks it, masked PUT preserves it
    const rawCreate = await fetch(`${baseUrl}/api/iam/sso-providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'sso-mask-test',
        name: 'Mask Test OIDC',
        protocol: 'oauth2',
        vendor: 'custom_oidc',
        enabled: false,
        oauth: {
          clientId: 'mask-client',
          clientSecret: 'raw-super-secret-value',
          authorizationUrl: `${mockOidcUrl}/authorize`,
          tokenUrl: `${mockOidcUrl}/token`,
          userInfoUrl: `${mockOidcUrl}/userinfo`,
          scopes: 'openid email profile',
        },
      }),
    });
    assert.equal(rawCreate.status, 201);
    const createdMasked = await rawCreate.json();
    assert.equal(createdMasked.provider.oauth.clientSecret, iam.MASKED_SECRET);

    // PUT with masked sentinel preserves underlying raw secret
    const maskedPut = await fetch(`${baseUrl}/api/iam/sso-providers/sso-mask-test`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Mask Test OIDC Updated',
        oauth: {
          ...createdMasked.provider.oauth,
          clientSecret: iam.MASKED_SECRET,
        },
      }),
    });
    assert.equal(maskedPut.status, 200);
    const internalProvider = iam.getSsoProvider('sso-mask-test');
    assert.equal(internalProvider.oauth.clientSecret, 'raw-super-secret-value');

    // Create enabled OIDC provider pointing to local mock OIDC server with ${env:TEST_OIDC_SECRET}
    const oidcCreate = await fetch(`${baseUrl}/api/iam/sso-providers`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'sso-local-oidc',
        name: 'Local Mock OIDC',
        protocol: 'oauth2',
        vendor: 'custom_oidc',
        enabled: true,
        defaultRoleId: 'viewer',
        groupRoleMapping: { 'platform-sre': 'sre' },
        oauth: {
          clientId: 'pulsegrid-test-client',
          clientSecret: '${env:TEST_OIDC_SECRET}',
          authorizationUrl: `${mockOidcUrl}/authorize`,
          tokenUrl: `${mockOidcUrl}/token`,
          userInfoUrl: `${mockOidcUrl}/userinfo`,
          scopes: 'openid email profile',
          pkce: true,
        },
      }),
    });
    assert.equal(oidcCreate.status, 201);

    // Start flow
    const startRes = await fetch(`${baseUrl}/api/auth/oauth/sso-local-oidc/start`).then((r) =>
      r.json()
    );
    assert.ok(startRes.state);
    const authUrl = new URL(startRes.authorizationUrl);
    assert.equal(authUrl.searchParams.get('client_id'), 'pulsegrid-test-client');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(authUrl.searchParams.get('code_challenge'));

    // Callback exchanges code, validates PKCE, JIT provisions Alice as 'sre'
    const cbRes = await fetch(
      `${baseUrl}/api/auth/oauth/sso-local-oidc/callback?code=valid-auth-code&state=${encodeURIComponent(startRes.state)}&format=json`
    );
    assert.equal(cbRes.status, 200);
    const cbJson = await cbRes.json();
    assert.equal(cbJson.user.email, 'alice.sso@corp.example.com');
    assert.equal(cbJson.user.authProvider, 'oauth');
    assert.equal(cbJson.role.id, 'sre');
    assert.ok(cbJson.token);

    // Verify PKCE code_verifier matches S256 challenge
    const sentParams = new URLSearchParams(lastTokenRequestBody);
    const verifier = sentParams.get('code_verifier');
    const recomputedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    assert.equal(recomputedChallenge, authUrl.searchParams.get('code_challenge'));

    // Replaying same state must fail
    const replayRes = await fetch(
      `${baseUrl}/api/auth/oauth/sso-local-oidc/callback?code=valid-auth-code&state=${encodeURIComponent(startRes.state)}&format=json`
    );
    assert.equal(replayRes.status, 400);
  });
});

describe('SAML 2.0 Service Provider (Metadata, AuthnRequest, ACS, XXE Defense)', () => {
  it('serves SP metadata XML, builds deflated AuthnRequest URL, provisions via ACS, and blocks XXE', async () => {
    const loginBody = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@pulsegrid.io', password: 'pulsegrid-admin' }),
    }).then((r) => r.json());
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginBody.token}`,
    };

    // Enable seeded Okta SAML provider pointing to local loopback IdP URL for testing
    const updRes = await fetch(`${baseUrl}/api/iam/sso-providers/sso-okta-saml`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        enabled: true,
        saml: {
          entityId: 'https://idp.corp.example.com/saml',
          ssoUrl: `${mockOidcUrl}/saml-sso`,
          x509Cert: '-----BEGIN CERTIFICATE-----\nMIIBTEST\n-----END CERTIFICATE-----',
        },
      }),
    });
    assert.equal(updRes.status, 200);

    // Metadata XML
    const metaRes = await fetch(`${baseUrl}/api/auth/saml/sso-okta-saml/metadata.xml`);
    assert.equal(metaRes.status, 200);
    assert.ok((metaRes.headers.get('content-type') || '').includes('application/samlmetadata+xml'));
    const metaXml = await metaRes.text();
    assert.ok(metaXml.includes('<md:EntityDescriptor'));
    assert.ok(metaXml.includes('/api/auth/saml/sso-okta-saml/acs'));

    // AuthnRequest URL
    const startRes = await fetch(`${baseUrl}/api/auth/saml/sso-okta-saml/start`).then((r) =>
      r.json()
    );
    const redirectUrl = new URL(startRes.redirectUrl);
    const samlReqParam = redirectUrl.searchParams.get('SAMLRequest');
    assert.ok(samlReqParam);
    const inflatedXml = zlib.inflateRawSync(Buffer.from(samlReqParam, 'base64')).toString('utf-8');
    assert.ok(inflatedXml.includes('<samlp:AuthnRequest'));
    assert.ok(inflatedXml.includes('/api/auth/saml/sso-okta-saml/acs'));

    // XXE attack payload MUST be rejected
    const xxeXml = `<?xml version="1.0"?>
      <!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
      <samlp:Response><saml:Issuer>https://idp.corp.example.com/saml</saml:Issuer><saml:NameID>&xxe;@evil.com</saml:NameID></samlp:Response>`;
    const xxeRes = await fetch(`${baseUrl}/api/auth/saml/sso-okta-saml/acs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ SAMLResponse: Buffer.from(xxeXml, 'utf-8').toString('base64') }),
    });
    assert.equal(xxeRes.status, 400);

    // Valid SAML Response JIT-provisions user with mapped role ('sre-admins' -> 'admin')
    const validSamlXml = `<?xml version="1.0" encoding="UTF-8"?>
      <samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        <saml:Issuer>https://idp.corp.example.com/saml</saml:Issuer>
        <saml:Assertion>
          <saml:Subject>
            <saml:NameID>bob.saml@corp.example.com</saml:NameID>
          </saml:Subject>
          <saml:AttributeStatement>
            <saml:Attribute Name="displayName"><saml:AttributeValue>Bob SAML Admin</saml:AttributeValue></saml:Attribute>
            <saml:Attribute Name="groups"><saml:AttributeValue>sre-admins</saml:AttributeValue></saml:Attribute>
          </saml:AttributeStatement>
        </saml:Assertion>
      </samlp:Response>`;
    const acsRes = await fetch(`${baseUrl}/api/auth/saml/sso-okta-saml/acs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ SAMLResponse: Buffer.from(validSamlXml, 'utf-8').toString('base64') }),
    });
    assert.equal(acsRes.status, 200);
    const acsJson = await acsRes.json();
    assert.equal(acsJson.user.email, 'bob.saml@corp.example.com');
    assert.equal(acsJson.user.name, 'Bob SAML Admin');
    assert.equal(acsJson.user.authProvider, 'saml');
    assert.equal(acsJson.role.id, 'admin');
  });
});

describe('Atomic 0600 Persistence Across Reload', () => {
  it('persists iam.json with mode 0600 and retains all data after reloadIamStore()', () => {
    const filePath = iam.getIamFilePath();
    assert.equal(fs.existsSync(filePath), true);
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600, 'iam.json should have strict 0600 permissions');

    const reloaded = iam.reloadIamStore();
    assert.equal(reloaded.organization.id, 'org-default');
    assert.ok(reloaded.users.some((u) => u.email === 'alice.sso@corp.example.com'));
    assert.ok(reloaded.users.some((u) => u.email === 'bob.saml@corp.example.com'));
    assert.ok(reloaded.auditEvents.length > 0);
  });
});
