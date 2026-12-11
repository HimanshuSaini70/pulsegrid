import { clearStoredToken, setStoredToken } from '../../api/client';
import type {
  AuthLoginResponse,
  AuthMeResponse,
  CreateApiKeyPayload,
  CreateApiKeyResponse,
  CreateRolePayload,
  CreateUserPayload,
  IamApiKey,
  IamAuditEvent,
  IamOrganization,
  IamPermission,
  IamRole,
  IamUser,
  SsoGroupMapping,
  SsoProvider,
  SsoProviderPayload,
  UpdateOrganizationPayload,
  UpdateRolePayload,
  UpdateUserPayload,
} from './types';

export class IamApiError extends Error {
  status: number;
  field?: string;

  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'IamApiError';
    this.status = status;
    this.field = field;
  }
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const token =
      localStorage.getItem('pulsegrid-api-token') || localStorage.getItem('pulsegrid-token');
    if (token && token.trim().length > 0) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
  return headers;
}

async function iamRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let field: string | undefined;
    try {
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        field?: string;
      };
      if (body?.error || body?.message) {
        message = body.error || body.message || message;
      }
      if (typeof body?.field === 'string' && body.field.length > 0) {
        field = body.field;
      }
    } catch {
      // Ignore non-JSON error responses
    }
    throw new IamApiError(message, res.status, field);
  }

  return res.json() as Promise<T>;
}

export function normalizeGroupMappings(raw: unknown): SsoGroupMapping[] {
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (item): item is { group?: unknown; roleId?: unknown } =>
          Boolean(item) && typeof item === 'object'
      )
      .map((item) => ({
        group: String(item.group ?? '').trim(),
        roleId: String(item.roleId ?? '').trim(),
      }))
      .filter((item) => item.group.length > 0 && item.roleId.length > 0);
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .map(([group, roleId]) => ({
        group: group.trim(),
        roleId: String(roleId ?? '').trim(),
      }))
      .filter((item) => item.group.length > 0 && item.roleId.length > 0);
  }
  return [];
}

function normalizeSsoProvider(raw: SsoProvider & { groupMappings?: unknown }): SsoProvider {
  const mappings = normalizeGroupMappings(raw.groupRoleMappings ?? raw.groupMappings);
  const scopes = Array.isArray(raw.scopes)
    ? raw.scopes
    : typeof raw.scopes === 'string'
      ? (raw.scopes as string)
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

  return {
    ...raw,
    groupRoleMappings: mappings,
    scopes,
  };
}

export function storeSessionToken(token: string): void {
  setStoredToken(token);
  try {
    if (token.trim()) {
      localStorage.setItem('pulsegrid-token', token.trim());
    }
  } catch {
    // ignore storage errors
  }
}

export function clearSessionToken(): void {
  clearStoredToken();
  try {
    localStorage.removeItem('pulsegrid-token');
  } catch {
    // ignore storage errors
  }
}

// --- Auth Endpoints ---

export async function getAuthMe(): Promise<AuthMeResponse> {
  const data = await iamRequest<AuthMeResponse>('/api/auth/me');
  return {
    authenticated: Boolean(data.authenticated),
    authRequired: Boolean(data.authRequired),
    user: data.user ?? null,
    role: data.role ?? null,
    permissions: Array.isArray(data.permissions) ? data.permissions : [],
    organization: data.organization ?? null,
    ssoProviders: Array.isArray(data.ssoProviders) ? data.ssoProviders : [],
  };
}

export async function loginNative(payload: {
  email: string;
  password: string;
}): Promise<AuthLoginResponse> {
  const data = await iamRequest<AuthLoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (data.token) {
    storeSessionToken(data.token);
  }
  return data;
}

export async function registerNative(payload: {
  name: string;
  email: string;
  password: string;
  orgName?: string;
}): Promise<AuthLoginResponse> {
  const data = await iamRequest<AuthLoginResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (data.token) {
    storeSessionToken(data.token);
  }
  return data;
}

export async function logoutSession(): Promise<{ ok: boolean }> {
  try {
    return await iamRequest<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  } finally {
    clearSessionToken();
  }
}

export async function startOAuth(
  providerId: string
): Promise<{ authorizationUrl: string; state?: string }> {
  return iamRequest<{ authorizationUrl: string; state?: string }>(
    `/api/auth/oauth/${encodeURIComponent(providerId)}/start`
  );
}

export async function startSaml(
  providerId: string
): Promise<{ redirectUrl: string; idpSsoUrl?: string }> {
  return iamRequest<{ redirectUrl: string; idpSsoUrl?: string }>(
    `/api/auth/saml/${encodeURIComponent(providerId)}/start`
  );
}

export function getOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'http://localhost:4100';
}

export function getSamlMetadataUrl(providerId: string): string {
  return `${getOrigin()}/api/auth/saml/${encodeURIComponent(providerId)}/metadata.xml`;
}

export function getSamlAcsUrl(providerId: string): string {
  return `${getOrigin()}/api/auth/saml/${encodeURIComponent(providerId)}/acs`;
}

export function getOAuthCallbackUrl(providerId: string): string {
  return `${getOrigin()}/api/auth/oauth/${encodeURIComponent(providerId)}/callback`;
}

// --- IAM Permissions & Organization ---

export async function listPermissions(): Promise<IamPermission[]> {
  const data = await iamRequest<{ permissions?: IamPermission[] }>('/api/iam/permissions');
  return Array.isArray(data.permissions) ? data.permissions : [];
}

