export type IamPermission =
  | 'telemetry:read'
  | 'dashboards:read'
  | 'dashboards:write'
  | 'alerts:read'
  | 'alerts:write'
  | 'silences:write'
  | 'uptime:read'
  | 'uptime:write'
  | 'slos:read'
  | 'slos:write'
  | 'ai:use'
  | 'ai:plan'
  | 'ai:action'
  | 'integrations:write'
  | 'modules:write'
  | 'users:read'
  | 'users:write'
  | 'sso:manage'
  | 'audit:read'
  | 'billing:manage';

export type PermissionCategory =
  | 'Observability'
  | 'Alerting & SLOs'
  | 'AI Copilot'
  | 'Administration';

export interface PermissionCatalogItem {
  id: IamPermission;
  label: string;
  description: string;
  category: PermissionCategory;
}

export const PERMISSION_CATALOG: readonly PermissionCatalogItem[] = [
  // Observability
  {
    id: 'telemetry:read',
    label: 'Read Telemetry',
    description: 'View metrics, traces, logs, topology, and infrastructure telemetry.',
    category: 'Observability',
  },
  {
    id: 'dashboards:read',
    label: 'Read Dashboards',
    description: 'View custom dashboards and PromQL panels.',
    category: 'Observability',
  },
  {
    id: 'dashboards:write',
    label: 'Manage Dashboards',
    description: 'Create, edit, and delete custom dashboards.',
    category: 'Observability',
  },
  {
    id: 'uptime:read',
    label: 'Read Uptime Monitors',
    description: 'View synthetic uptime checks and status history.',
    category: 'Observability',
  },
  {
    id: 'uptime:write',
    label: 'Manage Uptime Monitors',
    description: 'Create, update, probe, and delete synthetic uptime monitors.',
    category: 'Observability',
  },

  // Alerting & SLOs
  {
    id: 'alerts:read',
    label: 'Read Alerts',
    description: 'View alert rules, firing incidents, and notification history.',
    category: 'Alerting & SLOs',
  },
  {
    id: 'alerts:write',
    label: 'Manage Alerts',
    description: 'Create, edit, acknowledge, resolve, and delete alert rules and incidents.',
    category: 'Alerting & SLOs',
  },
  {
    id: 'silences:write',
    label: 'Manage Silences',
    description: 'Create and expire alert silences and maintenance windows.',
    category: 'Alerting & SLOs',
  },
  {
    id: 'slos:read',
    label: 'Read SLOs',
    description: 'View SLO targets, burn rates, and error budgets.',
    category: 'Alerting & SLOs',
  },
  {
    id: 'slos:write',
    label: 'Manage SLOs',
    description: 'Create, edit, and delete Service Level Objectives.',
    category: 'Alerting & SLOs',
  },

  // AI Copilot
  {
    id: 'ai:use',
    label: 'Use AI Copilot',
    description: 'Run read-only AI investigations and telemetry Q&A.',
    category: 'AI Copilot',
  },
  {
    id: 'ai:plan',
    label: 'Generate AI Plans',
    description: 'Generate remediation runbooks and incident response plans.',
    category: 'AI Copilot',
  },
  {
    id: 'ai:action',
    label: 'Execute AI Actions',
    description: 'Approve and execute state-changing AI remediation actions.',
    category: 'AI Copilot',
  },

  // Administration
  {
    id: 'integrations:write',
    label: 'Manage Integrations',
    description: 'Configure notification channels, webhooks, and external backends.',
    category: 'Administration',
  },
  {
    id: 'modules:write',
    label: 'Manage Modules',
    description: 'Enable or disable control-plane modules and telemetry settings.',
    category: 'Administration',
  },
  {
    id: 'users:read',
    label: 'Read Users & Roles',
    description: 'View organization members, roles, and API keys.',
    category: 'Administration',
  },
  {
    id: 'users:write',
    label: 'Manage Users & Roles',
    description: 'Invite, update, disable users, manage custom roles, and issue API keys.',
    category: 'Administration',
  },
  {
    id: 'sso:manage',
    label: 'Manage SSO & Org Security',
    description: 'Configure OAuth 2.0/OIDC and SAML 2.0 providers and organization policies.',
    category: 'Administration',
  },
  {
    id: 'audit:read',
    label: 'Read Audit Log',
    description: 'Inspect IAM authentication, RBAC, and security audit events.',
    category: 'Administration',
  },
  {
    id: 'billing:manage',
    label: 'Manage Billing & Plan',
    description: 'Manage organization subscription plan, seats, and billing controls.',
    category: 'Administration',
  },
] as const;

