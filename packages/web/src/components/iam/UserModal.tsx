import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, UserPlus, Users, X } from 'lucide-react';
import type {
  AuthProviderType,
  CreateUserPayload,
  IamRole,
  IamUser,
  UpdateUserPayload,
  UserStatus,
} from './types';

interface UserModalProps {
  open: boolean;
  user?: IamUser | null;
  roles: IamRole[];
  onClose: () => void;
  onSubmit: (payload: CreateUserPayload | UpdateUserPayload, userId?: string) => Promise<void>;
}

export const UserModal: React.FC<UserModalProps> = ({
  open,
  user,
  roles,
  onClose,
  onSubmit,
}) => {
  const isEdit = Boolean(user);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<UserStatus>('active');
  const [authProvider, setAuthProvider] = useState<AuthProviderType>('native');
  const [teamsText, setTeamsText] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setShowAdvanced(false);
    if (user) {
      setName(user.name || '');
      setEmail(user.email || '');
      setRoleId(user.roleId || roles[0]?.id || 'viewer');
      setPassword('');
      setStatus(user.status || 'active');
      const prov = (user.authProvider || 'native').toLowerCase();
      setAuthProvider(
        prov === 'oauth2' || prov === 'oidc' || prov === 'saml' ? (prov as AuthProviderType) : 'native'
      );
      setTeamsText(Array.isArray(user.teams) ? user.teams.join(', ') : '');
    } else {
      setName('');
      setEmail('');
      const defaultRole =
        roles.find((r) => r.id === 'developer' || r.name.toLowerCase() === 'developer') ??
        roles.find((r) => r.id === 'sre') ??
        roles[0];
      setRoleId(defaultRole?.id || 'viewer');
      setPassword('');
      setStatus('active');
      setAuthProvider('native');
      setTeamsText('');
    }
  }, [open, user, roles]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedName) {
      setError('Full name is required.');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('A valid email address is required.');
      return;
    }
    if (!roleId) {
      setError('Please select a role.');
      return;
    }

    const teams = teamsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const payload: CreateUserPayload | UpdateUserPayload = {
      name: trimmedName,
      email: trimmedEmail,
      roleId,
      status,
      authProvider,
      teams,
    };
    if (password.trim()) {
      payload.password = password.trim();
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(payload, user?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save user.');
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
        aria-labelledby="user-modal-title"
        className="relative z-10 w-full max-w-lg rounded-2xl border border-pg-border-strong bg-pg-surface p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              {isEdit ? <Users className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="user-modal-title" className="text-sm font-bold text-pg-text">
                {isEdit ? 'Edit User' : 'Invite User'}
              </h2>
              <p className="text-xs text-pg-muted">
                {isEdit
                  ? 'Update profile, assigned role, or account access.'
                  : 'Add a team member and assign their RBAC role.'}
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

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Full Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                required
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Work Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="jane@acme.io"
                required
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">RBAC Role</label>
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text outline-none focus:border-emerald-500/60"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id} className="bg-pg-surface text-pg-text">
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">
                {isEdit ? 'Reset Password (optional)' : 'Temporary Password (optional)'}
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isEdit ? 'Leave blank to keep' : 'Optional for SSO / invite'}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          {/* Collapsible Advanced Options */}
          <div className="rounded-xl border border-pg-border bg-pg-bg/60">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <span>Advanced options (Status, Auth Provider, Teams)</span>
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>

            {showAdvanced && (
              <div className="space-y-3 border-t border-pg-border px-3.5 py-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                      Account Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as UserStatus)}
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                    >
                      <option value="active">Active</option>
                      <option value="invited">Invited</option>
                      <option value="disabled">Disabled</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                      Auth Provider
                    </label>
                    <select
                      value={authProvider}
                      onChange={(e) => setAuthProvider(e.target.value as AuthProviderType)}
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs text-pg-text outline-none focus:border-emerald-500/60"
                    >
                      <option value="native">Native (Email & Password)</option>
                      <option value="oauth2">OAuth 2.0 / OIDC</option>
                      <option value="saml">SAML 2.0</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-pg-muted">
                    Teams (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={teamsText}
                    onChange={(e) => setTeamsText(e.target.value)}
                    placeholder="platform-sre, payments, core-infra"
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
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
              {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Invite User'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
