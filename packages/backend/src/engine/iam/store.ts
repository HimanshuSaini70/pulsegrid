import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateMonitorUrl } from '../../collector/ssrfGuard.js';
import {
  generateApiKey,
  generateRandomSecret,
  hashPassword,
  isMaskedPlaceholder,
  maskSecretValue,
  sha256Hex,
  signJwt,
  timingSafeEqualStrings,
  verifyJwt,
  verifyPassword,
} from './crypto.js';
import {
  ALL_PERMISSIONS,
  type AuditActor,
  type AuthenticatedPrincipal,
  type AuthProviderType,
  type IamApiKey,
  type IamAuditEvent,
  IamError,
  type IamPermission,
  type IamPersistedState,
  type IamRole,
  type IamUser,
  type OAuthProviderSettings,
  type Organization,
  type OrganizationPlan,
  type PublicSsoProvider,
  type SamlProviderSettings,
  type SanitizedIamApiKey,
  type SanitizedIamUser,
  type SsoProtocol,
  type SsoProviderConfig,
  type SsoVendor,
  type UserStatus,
  VALID_PERMISSION_SET,
} from './types.js';

const MAX_AUDIT_EVENTS = 1000;
const VALID_PLANS = new Set<OrganizationPlan>(['community', 'starter', 'pro', 'enterprise']);
const VALID_STATUSES = new Set<UserStatus>(['active', 'invited', 'disabled']);
const VALID_VENDORS = new Set<SsoVendor>([
  'google',
  'github',
  'okta',
  'azure_ad',
  'keycloak',
  'custom_oidc',
  'okta_saml',
  'azure_saml',
  'keycloak_saml',
  'custom_saml',
]);

let cachedState: IamPersistedState | null = null;
let cachedFilePath: string | null = null;

export function getIamFilePath(): string {
  const dataDir = process.env.DATA_DIR || './data';
  return path.resolve(dataDir, 'iam.json');
}