export const ALL_PERMISSIONS: readonly IamPermission[] = PERMISSION_CATALOG.map((p) => p.id);

export const VALID_PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);

export type OrganizationPlan = 'community' | 'starter' | 'pro' | 'enterprise';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  plan: OrganizationPlan;
  ssoEnforced: boolean;
  allowedDomains: string[];
  seatLimit: number;
  createdAt: string;
  updatedAt: string;
}

export interface IamRole {
  id: string;
  name: string;
  description: string;
  permissions: IamPermission[];
  isBuiltin: boolean;
  createdAt: string;
  updatedAt: string;
}

export type UserStatus = 'active' | 'invited' | 'disabled';
export type AuthProviderType = 'native' | 'oauth' | 'saml';

export interface IamUser {
  id: string;
  orgId: string;
  email: string;
  name: string;
  roleId: string;
  status: UserStatus;
  authProvider: AuthProviderType;
  providerId?: string;
  providerSubject?: string;
  passwordHash?: string;
  mfaEnabled: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type SanitizedIamUser = Omit<IamUser, 'passwordHash'>;

export type SsoProtocol = 'oauth2' | 'saml';

export type SsoVendor =
  | 'google'
  | 'github'
  | 'okta'
  | 'azure_ad'
  | 'keycloak'
  | 'custom_oidc'
  | 'okta_saml'
  | 'azure_saml'
  | 'keycloak_saml'
  | 'custom_saml';

export interface OAuthProviderSettings {
  clientId: string;
  clientSecret: string;
  issuerUrl?: string;
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string;
  pkce?: boolean;
}

export interface SamlAttributeMapping {
  email?: string;
  name?: string;
  groups?: string;
}

export interface SamlProviderSettings {
  entityId: string;
  ssoUrl: string;
  x509Cert: string;
  nameIdFormat?: string;
  attributeMapping?: SamlAttributeMapping;
}

export interface SsoProviderConfig {
  id: string;
  name: string;
  protocol: SsoProtocol;
  vendor: SsoVendor;
  enabled: boolean;
  defaultRoleId: string;
  groupRoleMapping: Record<string, string>;
  oauth?: OAuthProviderSettings;
  saml?: SamlProviderSettings;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSsoProvider {
  id: string;
  name: string;
  protocol: SsoProtocol;
  vendor: SsoVendor;
}

export interface IamApiKey {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  keyHash: string;
  roleId: string;
  permissions: IamPermission[];
  createdBy: string;
  lastUsedAt?: string;
  expiresAt?: string;
  createdAt: string;
}

export type SanitizedIamApiKey = Omit<IamApiKey, 'keyHash'>;

export interface IamAuditEvent {
  id: string;
  at: string;
  actorEmail: string;
  actorId?: string;
  action: string;
  target?: string;
  detail: string;
  ip?: string;
  status: 'success' | 'denied';
}

export interface IamPersistedState {
  version: 1;
  jwtSecret: string;
  organization: Organization;
  roles: IamRole[];
  users: IamUser[];
  ssoProviders: SsoProviderConfig[];
  apiKeys: IamApiKey[];
  auditEvents: IamAuditEvent[];
}

export interface JwtPayload {
  sub: string;
  email: string;
  orgId: string;
  roleId: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedPrincipal {
  user: SanitizedIamUser;
  role: IamRole;
  permissions: IamPermission[];
  authMethod: 'jwt' | 'api_key';
  apiKeyId?: string;
}

export interface AuditActor {
  actorEmail: string;
  actorId?: string;
  ip?: string;
}

export class IamError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'IamError';
    this.statusCode = statusCode;
  }
}
