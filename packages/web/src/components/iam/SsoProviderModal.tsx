import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Globe, KeyRound, Plus, Trash2, X } from 'lucide-react';
import type {
  IamRole,
  SsoGroupMapping,
  SsoPreset,
  SsoProtocol,
  SsoProvider,
  SsoProviderPayload,
} from './types';

interface SsoProviderModalProps {
  open: boolean;
  provider?: SsoProvider | null;
  initialPreset?: SsoPreset | null;
  roles: IamRole[];
  onClose: () => void;
  onSubmit: (payload: SsoProviderPayload, providerId?: string) => Promise<void>;
}

interface PresetConfig {
  id: SsoPreset;
  label: string;
  protocol: SsoProtocol;
  defaultName: string;
  issuerUrl?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  scopes?: string;
}

const PRESETS: PresetConfig[] = [
  {
    id: 'google',
    label: 'Google',
    protocol: 'oidc',
    defaultName: 'Google Workspace',
    issuerUrl: 'https://accounts.google.com',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    scopes: 'openid email profile',
  },
  {
    id: 'github',
    label: 'GitHub',
    protocol: 'oauth2',
    defaultName: 'GitHub Enterprise',
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userInfoUrl: 'https://api.github.com/user',
    scopes: 'read:user user:email read:org',
  },
  {
    id: 'okta',
    label: 'Okta',
    protocol: 'saml',
    defaultName: 'Okta SAML 2.0',
    scopes: 'openid email profile groups',
  },
  {
    id: 'azure_ad',
    label: 'Azure AD / Entra ID',
    protocol: 'oidc',
    defaultName: 'Microsoft Entra ID',
    issuerUrl: 'https://login.microsoftonline.com/<tenant-id>/v2.0',
    scopes: 'openid email profile',
  },
  {
    id: 'keycloak',
    label: 'Keycloak',
    protocol: 'oidc',
    defaultName: 'Keycloak OIDC',
    issuerUrl: 'https://sso.example.com/realms/pulsegrid',
    scopes: 'openid email profile groups',
  },
  {
    id: 'custom_oidc',
    label: 'Custom OIDC',
    protocol: 'oidc',
    defaultName: 'Custom OIDC',
    scopes: 'openid email profile',
  },
  {
    id: 'custom_saml',
    label: 'Custom SAML 2.0',
    protocol: 'saml',
    defaultName: 'Custom SAML 2.0',
  },
];

