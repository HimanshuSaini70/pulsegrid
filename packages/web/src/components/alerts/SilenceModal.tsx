import React, { useEffect, useState } from 'react';
import { BellOff, X } from 'lucide-react';
import { api } from '../../api/client';
import type { AlertRule, SilenceRule } from '../../types';
import { formatDateTime } from './alertUtils';

interface SilenceModalProps {
  knownServices: string[];
  rules: AlertRule[];
  initialSilence?: SilenceRule | null;
  defaultService?: string;
  defaultRuleId?: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const DURATION_PRESETS = [
  { label: '15m', minutes: 15 },
  { label: '1h', minutes: 60 },
  { label: '4h', minutes: 240 },
  { label: '24h', minutes: 1440 },
];

export const SilenceModal: React.FC<SilenceModalProps> = ({
  knownServices,
  rules,
  initialSilence = null,
  defaultService = '*',
  defaultRuleId = '',
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(initialSilence);

  const [name, setName] = useState(initialSilence?.name ?? 'Maintenance Window');
  const [reason, setReason] = useState(initialSilence?.reason ?? '');
  const [service, setService] = useState(initialSilence?.match?.service || defaultService);
  const [severity, setSeverity] = useState(initialSilence?.match?.severity || '');
  const [ruleId, setRuleId] = useState(initialSilence?.match?.ruleId || defaultRuleId);

  const initialRemainingMin = initialSilence?.endsAt
    ? Math.max(1, Math.round((new Date(initialSilence.endsAt).getTime() - Date.now()) / 60_000))
    : 60;
  const [durationMinutes, setDurationMinutes] = useState(initialRemainingMin);
  const [durationTouched, setDurationTouched] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const endsAtPreview =
    isEdit && !durationTouched && initialSilence?.endsAt
      ? initialSilence.endsAt
      : new Date(Date.now() + Math.max(1, durationMinutes) * 60_000).toISOString();

  const handleSelectDuration = (mins: number) => {
    setDurationMinutes(mins);
    setDurationTouched(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Silence name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const trimmedSvc = service.trim();
      const matchPayload = {
        ...(trimmedSvc && trimmedSvc !== '*' ? { service: trimmedSvc } : {}),
        ...(severity ? { severity } : {}),
        ...(ruleId ? { ruleId } : {}),
      };

      if (isEdit && initialSilence) {
        const nextEndsAt = durationTouched
          ? new Date(Date.now() + Math.max(1, Number(durationMinutes) || 60) * 60_000).toISOString()
          : initialSilence.endsAt;
        await api.updateSilence(initialSilence.id, {
          name: name.trim(),
          reason: reason.trim() || undefined,
          match: matchPayload,
          startsAt: initialSilence.startsAt,
          endsAt: nextEndsAt,
        });
      } else {
        await api.createSilence({
          name: name.trim(),
          reason: reason.trim() || undefined,
          match: matchPayload,
          durationMinutes: Math.max(1, Number(durationMinutes) || 60),
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isEdit
            ? 'Failed to update silence'
            : 'Failed to create silence'
      );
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
      aria-label={isEdit ? 'Edit Silence' : 'Create Silence'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <BellOff className="h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-bold text-pg-text">
              {isEdit ? 'Edit Maintenance Silence' : 'Create Maintenance Silence'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Silence Modal"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-pg-text">Silence Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Deploy rollout window — shoplite-api"
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-violet-500/50"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Service (`*` = any)
              </label>
              <input
                type="text"
                list="pg-silence-services"
                value={service}
                onChange={(e) => setService(e.target.value)}
                placeholder="* or service name"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none"
              />
              <datalist id="pg-silence-services">
                <option value="*" />
                {knownServices.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">Severity</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value)}
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 text-xs text-pg-text outline-none"
              >
                <option value="">Any Severity</option>
                <option value="critical">critical</option>
                <option value="warning">warning</option>
                <option value="info">info</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-pg-text">Rule (optional)</label>
            <select
              value={ruleId}
              onChange={(e) => setRuleId(e.target.value)}
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-2 text-xs text-pg-text outline-none"
            >
              <option value="">Any Rule</option>
              {rules.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.service})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-pg-text">
              {isEdit ? 'Duration from Now (leave unchanged to keep current end time)' : 'Duration'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleSelectDuration(preset.minutes)}
                  className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition cursor-pointer ${
                    durationMinutes === preset.minutes && (!isEdit || durationTouched)
                      ? 'border-violet-500/45 bg-violet-500/15 text-violet-300 font-semibold'
                      : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  value={durationMinutes}
                  onChange={(e) => handleSelectDuration(Number(e.target.value))}
                  aria-label="Custom duration minutes"
                  className="w-20 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
                />
                <span className="text-xs text-pg-subtle">min</span>
              </div>
            </div>
            <div className="font-mono text-[11px] text-pg-subtle">
              Silences until approx. {formatDateTime(endsAtPreview)}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-pg-text">Reason / Ticket</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Planned DB migration CHG-1042"
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none"
            />
          </div>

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
              {saving
                ? isEdit
                  ? 'Saving...'
                  : 'Creating...'
                : isEdit
                  ? 'Save Silence'
                  : 'Create Silence'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
