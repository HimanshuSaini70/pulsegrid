import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileSearch,
  Globe,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import {
  createApiKey,
  createRole,
  createSsoProvider,
  createUser,
  deleteRole,
  deleteSsoProvider,
  deleteUser,
  getOAuthCallbackUrl,
  getOrganization,
  getSamlAcsUrl,
  getSamlMetadataUrl,
  listApiKeys,
  listAuditEvents,
  listPermissions,
  listRoles,
  listSsoProviders,
  listUsers,
  revokeApiKey,
  startOAuth,
  startSaml,
  updateOrganization,
  updateRole,
  updateSsoProvider,
  updateUser,
} from '../components/iam/api';
import { UserModal } from '../components/iam/UserModal';
import { RoleModal } from '../components/iam/RoleModal';
import { SsoProviderModal } from '../components/iam/SsoProviderModal';
import { ApiKeyModal } from '../components/iam/ApiKeyModal';
import type {
  CreateApiKeyPayload,
  CreateRolePayload,
  CreateUserPayload,
  IamApiKey,
  IamAuditEvent,
  IamOrganization,
  IamPermission,
  IamRole,
  IamUser,
  OrgPlan,
  SsoPreset,
  SsoProvider,
  SsoProviderPayload,
  UpdateRolePayload,
  UpdateUserPayload,
} from '../components/iam/types';

type TabId = 'users' | 'roles' | 'sso' | 'apikeys' | 'audit';

const TABS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'users', label: 'Users & Teams', icon: Users },
  { id: 'roles', label: 'Roles & Permissions', icon: Shield },
  { id: 'sso', label: 'SSO (OAuth & SAML)', icon: Globe },
  { id: 'apikeys', label: 'Scoped API Keys', icon: KeyRound },
  { id: 'audit', label: 'Security Audit Log', icon: FileSearch },
];

const PLAN_LABELS: Record<OrgPlan, string> = {
  community: 'Community',
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
};

const PLAN_BADGE_STYLES: Record<OrgPlan, string> = {
  community: 'border-pg-border-strong bg-pg-elevated text-pg-muted',
  starter: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',
  pro: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  enterprise: 'border-violet-500/35 bg-violet-500/10 text-violet-300',
};