export const SsoProviderModal: React.FC<SsoProviderModalProps> = ({
  open,
  provider,
  initialPreset,
  roles,
  onClose,
  onSubmit,
}) => {
  const isEdit = Boolean(provider);
  const [preset, setPreset] = useState<SsoPreset>('google');
  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState<SsoProtocol>('oidc');
  const [enabled, setEnabled] = useState(true);
  const [defaultRoleId, setDefaultRoleId] = useState('');
  const [autoProvision, setAutoProvision] = useState(true);

  // OAuth2 / OIDC
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [issuerUrl, setIssuerUrl] = useState('');
  const [authorizationUrl, setAuthorizationUrl] = useState('');
  const [tokenUrl, setTokenUrl] = useState('');
  const [userInfoUrl, setUserInfoUrl] = useState('');
  const [scopesText, setScopesText] = useState('openid email profile');

  // SAML 2.0
  const [idpEntityId, setIdpEntityId] = useState('');
  const [idpSsoUrl, setIdpSsoUrl] = useState('');
  const [idpCertificate, setIdpCertificate] = useState('');
  const [spEntityId, setSpEntityId] = useState('');
  const [nameIdFormat, setNameIdFormat] = useState(
    'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
  );
  const [attributeEmail, setAttributeEmail] = useState('email');
  const [attributeName, setAttributeName] = useState('name');
  const [attributeGroups, setAttributeGroups] = useState('groups');

  // Group -> Role mappings
  const [mappings, setMappings] = useState<SsoGroupMapping[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showMappings, setShowMappings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (presetId: SsoPreset) => {
    const cfg = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];
    setPreset(cfg.id);
    setProtocol(cfg.protocol);
    setName(cfg.defaultName);
    setIssuerUrl(cfg.issuerUrl ?? '');
    setAuthorizationUrl(cfg.authorizationUrl ?? '');
    setTokenUrl(cfg.tokenUrl ?? '');
    setUserInfoUrl(cfg.userInfoUrl ?? '');
    setScopesText(cfg.scopes ?? 'openid email profile');
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setShowAdvanced(false);

    const fallbackRole =
      roles.find((r) => r.id === 'viewer' || r.name.toLowerCase() === 'viewer')?.id ??
      roles[0]?.id ??
      'viewer';

    if (provider) {
      setPreset((provider.preset as SsoPreset) || (provider.protocol === 'saml' ? 'custom_saml' : 'custom_oidc'));
      setName(provider.name || '');
      setProtocol(provider.protocol || 'oidc');
      setEnabled(Boolean(provider.enabled));
      setDefaultRoleId(provider.defaultRoleId || fallbackRole);
      setAutoProvision(provider.autoProvision !== false);
      setClientId(provider.clientId || '');
      setClientSecret('');
      setIssuerUrl(provider.issuerUrl || '');
      setAuthorizationUrl(provider.authorizationUrl || '');
      setTokenUrl(provider.tokenUrl || '');
      setUserInfoUrl(provider.userInfoUrl || '');
      setScopesText(
        Array.isArray(provider.scopes) && provider.scopes.length > 0
          ? provider.scopes.join(' ')
          : 'openid email profile'
      );
      setIdpEntityId(provider.idpEntityId || '');
      setIdpSsoUrl(provider.idpSsoUrl || '');
      setIdpCertificate(provider.idpCertificate || '');
      setSpEntityId(provider.spEntityId || '');
      setNameIdFormat(
        provider.nameIdFormat || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
      );
      setAttributeEmail(provider.attributeEmail || 'email');
      setAttributeName(provider.attributeName || 'name');
      setAttributeGroups(provider.attributeGroups || 'groups');
      const existingMappings = provider.groupRoleMappings ?? [];
      setMappings(existingMappings);
      setShowMappings(existingMappings.length > 0);
    } else {
      applyPreset(initialPreset || 'google');
      setEnabled(true);
      setDefaultRoleId(fallbackRole);
      setAutoProvision(true);
      setClientId('');
      setClientSecret('');
      setIdpEntityId('');
      setIdpSsoUrl('');
      setIdpCertificate('');
      setSpEntityId('');
      setNameIdFormat('urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress');
      setAttributeEmail('email');
      setAttributeName('name');
      setAttributeGroups('groups');
      setMappings([]);
      setShowMappings(false);
    }
  }, [open, provider, initialPreset, roles]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isSaml = protocol === 'saml';

  const addMappingRow = () => {
    const defaultRole = roles.find((r) => r.id === 'sre')?.id ?? roles[0]?.id ?? 'viewer';
    setMappings((prev) => [...prev, { group: '', roleId: defaultRole }]);
    setShowMappings(true);
  };

  const updateMappingRow = (index: number, field: keyof SsoGroupMapping, value: string) => {
    setMappings((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const removeMappingRow = (index: number) => {
    setMappings((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Provider display name is required.');
      return;
    }

    if (isSaml) {
      if (!idpSsoUrl.trim()) {
        setError('IdP SSO URL is required for SAML 2.0 providers.');
        return;
      }
    } else {
      if (!clientId.trim()) {
        setError('Client ID is required for OAuth 2.0 / OIDC providers.');
        return;
      }
    }

    const cleanMappings = mappings
      .map((m) => ({ group: m.group.trim(), roleId: m.roleId }))
      .filter((m) => m.group.length > 0 && m.roleId.length > 0);

    const payload: SsoProviderPayload = {
      name: name.trim(),
      protocol,
      preset,
      enabled,
      defaultRoleId: defaultRoleId || undefined,
      autoProvision,
      groupRoleMappings: cleanMappings,
    };

    if (isSaml) {
      payload.idpEntityId = idpEntityId.trim() || undefined;
      payload.idpSsoUrl = idpSsoUrl.trim();
      payload.idpCertificate = idpCertificate.trim() || undefined;
      payload.spEntityId = spEntityId.trim() || undefined;
      payload.nameIdFormat = nameIdFormat.trim() || undefined;
      payload.attributeEmail = attributeEmail.trim() || undefined;
      payload.attributeName = attributeName.trim() || undefined;
      payload.attributeGroups = attributeGroups.trim() || undefined;
    } else {
      payload.clientId = clientId.trim();
      if (clientSecret.trim()) {
        payload.clientSecret = clientSecret.trim();
      }
      payload.issuerUrl = issuerUrl.trim() || undefined;
      payload.authorizationUrl = authorizationUrl.trim() || undefined;
      payload.tokenUrl = tokenUrl.trim() || undefined;
      payload.userInfoUrl = userInfoUrl.trim() || undefined;
      payload.scopes = scopesText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(payload, provider?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save SSO provider.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sso-modal-title"
        className="relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-pg-border px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/10 text-violet-400">
              {isSaml ? <KeyRound className="h-4 w-4" /> : <Globe className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="sso-modal-title" className="text-sm font-bold text-pg-text">
                {isEdit ? `Edit SSO Provider: ${provider?.name}` : 'Add SSO Provider'}
              </h2>
              <p className="text-xs text-pg-muted">
                Connect OAuth 2.0 / OIDC or SAML 2.0 identity providers with Group-to-Role mapping.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-4 overflow-y-auto px-6 py-4">
            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            {/* Quick Provider Presets */}
            {!isEdit && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-pg-muted">
                  Identity Provider Preset
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PRESETS.map((p) => {
                    const active = preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Essential Fields */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-pg-muted">
                  Display Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Okta Production"
                  required
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-pg-muted">Protocol</label>
                <select
                  value={protocol}
                  onChange={(e) => setProtocol(e.target.value as SsoProtocol)}
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                >
                  <option value="oidc">OIDC (OAuth 2.0)</option>
                  <option value="oauth2">OAuth 2.0</option>
                  <option value="saml">SAML 2.0</option>
                </select>
              </div>
            </div>

            {isSaml ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-pg-muted">
                      IdP SSO URL (Single Sign-On URL)
                    </label>
                    <input
                      type="url"
                      value={idpSsoUrl}
                      onChange={(e) => setIdpSsoUrl(e.target.value)}
                      placeholder="https://acme.okta.com/app/.../sso/saml"
                      required
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-pg-muted">
                      IdP Entity ID (Issuer)
                    </label>
                    <input
                      type="text"
                      value={idpEntityId}
                      onChange={(e) => setIdpEntityId(e.target.value)}
                      placeholder="http://www.okta.com/exk..."
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-pg-muted">
                    IdP X.509 Signing Certificate (PEM)
                  </label>
                  <textarea
                    rows={3}
                    value={idpCertificate}
                    onChange={(e) => setIdpCertificate(e.target.value)}
                    placeholder="-----BEGIN CERTIFICATE-----&#10;MIID...&#10;-----END CERTIFICATE-----"
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-[11px] text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-pg-muted">
                      Client ID
                    </label>
                    <input
                      type="text"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      placeholder="1234567890-abc.apps.googleusercontent.com"
                      required
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-pg-muted">
                      Client Secret {isEdit && provider?.hasClientSecret ? '(configured)' : ''}
                    </label>
                    <input
                      type="password"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      placeholder={isEdit ? 'Leave blank to keep existing' : 'GOCSPX-...'}
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-pg-muted">
                    Issuer / Discovery URL (OIDC)
                  </label>
                  <input
                    type="text"
                    value={issuerUrl}
                    onChange={(e) => setIssuerUrl(e.target.value)}
                    placeholder="https://accounts.google.com"
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>
            )}

            {/* Default Role & Status */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-pg-muted">
                  Default Role for New Users
                </label>
                <select
                  value={defaultRoleId}
                  onChange={(e) => setDefaultRoleId(e.target.value)}
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id} className="bg-pg-surface text-pg-text">
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-4 pb-1">
                <label className="inline-flex items-center gap-2 text-xs text-pg-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="accent-emerald-500 cursor-pointer"
                  />
                  <span>Enabled</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-pg-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoProvision}
                    onChange={(e) => setAutoProvision(e.target.checked)}
                    className="accent-emerald-500 cursor-pointer"
                  />
                  <span>JIT Auto-Provision</span>
                </label>
              </div>
            </div>

            {/* Collapsible Group -> Role Mapping */}
            <div className="rounded-xl border border-pg-border bg-pg-bg/60">
              <button
                type="button"
                onClick={() => setShowMappings((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
              >
                <span>Group → Role Mappings ({mappings.length})</span>
                {showMappings ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>

              {showMappings && (
                <div className="space-y-2 border-t border-pg-border px-3.5 py-3">
                  {mappings.length === 0 ? (
                    <p className="text-[11px] text-pg-subtle">
                      Map IdP groups (e.g. <span className="font-mono">platform-sre</span>) to
                      PulseGrid RBAC roles automatically on login.
                    </p>
                  ) : (
                    mappings.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={row.group}
                          onChange={(e) => updateMappingRow(idx, 'group', e.target.value)}
                          placeholder="IdP group name (e.g. sre-oncall)"
                          className="flex-1 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                        />
                        <span className="text-xs text-pg-subtle">→</span>
                        <select
                          value={row.roleId}
                          onChange={(e) => updateMappingRow(idx, 'roleId', e.target.value)}
                          className="w-40 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeMappingRow(idx)}
                          aria-label="Remove mapping"
                          className="rounded-lg p-1.5 text-pg-muted hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                  <button
                    type="button"
                    onClick={addMappingRow}
                    className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1 text-[11px] font-medium text-emerald-400 hover:border-emerald-500/40 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add Group Mapping</span>
                  </button>
                </div>
              )}
            </div>

            {/* Collapsible Advanced Protocol Settings */}
            <div className="rounded-xl border border-pg-border bg-pg-bg/60">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
              >
                <span>
                  Advanced {isSaml ? 'SAML 2.0 Attributes & SP Entity' : 'OAuth 2.0 Endpoints & Scopes'}
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>

              {showAdvanced && (
                <div className="space-y-3 border-t border-pg-border px-3.5 py-3">
                  {isSaml ? (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            SP Entity ID (optional override)
                          </label>
                          <input
                            type="text"
                            value={spEntityId}
                            onChange={(e) => setSpEntityId(e.target.value)}
                            placeholder="https://pulsegrid.example.com/saml"
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            NameID Format
                          </label>
                          <input
                            type="text"
                            value={nameIdFormat}
                            onChange={(e) => setNameIdFormat(e.target.value)}
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Email Attribute
                          </label>
                          <input
                            type="text"
                            value={attributeEmail}
                            onChange={(e) => setAttributeEmail(e.target.value)}
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Name Attribute
                          </label>
                          <input
                            type="text"
                            value={attributeName}
                            onChange={(e) => setAttributeName(e.target.value)}
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Groups Attribute
                          </label>
                          <input
                            type="text"
                            value={attributeGroups}
                            onChange={(e) => setAttributeGroups(e.target.value)}
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
                          />
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Authorization URL
                          </label>
                          <input
                            type="text"
                            value={authorizationUrl}
                            onChange={(e) => setAuthorizationUrl(e.target.value)}
                            placeholder="https://provider/oauth/authorize"
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Token URL
                          </label>
                          <input
                            type="text"
                            value={tokenUrl}
                            onChange={(e) => setTokenUrl(e.target.value)}
                            placeholder="https://provider/oauth/token"
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            UserInfo URL
                          </label>
                          <input
                            type="text"
                            value={userInfoUrl}
                            onChange={(e) => setUserInfoUrl(e.target.value)}
                            placeholder="https://provider/userinfo"
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                            Scopes (space-separated)
                          </label>
                          <input
                            type="text"
                            value={scopesText}
                            onChange={(e) => setScopesText(e.target.value)}
                            placeholder="openid email profile"
                            className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-pg-border px-6 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-3.5 py-2 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : isEdit ? 'Save Provider' : 'Add Provider'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
