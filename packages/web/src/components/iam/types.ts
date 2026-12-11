export type OrgPlan = 'community' | 'starter' | 'pro' | 'enterprise';
export type AuthProviderType = 'native' | 'oauth2' | 'oidc' | 'saml';
export type UserStatus = 'active' | 'invited' | 'disabled';
export type SsoProtocol = 'oauth2' | 'oidc' | 'saml';
export type SsoPreset =
  | 'google'
  | 'github'
  | 'okta'
  | 'azure_ad'
  | 'keycloak'
  | 'custom_oidc'
  | 'custom_saml';

export interface IamPermission {
  id: string;
  label: string;
  category: string;
  description: string;
}

export interface IamOrganization {
  id?: string;
  name: string;
  slug?: string;
  plan: OrgPlan;
  ssoEnforced: boolean;
  allowedDomains: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface IamUser {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleName?: string;
  authProvider: AuthProviderType | string;
  ssoProviderId?: string | null;
  status: UserStatus;
  teams?: string[];
  avatarUrl?: string | null;
  lastLoginAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface IamRole {
  id: string;
  name: string;
  description?: string;
  permissions: string[];
  builtIn?: boolean;
  isBuiltIn?: boolean;
  userCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SsoGroupMapping {
  group: string;
  roleId: string;
}

export interface SsoProvider {
  id: string;
  name: string;
  protocol: SsoProtocol;
  preset?: SsoPreset | string;
  enabled: boolean;
  defaultRoleId?: string;
  groupRoleMappings?: SsoGroupMapping[];
  autoProvision?: boolean;
  // OAuth 2.0 / OIDC
  clientId?: string;
  clientSecret?: string;
  hasClientSecret?: boolean;
  issuerUrl?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  scopes?: string[];
  // SAML 2.0
  idpEntityId?: string;
  idpSsoUrl?: string;
  idpCertificate?: string;
  spEntityId?: string;
  nameIdFormat?: string;
  attributeEmail?: string;
  attributeName?: string;
  attributeGroups?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IamApiKey {
  id: string;
  name: string;
  prefix: string;
  roleId: string;
  roleName?: string;
  permissions?: string[];
  createdBy?: string;
  createdAt?: string;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revoked?: boolean;
}

export interface IamAuditEvent {
  id?: string;
  at: string;
  actorEmail: string;
  actorId?: string;
  action: string;
  target: string;
  detail?: string;
  status: 'success' | 'failure' | 'denied' | string;
  ip?: string;
}

export interface PublicSsoProvider {
  id: string;
  name: string;
  protocol: SsoProtocol;
  preset?: SsoPreset | string;
  enabled?: boolean;
}

export interface AuthMeResponse {
  authenticated: boolean;
  authRequired: boolean;
  user: IamUser | null;
  role: IamRole | null;
  permissions: string[];
  organization: IamOrganization | null;
  ssoProviders: PublicSsoProvider[];
}

export interface AuthLoginResponse {
  token: string;
  user: IamUser;
  role: IamRole | null;
  permissions: string[];
}

export interface CreateUserPayload {
  name: string;
  email: string;
  roleId: string;
  password?: string;
  status?: UserStatus;
  authProvider?: AuthProviderType;
  teams?: string[];
}

export interface UpdateUserPayload {
  name?: string;
  email?: string;
  roleId?: string;
  password?: string;
  status?: UserStatus;
  authProvider?: AuthProviderType;
  teams?: string[];
}

export interface CreateRolePayload {
  name: string;
  description?: string;
  permissions: string[];
}

export type UpdateRolePayload = Partial<CreateRolePayload>;

export interface SsoProviderPayload {
  name: string;
  protocol: SsoProtocol;
  preset?: SsoPreset | string;
  enabled: boolean;
  defaultRoleId?: string;
  groupRoleMappings?: SsoGroupMapping[];
  autoProvision?: boolean;
  clientId?: string;
  clientSecret?: string;
  issuerUrl?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  scopes?: string[];
  idpEntityId?: string;
  idpSsoUrl?: string;
  idpCertificate?: string;
  spEntityId?: string;
  nameIdFormat?: string;
  attributeEmail?: string;
  attributeName?: string;
  attributeGroups?: string;
}

export interface CreateApiKeyPayload {
  name: string;
  roleId: string;
  permissions?: string[];
  expiresInDays?: number | null;
}

export interface CreateApiKeyResponse {
  apiKey: IamApiKey;
  rawKey: string;
}

export interface UpdateOrganizationPayload {
  name?: string;
  plan?: OrgPlan;
  ssoEnforced?: boolean;
  allowedDomains?: string[];
}