function getInitials(name: string, email: string): string {
  const source = (name || email || '?').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatProviderLabel(authProvider: string): string {
  const lower = (authProvider || 'native').toLowerCase();
  if (lower === 'saml') return 'SAML 2.0';
  if (lower === 'oauth2' || lower === 'oidc') return 'OAuth2';
  return 'Native';
}

function providerBadgeStyle(authProvider: string): string {
  const lower = (authProvider || 'native').toLowerCase();
  if (lower === 'saml') return 'border-violet-500/35 bg-violet-500/10 text-violet-300';
  if (lower === 'oauth2' || lower === 'oidc') return 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300';
  return 'border-pg-border-strong bg-pg-elevated text-pg-muted';
}

function statusBadgeStyle(status: string): string {
  const lower = (status || 'active').toLowerCase();
  if (lower === 'active') return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
  if (lower === 'invited') return 'border-amber-500/35 bg-amber-500/10 text-amber-300';
  return 'border-rose-500/35 bg-rose-500/10 text-rose-300';
}

function isBuiltInRole(role: IamRole): boolean {
  if (typeof role.builtIn === 'boolean') return role.builtIn;
  if (typeof role.isBuiltIn === 'boolean') return role.isBuiltIn;
  return ['owner', 'admin', 'sre', 'developer', 'viewer'].includes(role.id.toLowerCase());
}

export const UsersPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') as TabId | null;
  const activeTab: TabId = TABS.some((t) => t.id === rawTab) ? (rawTab as TabId) : 'users';

  const setActiveTab = (tab: TabId) => {
    setSearchParams({ tab }, { replace: true });
  };

  // Data state
  const [org, setOrg] = useState<IamOrganization>({
    name: 'PulseGrid Workspace',
    plan: 'enterprise',
    ssoEnforced: false,
    allowedDomains: [],
  });
  const [users, setUsers] = useState<IamUser[]>([]);
  const [roles, setRoles] = useState<IamRole[]>([]);
  const [permissions, setPermissions] = useState<IamPermission[]>([]);
  const [ssoProviders, setSsoProviders] = useState<SsoProvider[]>([]);
  const [apiKeys, setApiKeys] = useState<IamApiKey[]>([]);
  const [auditEvents, setAuditEvents] = useState<IamAuditEvent[]>([]);

  // UI state
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditStatusFilter, setAuditStatusFilter] = useState('all');

  // Modals
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<IamUser | null>(null);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<IamRole | null>(null);
  const [ssoModalOpen, setSsoModalOpen] = useState(false);
  const [editingSso, setEditingSso] = useState<SsoProvider | null>(null);
  const [initialSsoPreset, setInitialSsoPreset] = useState<SsoPreset | null>(null);
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false);

  // One-time raw API key banner
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<{
    name: string;
    rawKey: string;
  } | null>(null);

  // SSO Test Redirect preview
  const [ssoTestPreview, setSsoTestPreview] = useState<{
    providerId: string;
    providerName: string;
    url: string;
    note?: string;
  } | null>(null);

  // Org edit inline
  const [orgBusy, setOrgBusy] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const copyText = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 2000);
    } catch {
      // Fallback ignored
    }
  }, []);

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const results = await Promise.allSettled([
        getOrganization(),
        listUsers(),
        listRoles(),
        listPermissions(),
        listSsoProviders(),
        listApiKeys(),
        listAuditEvents(100),
      ]);

      if (results[0].status === 'fulfilled') setOrg(results[0].value);
      if (results[1].status === 'fulfilled') setUsers(results[1].value);
      if (results[2].status === 'fulfilled') setRoles(results[2].value);
      if (results[3].status === 'fulfilled') setPermissions(results[3].value);
      if (results[4].status === 'fulfilled') setSsoProviders(results[4].value);
      if (results[5].status === 'fulfilled') setApiKeys(results[5].value);
      if (results[6].status === 'fulfilled') setAuditEvents(results[6].value);

      const allFailed = results.every((r) => r.status === 'rejected');
      if (allFailed) {
        const firstErr = results[0].status === 'rejected' ? results[0].reason : null;
        setError(
          firstErr instanceof Error
            ? firstErr.message
            : 'Unable to load IAM & SSO configuration from backend.'
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  const roleMap = useMemo(() => {
    const m = new Map<string, IamRole>();
    for (const r of roles) m.set(r.id, r);
    return m;
  }, [roles]);

  const permMap = useMemo(() => {
    const m = new Map<string, IamPermission>();
    for (const p of permissions) m.set(p.id, p);
    return m;
  }, [permissions]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && u.roleId !== userRoleFilter) return false;
      if (!q) return true;
      const teamHit = (u.teams ?? []).some((t) => t.toLowerCase().includes(q));
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        teamHit
      );
    });
  }, [users, userSearch, userRoleFilter]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditEvents.filter((ev) => {
      if (auditStatusFilter !== 'all' && (ev.status || '').toLowerCase() !== auditStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (ev.actorEmail || '').toLowerCase().includes(q) ||
        (ev.action || '').toLowerCase().includes(q) ||
        (ev.target || '').toLowerCase().includes(q) ||
        (ev.detail || '').toLowerCase().includes(q)
      );
    });
  }, [auditEvents, auditSearch, auditStatusFilter]);

  // --- Handlers ---

  const handleToggleSsoEnforced = async () => {
    setOrgBusy(true);
    try {
      const updated = await updateOrganization({ ssoEnforced: !org.ssoEnforced });
      setOrg(updated);
      showToast(
        updated.ssoEnforced
          ? 'SSO enforcement enabled for workspace.'
          : 'SSO enforcement disabled (native login allowed).'
      );
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update organization settings.');
    } finally {
      setOrgBusy(false);
    }
  };

  const handleSaveUser = async (
    payload: CreateUserPayload | UpdateUserPayload,
    userId?: string
  ) => {
    if (userId) {
      const updated = await updateUser(userId, payload as UpdateUserPayload);
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
      showToast(`Updated user ${updated.name}.`);
    } else {
      const created = await createUser(payload as CreateUserPayload);
      setUsers((prev) => [created, ...prev]);
      showToast(`Invited ${created.email}.`);
    }
    listAuditEvents(100).then(setAuditEvents).catch(() => {});
  };

  const handleInlineRoleChange = async (user: IamUser, nextRoleId: string) => {
    setBusyUserId(user.id);
    try {
      const updated = await updateUser(user.id, { roleId: nextRoleId });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      const roleName = roleMap.get(nextRoleId)?.name ?? nextRoleId;
      showToast(`Assigned ${user.name} to ${roleName}.`);
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user role.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleUserStatus = async (user: IamUser) => {
    const nextStatus = user.status === 'disabled' ? 'active' : 'disabled';
    setBusyUserId(user.id);
    try {
      const updated = await updateUser(user.id, { status: nextStatus });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      showToast(
        nextStatus === 'disabled'
          ? `Disabled account for ${user.email}.`
          : `Re-enabled account for ${user.email}.`
      );
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUser = async (user: IamUser) => {
    if (!window.confirm(`Remove user ${user.name} (${user.email}) from PulseGrid?`)) return;
    setBusyUserId(user.id);
    try {
      await deleteUser(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      showToast(`Deleted user ${user.email}.`);
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveRole = async (
    payload: CreateRolePayload | UpdateRolePayload,
    roleId?: string
  ) => {
    if (roleId) {
      const updated = await updateRole(roleId, payload as UpdateRolePayload);
      setRoles((prev) => prev.map((r) => (r.id === roleId ? updated : r)));
      showToast(`Updated role "${updated.name}".`);
    } else {
      const created = await createRole(payload as CreateRolePayload);
      setRoles((prev) => [...prev, created]);
      showToast(`Created custom role "${created.name}".`);
    }
    listAuditEvents(100).then(setAuditEvents).catch(() => {});
  };

  const handleDeleteRole = async (role: IamRole) => {
    if (!window.confirm(`Delete custom role "${role.name}"?`)) return;
    try {
      await deleteRole(role.id);
      setRoles((prev) => prev.filter((r) => r.id !== role.id));
      showToast(`Deleted role "${role.name}".`);
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete role.');
    }
  };

  const handleSaveSso = async (payload: SsoProviderPayload, providerId?: string) => {
    if (providerId) {
      const updated = await updateSsoProvider(providerId, payload);
      setSsoProviders((prev) => prev.map((p) => (p.id === providerId ? updated : p)));
      showToast(`Updated SSO provider "${updated.name}".`);
    } else {
      const created = await createSsoProvider(payload);
      setSsoProviders((prev) => [...prev, created]);
      showToast(`Added SSO provider "${created.name}".`);
    }
    listAuditEvents(100).then(setAuditEvents).catch(() => {});
  };

  const handleToggleSsoProvider = async (provider: SsoProvider) => {
    try {
      const updated = await updateSsoProvider(provider.id, { enabled: !provider.enabled });
      setSsoProviders((prev) => prev.map((p) => (p.id === provider.id ? updated : p)));
      showToast(
        updated.enabled
          ? `Enabled SSO provider "${updated.name}".`
          : `Disabled SSO provider "${updated.name}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle SSO provider.');
    }
  };

  const handleDeleteSso = async (provider: SsoProvider) => {
    if (!window.confirm(`Delete SSO provider "${provider.name}"?`)) return;
    try {
      await deleteSsoProvider(provider.id);
      setSsoProviders((prev) => prev.filter((p) => p.id !== provider.id));
      if (ssoTestPreview?.providerId === provider.id) setSsoTestPreview(null);
      showToast(`Removed SSO provider "${provider.name}".`);
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete SSO provider.');
    }
  };

  const handleTestSsoRedirect = async (provider: SsoProvider) => {
    setError(null);
    try {
      if (provider.protocol === 'saml') {
        const res = await startSaml(provider.id);
        setSsoTestPreview({
          providerId: provider.id,
          providerName: provider.name,
          url: res.redirectUrl || res.idpSsoUrl || '',
          note: 'Generated SAML 2.0 AuthnRequest redirect URL.',
        });
      } else {
        const res = await startOAuth(provider.id);
        setSsoTestPreview({
          providerId: provider.id,
          providerName: provider.name,
          url: res.authorizationUrl,
          note: res.state ? `OAuth 2.0 state=${res.state}` : 'Generated OAuth 2.0 authorization URL.',
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate SSO redirect URL.');
    }
  };

  const handleCreateApiKey = async (payload: CreateApiKeyPayload) => {
    const res = await createApiKey(payload);
    setApiKeys((prev) => [res.apiKey, ...prev]);
    setNewlyCreatedKey({ name: res.apiKey.name, rawKey: res.rawKey });
    showToast(`Created API key "${res.apiKey.name}".`);
    listAuditEvents(100).then(setAuditEvents).catch(() => {});
  };

  const handleRevokeApiKey = async (key: IamApiKey) => {
    if (!window.confirm(`Revoke API key "${key.name}" (${key.prefix}...)? This cannot be undone.`)) {
      return;
    }
    try {
      await revokeApiKey(key.id);
      setApiKeys((prev) => prev.filter((k) => k.id !== key.id));
      showToast(`Revoked API key "${key.name}".`);
      listAuditEvents(100).then(setAuditEvents).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke API key.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="rounded-2xl border border-pg-border bg-pg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
                <Building2 className="h-4 w-4" />
              </div>
              <h1 className="text-lg font-bold tracking-tight text-pg-text">{org.name}</h1>
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${
                  PLAN_BADGE_STYLES[org.plan] ?? PLAN_BADGE_STYLES.community
                }`}
              >
                {PLAN_LABELS[org.plan] ?? org.plan} Plan
              </span>
            </div>
            <p className="text-xs text-pg-muted">
              Manage workspace users, fine-grained RBAC roles, OAuth 2.0 / SAML 2.0 single sign-on,
              scoped API keys, and security audit trails.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* SSO Enforcement Toggle */}
            <button
              type="button"
              disabled={orgBusy}
              onClick={handleToggleSsoEnforced}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                org.ssoEnforced
                  ? 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                  : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>SSO Enforced: {org.ssoEnforced ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => loadAll(true)}
              disabled={refreshing}
              title="Refresh IAM data"
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Quick CTAs */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-pg-border pt-4">
          <div className="flex flex-wrap items-center gap-4 text-xs text-pg-muted">
            <span>
              <strong className="font-mono text-pg-text">{users.length}</strong> Users
            </span>
            <span>
              <strong className="font-mono text-pg-text">{roles.length}</strong> Roles
            </span>
            <span>
              <strong className="font-mono text-pg-text">
                {ssoProviders.filter((p) => p.enabled).length}/{ssoProviders.length}
              </strong>{' '}
              SSO Active
            </span>
            <span>
              <strong className="font-mono text-pg-text">{apiKeys.length}</strong> API Keys
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingUser(null);
                setUserModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Invite User</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingRole(null);
                setRoleModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-emerald-500/40 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Role</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingSso(null);
                setInitialSsoPreset(null);
                setSsoModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-violet-500/40 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add SSO Provider</span>
            </button>
          </div>
        </div>
      </div>

      {/* Alerts / Toast */}
      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-emerald-300 hover:text-pg-text cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-pg-text cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Deep-linked Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-pg-border pb-2">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition cursor-pointer ${
                active
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300'
                  : 'border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Loading State */}
      {loading ? (
        <div className="rounded-2xl border border-pg-border bg-pg-surface p-10 text-center font-mono text-xs text-pg-muted">
          Loading IAM workspace configuration...
        </div>
      ) : (
        <>
          {/* TAB 1: USERS & TEAMS */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search users by name, email, team..."
                      className="w-64 rounded-lg border border-pg-border-strong bg-pg-surface py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>

                  <select
                    value={userRoleFilter}
                    onChange={(e) => setUserRoleFilter(e.target.value)}
                    aria-label="Filter by role"
                    className="rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                  >
                    <option value="all">All Roles ({users.length})</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <span className="font-mono text-[11px] text-pg-subtle">
                  Showing {filteredUsers.length} of {users.length} members
                </span>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-pg-border bg-pg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-pg-border bg-pg-elevated/60 text-[11px] uppercase tracking-wider text-pg-subtle">
                    <tr>
                      <th className="px-4 py-3 font-medium">User</th>
                      <th className="px-4 py-3 font-medium">Auth Provider</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Last Active</th>
                      <th className="px-4 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pg-border">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-pg-muted">
                          No users match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((user) => (
                        <tr key={user.id} className="hover:bg-pg-hover/60">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 font-mono text-[11px] font-bold text-emerald-300">
                                {getInitials(user.name, user.email)}
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-pg-text">{user.name}</div>
                                <div className="font-mono text-[11px] text-pg-muted">
                                  {user.email}
                                </div>
                                {user.teams && user.teams.length > 0 && (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {user.teams.map((team) => (
                                      <span
                                        key={team}
                                        className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle"
                                      >
                                        {team}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${providerBadgeStyle(
                                user.authProvider
                              )}`}
                            >
                              {formatProviderLabel(user.authProvider)}
                            </span>
                          </td>

                          <td className="px-4 py-3">
                            <select
                              value={user.roleId}
                              disabled={busyUserId === user.id}
                              onChange={(e) => handleInlineRoleChange(user, e.target.value)}
                              aria-label={`Role for ${user.name}`}
                              className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1 text-xs font-medium text-pg-text outline-none focus:border-emerald-500/60 cursor-pointer"
                            >
                              {roles.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                            </select>
                          </td>

                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusBadgeStyle(
                                user.status
                              )}`}
                            >
                              {user.status}
                            </span>
                          </td>

                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">
                            {formatDateTime(user.lastLoginAt ?? user.createdAt)}
                          </td>

                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUser(user);
                                  setUserModalOpen(true);
                                }}
                                title="Edit user"
                                className="rounded-lg p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyUserId === user.id}
                                onClick={() => handleToggleUserStatus(user)}
                                title={user.status === 'disabled' ? 'Enable user' : 'Disable user'}
                                className="rounded-lg p-1.5 text-pg-muted hover:bg-pg-hover hover:text-amber-400 cursor-pointer"
                              >
                                {user.status === 'disabled' ? (
                                  <UserCheck className="h-3.5 w-3.5" />
                                ) : (
                                  <UserX className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busyUserId === user.id}
                                onClick={() => handleDeleteUser(user)}
                                title="Delete user"
                                className="rounded-lg p-1.5 text-pg-muted hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: ROLES & PERMISSIONS */}
          {activeTab === 'roles' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-pg-muted">
                  Built-in RBAC roles provide safe defaults. Create custom roles with exact
                  permission scopes for specialized teams or automation.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRole(null);
                    setRoleModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create Custom Role</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {roles.map((role) => {
                  const builtIn = isBuiltInRole(role);
                  const memberCount = users.filter((u) => u.roleId === role.id).length;

                  // Group this role's permissions by category
                  const byCategory = new Map<string, string[]>();
                  for (const permId of role.permissions) {
                    const meta = permMap.get(permId);
                    const cat = meta?.category || permId.split(':')[0] || 'General';
                    const arr = byCategory.get(cat) ?? [];
                    arr.push(meta?.label || permId);
                    byCategory.set(cat, arr);
                  }

                  return (
                    <div
                      key={role.id}
                      className="flex flex-col justify-between rounded-2xl border border-pg-border bg-pg-surface p-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-bold text-pg-text">{role.name}</h3>
                              <span
                                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                                  builtIn
                                    ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                }`}
                              >
                                {builtIn ? 'Built-in' : 'Custom'}
                              </span>
                            </div>
                            {role.description && (
                              <p className="mt-1 text-xs text-pg-muted">{role.description}</p>
                            )}
                          </div>

                          {!builtIn && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRole(role);
                                  setRoleModalOpen(true);
                                }}
                                title="Edit custom role"
                                className="rounded-lg p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRole(role)}
                                title="Delete custom role"
                                className="rounded-lg p-1.5 text-pg-muted hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-3 font-mono text-[11px] text-pg-subtle">
                          <span>{role.permissions.length} permissions</span>
                          <span>·</span>
                          <span>{memberCount} member{memberCount === 1 ? '' : 's'}</span>
                        </div>

                        <div className="space-y-2 border-t border-pg-border pt-3">
                          {Array.from(byCategory.entries()).map(([cat, labels]) => (
                            <div key={cat}>
                              <div className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-pg-subtle">
                                {cat}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {labels.slice(0, 6).map((label) => (
                                  <span
                                    key={label}
                                    className="rounded-md border border-pg-border bg-pg-bg px-2 py-0.5 text-[10px] text-pg-muted"
                                  >
                                    {label}
                                  </span>
                                ))}
                                {labels.length > 6 && (
                                  <span className="rounded-md border border-pg-border bg-pg-elevated px-2 py-0.5 font-mono text-[10px] text-pg-subtle">
                                    +{labels.length - 6} more
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: SSO (OAUTH 2.0 / OIDC & SAML 2.0) */}
          {activeTab === 'sso' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-pg-muted">
                  Configure enterprise Identity Providers with automatic Group-to-Role mapping and
                  Just-In-Time (JIT) provisioning.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSso(null);
                    setInitialSsoPreset(null);
                    setSsoModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add SSO Provider</span>
                </button>
              </div>

              {/* Test Redirect Preview Banner */}
              {ssoTestPreview && (
                <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-4 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="font-semibold text-cyan-300">
                        Test Redirect Preview — {ssoTestPreview.providerName}
                      </div>
                      {ssoTestPreview.note && (
                        <div className="font-mono text-[11px] text-pg-muted">
                          {ssoTestPreview.note}
                        </div>
                      )}
                      <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-3 py-2 font-mono text-[11px] text-pg-text break-all">
                        <span className="flex-1">{ssoTestPreview.url}</span>
                        <button
                          type="button"
                          onClick={() => copyText(ssoTestPreview.url, 'test-redirect')}
                          className="shrink-0 rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                          title="Copy redirect URL"
                        >
                          {copiedId === 'test-redirect' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <a
                          href={ssoTestPreview.url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 rounded p-1 text-cyan-300 hover:text-cyan-200"
                          title="Open in new tab"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSsoTestPreview(null)}
                      className="rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {ssoProviders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-pg-border-strong bg-pg-surface p-8 text-center">
                  <Globe className="mx-auto mb-3 h-8 w-8 text-pg-subtle" />
                  <h3 className="text-sm font-semibold text-pg-text">No SSO Providers Configured</h3>
                  <p className="mx-auto mt-1 max-w-md text-xs text-pg-muted">
                    Connect Google Workspace, GitHub, Okta, Microsoft Entra ID, Keycloak, or any
                    SAML 2.0 / OIDC Identity Provider in minutes.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {(
                      [
                        { preset: 'google', label: 'Google Workspace' },
                        { preset: 'okta', label: 'Okta SAML 2.0' },
                        { preset: 'azure_ad', label: 'Azure AD / Entra ID' },
                        { preset: 'github', label: 'GitHub OAuth' },
                      ] as Array<{ preset: SsoPreset; label: string }>
                    ).map((item) => (
                      <button
                        key={item.preset}
                        type="button"
                        onClick={() => {
                          setEditingSso(null);
                          setInitialSsoPreset(item.preset);
                          setSsoModalOpen(true);
                        }}
                        className="rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-1.5 text-xs font-medium text-pg-text hover:border-emerald-500/40 cursor-pointer"
                      >
                        + {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {ssoProviders.map((provider) => {
                    const isSaml = provider.protocol === 'saml';
                    const metadataUrl = getSamlMetadataUrl(provider.id);
                    const acsUrl = getSamlAcsUrl(provider.id);
                    const oauthCallbackUrl = getOAuthCallbackUrl(provider.id);
                    const mappings = provider.groupRoleMappings ?? [];

                    return (
                      <div
                        key={provider.id}
                        className="flex flex-col justify-between space-y-4 rounded-2xl border border-pg-border bg-pg-surface p-5"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-bold text-pg-text">{provider.name}</h3>
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                    isSaml
                                      ? 'border-violet-500/35 bg-violet-500/10 text-violet-300'
                                      : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300'
                                  }`}
                                >
                                  {isSaml ? 'SAML 2.0' : 'OAuth 2.0 / OIDC'}
                                </span>
                              </div>
                              <div className="mt-1 font-mono text-[11px] text-pg-subtle">
                                Default role:{' '}
                                <span className="text-pg-text">
                                  {roleMap.get(provider.defaultRoleId || '')?.name ??
                                    provider.defaultRoleId ??
                                    'Viewer'}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleToggleSsoProvider(provider)}
                              className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                provider.enabled
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                  : 'border-pg-border-strong bg-pg-bg text-pg-muted'
                              }`}
                            >
                              {provider.enabled ? 'Enabled' : 'Disabled'}
                            </button>
                          </div>

                          {/* Group -> Role Mapping Summary */}
                          <div className="rounded-xl border border-pg-border bg-pg-bg/60 p-3">
                            <div className="mb-1.5 text-[11px] font-semibold text-pg-muted">
                              Group → Role Mappings ({mappings.length})
                            </div>
                            {mappings.length === 0 ? (
                              <div className="text-[11px] text-pg-subtle">
                                All users receive the default role on sign-in.
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {mappings.map((m, idx) => (
                                  <span
                                    key={`${m.group}-${idx}`}
                                    className="inline-flex items-center gap-1 rounded-md border border-pg-border bg-pg-surface px-2 py-0.5 font-mono text-[10px] text-pg-text"
                                  >
                                    <span>{m.group}</span>
                                    <span className="text-pg-subtle">→</span>
                                    <span className="text-emerald-400">
                                      {roleMap.get(m.roleId)?.name ?? m.roleId}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Protocol Callback / Metadata Copy Boxes */}
                          {isSaml ? (
                            <div className="space-y-2">
                              <div>
                                <div className="mb-1 flex items-center justify-between text-[11px] text-pg-muted">
                                  <span>SP Metadata XML URL</span>
                                  <a
                                    href={metadataUrl}
                                    download={`pulsegrid-saml-${provider.id}-metadata.xml`}
                                    className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:underline"
                                  >
                                    <Download className="h-3 w-3" />
                                    <span>Download Metadata XML</span>
                                  </a>
                                </div>
                                <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-[11px] text-pg-text">
                                  <span className="truncate flex-1">{metadataUrl}</span>
                                  <button
                                    type="button"
                                    onClick={() => copyText(metadataUrl, `meta-${provider.id}`)}
                                    title="Copy SP Metadata XML URL"
                                    className="shrink-0 rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                                  >
                                    {copiedId === `meta-${provider.id}` ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>

                              <div>
                                <div className="mb-1 text-[11px] text-pg-muted">
                                  ACS Callback URL (Assertion Consumer Service)
                                </div>
                                <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-[11px] text-pg-text">
                                  <span className="truncate flex-1">{acsUrl}</span>
                                  <button
                                    type="button"
                                    onClick={() => copyText(acsUrl, `acs-${provider.id}`)}
                                    title="Copy ACS Callback URL"
                                    className="shrink-0 rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                                  >
                                    {copiedId === `acs-${provider.id}` ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="mb-1 text-[11px] text-pg-muted">
                                Redirect / Callback URL
                              </div>
                              <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-[11px] text-pg-text">
                                <span className="truncate flex-1">{oauthCallbackUrl}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyText(oauthCallbackUrl, `oauth-${provider.id}`)
                                  }
                                  title="Copy OAuth Callback URL"
                                  className="shrink-0 rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                                >
                                  {copiedId === `oauth-${provider.id}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-pg-border pt-3">
                          <button
                            type="button"
                            onClick={() => handleTestSsoRedirect(provider)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>Test Redirect</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSso(provider);
                                setSsoModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSso(provider)}
                              className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs font-medium text-pg-muted hover:border-rose-500/40 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: SCOPED API KEYS */}
          {activeTab === 'apikeys' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-pg-muted">
                  Issue role-scoped <span className="font-mono">pgk_</span> keys for CI/CD
                  pipelines, OTLP collectors, and programmatic API automation.
                </p>
                <button
                  type="button"
                  onClick={() => setApiKeyModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create API Key</span>
                </button>
              </div>

              {/* One-Time Generated Key Banner */}
              {newlyCreatedKey && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                        <KeyRound className="h-4 w-4" />
                        <span>API Key Created: {newlyCreatedKey.name}</span>
                      </div>
                      <p className="text-xs text-pg-muted">
                        Copy this secret key now — for security, it will{' '}
                        <strong className="text-pg-text">not be shown again</strong> after you
                        dismiss this banner.
                      </p>
                      <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text">
                        <span className="flex-1 break-all">{newlyCreatedKey.rawKey}</span>
                        <button
                          type="button"
                          onClick={() => copyText(newlyCreatedKey.rawKey, 'new-api-key')}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                        >
                          {copiedId === 'new-api-key' ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy Key</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewlyCreatedKey(null)}
                      aria-label="Dismiss key banner"
                      className="rounded p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto rounded-2xl border border-pg-border bg-pg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-pg-border bg-pg-elevated/60 text-[11px] uppercase tracking-wider text-pg-subtle">
                    <tr>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Prefix</th>
                      <th className="px-4 py-3 font-medium">Scoped Role</th>
                      <th className="px-4 py-3 font-medium">Created</th>
                      <th className="px-4 py-3 font-medium">Last Used</th>
                      <th className="px-4 py-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pg-border">
                    {apiKeys.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-pg-muted">
                          No scoped API keys issued yet. Click <strong>Create API Key</strong> to
                          generate one.
                        </td>
                      </tr>
                    ) : (
                      apiKeys.map((key) => (
                        <tr key={key.id} className="hover:bg-pg-hover/60">
                          <td className="px-4 py-3 font-semibold text-pg-text">{key.name}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">
                            {key.prefix}...
                          </td>
                          <td className="px-4 py-3">
                            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300">
                              {key.roleName || roleMap.get(key.roleId)?.name || key.roleId}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">
                            {formatDateTime(key.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">
                            {formatDateTime(key.lastUsedAt)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleRevokeApiKey(key)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Revoke</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: SECURITY AUDIT LOG */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Filter by actor, action, target..."
                      className="w-64 rounded-lg border border-pg-border-strong bg-pg-surface py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>

                  <select
                    value={auditStatusFilter}
                    onChange={(e) => setAuditStatusFilter(e.target.value)}
                    aria-label="Filter audit status"
                    className="rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                  >
                    <option value="all">All Statuses</option>
                    <option value="success">Success</option>
                    <option value="failure">Failure</option>
                    <option value="denied">Denied</option>
                  </select>
                </div>

                <span className="font-mono text-[11px] text-pg-subtle">
                  {filteredAudit.length} events
                </span>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-pg-border bg-pg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-pg-border bg-pg-elevated/60 text-[11px] uppercase tracking-wider text-pg-subtle">
                    <tr>
                      <th className="px-4 py-3 font-medium">Timestamp</th>
                      <th className="px-4 py-3 font-medium">Actor</th>
                      <th className="px-4 py-3 font-medium">Action</th>
                      <th className="px-4 py-3 font-medium">Target</th>
                      <th className="px-4 py-3 font-medium">Detail</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pg-border">
                    {filteredAudit.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-pg-muted">
                          No audit events recorded for this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredAudit.map((ev, idx) => {
                        const statusLower = (ev.status || 'success').toLowerCase();
                        const badgeClass =
                          statusLower === 'success'
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                            : statusLower === 'denied'
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                              : 'border-rose-500/35 bg-rose-500/10 text-rose-300';

                        return (
                          <tr key={ev.id ?? `${ev.at}-${idx}`} className="hover:bg-pg-hover/60">
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-pg-muted">
                              {formatDateTime(ev.at)}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-pg-text">
                              {ev.actorEmail || 'system'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="rounded border border-pg-border bg-pg-bg px-2 py-0.5 font-mono text-[10px] text-pg-text">
                                {ev.action}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-pg-muted">
                              {ev.target}
                            </td>
                            <td className="max-w-xs truncate px-4 py-2.5 text-pg-muted">
                              {ev.detail || '—'}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${badgeClass}`}
                              >
                                {ev.status || 'success'}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modals */}
      <UserModal
        open={userModalOpen}
        user={editingUser}
        roles={roles}
        onClose={() => {
          setUserModalOpen(false);
          setEditingUser(null);
        }}
        onSubmit={handleSaveUser}
      />

      <RoleModal
        open={roleModalOpen}
        role={editingRole}
        permissions={permissions}
        onClose={() => {
          setRoleModalOpen(false);
          setEditingRole(null);
        }}
        onSubmit={handleSaveRole}
      />

      <SsoProviderModal
        open={ssoModalOpen}
        provider={editingSso}
        initialPreset={initialSsoPreset}
        roles={roles}
        onClose={() => {
          setSsoModalOpen(false);
          setEditingSso(null);
          setInitialSsoPreset(null);
        }}
        onSubmit={handleSaveSso}
      />

      <ApiKeyModal
        open={apiKeyModalOpen}
        roles={roles}
        permissions={permissions}
        onClose={() => setApiKeyModalOpen(false)}
        onSubmit={handleCreateApiKey}
      />
    </div>
  );
};

export default UsersPage;
