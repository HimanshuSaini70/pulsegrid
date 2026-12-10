import React, { useEffect, useState } from 'react';
import { FlaskConical, Loader2, ShieldAlert, X } from 'lucide-react';
import { api } from '../../api/client';
import type {
  AlertCondition,
  AlertMetric,
  AlertRule,
  AlertRulePreviewResponse,
  AlertSeverity,
  NotificationChannel,
} from '../../types';
import { fmt } from '../../utils/format';
import { Badge } from '../Badge';
import { ALERT_CONDITIONS, ALERT_METRICS, formatDateTime, getMetricMeta } from './alertUtils';

interface RuleEditorModalProps {
  mode: 'create' | 'edit' | 'duplicate';
  initialRule?: AlertRule | null;
  knownServices: string[];
  channels: NotificationChannel[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export const RuleEditorModal: React.FC<RuleEditorModalProps> = ({
  mode,
  initialRule,
  knownServices,
  channels,
  onClose,
  onSaved,
}) => {
  const isEdit = mode === 'edit' && !!initialRule;
  const defaultMetric: AlertMetric = initialRule?.metric ?? 'errorRate';
  const defaultMeta = getMetricMeta(defaultMetric);

  const [name, setName] = useState(
    mode === 'duplicate' && initialRule
      ? `${initialRule.name} (Copy)`
      : initialRule?.name ?? ''
  );
  const [description, setDescription] = useState(initialRule?.description ?? '');
  const [service, setService] = useState(initialRule?.service ?? '*');
  const [metric, setMetric] = useState<AlertMetric>(defaultMetric);
  const [condition, setCondition] = useState<AlertCondition>(
    initialRule?.condition ?? defaultMeta.defaultCondition
  );
  const [threshold, setThreshold] = useState<number>(
    initialRule?.threshold ?? defaultMeta.defaultThreshold
  );
  const [windowSec, setWindowSec] = useState<number>(initialRule?.windowSec ?? 60);
  const [forSec, setForSec] = useState<number>(initialRule?.forSec ?? 30);
  const [resolveAfterSec, setResolveAfterSec] = useState<number>(
    initialRule?.resolveAfterSec ?? 60
  );
  const [severity, setSeverity] = useState<AlertSeverity>(initialRule?.severity ?? 'warning');
  const [pattern, setPattern] = useState(initialRule?.pattern ?? '');
  const [enabled, setEnabled] = useState(initialRule?.enabled ?? true);
  const [channelIds, setChannelIds] = useState<string[]>(initialRule?.channelIds ?? []);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<AlertRulePreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const metricMeta = getMetricMeta(metric);

  const handleMetricChange = (nextMetric: AlertMetric) => {
    setMetric(nextMetric);
    const meta = getMetricMeta(nextMetric);
    if (!isEdit) {
      setCondition(meta.defaultCondition);
      setThreshold(meta.defaultThreshold);
    }
    setPreviewResult(null);
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await api.previewAlertRule({
        service: service.trim() || '*',
        metric,
        condition,
        threshold: Number(threshold),
        windowSec: Number(windowSec) || 60,
        pattern: metric === 'logPatternCount' ? pattern.trim() || undefined : undefined,
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Preview evaluation failed');
    } finally {
      setPreviewLoading(false);
    }
  };

  const toggleChannel = (id: string) => {
    setChannelIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Rule name is required.');
      return;
    }
    if (metric === 'logPatternCount' && !pattern.trim()) {
      setError('Pattern is required for Log Pattern Match Count rules.');
      return;
    }

    setSaving(true);
    setError(null);
    const payload: Omit<AlertRule, 'id'> = {
      name: name.trim(),
      description: description.trim(),
      service: service.trim() || '*',
      metric,
      condition,
      threshold: Number(threshold),
      severity,
      enabled,
      windowSec: Math.max(10, Number(windowSec) || 60),
      forSec: Math.max(0, Number(forSec) || 0),
      resolveAfterSec: Math.max(0, Number(resolveAfterSec) || 0),
      ...(metric === 'logPatternCount' ? { pattern: pattern.trim() } : {}),
      ...(channelIds.length > 0 ? { channelIds } : { channelIds: [] }),
    };

    try {
      if (isEdit && initialRule) {
        await api.updateAlertRule(initialRule.id, payload);
      } else {
        await api.createAlertRule(payload);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save alert rule');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Edit Alert Rule' : 'Create Alert Rule'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-pg-text">
              {isEdit
                ? `Edit Alert Rule: ${initialRule?.name}`
                : mode === 'duplicate'
                  ? 'Duplicate Alert Rule'
                  : 'Create New Alert Rule'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Rule Modal"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">Rule Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. ShopLite High 5xx Rate"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Target Service (`*` for all)
              </label>
              <input
                type="text"
                list="pg-alert-services-list"
                value={service}
                onChange={(e) => setService(e.target.value)}
                placeholder="* or service name (e.g. shoplite-api)"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
              />
              <datalist id="pg-alert-services-list">
                <option value="*" />
                {knownServices.map((svc) => (
                  <option key={svc} value={svc} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <label className="mb-1 block text-xs font-medium text-pg-text">Metric *</label>
              <select
                value={metric}
                onChange={(e) => handleMetricChange(e.target.value as AlertMetric)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 text-xs text-pg-text outline-none focus:border-cyan-500/50"
              >
                {ALERT_METRICS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label} ({m.value})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-pg-subtle">{metricMeta.hint}</p>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-pg-text">Condition</label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as AlertCondition)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 font-mono text-xs text-pg-text outline-none focus:border-cyan-500/50"
              >
                {ALERT_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Threshold {metricMeta.unit ? `(${metricMeta.unit})` : ''}
              </label>
              <input
                type="number"
                step="any"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none focus:border-cyan-500/50"
                required
              />
            </div>
          </div>

          {metric === 'logPatternCount' && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5">
              <label className="block text-xs font-semibold text-amber-300">
                Log Regex / Substring Pattern *
              </label>
              <input
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="e.g. ECONNREFUSED|OutOfMemoryError|timeout"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-amber-500/50"
                required
              />
              <p className="text-[11px] text-pg-muted">
                Evaluated case-insensitively across recent OTLP and container log messages.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">Window (sec)</label>
              <input
                type="number"
                min={10}
                value={windowSec}
                onChange={(e) => setWindowSec(Number(e.target.value))}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Wait / forSec (sec)
              </label>
              <input
                type="number"
                min={0}
                value={forSec}
                onChange={(e) => setForSec(Number(e.target.value))}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Recovery (sec)
              </label>
              <input
                type="number"
                min={0}
                value={resolveAfterSec}
                onChange={(e) => setResolveAfterSec(Number(e.target.value))}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">Severity</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 text-xs text-pg-text outline-none"
              >
                <option value="critical">critical</option>
                <option value="warning">warning</option>
                <option value="info">info</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-pg-text">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what this alert detects and suggested triage action..."
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
            />
          </div>

          {channels.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-pg-text">
                Direct Channel Overrides (optional; routing policies also apply)
              </label>
              <div className="flex flex-wrap gap-2">
                {channels.map((ch) => {
                  const selected = channelIds.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleChannel(ch.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                        selected
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {ch.name} ({ch.type})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded accent-emerald-500"
            />
            <span>Rule enabled immediately upon save</span>
          </label>

          {/* Test / Preview Against Live Data */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-pg-text">
                Live Rule Evaluation Preview
              </div>
              <button
                type="button"
                disabled={previewLoading}
                onClick={handlePreview}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50 cursor-pointer"
              >
                {previewLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="h-3.5 w-3.5" />
                )}
                <span>Test / Preview Against Live Data</span>
              </button>
            </div>

            {previewError && (
              <div className="rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300">
                {previewError}
              </div>
            )}

            {previewResult && (
              <div className="rounded-lg border border-pg-border bg-pg-surface p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono">
                    <Badge
                      status={previewResult.wouldTrigger ? 'firing' : 'healthy'}
                      label={previewResult.wouldTrigger ? 'WOULD TRIGGER' : 'BELOW THRESHOLD'}
                    />
                    <span className="text-pg-text">
                      Current: <strong>{fmt(previewResult.currentValue, 2)}</strong>{' '}
                      {previewResult.condition} {fmt(previewResult.threshold, 2)}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-pg-subtle">
                    Evaluated {formatDateTime(previewResult.evaluatedAt)}
                  </span>
                </div>

                {previewResult.matchingSamples && previewResult.matchingSamples.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[11px] text-pg-muted">
                    {previewResult.matchingSamples.slice(0, 6).map((sample, i) => (
                      <div key={i} className="truncate rounded bg-pg-bg px-2 py-1">
                        {typeof sample === 'string' ? sample : JSON.stringify(sample)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-pg-border pt-3">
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
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Rule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