export async function getOrganization(): Promise<IamOrganization> {
  const data = await iamRequest<{ organization?: IamOrganization } | IamOrganization>(
    '/api/iam/organization'
  );
  const org = 'organization' in data && data.organization ? data.organization : (data as IamOrganization);
  return {
    name: org?.name ?? 'PulseGrid Workspace',
    plan: org?.plan ?? 'community',
    ssoEnforced: Boolean(org?.ssoEnforced),
    allowedDomains: Array.isArray(org?.allowedDomains) ? org.allowedDomains : [],
    id: org?.id,
    slug: org?.slug,
    createdAt: org?.createdAt,
    updatedAt: org?.updatedAt,
  };
}

export async function updateOrganization(
  payload: UpdateOrganizationPayload
): Promise<IamOrganization> {
  const data = await iamRequest<{ organization?: IamOrganization } | IamOrganization>(
    '/api/iam/organization',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  const org = 'organization' in data && data.organization ? data.organization : (data as IamOrganization);
  return {
    name: org?.name ?? 'PulseGrid Workspace',
    plan: org?.plan ?? 'community',
    ssoEnforced: Boolean(org?.ssoEnforced),
    allowedDomains: Array.isArray(org?.allowedDomains) ? org.allowedDomains : [],
    id: org?.id,
    slug: org?.slug,
    createdAt: org?.createdAt,
    updatedAt: org?.updatedAt,
  };
}

// --- IAM Users ---

export async function listUsers(): Promise<IamUser[]> {
  const data = await iamRequest<{ users?: IamUser[] } | IamUser[]>('/api/iam/users');
  if (Array.isArray(data)) return data;
  return Array.isArray(data.users) ? data.users : [];
}

export async function createUser(payload: CreateUserPayload): Promise<IamUser> {
  const data = await iamRequest<{ user?: IamUser } | IamUser>('/api/iam/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return 'user' in data && data.user ? data.user : (data as IamUser);
}

export async function updateUser(id: string, payload: UpdateUserPayload): Promise<IamUser> {
  const data = await iamRequest<{ user?: IamUser } | IamUser>(
    `/api/iam/users/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return 'user' in data && data.user ? data.user : (data as IamUser);
}

export async function deleteUser(id: string): Promise<{ deleted: boolean }> {
  return iamRequest<{ deleted: boolean }>(`/api/iam/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- IAM Roles ---

export async function listRoles(): Promise<IamRole[]> {
  const data = await iamRequest<{ roles?: IamRole[] } | IamRole[]>('/api/iam/roles');
  if (Array.isArray(data)) return data;
  return Array.isArray(data.roles) ? data.roles : [];
}

export async function createRole(payload: CreateRolePayload): Promise<IamRole> {
  const data = await iamRequest<{ role?: IamRole } | IamRole>('/api/iam/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return 'role' in data && data.role ? data.role : (data as IamRole);
}

export async function updateRole(id: string, payload: UpdateRolePayload): Promise<IamRole> {
  const data = await iamRequest<{ role?: IamRole } | IamRole>(
    `/api/iam/roles/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return 'role' in data && data.role ? data.role : (data as IamRole);
}

export async function deleteRole(id: string): Promise<{ deleted: boolean }> {
  return iamRequest<{ deleted: boolean }>(`/api/iam/roles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- IAM SSO Providers ---

export async function listSsoProviders(): Promise<SsoProvider[]> {
  const data = await iamRequest<{ providers?: SsoProvider[]; ssoProviders?: SsoProvider[] } | SsoProvider[]>(
    '/api/iam/sso-providers'
  );
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data.providers)
      ? data.providers
      : Array.isArray(data.ssoProviders)
        ? data.ssoProviders
        : [];
  return list.map(normalizeSsoProvider);
}

export async function createSsoProvider(payload: SsoProviderPayload): Promise<SsoProvider> {
  const data = await iamRequest<{ provider?: SsoProvider } | SsoProvider>('/api/iam/sso-providers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const provider = 'provider' in data && data.provider ? data.provider : (data as SsoProvider);
  return normalizeSsoProvider(provider);
}

export async function updateSsoProvider(
  id: string,
  payload: Partial<SsoProviderPayload>
): Promise<SsoProvider> {
  const data = await iamRequest<{ provider?: SsoProvider } | SsoProvider>(
    `/api/iam/sso-providers/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  const provider = 'provider' in data && data.provider ? data.provider : (data as SsoProvider);
  return normalizeSsoProvider(provider);
}

export async function deleteSsoProvider(id: string): Promise<{ deleted: boolean }> {
  return iamRequest<{ deleted: boolean }>(`/api/iam/sso-providers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- IAM API Keys ---

export async function listApiKeys(): Promise<IamApiKey[]> {
  const data = await iamRequest<{ apiKeys?: IamApiKey[]; keys?: IamApiKey[] } | IamApiKey[]>(
    '/api/iam/api-keys'
  );
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.apiKeys)) return data.apiKeys;
  return Array.isArray(data.keys) ? data.keys : [];
}

export async function createApiKey(payload: CreateApiKeyPayload): Promise<CreateApiKeyResponse> {
  const data = await iamRequest<CreateApiKeyResponse & { key?: string }>('/api/iam/api-keys', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return {
    ...data,
    rawKey: data.rawKey || data.key || '',
  };
}

export async function revokeApiKey(id: string): Promise<{ deleted?: boolean; revoked?: boolean }> {
  return iamRequest<{ deleted?: boolean; revoked?: boolean }>(
    `/api/iam/api-keys/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

// --- IAM Audit Log ---

export async function listAuditEvents(limit = 100): Promise<IamAuditEvent[]> {
  const data = await iamRequest<{ events?: IamAuditEvent[] } | IamAuditEvent[]>(
    `/api/iam/audit?limit=${encodeURIComponent(String(limit))}`
  );
  if (Array.isArray(data)) return data;
  return Array.isArray(data.events) ? data.events : [];
}
