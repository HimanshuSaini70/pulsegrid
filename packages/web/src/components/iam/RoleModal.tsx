import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Shield, Square, X } from 'lucide-react';
import type { CreateRolePayload, IamPermission, IamRole, UpdateRolePayload } from './types';

interface RoleModalProps {
  open: boolean;
  role?: IamRole | null;
  permissions: IamPermission[];
  onClose: () => void;
  onSubmit: (payload: CreateRolePayload | UpdateRolePayload, roleId?: string) => Promise<void>;
}

export const RoleModal: React.FC<RoleModalProps> = ({
  open,
  role,
  permissions,
  onClose,
  onSubmit,
}) => {
  const isEdit = Boolean(role);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (role) {
      setName(role.name || '');
      setDescription(role.description || '');
      setSelected(new Set(role.permissions || []));
    } else {
      setName('');
      setDescription('');
      setSelected(new Set());
    }
  }, [open, role]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, IamPermission[]>();
    for (const perm of permissions) {
      const cat = perm.category || 'General';
      const arr = groups.get(cat) ?? [];
      arr.push(perm);
      groups.set(cat, arr);
    }
    return Array.from(groups.entries());
  }, [permissions]);

  if (!open) return null;

  const togglePermission = (permId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(permId)) {
        next.delete(permId);
      } else {
        next.add(permId);
      }
      return next;
    });
  };

  const toggleCategory = (perms: IamPermission[]) => {
    const allSelected = perms.every((p) => selected.has(p.id));
    setSelected((prev) => {
      const next = new Set(prev);
      for (const p of perms) {
        if (allSelected) {
          next.delete(p.id);
        } else {
          next.add(p.id);
        }
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Role name is required.');
      return;
    }
    if (selected.size === 0) {
      setError('Select at least one permission for this role.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(
        {
          name: trimmedName,
          description: description.trim() || undefined,
          permissions: Array.from(selected),
        },
        role?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save role.');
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
        aria-labelledby="role-modal-title"
        className="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-pg-border px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <h2 id="role-modal-title" className="text-sm font-bold text-pg-text">
                {isEdit ? `Edit Role: ${role?.name}` : 'Create Custom Role'}
              </h2>
              <p className="text-xs text-pg-muted">
                Grant fine-grained permissions grouped by observability domain.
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-4 overflow-y-auto px-6 py-4">
            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-pg-muted">Role Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. On-Call Responder"
                  required
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-pg-muted">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Can acknowledge alerts and run RCA"
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>

            {/* Grouped Permissions */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-pg-text">
                  Permissions ({selected.size} / {permissions.length} selected)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(new Set(permissions.map((p) => p.id)))}
                    className="text-[11px] font-medium text-emerald-400 hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                  <span className="text-pg-subtle">·</span>
                  <button
                    type="button"
                    onClick={() => setSelected(new Set())}
                    className="text-[11px] font-medium text-pg-muted hover:text-pg-text cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {groupedPermissions.map(([category, perms]) => {
                  const allChecked = perms.every((p) => selected.has(p.id));
                  const countInCat = perms.filter((p) => selected.has(p.id)).length;
                  return (
                    <div
                      key={category}
                      className="rounded-xl border border-pg-border bg-pg-bg/60 p-3"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wide text-pg-text">
                          {category}
                          <span className="ml-1.5 font-mono text-[10px] font-normal text-pg-subtle">
                            ({countInCat}/{perms.length})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleCategory(perms)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-pg-muted hover:text-emerald-400 cursor-pointer"
                        >
                          {allChecked ? (
                            <CheckSquare className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                          <span>{allChecked ? 'Unselect group' : 'Select group'}</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {perms.map((perm) => {
                          const checked = selected.has(perm.id);
                          return (
                            <label
                              key={perm.id}
                              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition cursor-pointer ${
                                checked
                                  ? 'border-emerald-500/35 bg-emerald-500/10 text-pg-text'
                                  : 'border-pg-border bg-pg-surface text-pg-muted hover:border-pg-border-strong'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePermission(perm.id)}
                                className="mt-0.5 accent-emerald-500 cursor-pointer"
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-pg-text leading-tight">
                                  {perm.label}
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">
                                  {perm.id}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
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
              {saving ? 'Saving...' : isEdit ? 'Save Role' : 'Create Role'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