function createBuiltinRoles(now: string): IamRole[] {
  const all = [...ALL_PERMISSIONS];
  const adminPerms = all.filter((p) => p !== 'billing:manage');
  const srePerms: IamPermission[] = [
    'telemetry:read',
    'dashboards:read',
    'dashboards:write',
    'alerts:read',
    'alerts:write',
    'silences:write',
    'uptime:read',
    'uptime:write',
    'slos:read',
    'slos:write',
    'ai:use',
    'ai:plan',
    'ai:action',
    'integrations:write',
    'audit:read',
  ];
  const developerPerms: IamPermission[] = [
    'telemetry:read',
    'dashboards:read',
    'dashboards:write',
    'alerts:read',
    'uptime:read',
    'slos:read',
    'ai:use',
    'ai:plan',
  ];
  const viewerPerms: IamPermission[] = [
    'telemetry:read',
    'dashboards:read',
    'alerts:read',
    'uptime:read',
    'slos:read',
    'ai:use',
  ];

  return [
    {
      id: 'owner',
      name: 'Owner',
      description: 'Full organization control including billing, SSO, RBAC, and all operations.',
      permissions: all,
      isBuiltin: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'admin',
      name: 'Admin',
      description: 'Organization administrator with full operational, user, and SSO management.',
      permissions: adminPerms,
      isBuiltin: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sre',
      name: 'SRE',
      description: 'Site reliability engineer with alerting, SLO, uptime, integrations, and AI action access.',
      permissions: srePerms,
      isBuiltin: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'developer',
      name: 'Developer',
      description: 'Application engineer with telemetry, dashboard editing, and AI planning access.',
      permissions: developerPerms,
      isBuiltin: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'viewer',
      name: 'Viewer',
      description: 'Read-only access to telemetry, dashboards, alerts, uptime, SLOs, and AI Q&A.',
      permissions: viewerPerms,
      isBuiltin: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createInitialState(): IamPersistedState {
  const now = new Date().toISOString();
  const defaultPassword = process.env.PULSEGRID_ADMIN_PASSWORD || 'pulsegrid-admin';

  const organization: Organization = {
    id: 'org-default',
    name: 'PulseGrid Cloud',
    slug: 'pulsegrid',
    plan: 'enterprise',
    ssoEnforced: false,
    allowedDomains: ['pulsegrid.io'],
    seatLimit: 100,
    createdAt: now,
    updatedAt: now,
  };

  const roles = createBuiltinRoles(now);

  const users: IamUser[] = [
    {
      id: 'usr-owner-default',
      orgId: organization.id,
      email: 'admin@pulsegrid.io',
      name: 'Org Owner',
      roleId: 'owner',
      status: 'active',
      authProvider: 'native',
      passwordHash: hashPassword(defaultPassword),
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-sre-default',
      orgId: organization.id,
      email: 'sre@pulsegrid.io',
      name: 'Lead SRE',
      roleId: 'sre',
      status: 'active',
      authProvider: 'native',
      passwordHash: hashPassword(defaultPassword),
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-dev-default',
      orgId: organization.id,
      email: 'dev@pulsegrid.io',
      name: 'Platform Engineer',
      roleId: 'developer',
      status: 'active',
      authProvider: 'native',
      passwordHash: hashPassword(defaultPassword),
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'usr-viewer-default',
      orgId: organization.id,
      email: 'viewer@pulsegrid.io',
      name: 'Demo Viewer',
      roleId: 'viewer',
      status: 'active',
      authProvider: 'native',
      passwordHash: hashPassword('pulsegrid-viewer'),
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const ssoProviders: SsoProviderConfig[] = [
    {
      id: 'sso-google-oidc',
      name: 'Google Workspace OIDC',
      protocol: 'oauth2',
      vendor: 'google',
      enabled: false,
      defaultRoleId: 'developer',
      groupRoleMapping: {},
      oauth: {
        clientId: '',
        clientSecret: '${env:GOOGLE_OAUTH_CLIENT_SECRET}',
        issuerUrl: 'https://accounts.google.com',
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
        scopes: 'openid email profile',
        pkce: true,
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'sso-okta-saml',
      name: 'Okta / Enterprise SAML 2.0',
      protocol: 'saml',
      vendor: 'okta_saml',
      enabled: false,
      defaultRoleId: 'developer',
      groupRoleMapping: {
        'sre-admins': 'admin',
        'sre-oncall': 'sre',
        developers: 'developer',
      },
      saml: {
        entityId: 'https://idp.example.com/app/pulsegrid/sso/saml',
        ssoUrl: 'https://idp.example.com/app/pulsegrid/sso/saml',
        x509Cert: '',
        nameIdFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
        attributeMapping: {
          email: 'email',
          name: 'displayName',
          groups: 'groups',
        },
      },
      createdAt: now,
      updatedAt: now,
    },
  ];

  const auditEvents: IamAuditEvent[] = [
    {
      id: `aud-${crypto.randomUUID()}`,
      at: now,
      actorEmail: 'system@pulsegrid.io',
      action: 'iam.initialized',
      target: organization.id,
      detail: 'Initialized default PulseGrid Cloud organization, 5 built-in roles, and 3 starter accounts.',
      status: 'success',
    },
  ];

  return {
    version: 1,
    jwtSecret: generateRandomSecret(32),
    organization,
    roles,
    users,
    ssoProviders,
    apiKeys: [],
    auditEvents,
  };
}

function persistStateAtomic(filePath: string, state: IamPersistedState): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const payload = JSON.stringify(state, null, 2) + '\n';
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeSync(fd, payload, 0, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

function ensureState(): IamPersistedState {
  const filePath = getIamFilePath();
  if (cachedState && cachedFilePath === filePath) {
    return cachedState;
  }

  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as IamPersistedState;
      if (parsed && parsed.organization && Array.isArray(parsed.roles) && Array.isArray(parsed.users)) {
        let mutated = false;
        if (!parsed.jwtSecret) {
          parsed.jwtSecret = generateRandomSecret(32);
          mutated = true;
        }
        if (!Array.isArray(parsed.ssoProviders)) parsed.ssoProviders = [];
        if (!Array.isArray(parsed.apiKeys)) parsed.apiKeys = [];
        if (!Array.isArray(parsed.auditEvents)) parsed.auditEvents = [];
        if (!parsed.users.some((u) => u.email === 'viewer@pulsegrid.io')) {
          const now = new Date().toISOString();
          parsed.users.push({
            id: 'usr-viewer-default',
            orgId: parsed.organization.id,
            email: 'viewer@pulsegrid.io',
            name: 'Demo Viewer',
            roleId: 'viewer',
            status: 'active',
            authProvider: 'native',
            passwordHash: hashPassword('pulsegrid-viewer'),
            mfaEnabled: false,
            createdAt: now,
            updatedAt: now,
          });
          mutated = true;
        }
        if (mutated) {
          persistStateAtomic(filePath, parsed);
        }
        cachedState = parsed;
        cachedFilePath = filePath;
        return cachedState;
      }
    } catch (err) {
      console.error('[PulseGrid IAM] Failed to read iam.json, reinitializing:', err);
    }
  }

  const initial = createInitialState();
  persistStateAtomic(filePath, initial);
  cachedState = initial;
  cachedFilePath = filePath;
  return cachedState;
}

function saveState(): void {
  const state = ensureState();
  persistStateAtomic(getIamFilePath(), state);
}

export function reloadIamStore(): IamPersistedState {
  cachedState = null;
  cachedFilePath = null;
  return ensureState();
}

export function getJwtSigningSecret(): string {
  const envSecret = process.env.PULSEGRID_JWT_SECRET?.trim();
  if (envSecret && envSecret.length > 0) {
    return envSecret;
  }
  return ensureState().jwtSecret;
}

export function sanitizeUser(user: IamUser): SanitizedIamUser {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export function sanitizeApiKey(key: IamApiKey): SanitizedIamApiKey {
  const { keyHash: _ignored, ...rest } = key;
  return rest;
}

export function maskSsoProvider(provider: SsoProviderConfig): SsoProviderConfig {
  return {
    ...provider,
    groupRoleMapping: { ...provider.groupRoleMapping },
    ...(provider.oauth
      ? {
          oauth: {
            ...provider.oauth,
            clientSecret: maskSecretValue(provider.oauth.clientSecret),
          },
        }
      : {}),
    ...(provider.saml
      ? {
          saml: {
            ...provider.saml,
            attributeMapping: provider.saml.attributeMapping
              ? { ...provider.saml.attributeMapping }
              : undefined,
          },
        }
      : {}),
  };
}

export function recordAuditEvent(input: {
  actorEmail: string;
  actorId?: string;
  action: string;
  target?: string;
  detail: string;
  ip?: string;
  status: 'success' | 'denied';
}): IamAuditEvent {
  const state = ensureState();
  const event: IamAuditEvent = {
    id: `aud-${crypto.randomUUID()}`,
    at: new Date().toISOString(),
    actorEmail: input.actorEmail,
    ...(input.actorId ? { actorId: input.actorId } : {}),
    action: input.action,
    ...(input.target ? { target: input.target } : {}),
    detail: input.detail,
    ...(input.ip ? { ip: input.ip } : {}),
    status: input.status,
  };
  state.auditEvents.unshift(event);
  if (state.auditEvents.length > MAX_AUDIT_EVENTS) {
    state.auditEvents.length = MAX_AUDIT_EVENTS;
  }
  saveState();
  return event;
}

export function listAuditEvents(limit = 100): IamAuditEvent[] {
  const state = ensureState();
  const capped = Math.max(1, Math.min(limit, MAX_AUDIT_EVENTS));
  return state.auditEvents.slice(0, capped);
}

// ---------------------------------------------------------------------------
// Organization
// ---------------------------------------------------------------------------
export function getOrganization(): Organization {
  return { ...ensureState().organization };
}

export function updateOrganization(
  patch: Partial<Pick<Organization, 'name' | 'slug' | 'plan' | 'ssoEnforced' | 'allowedDomains' | 'seatLimit'>>,
  actor: AuditActor
): Organization {
  const state = ensureState();
  const org = state.organization;

  if (patch.name !== undefined) {
    if (typeof patch.name !== 'string' || patch.name.trim().length === 0) {
      throw new IamError(400, 'Organization name must be a non-empty string');
    }
    org.name = patch.name.trim();
  }
  if (patch.slug !== undefined) {
    if (typeof patch.slug !== 'string' || !/^[a-z0-9-]+$/.test(patch.slug.trim())) {
      throw new IamError(400, 'Organization slug must be lowercase alphanumeric with hyphens');
    }
    org.slug = patch.slug.trim();
  }
  if (patch.plan !== undefined) {
    if (!VALID_PLANS.has(patch.plan)) {
      throw new IamError(400, `Invalid plan: ${String(patch.plan)}`);
    }
    org.plan = patch.plan;
  }
  if (patch.ssoEnforced !== undefined) {
    org.ssoEnforced = Boolean(patch.ssoEnforced);
  }
  if (patch.allowedDomains !== undefined) {
    if (!Array.isArray(patch.allowedDomains)) {
      throw new IamError(400, 'allowedDomains must be an array of domain strings');
    }
    org.allowedDomains = patch.allowedDomains
      .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      .map((d) => d.trim().toLowerCase());
  }
  if (patch.seatLimit !== undefined) {
    if (typeof patch.seatLimit !== 'number' || !Number.isInteger(patch.seatLimit) || patch.seatLimit < 1) {
      throw new IamError(400, 'seatLimit must be a positive integer');
    }
    org.seatLimit = patch.seatLimit;
  }

  org.updatedAt = new Date().toISOString();
  recordAuditEvent({
    ...actor,
    action: 'org.updated',
    target: org.id,
    detail: `Updated organization settings (${org.name}, plan=${org.plan}, ssoEnforced=${org.ssoEnforced})`,
    status: 'success',
  });
  return { ...org };
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------
function validatePermissions(raw: unknown): IamPermission[] {
  if (!Array.isArray(raw)) {
    throw new IamError(400, 'permissions must be an array of permission strings');
  }
  const unique = new Set<IamPermission>();
  for (const item of raw) {
    if (typeof item !== 'string' || !VALID_PERMISSION_SET.has(item)) {
      throw new IamError(400, `Unknown permission: ${String(item)}`);
    }
    unique.add(item as IamPermission);
  }
  return Array.from(unique);
}

export function listRoles(): IamRole[] {
  return ensureState().roles.map((r) => ({ ...r, permissions: [...r.permissions] }));
}

export function getRole(id: string): IamRole | undefined {
  const role = ensureState().roles.find((r) => r.id === id);
  return role ? { ...role, permissions: [...role.permissions] } : undefined;
}

export function createRole(
  input: { id?: string; name: string; description?: string; permissions: IamPermission[] },
  actor: AuditActor
): IamRole {
  const state = ensureState();
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new IamError(400, 'Role name is required');
  }
  const name = input.name.trim();
  const slugId = (
    input.id?.trim() ||
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') ||
    `role-${crypto.randomBytes(4).toString('hex')}`
  ).toLowerCase();

  if (state.roles.some((r) => r.id === slugId || r.name.toLowerCase() === name.toLowerCase())) {
    throw new IamError(409, `Role '${name}' or id '${slugId}' already exists`);
  }

  const permissions = validatePermissions(input.permissions);
  const now = new Date().toISOString();
  const role: IamRole = {
    id: slugId,
    name,
    description: typeof input.description === 'string' ? input.description.trim() : '',
    permissions,
    isBuiltin: false,
    createdAt: now,
    updatedAt: now,
  };
  state.roles.push(role);
  recordAuditEvent({
    ...actor,
    action: 'role.created',
    target: role.id,
    detail: `Created custom role '${role.name}' with ${role.permissions.length} permissions`,
    status: 'success',
  });
  return { ...role, permissions: [...role.permissions] };
}

export function updateRole(
  id: string,
  patch: { name?: string; description?: string; permissions?: IamPermission[] },
  actor: AuditActor
): IamRole {
  const state = ensureState();
  const role = state.roles.find((r) => r.id === id);
  if (!role) {
    throw new IamError(404, `Role not found: ${id}`);
  }

  if (role.isBuiltin) {
    if (patch.name !== undefined && patch.name.trim() !== role.name) {
      throw new IamError(400, `Cannot rename built-in role '${role.id}'`);
    }
    if (patch.permissions !== undefined) {
      throw new IamError(400, `Cannot modify permissions of built-in role '${role.id}'`);
    }
  }

  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new IamError(400, 'Role name cannot be empty');
    if (state.roles.some((r) => r.id !== id && r.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new IamError(409, `Role name '${trimmed}' already exists`);
    }
    role.name = trimmed;
  }
  if (patch.description !== undefined) {
    role.description = String(patch.description).trim();
  }
  if (patch.permissions !== undefined) {
    role.permissions = validatePermissions(patch.permissions);
  }
  role.updatedAt = new Date().toISOString();

  recordAuditEvent({
    ...actor,
    action: 'role.updated',
    target: role.id,
    detail: `Updated role '${role.name}'`,
    status: 'success',
  });
  return { ...role, permissions: [...role.permissions] };
}

export function deleteRole(id: string, actor: AuditActor): void {
  const state = ensureState();
  const idx = state.roles.findIndex((r) => r.id === id);
  if (idx === -1) {
    throw new IamError(404, `Role not found: ${id}`);
  }
  const role = state.roles[idx];
  if (role.isBuiltin) {
    throw new IamError(400, `Cannot delete built-in role '${role.id}'`);
  }
  const assignedCount = state.users.filter((u) => u.roleId === id).length;
  if (assignedCount > 0) {
    throw new IamError(400, `Cannot delete role '${role.id}': assigned to ${assignedCount} user(s)`);
  }
  state.roles.splice(idx, 1);
  recordAuditEvent({
    ...actor,
    action: 'role.deleted',
    target: role.id,
    detail: `Deleted custom role '${role.name}'`,
    status: 'success',
  });
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new IamError(400, 'Valid email address is required');
  }
  return email;
}

function countActiveOwners(state: IamPersistedState, excludeUserId?: string): number {
  return state.users.filter(
    (u) => u.id !== excludeUserId && u.roleId === 'owner' && u.status === 'active'
  ).length;
}

export function listUsers(): SanitizedIamUser[] {
  return ensureState().users.map(sanitizeUser);
}

export function getUserById(id: string): IamUser | undefined {
  return ensureState().users.find((u) => u.id === id);
}

export function getUserByEmail(email: string): IamUser | undefined {
  const norm = email.trim().toLowerCase();
  return ensureState().users.find((u) => u.email === norm);
}

export function createUser(
  input: {
    email: string;
    name: string;
    roleId?: string;
    status?: UserStatus;
    password?: string;
    authProvider?: AuthProviderType;
    providerId?: string;
    providerSubject?: string;
    mfaEnabled?: boolean;
  },
  actor: AuditActor
): SanitizedIamUser {
  const state = ensureState();
  const email = normalizeEmail(input.email);
  if (state.users.some((u) => u.email === email)) {
    throw new IamError(409, `User with email '${email}' already exists`);
  }
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new IamError(400, 'User name is required');
  }
  const roleId = input.roleId || 'viewer';
  if (!state.roles.some((r) => r.id === roleId)) {
    throw new IamError(400, `Unknown roleId: ${roleId}`);
  }
  const status: UserStatus = input.status || 'active';
  if (!VALID_STATUSES.has(status)) {
    throw new IamError(400, `Invalid status: ${String(status)}`);
  }

  const now = new Date().toISOString();
  const user: IamUser = {
    id: `usr-${crypto.randomUUID()}`,
    orgId: state.organization.id,
    email,
    name: input.name.trim(),
    roleId,
    status,
    authProvider: input.authProvider || 'native',
    ...(input.providerId ? { providerId: input.providerId } : {}),
    ...(input.providerSubject ? { providerSubject: input.providerSubject } : {}),
    ...(input.password && input.password.length > 0
      ? { passwordHash: hashPassword(input.password) }
      : {}),
    mfaEnabled: Boolean(input.mfaEnabled),
    createdAt: now,
    updatedAt: now,
  };

  state.users.push(user);
  recordAuditEvent({
    ...actor,
    action: 'user.created',
    target: user.email,
    detail: `Created user ${user.email} with role '${user.roleId}' (${user.status})`,
    status: 'success',
  });
  return sanitizeUser(user);
}

export function updateUser(
  id: string,
  patch: {
    name?: string;
    roleId?: string;
    status?: UserStatus;
    password?: string;
    mfaEnabled?: boolean;
  },
  actor: AuditActor
): SanitizedIamUser {
  const state = ensureState();
  const user = state.users.find((u) => u.id === id);
  if (!user) {
    throw new IamError(404, `User not found: ${id}`);
  }

  const nextRoleId = patch.roleId ?? user.roleId;
  const nextStatus = patch.status ?? user.status;

  if (patch.roleId !== undefined && !state.roles.some((r) => r.id === patch.roleId)) {
    throw new IamError(400, `Unknown roleId: ${patch.roleId}`);
  }
  if (patch.status !== undefined && !VALID_STATUSES.has(patch.status)) {
    throw new IamError(400, `Invalid status: ${String(patch.status)}`);
  }

  if (
    user.roleId === 'owner' &&
    user.status === 'active' &&
    (nextRoleId !== 'owner' || nextStatus !== 'active') &&
    countActiveOwners(state, user.id) === 0
  ) {
    throw new IamError(400, 'Cannot demote or disable the last active organization owner');
  }

  if (patch.name !== undefined) {
    if (typeof patch.name !== 'string' || patch.name.trim().length === 0) {
      throw new IamError(400, 'User name cannot be empty');
    }
    user.name = patch.name.trim();
  }
  user.roleId = nextRoleId;
  user.status = nextStatus;
  if (patch.password !== undefined && patch.password.length > 0) {
    if (patch.password.length < 6) {
      throw new IamError(400, 'Password must be at least 6 characters');
    }
    user.passwordHash = hashPassword(patch.password);
  }
  if (patch.mfaEnabled !== undefined) {
    user.mfaEnabled = Boolean(patch.mfaEnabled);
  }
  user.updatedAt = new Date().toISOString();

  recordAuditEvent({
    ...actor,
    action: 'user.updated',
    target: user.email,
    detail: `Updated user ${user.email} (role=${user.roleId}, status=${user.status})`,
    status: 'success',
  });
  return sanitizeUser(user);
}

export function deleteUser(id: string, actor: AuditActor): void {
  const state = ensureState();
  const idx = state.users.findIndex((u) => u.id === id);
  if (idx === -1) {
    throw new IamError(404, `User not found: ${id}`);
  }
  const user = state.users[idx];
  if (user.roleId === 'owner' && user.status === 'active' && countActiveOwners(state, user.id) === 0) {
    throw new IamError(400, 'Cannot delete the last active organization owner');
  }
  state.users.splice(idx, 1);
  recordAuditEvent({
    ...actor,
    action: 'user.deleted',
    target: user.email,
    detail: `Deleted user ${user.email}`,
    status: 'success',
  });
}

// ---------------------------------------------------------------------------
// Authentication, Sessions & JIT Provisioning
// ---------------------------------------------------------------------------
export interface SessionAuthResult {
  token: string;
  user: SanitizedIamUser;
  role: IamRole;
  permissions: IamPermission[];
}

export function issueSessionForUser(user: IamUser): SessionAuthResult {
  const state = ensureState();
  const role =
    state.roles.find((r) => r.id === user.roleId) ||
    state.roles.find((r) => r.id === 'viewer') ||
    state.roles[0];
  const token = signJwt(
    {
      sub: user.id,
      email: user.email,
      orgId: user.orgId,
      roleId: role.id,
    },
    getJwtSigningSecret()
  );
  return {
    token,
    user: sanitizeUser(user),
    role: { ...role, permissions: [...role.permissions] },
    permissions: [...role.permissions],
  };
}

export function authenticateNative(emailRaw: string, password: string, ip?: string): SessionAuthResult {
  const state = ensureState();
  const email = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : '';
  const user = state.users.find((u) => u.email === email);

  if (!user || !password || !verifyPassword(password, user.passwordHash)) {
    recordAuditEvent({
      actorEmail: email || 'unknown',
      action: 'auth.login',
      target: email || 'unknown',
      detail: 'Invalid email or password',
      ip,
      status: 'denied',
    });
    throw new IamError(401, 'Invalid email or password');
  }

  if (user.status !== 'active') {
    recordAuditEvent({
      actorEmail: user.email,
      actorId: user.id,
      action: 'auth.login',
      target: user.email,
      detail: `Login rejected because account status is '${user.status}'`,
      ip,
      status: 'denied',
    });
    throw new IamError(403, `Account is ${user.status}`);
  }

  if (state.organization.ssoEnforced && user.roleId !== 'owner') {
    recordAuditEvent({
      actorEmail: user.email,
      actorId: user.id,
      action: 'auth.login',
      target: user.email,
      detail: 'Password login blocked because organization enforces SSO',
      ip,
      status: 'denied',
    });
    throw new IamError(403, 'SSO is enforced for this organization. Please sign in with your SSO provider.');
  }

  user.lastLoginAt = new Date().toISOString();
  user.updatedAt = user.lastLoginAt;
  recordAuditEvent({
    actorEmail: user.email,
    actorId: user.id,
    action: 'auth.login',
    target: user.email,
    detail: 'Signed in via native email/password',
    ip,
    status: 'success',
  });

  return issueSessionForUser(user);
}

export function authenticateDemoViewer(ip?: string): SessionAuthResult {
  const state = ensureState();
  const now = new Date().toISOString();
  let user = state.users.find((u) => u.email === 'viewer@pulsegrid.io');
  if (!user) {
    user = {
      id: 'usr-viewer-default',
      orgId: state.organization.id,
      email: 'viewer@pulsegrid.io',
      name: 'Demo Viewer',
      roleId: 'viewer',
      status: 'active',
      authProvider: 'native',
      passwordHash: hashPassword('pulsegrid-viewer'),
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    };
    state.users.push(user);
  } else {
    // Always enforce least-privilege viewer role & active status for the built-in Demo Viewer
    user.roleId = 'viewer';
    user.status = 'active';
  }

  user.lastLoginAt = now;
  user.updatedAt = now;
  recordAuditEvent({
    actorEmail: user.email,
    actorId: user.id,
    action: 'auth.demo_login',
    target: user.email,
    detail: 'Signed in as read-only Demo Viewer',
    ip,
    status: 'success',
  });

  return issueSessionForUser(user);
}

export function registerNativeUser(
  input: { name: string; email: string; password: string; orgName?: string },
  ip?: string
): SessionAuthResult {
  const state = ensureState();
  const email = normalizeEmail(input.email);
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new IamError(400, 'Name is required');
  }
  if (typeof input.password !== 'string' || input.password.length < 6) {
    throw new IamError(400, 'Password must be at least 6 characters');
  }
  if (state.users.some((u) => u.email === email)) {
    throw new IamError(409, `Account with email '${email}' already exists`);
  }

  const now = new Date().toISOString();
  let roleId = 'developer';
  if (input.orgName && input.orgName.trim().length > 0 && state.users.length === 0) {
    state.organization.name = input.orgName.trim();
    state.organization.updatedAt = now;
    roleId = 'owner';
  }

  const user: IamUser = {
    id: `usr-${crypto.randomUUID()}`,
    orgId: state.organization.id,
    email,
    name: input.name.trim(),
    roleId,
    status: 'active',
    authProvider: 'native',
    passwordHash: hashPassword(input.password),
    mfaEnabled: false,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  };
  state.users.push(user);

  recordAuditEvent({
    actorEmail: user.email,
    actorId: user.id,
    action: 'auth.register',
    target: user.email,
    detail: `Registered new user ${user.email} with role '${roleId}'`,
    ip,
    status: 'success',
  });

  return issueSessionForUser(user);
}

export function resolveRoleFromGroups(
  groups: string[],
  groupRoleMapping: Record<string, string>,
  defaultRoleId: string
): string {
  const state = ensureState();
  const validRoleIds = new Set(state.roles.map((r) => r.id));

  for (const group of groups) {
    const mapped = groupRoleMapping[group] ?? groupRoleMapping[group.toLowerCase()];
    if (mapped && validRoleIds.has(mapped)) {
      return mapped;
    }
  }
  return validRoleIds.has(defaultRoleId) ? defaultRoleId : 'viewer';
}

export function jitProvisionSsoUser(params: {
  email: string;
  name: string;
  roleId: string;
  authProvider: 'oauth' | 'saml';
  providerId: string;
  providerSubject?: string;
  ip?: string;
}): SessionAuthResult {
  const state = ensureState();
  const email = normalizeEmail(params.email);
  const now = new Date().toISOString();
  const validRoleId = state.roles.some((r) => r.id === params.roleId) ? params.roleId : 'viewer';

  let user = state.users.find((u) => u.email === email);
  if (user) {
    if (user.status === 'disabled') {
      recordAuditEvent({
        actorEmail: email,
        actorId: user.id,
        action: `auth.${params.authProvider}.login`,
        target: params.providerId,
        detail: 'SSO login rejected because user account is disabled',
        ip: params.ip,
        status: 'denied',
      });
      throw new IamError(403, 'User account is disabled');
    }
    user.name = params.name.trim() || user.name;
    user.roleId = validRoleId;
    user.status = 'active';
    user.authProvider = params.authProvider;
    user.providerId = params.providerId;
    if (params.providerSubject) user.providerSubject = params.providerSubject;
    user.lastLoginAt = now;
    user.updatedAt = now;
  } else {
    user = {
      id: `usr-${crypto.randomUUID()}`,
      orgId: state.organization.id,
      email,
      name: params.name.trim() || email.split('@')[0],
      roleId: validRoleId,
      status: 'active',
      authProvider: params.authProvider,
      providerId: params.providerId,
      ...(params.providerSubject ? { providerSubject: params.providerSubject } : {}),
      mfaEnabled: false,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };
    state.users.push(user);
  }

  recordAuditEvent({
    actorEmail: user.email,
    actorId: user.id,
    action: `auth.${params.authProvider}.login`,
    target: params.providerId,
    detail: `JIT authenticated ${user.email} via ${params.authProvider.toUpperCase()} provider '${params.providerId}' (role=${user.roleId})`,
    ip: params.ip,
    status: 'success',
  });

  return issueSessionForUser(user);
}

export function verifySessionToken(token: string): AuthenticatedPrincipal | null {
  const payload = verifyJwt(token, getJwtSigningSecret());
  if (!payload) return null;

  const state = ensureState();
  const user = state.users.find((u) => u.id === payload.sub && u.status === 'active');
  if (!user) return null;

  const role = state.roles.find((r) => r.id === user.roleId);
  if (!role) return null;

  return {
    user: sanitizeUser(user),
    role: { ...role, permissions: [...role.permissions] },
    permissions: [...role.permissions],
    authMethod: 'jwt',
  };
}

export function verifyApiKeyToken(rawKey: string): AuthenticatedPrincipal | null {
  if (!rawKey || !rawKey.startsWith('pgk_')) return null;
  const state = ensureState();
  const providedHash = sha256Hex(rawKey);
  const match = state.apiKeys.find((k) => timingSafeEqualStrings(k.keyHash, providedHash));
  if (!match) return null;

  if (match.expiresAt) {
    const expMs = Date.parse(match.expiresAt);
    if (Number.isFinite(expMs) && Date.now() >= expMs) {
      return null;
    }
  }

  const role = state.roles.find((r) => r.id === match.roleId) || state.roles.find((r) => r.id === 'viewer');
  if (!role) return null;

  match.lastUsedAt = new Date().toISOString();
  saveState();

  const effectivePermissions =
    match.permissions.length > 0 ? [...match.permissions] : [...role.permissions];

  const syntheticUser: SanitizedIamUser = {
    id: `apikey:${match.id}`,
    orgId: match.orgId,
    email: match.createdBy || `apikey-${match.prefix}@pulsegrid.io`,
    name: `API Key: ${match.name}`,
    roleId: role.id,
    status: 'active',
    authProvider: 'native',
    mfaEnabled: false,
    lastLoginAt: match.lastUsedAt,
    createdAt: match.createdAt,
    updatedAt: match.lastUsedAt,
  };

  return {
    user: syntheticUser,
    role: { ...role, permissions: effectivePermissions },
    permissions: effectivePermissions,
    authMethod: 'api_key',
    apiKeyId: match.id,
  };
}

// ---------------------------------------------------------------------------
// SSO Providers
// ---------------------------------------------------------------------------
async function validateSsoUrls(
  protocol: SsoProtocol,
  oauth?: OAuthProviderSettings,
  saml?: SamlProviderSettings
): Promise<void> {
  if (protocol === 'oauth2' && oauth) {
    const urls = [
      oauth.issuerUrl,
      oauth.authorizationUrl,
      oauth.tokenUrl,
      oauth.userInfoUrl,
    ].filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
    for (const u of urls) {
      await validateMonitorUrl(u);
    }
  }
  if (protocol === 'saml' && saml) {
    if (saml.ssoUrl && saml.ssoUrl.trim().length > 0) {
      await validateMonitorUrl(saml.ssoUrl);
    }
  }
}

export function listSsoProviders(masked = true): SsoProviderConfig[] {
  const providers = ensureState().ssoProviders;
  return masked ? providers.map(maskSsoProvider) : providers.map((p) => ({ ...p }));
}

export function listPublicEnabledSsoProviders(): PublicSsoProvider[] {
  return ensureState()
    .ssoProviders.filter((p) => p.enabled)
    .map((p) => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      vendor: p.vendor,
    }));
}

export function getSsoProvider(id: string): SsoProviderConfig | undefined {
  return ensureState().ssoProviders.find((p) => p.id === id);
}

export async function createSsoProvider(
  input: {
    id?: string;
    name: string;
    protocol: SsoProtocol;
    vendor: SsoVendor;
    enabled?: boolean;
    defaultRoleId?: string;
    groupRoleMapping?: Record<string, string>;
    oauth?: OAuthProviderSettings;
    saml?: SamlProviderSettings;
  },
  actor: AuditActor
): Promise<SsoProviderConfig> {
  const state = ensureState();
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new IamError(400, 'SSO provider name is required');
  }
  if (input.protocol !== 'oauth2' && input.protocol !== 'saml') {
    throw new IamError(400, "protocol must be 'oauth2' or 'saml'");
  }
  if (!VALID_VENDORS.has(input.vendor)) {
    throw new IamError(400, `Unsupported SSO vendor: ${String(input.vendor)}`);
  }
  const defaultRoleId = input.defaultRoleId || 'developer';
  if (!state.roles.some((r) => r.id === defaultRoleId)) {
    throw new IamError(400, `Unknown defaultRoleId: ${defaultRoleId}`);
  }

  if (input.protocol === 'oauth2') {
    if (!input.oauth?.authorizationUrl || !input.oauth?.tokenUrl || !input.oauth?.userInfoUrl) {
      throw new IamError(400, 'OAuth2 provider requires authorizationUrl, tokenUrl, and userInfoUrl');
    }
  } else {
    if (!input.saml?.entityId || !input.saml?.ssoUrl) {
      throw new IamError(400, 'SAML provider requires entityId and ssoUrl');
    }
  }

  await validateSsoUrls(input.protocol, input.oauth, input.saml);

  const id = (
    input.id?.trim() ||
    `sso-${input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}-${crypto.randomBytes(2).toString('hex')}`
  ).toLowerCase();

  if (state.ssoProviders.some((p) => p.id === id)) {
    throw new IamError(409, `SSO provider '${id}' already exists`);
  }

  const now = new Date().toISOString();
  const provider: SsoProviderConfig = {
    id,
    name: input.name.trim(),
    protocol: input.protocol,
    vendor: input.vendor,
    enabled: Boolean(input.enabled),
    defaultRoleId,
    groupRoleMapping:
      input.groupRoleMapping && typeof input.groupRoleMapping === 'object'
        ? { ...input.groupRoleMapping }
        : {},
    ...(input.protocol === 'oauth2' && input.oauth
      ? {
          oauth: {
            clientId: input.oauth.clientId || '',
            clientSecret: input.oauth.clientSecret || '',
            ...(input.oauth.issuerUrl ? { issuerUrl: input.oauth.issuerUrl.trim() } : {}),
            authorizationUrl: input.oauth.authorizationUrl.trim(),
            tokenUrl: input.oauth.tokenUrl.trim(),
            userInfoUrl: input.oauth.userInfoUrl.trim(),
            scopes: input.oauth.scopes || 'openid email profile',
            pkce: input.oauth.pkce !== false,
          },
        }
      : {}),
    ...(input.protocol === 'saml' && input.saml
      ? {
          saml: {
            entityId: input.saml.entityId.trim(),
            ssoUrl: input.saml.ssoUrl.trim(),
            x509Cert: input.saml.x509Cert || '',
            nameIdFormat:
              input.saml.nameIdFormat || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
            attributeMapping: input.saml.attributeMapping
              ? { ...input.saml.attributeMapping }
              : { email: 'email', name: 'displayName', groups: 'groups' },
          },
        }
      : {}),
    createdAt: now,
    updatedAt: now,
  };

  state.ssoProviders.push(provider);
  recordAuditEvent({
    ...actor,
    action: 'sso.provider.created',
    target: provider.id,
    detail: `Created ${provider.protocol.toUpperCase()} provider '${provider.name}' (${provider.vendor})`,
    status: 'success',
  });
  return maskSsoProvider(provider);
}

