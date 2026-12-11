import crypto from 'node:crypto';
import { validateMonitorUrl } from '../../collector/ssrfGuard.js';
import { generatePkcePair, resolveEnvPlaceholders } from './crypto.js';
import {
  jitProvisionSsoUser,
  recordAuditEvent,
  resolveRoleFromGroups,
  type SessionAuthResult,
} from './store.js';
import { IamError, type SsoProviderConfig } from './types.js';

interface OAuthStateEntry {
  providerId: string;
  codeVerifier: string;
  callbackUrl: string;
  expiresAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 2000;
const oauthStates = new Map<string, OAuthStateEntry>();

function pruneExpiredStates(): void {
  const now = Date.now();
  for (const [key, entry] of oauthStates.entries()) {
    if (entry.expiresAt <= now) {
      oauthStates.delete(key);
    }
  }
}

export async function startOAuthFlow(
  provider: SsoProviderConfig,
  callbackUrl: string
): Promise<{ authorizationUrl: string; state: string }> {
  if (provider.protocol !== 'oauth2' || !provider.oauth) {
    throw new IamError(400, `SSO provider '${provider.id}' is not an OAuth 2.0 / OIDC provider`);
  }
  if (!provider.enabled) {
    throw new IamError(403, `SSO provider '${provider.name}' is currently disabled`);
  }
  if (!provider.oauth.clientId || !provider.oauth.authorizationUrl) {
    throw new IamError(400, `SSO provider '${provider.name}' is missing clientId or authorizationUrl`);
  }

  await validateMonitorUrl(provider.oauth.authorizationUrl);

  pruneExpiredStates();
  if (oauthStates.size >= MAX_PENDING_STATES) {
    const oldestKey = oauthStates.keys().next().value;
    if (oldestKey) oauthStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = generatePkcePair();

  oauthStates.set(state, {
    providerId: provider.id,
    codeVerifier,
    callbackUrl,
    expiresAt: Date.now() + STATE_TTL_MS,
  });

  const authUrl = new URL(provider.oauth.authorizationUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', provider.oauth.clientId);
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('scope', provider.oauth.scopes || 'openid email profile');
  authUrl.searchParams.set('state', state);

  if (provider.oauth.pkce !== false) {
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
  }

  return {
    authorizationUrl: authUrl.toString(),
    state,
  };
}

function extractGroups(profile: Record<string, unknown>): string[] {
  const candidates = [profile.groups, profile.roles, profile.teams];
  const out: string[] = [];
  for (const val of candidates) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim().length > 0) {
          out.push(item.trim());
        }
      }
    } else if (typeof val === 'string' && val.trim().length > 0) {
      for (const part of val.split(',')) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    }
  }
  return out;
}

export async function handleOAuthCallback(
  provider: SsoProviderConfig,
  code: string,
  state: string,
  callbackUrl?: string,
  ip?: string
): Promise<SessionAuthResult> {
  if (provider.protocol !== 'oauth2' || !provider.oauth) {
    throw new IamError(400, `SSO provider '${provider.id}' is not an OAuth 2.0 / OIDC provider`);
  }
  if (!provider.enabled) {
    throw new IamError(403, `SSO provider '${provider.name}' is currently disabled`);
  }
  if (!code || !state) {
    throw new IamError(400, 'Missing required OAuth code or state parameter');
  }

  pruneExpiredStates();
  const stateEntry = oauthStates.get(state);
  if (!stateEntry || stateEntry.providerId !== provider.id || stateEntry.expiresAt <= Date.now()) {
    recordAuditEvent({
      actorEmail: 'unknown',
      action: 'auth.oauth.callback',
      target: provider.id,
      detail: 'Invalid or expired OAuth state parameter',
      ip,
      status: 'denied',
    });
    throw new IamError(400, 'Invalid or expired OAuth state');
  }
  // One-time use state
  oauthStates.delete(state);

  await validateMonitorUrl(provider.oauth.tokenUrl);
  await validateMonitorUrl(provider.oauth.userInfoUrl);

  const clientSecret = resolveEnvPlaceholders(provider.oauth.clientSecret || '');
  const redirectUri = callbackUrl || stateEntry.callbackUrl;

  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', code);
  form.set('redirect_uri', redirectUri);
  form.set('client_id', provider.oauth.clientId);
  if (clientSecret) {
    form.set('client_secret', clientSecret);
  }
  if (provider.oauth.pkce !== false) {
    form.set('code_verifier', stateEntry.codeVerifier);
  }

  const tokenResp = await fetch(provider.oauth.tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(10000),
  });

  if (!tokenResp.ok) {
    const errText = await tokenResp.text().catch(() => '');
    recordAuditEvent({
      actorEmail: 'unknown',
      action: 'auth.oauth.callback',
      target: provider.id,
      detail: `Token exchange failed with HTTP ${tokenResp.status}`,
      ip,
      status: 'denied',
    });
    throw new IamError(502, `OAuth token exchange failed (${tokenResp.status}): ${errText.slice(0, 200)}`);
  }

  const tokenContentType = tokenResp.headers.get('content-type') || '';
  let accessToken = '';
  if (tokenContentType.includes('application/json')) {
    const tokenJson = (await tokenResp.json()) as Record<string, unknown>;
    accessToken = typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
  } else {
    const rawBody = await tokenResp.text();
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      accessToken = typeof parsed.access_token === 'string' ? parsed.access_token : '';
    } catch {
      const params = new URLSearchParams(rawBody);
      accessToken = params.get('access_token') || '';
    }
  }

  if (!accessToken) {
    throw new IamError(502, 'OAuth token endpoint did not return an access_token');
  }

  const userInfoResp = await fetch(provider.oauth.userInfoUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!userInfoResp.ok) {
    throw new IamError(502, `OAuth userinfo request failed (${userInfoResp.status})`);
  }

  const profile = (await userInfoResp.json()) as Record<string, unknown>;
  const rawEmail =
    (typeof profile.email === 'string' && profile.email) ||
    (typeof profile.preferred_username === 'string' && profile.preferred_username.includes('@')
      ? profile.preferred_username
      : '') ||
    (typeof profile.upn === 'string' && profile.upn.includes('@') ? profile.upn : '');

  if (!rawEmail) {
    throw new IamError(400, 'OAuth provider userinfo did not return an email address');
  }

  const name =
    (typeof profile.name === 'string' && profile.name.trim()) ||
    (typeof profile.displayName === 'string' && profile.displayName.trim()) ||
    (typeof profile.login === 'string' && profile.login.trim()) ||
    rawEmail.split('@')[0];

  const subject =
    profile.sub !== undefined
      ? String(profile.sub)
      : profile.id !== undefined
        ? String(profile.id)
        : rawEmail;

  const groups = extractGroups(profile);
  const roleId = resolveRoleFromGroups(groups, provider.groupRoleMapping, provider.defaultRoleId);

  return jitProvisionSsoUser({
    email: rawEmail,
    name,
    roleId,
    authProvider: 'oauth',
    providerId: provider.id,
    providerSubject: subject,
    ip,
  });
}
