import React, { useEffect, useState } from 'react';
import { ChevronRight, Globe, Plus, Trash2, X } from 'lucide-react';
import { api } from '../../api/client';
import type { UptimeMonitor, UptimeMonitorPayload } from '../../types';

interface UptimeMonitorModalProps {
  initialMonitor?: UptimeMonitor | null;
  onClose: () => void;
  onSaved: (monitor?: UptimeMonitor) => Promise<void> | void;
}

interface HeaderRow {
  id: string;
  key: string;
  value: string;
  isMasked: boolean;
}

const INTERVAL_OPTIONS = [15, 30, 60, 120, 300];

function isMaskedValue(val: string | undefined): boolean {
  if (!val) return false;
  return /^(\*{3,}|•{3,}|redacted)$/i.test(val.trim());
}

export const UptimeMonitorModal: React.FC<UptimeMonitorModalProps> = ({
  initialMonitor,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(initialMonitor);

  // Basic visible fields
  const [name, setName] = useState(initialMonitor?.name ?? '');
  const [url, setUrl] = useState(initialMonitor?.url ?? 'https://httpbin.org/status/200');
  const [method, setMethod] = useState(initialMonitor?.method ?? 'GET');
  const [intervalSec, setIntervalSec] = useState<number>(initialMonitor?.intervalSec ?? 30);

  // Advanced fields (collapsed behind <details>)
  const [enabled, setEnabled] = useState<boolean>(initialMonitor?.enabled ?? true);
  const [timeoutMs, setTimeoutMs] = useState<number>(initialMonitor?.timeoutMs ?? 5000);
  const [expectedStatus, setExpectedStatus] = useState(
    initialMonitor?.expectedStatus ?? '200-399'
  );
  const [degradedThresholdMs, setDegradedThresholdMs] = useState<string>(
    initialMonitor?.degradedThresholdMs !== undefined
      ? String(initialMonitor.degradedThresholdMs)
      : ''
  );
  const [keyword, setKeyword] = useState(initialMonitor?.keyword ?? '');
  const [keywordMode, setKeywordMode] = useState<'contains' | 'not_contains'>(
    initialMonitor?.keywordMode ?? 'contains'
  );
  const [followRedirects, setFollowRedirects] = useState<boolean>(
    initialMonitor?.followRedirects ?? true
  );
  const [sslExpiryWarnDays, setSslExpiryWarnDays] = useState<number>(
    initialMonitor?.sslExpiryWarnDays ?? 14
  );
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>(() => {
    const entries = Object.entries(initialMonitor?.headers ?? {});
    return entries.map(([k, v], i) => ({
      id: `hdr-${i}-${k}`,
      key: k,
      value: String(v ?? ''),
      isMasked: isMaskedValue(String(v ?? '')),
    }));
  });
  const [body, setBody] = useState(initialMonitor?.body ?? '');
  const [tagsText, setTagsText] = useState((initialMonitor?.tags ?? []).join(', '));
  const [description, setDescription] = useState(initialMonitor?.description ?? '');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const intervalChoices = INTERVAL_OPTIONS.includes(intervalSec)
    ? INTERVAL_OPTIONS
    : [...INTERVAL_OPTIONS, intervalSec].sort((a, b) => a - b);

  const addHeaderRow = () => {
    setHeaderRows((prev) => [
      ...prev,
      { id: `hdr-${Date.now()}-${Math.random()}`, key: '', value: '', isMasked: false },
    ]);
  };

  const updateHeaderRow = (id: string, field: 'key' | 'value', nextVal: string) => {
    setHeaderRows((prev) =>
      prev.map((row) =>
        row.id === id
          ? {
              ...row,
              [field]: nextVal,
              isMasked: field === 'value' ? isMaskedValue(nextVal) : row.isMasked,
            }
          : row
      )
    );
  };

  const removeHeaderRow = (id: string) => {
    setHeaderRows((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const headers: Record<string, string> = {};
      for (const row of headerRows) {
        const k = row.key.trim();
        if (!k) continue;
        headers[k] = row.value;
      }

      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const parsedDegraded = degradedThresholdMs.trim()
        ? Math.max(50, Number(degradedThresholdMs))
        : undefined;

      const payload: UptimeMonitorPayload = {
        name: name.trim() || url.trim(),
        url: url.trim(),
        method,
        intervalSec: Number(intervalSec) || 30,
        enabled,
        timeoutMs: Math.min(30000, Math.max(1000, Number(timeoutMs) || 5000)),
        expectedStatus: expectedStatus.trim() || '200-399',
        followRedirects,
        sslExpiryWarnDays: Math.max(1, Number(sslExpiryWarnDays) || 14),
        ...(parsedDegraded !== undefined && !Number.isNaN(parsedDegraded)
          ? { degradedThresholdMs: parsedDegraded }
          : {}),
        ...(keyword.trim() ? { keyword: keyword.trim(), keywordMode } : { keyword: '' }),
        ...(Object.keys(headers).length > 0 || isEdit ? { headers } : {}),
        ...(method === 'POST' ? { body } : {}),
        tags,
        ...(description.trim() || isEdit ? { description: description.trim() } : {}),
      };

      const res = isEdit && initialMonitor
        ? await api.updateUptimeMonitor(initialMonitor.id, payload)
        : await api.createUptimeMonitor(payload);

      await onSaved(res.monitor);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save uptime monitor');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Edit Uptime Monitor' : 'Add Uptime Monitor'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-pg-text">
              {isEdit ? 'Edit Uptime Monitor' : 'Add Real HTTP URL Monitor'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Monitor Modal"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="max-h-[82vh] overflow-y-auto p-5 space-y-4 text-xs"
        >
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-300">
              {error}
            </div>
          )}

          {/* Basic Fields */}
          <div>
            <label className="mb-1 block font-medium text-pg-text">Monitor Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production Public API"
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-pg-text">Target URL *</label>
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/health"
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-pg-text">HTTP Method</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 font-mono text-pg-text outline-none"
              >
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-pg-text">Check Interval</label>
              <select
                value={intervalSec}
                onChange={(e) => setIntervalSec(Number(e.target.value))}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 font-mono text-pg-text outline-none"
              >
                {intervalChoices.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}s
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Collapsed Advanced Settings */}
          <details className="group rounded-xl border border-pg-border bg-pg-bg p-3">
            <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-pg-text select-none">
              <span className="flex items-center gap-1.5">
                <ChevronRight className="h-3.5 w-3.5 text-pg-subtle transition group-open:rotate-90" />
                <span>Advanced Settings</span>
              </span>
              <span className="font-mono text-[10px] font-normal text-pg-subtle">
                Assertions, TLS, Headers, Tags
              </span>
            </summary>

            <div className="mt-3.5 space-y-3.5 border-t border-pg-border pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-pg-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                  <span>Monitor Enabled</span>
                </label>

                <label className="inline-flex items-center gap-2 text-pg-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={followRedirects}
                    onChange={(e) => setFollowRedirects(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                  <span>Follow Redirects</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-pg-muted">Timeout (1000-30000 ms)</label>
                  <input
                    type="number"
                    min={1000}
                    max={30000}
                    step={250}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(Number(e.target.value))}
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-pg-muted">Expected Status</label>
                  <input
                    type="text"
                    value={expectedStatus}
                    onChange={(e) => setExpectedStatus(e.target.value)}
                    placeholder="200-399 or 200,201"
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text placeholder-pg-subtle outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-pg-muted">Degraded Latency (ms)</label>
                  <input
                    type="number"
                    min={50}
                    value={degradedThresholdMs}
                    onChange={(e) => setDegradedThresholdMs(e.target.value)}
                    placeholder="e.g. 1200"
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text placeholder-pg-subtle outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-pg-muted">SSL Expiry Warn (days)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={sslExpiryWarnDays}
                    onChange={(e) => setSslExpiryWarnDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="mb-1 block text-pg-muted">Response Body Keyword</label>
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder='e.g. "status":"ok"'
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text placeholder-pg-subtle outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-pg-muted">Keyword Mode</label>
                  <select
                    value={keywordMode}
                    onChange={(e) =>
                      setKeywordMode(
                        e.target.value === 'not_contains' ? 'not_contains' : 'contains'
                      )
                    }
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-2 py-1.5 font-mono text-pg-text outline-none"
                  >
                    <option value="contains">contains</option>
                    <option value="not_contains">not_contains</option>
                  </select>
                </div>
              </div>

              {/* Custom Headers Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-pg-muted">Custom Request Headers</label>
                  <button
                    type="button"
                    onClick={addHeaderRow}
                    className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add Header</span>
                  </button>
                </div>
                {headerRows.length === 0 ? (
                  <div className="rounded border border-pg-border bg-pg-surface px-3 py-2 font-mono text-[11px] text-pg-subtle">
                    No custom headers configured.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {headerRows.map((row) => (
                      <div key={row.id} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) => updateHeaderRow(row.id, 'key', e.target.value)}
                          placeholder="Header-Name"
                          className="w-2/5 rounded border border-pg-border-strong bg-pg-surface px-2 py-1.5 font-mono text-[11px] text-pg-text placeholder-pg-subtle outline-none"
                        />
                        <input
                          type="text"
                          value={row.value}
                          onChange={(e) => updateHeaderRow(row.id, 'value', e.target.value)}
                          placeholder={row.isMasked ? '•••• (masked)' : 'Header value'}
                          className="flex-1 rounded border border-pg-border-strong bg-pg-surface px-2 py-1.5 font-mono text-[11px] text-pg-text placeholder-pg-subtle outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => removeHeaderRow(row.id)}
                          aria-label="Remove header"
                          className="rounded border border-pg-border-strong bg-pg-surface p-1.5 text-pg-muted hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {method === 'POST' && (
                <div>
                  <label className="mb-1 block text-pg-muted">POST Request Body</label>
                  <textarea
                    rows={3}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder='{"ping": true}'
                    className="w-full rounded-lg border border-pg-border-strong bg-pg-surface p-2.5 font-mono text-[11px] text-pg-text placeholder-pg-subtle outline-none"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-pg-muted">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="prod, public-api, tier-1"
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-pg-text placeholder-pg-subtle outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-pg-muted">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional runbook or service ownership notes..."
                  className="w-full rounded-lg border border-pg-border-strong bg-pg-surface p-2.5 text-pg-text placeholder-pg-subtle outline-none"
                />
              </div>
            </div>
          </details>

          <div className="flex justify-end gap-2 border-t border-pg-border pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-3.5 py-2 font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? isEdit
                  ? 'Saving...'
                  : 'Probing URL...'
                : isEdit
                  ? 'Save Monitor'
                  : 'Create & Run Probe'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
