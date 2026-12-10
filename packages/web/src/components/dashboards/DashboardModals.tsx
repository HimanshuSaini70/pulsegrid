import React, { useState } from 'react';
import { AlertTriangle, FileUp, X } from 'lucide-react';
import type { CreateDashboardPayload } from './types';

interface NewDashboardModalProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onCreate: (payload: CreateDashboardPayload) => void;
}

export const NewDashboardModal: React.FC<NewDashboardModalProps> = ({
  open,
  busy,
  error,
  onClose,
  onCreate,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [varService, setVarService] = useState(true);
  const [varNamespace, setVarNamespace] = useState(false);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onCreate({
      title: title.trim(),
      description: description.trim() || undefined,
      tags: ['custom'],
      variables: {
        service: varService,
        namespace: varNamespace,
      },
      defaultRange: '1h',
      refreshSec: 30,
      panels: [],
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-pg-border bg-pg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-3.5">
          <h2 className="text-base font-semibold text-pg-text">New Custom Dashboard</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg border border-pg-border bg-pg-elevated p-1 text-pg-muted hover:text-pg-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-pg-muted mb-1">
              Dashboard Title
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Checkout Service Health"
              className="w-full rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 text-sm text-pg-text focus:border-emerald-500/50 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-pg-muted mb-1">
              Description (optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Key latency, error rate, and pod signals"
              className="w-full rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 text-sm text-pg-text focus:border-emerald-500/50 focus:outline-none"
            />
          </div>

          <div className="rounded-xl border border-pg-border bg-pg-bg p-3 space-y-2">
            <div className="text-xs font-medium text-pg-muted">Dashboard Variables</div>
            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={varService}
                onChange={(e) => setVarService(e.target.checked)}
                className="rounded border-pg-border bg-pg-elevated"
              />
              <span>
                Enable <code className="font-mono text-emerald-400">$service</code> filter dropdown
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={varNamespace}
                onChange={(e) => setVarNamespace(e.target.checked)}
                className="rounded border-pg-border bg-pg-elevated"
              />
              <span>
                Enable <code className="font-mono text-emerald-400">$namespace</code> filter dropdown
              </span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-lg border border-pg-border bg-pg-elevated px-3.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !title.trim()}
              className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 transition"
            >
              {busy ? 'Creating...' : 'Create & Edit Panels'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ImportDashboardModalProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onImport: (parsedJson: unknown) => void;
}

export const ImportDashboardModal: React.FC<ImportDashboardModalProps> = ({
  open,
  busy,
  error,
  onClose,
  onImport,
}) => {
  const [rawJson, setRawJson] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setRawJson(typeof reader.result === 'string' ? reader.result : '');
      setParseError(null);
    };
    reader.readAsText(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setParseError(null);
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setParseError('JSON must be a dashboard object.');
        return;
      }
      onImport(parsed);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid JSON syntax');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-pg-border bg-pg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-3.5">
          <h2 className="text-base font-semibold text-pg-text">Import Dashboard JSON</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg border border-pg-border bg-pg-elevated p-1 text-pg-muted hover:text-pg-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {(parseError || error) && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {parseError || error}
            </div>
          )}

          <div>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-pg-border bg-pg-bg px-4 py-3 text-xs font-medium text-pg-muted hover:border-emerald-500/40 hover:text-pg-text transition">
              <FileUp className="h-4 w-4 text-emerald-400" />
              <span>Choose a .json dashboard file or paste below</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-pg-muted mb-1">
              Dashboard JSON
            </label>
            <textarea
              rows={8}
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              placeholder='{"title": "My Dashboard", "panels": [...]}'
              className="w-full rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 font-mono text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-lg border border-pg-border bg-pg-elevated px-3.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !rawJson.trim()}
              className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 transition"
            >
              {busy ? 'Importing...' : 'Import Dashboard'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  open,
  title,
  busy,
  onClose,
  onConfirm,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-pg-border bg-pg-surface p-5 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-pg-text">Delete Dashboard?</h3>
            <p className="mt-1 text-xs text-pg-muted">
              Are you sure you want to delete <strong className="text-pg-text">{title}</strong>?
              This action cannot be undone.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50 transition"
          >
            {busy ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
};
