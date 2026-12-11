import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, KeyRound, X } from 'lucide-react';
import type { CreateApiKeyPayload, IamPermission, IamRole } from './types';

interface ApiKeyModalProps {
  open: boolean;
  roles: IamRole[];
  permissions: IamPermission[];
  onClose: () => void;
  onSubmit: (payload: CreateApiKeyPayload) => Promise<void>;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  open,
  roles,
  permissions,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [roleId, setRoleId] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<string>('90');
  const [customPermsEnabled, setCustomPermsEnabled] = useState(false);
  const [selectedPerms, setSelectedPerms] = useState<Set<string>>(new Set());
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName('');
    const defaultRole =
      roles.find((r) => r.id === 'sre' || r.name.toLowerCase() === 'sre') ?? roles[0];
    setRoleId(defaultRole?.id || 'viewer');
    setExpiresInDays('90');
    setCustomPermsEnabled(false);
    setSelectedPerms(new Set(defaultRole?.permissions ?? []));
    setShowAdvanced(false);
  }, [open, roles]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeRole = useMemo(() => roles.find((r) => r.id === roleId), [roles, roleId]);

  const handleRoleChange = (nextRoleId: string) => {
    setRoleId(nextRoleId);
    const found = roles.find((r) => r.id === nextRoleId);
    if (found && !customPermsEnabled) {
      setSelectedPerms(new Set(found.permissions));
    }
  };

  if (!open) return null;

  const togglePerm = (permId: string) => {
    setCustomPermsEnabled(true);
    setSelectedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(permId)) next.delete(permId);
      else next.add(permId);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('API key name is required.');
      return;
    }
    if (!roleId) {
      setError('Please select a role scope.');
      return;
    }

    const days = expiresInDays === 'never' ? null : Number(expiresInDays);
    const payload: CreateApiKeyPayload = {
      name: name.trim(),
      roleId,
      expiresInDays: Number.isFinite(days) ? days : null,
    };
    if (customPermsEnabled && selectedPerms.size > 0) {
      payload.permissions = Array.from(selectedPerms);
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key.');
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
        aria-labelledby="apikey-modal-title"
        className="relative z-10 w-full max-w-lg rounded-2xl border border-pg-border-strong bg-pg-surface p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 id="apikey-modal-title" className="text-sm font-bold text-pg-text">
                Create Scoped API Key
              </h2>
              <p className="text-xs text-pg-muted">
                Generate a <span className="font-mono">pgk_</span> key bound to an RBAC role.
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
          <div>
            <label className="mb-1 block text-xs font-medium text-pg-muted">Key Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. GitHub Actions OTLP Ingest"
              required
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Bound Role</label>
              <select
                value={roleId}
                onChange={(e) => handleRoleChange(e.target.value)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text outline-none focus:border-emerald-500/60"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id} className="bg-pg-surface text-pg-text">
                    {r.name} ({r.permissions.length} perms)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-muted">Expiration</label>
              <select
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text outline-none focus:border-emerald-500/60"
              >
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
                <option value="never">Never expires</option>
              </select>
            </div>
          </div>

          {activeRole && (
            <div className="rounded-lg border border-pg-border bg-pg-bg/60 px-3 py-2 text-[11px] text-pg-muted">
              Inherits <strong className="text-pg-text">{activeRole.permissions.length}</strong>{' '}
              permissions from <strong className="text-pg-text">{activeRole.name}</strong>.
            </div>
          )}

          {/* Collapsible Custom Permission Scope */}
          {permissions.length > 0 && (
            <div className="rounded-xl border border-pg-border bg-pg-bg/60">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
              >
                <span>
                  Optional: Restrict to specific permissions ({selectedPerms.size})
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>

              {showAdvanced && (
                <div className="max-h-44 space-y-1.5 overflow-y-auto border-t border-pg-border px-3.5 py-3">
                  {permissions.map((perm) => (
                    <label
                      key={perm.id}
                      className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-pg-hover cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedPerms.has(perm.id)}
                          onChange={() => togglePerm(perm.id)}
                          className="accent-emerald-500 cursor-pointer"
                        />
                        <span className="text-pg-text">{perm.label}</span>
                      </span>
                      <span className="font-mono text-[10px] text-pg-subtle">{perm.id}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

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
              {saving ? 'Generating...' : 'Generate API Key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