export async function updateSsoProvider(
  id: string,
  patch: Partial<
    Pick<
      SsoProviderConfig,
      'name' | 'vendor' | 'enabled' | 'defaultRoleId' | 'groupRoleMapping' | 'oauth' | 'saml'
    >
  >,
  actor: AuditActor
): Promise<SsoProviderConfig> {
  const state = ensureState();
  const provider = state.ssoProviders.find((p) => p.id === id);
  if (!provider) {
    throw new IamError(404, `SSO provider not found: ${id}`);
  }

  if (patch.defaultRoleId !== undefined && !state.roles.some((r) => r.id === patch.defaultRoleId)) {
    throw new IamError(400, `Unknown defaultRoleId: ${patch.defaultRoleId}`);
  }
  if (patch.vendor !== undefined && !VALID_VENDORS.has(patch.vendor)) {
    throw new IamError(400, `Unsupported SSO vendor: ${String(patch.vendor)}`);
  }

  let nextOauth = provider.oauth;
  if (provider.protocol === 'oauth2' && patch.oauth) {
    const incomingSecret = patch.oauth.clientSecret;
    const preservedSecret =
      incomingSecret === undefined || isMaskedPlaceholder(incomingSecret)
        ? provider.oauth?.clientSecret || ''
        : incomingSecret;
    nextOauth = {
      clientId: patch.oauth.clientId ?? provider.oauth?.clientId ?? '',
      clientSecret: preservedSecret,
      issuerUrl: patch.oauth.issuerUrl ?? provider.oauth?.issuerUrl,
      authorizationUrl: (patch.oauth.authorizationUrl ?? provider.oauth?.authorizationUrl ?? '').trim(),
      tokenUrl: (patch.oauth.tokenUrl ?? provider.oauth?.tokenUrl ?? '').trim(),
      userInfoUrl: (patch.oauth.userInfoUrl ?? provider.oauth?.userInfoUrl ?? '').trim(),
      scopes: patch.oauth.scopes ?? provider.oauth?.scopes ?? 'openid email profile',
      pkce: patch.oauth.pkce ?? provider.oauth?.pkce ?? true,
    };
  }

  let nextSaml = provider.saml;
  if (provider.protocol === 'saml' && patch.saml) {
    nextSaml = {
      entityId: (patch.saml.entityId ?? provider.saml?.entityId ?? '').trim(),
      ssoUrl: (patch.saml.ssoUrl ?? provider.saml?.ssoUrl ?? '').trim(),
      x509Cert: patch.saml.x509Cert ?? provider.saml?.x509Cert ?? '',
      nameIdFormat: patch.saml.nameIdFormat ?? provider.saml?.nameIdFormat,
      attributeMapping: patch.saml.attributeMapping ?? provider.saml?.attributeMapping,
    };
  }

  await validateSsoUrls(provider.protocol, nextOauth, nextSaml);

  if (patch.name !== undefined && patch.name.trim().length > 0) {
    provider.name = patch.name.trim();
  }
  if (patch.vendor !== undefined) {
    provider.vendor = patch.vendor;
  }
  if (patch.enabled !== undefined) {
    provider.enabled = Boolean(patch.enabled);
  }
  if (patch.defaultRoleId !== undefined) {
    provider.defaultRoleId = patch.defaultRoleId;
  }
  if (patch.groupRoleMapping !== undefined && typeof patch.groupRoleMapping === 'object') {
    provider.groupRoleMapping = { ...patch.groupRoleMapping };
  }
  if (provider.protocol === 'oauth2') {
    provider.oauth = nextOauth;
  } else {
    provider.saml = nextSaml;
  }
  provider.updatedAt = new Date().toISOString();

  recordAuditEvent({
    ...actor,
    action: 'sso.provider.updated',
    target: provider.id,
    detail: `Updated ${provider.protocol.toUpperCase()} provider '${provider.name}' (enabled=${provider.enabled})`,
    status: 'success',
  });
  return maskSsoProvider(provider);
}

export function deleteSsoProvider(id: string, actor: AuditActor): void {
  const state = ensureState();
  const idx = state.ssoProviders.findIndex((p) => p.id === id);
  if (idx === -1) {
    throw new IamError(404, `SSO provider not found: ${id}`);
  }
  const [removed] = state.ssoProviders.splice(idx, 1);
  recordAuditEvent({
    ...actor,
    action: 'sso.provider.deleted',
    target: removed.id,
    detail: `Deleted SSO provider '${removed.name}'`,
    status: 'success',
  });
}

// ---------------------------------------------------------------------------
// Scoped API Keys
// ---------------------------------------------------------------------------
export function listApiKeys(): SanitizedIamApiKey[] {
  return ensureState().apiKeys.map(sanitizeApiKey);
}

export function createApiKey(
  input: {
    name: string;
    roleId?: string;
    permissions?: IamPermission[];
    expiresAt?: string;
  },
  actor: AuditActor
): { apiKey: SanitizedIamApiKey; key: string } {
  const state = ensureState();
  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    throw new IamError(400, 'API key name is required');
  }
  const roleId = input.roleId || 'viewer';
  const role = state.roles.find((r) => r.id === roleId);
  if (!role) {
    throw new IamError(400, `Unknown roleId: ${roleId}`);
  }

  const permissions =
    input.permissions && input.permissions.length > 0
      ? validatePermissions(input.permissions)
      : [...role.permissions];

  if (input.expiresAt !== undefined && input.expiresAt !== '') {
    const expMs = Date.parse(input.expiresAt);
    if (!Number.isFinite(expMs)) {
      throw new IamError(400, 'expiresAt must be a valid ISO timestamp');
    }
  }

  const { rawKey, prefix, keyHash } = generateApiKey();
  const now = new Date().toISOString();
  const apiKey: IamApiKey = {
    id: `key-${crypto.randomUUID()}`,
    orgId: state.organization.id,
    name: input.name.trim(),
    prefix,
    keyHash,
    roleId: role.id,
    permissions,
    createdBy: actor.actorEmail,
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    createdAt: now,
  };

  state.apiKeys.push(apiKey);
  recordAuditEvent({
    ...actor,
    action: 'apikey.created',
    target: apiKey.id,
    detail: `Created scoped API key '${apiKey.name}' (${apiKey.prefix}..., role=${apiKey.roleId})`,
    status: 'success',
  });

  return {
    apiKey: sanitizeApiKey(apiKey),
    key: rawKey,
  };
}

export function deleteApiKey(id: string, actor: AuditActor): void {
  const state = ensureState();
  const idx = state.apiKeys.findIndex((k) => k.id === id);
  if (idx === -1) {
    throw new IamError(404, `API key not found: ${id}`);
  }
  const [removed] = state.apiKeys.splice(idx, 1);
  recordAuditEvent({
    ...actor,
    action: 'apikey.revoked',
    target: removed.id,
    detail: `Revoked API key '${removed.name}' (${removed.prefix}...)`,
    status: 'success',
  });
}
