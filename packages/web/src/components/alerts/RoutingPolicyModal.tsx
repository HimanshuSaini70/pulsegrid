import React, { useEffect, useState } from 'react';
import { GitMerge, X } from 'lucide-react';
import { api } from '../../api/client';
import type {
  AlertRule,
  AlertSeverity,
  NotificationChannel,
  NotificationPolicy,
} from '../../types';

interface RoutingPolicyModalProps {
  initialPolicy?: NotificationPolicy | null;
  channels: NotificationChannel[];
  rules: AlertRule[];
  knownServices: string[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const SEVERITIES: AlertSeverity[] = ['critical', 'warning', 'info'];
const NOTIFY_EVENTS = ['firing', 'acknowledged', 'resolved'] as const;

export const RoutingPolicyModal: React.FC<RoutingPolicyModalProps> = ({
  initialPolicy,
  channels,
  rules,
  knownServices,
  onClose,
  onSaved,
}) => {
  const isEdit = !!initialPolicy;

  const [name, setName] = useState(initialPolicy?.name ?? '');
  const [enabled, setEnabled] = useState(initialPolicy?.enabled ?? true);
  const [includeDefaultChannels, setIncludeDefaultChannels] = useState(
    initialPolicy?.includeDefaultChannels ?? true
  );
  const [severities, setSeverities] = useState<AlertSeverity[]>(
    initialPolicy?.match?.severities ?? []
  );
  const [servicesText, setServicesText] = useState(
    (initialPolicy?.match?.services ?? []).join(', ')
  );
  const [ruleIds, setRuleIds] = useState<string[]>(initialPolicy?.match?.ruleIds ?? []);
  const [channelIds, setChannelIds] = useState<string[]>(initialPolicy?.channelIds ?? []);
  const [notifyOn, setNotifyOn] = useState<string[]>(
    initialPolicy?.notifyOn?.length ? initialPolicy.notifyOn : ['firing', 'resolved']
  );
  const [repeatIntervalMin, setRepeatIntervalMin] = useState<number>(
    initialPolicy?.repeatIntervalMin ?? 0
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const toggleItem = <T extends string>(list: T[], setList: (next: T[]) => void, val: T) => {
    setList(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const handleAddServiceChip = (svc: string) => {
    const current = servicesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (current.includes(svc)) {
      setServicesText(current.filter((s) => s !== svc).join(', '));
    } else {
      setServicesText([...current, svc].join(', '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Policy name is required.');
      return;
    }
    if (notifyOn.length === 0) {
      setError('Select at least one notification event (firing, acknowledged, or resolved).');
      return;
    }
    if (channelIds.length === 0 && !includeDefaultChannels) {
      setError('Select at least one target channel or enable default channels.');
      return;
    }

    const services = servicesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: Omit<NotificationPolicy, 'id'> = {
      name: name.trim(),
      enabled,
      includeDefaultChannels,
      match: {
        ...(severities.length > 0 ? { severities } : {}),
        ...(services.length > 0 ? { services } : {}),
        ...(ruleIds.length > 0 ? { ruleIds } : {}),
      },
      channelIds,
      notifyOn,
      repeatIntervalMin: Math.max(0, Number(repeatIntervalMin) || 0),
    };

    setSaving(true);
    setError(null);
    try {
      if (isEdit && initialPolicy) {
        await api.updateNotificationPolicy(initialPolicy.id, payload);
      } else {
        await api.createNotificationPolicy(payload);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save routing policy');
    } finally {
      setSaving(false);
    }
  };

  const selectedServicesSet = new Set(
    servicesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Edit Routing Policy' : 'Create Routing Policy'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-pg-text">
              {isEdit ? `Edit Policy: ${initialPolicy?.name}` : 'Create Routing Policy'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Routing Policy Modal"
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-pg-text">Policy Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Critical Production Pager"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Repeat Interval (min)
              </label>
              <input
                type="number"
                min={0}
                value={repeatIntervalMin}
                onChange={(e) => setRepeatIntervalMin(Number(e.target.value))}
                placeholder="0 = once"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none"
              />
            </div>
          </div>

          {/* Match Criteria */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-3">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-pg-subtle">
              Match Criteria (leave empty to match all)
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-pg-text">Severities</label>
              <div className="flex flex-wrap gap-2">
                {SEVERITIES.map((sev) => {
                  const active = severities.includes(sev);
                  return (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => toggleItem(severities, setSeverities, sev)}
                      className={`rounded-lg border px-3 py-1 font-mono text-xs transition cursor-pointer ${
                        active
                          ? 'border-amber-500/45 bg-amber-500/15 text-amber-300 font-semibold'
                          : 'border-pg-border-strong bg-pg-surface text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {sev}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-pg-text">
                Services (comma-separated)
              </label>
              <input
                type="text"
                value={servicesText}
                onChange={(e) => setServicesText(e.target.value)}
                placeholder="e.g. shoplite-api, shoplite-orders"
                className="w-full rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
              />
              {knownServices.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {knownServices.slice(0, 10).map((svc) => (
                    <button
                      key={svc}
                      type="button"
                      onClick={() => handleAddServiceChip(svc)}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] cursor-pointer ${
                        selectedServicesSet.has(svc)
                          ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-300'
                          : 'border-pg-border bg-pg-surface text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {svc}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {rules.length > 0 && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-pg-text">
                  Specific Alert Rules (optional)
                </label>
                <div className="max-h-28 overflow-y-auto grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {rules.map((r) => {
                    const checked = ruleIds.includes(r.id);
                    return (
                      <label
                        key={r.id}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                          checked
                            ? 'border-cyan-500/40 bg-cyan-500/10 text-pg-text'
                            : 'border-pg-border bg-pg-surface text-pg-muted'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(ruleIds, setRuleIds, r.id)}
                          className="h-3.5 w-3.5 rounded accent-cyan-500"
                        />
                        <span className="truncate">{r.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Notify On & Target Channels */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-pg-text">Notify On Events</label>
              <div className="flex flex-wrap gap-2">
                {NOTIFY_EVENTS.map((ev) => {
                  const active = notifyOn.includes(ev);
                  return (
                    <button
                      key={ev}
                      type="button"
                      onClick={() => toggleItem(notifyOn, setNotifyOn, ev)}
                      className={`rounded-lg border px-3 py-1 font-mono text-xs transition cursor-pointer ${
                        active
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 font-semibold'
                          : 'border-pg-border-strong bg-pg-surface text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {ev}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-pg-text">
                Target Notification Channels
              </label>
              {channels.length === 0 ? (
                <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-2 text-xs text-pg-subtle">
                  No notification channels configured yet. Add a channel first or enable default fallback.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {channels.map((ch) => {
                    const checked = channelIds.includes(ch.id);
                    return (
                      <label
                        key={ch.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer ${
                          checked
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-pg-text'
                            : 'border-pg-border bg-pg-surface text-pg-muted'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleItem(channelIds, setChannelIds, ch.id)}
                            className="h-3.5 w-3.5 rounded accent-emerald-500"
                          />
                          <span className="truncate font-medium">{ch.name}</span>
                        </div>
                        <span className="font-mono text-[10px] uppercase text-pg-subtle">
                          {ch.type}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              <span>Policy enabled</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={includeDefaultChannels}
                onChange={(e) => setIncludeDefaultChannels(e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-500"
              />
              <span>Also deliver to default channels</span>
            </label>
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
              {saving ? 'Saving...' : isEdit ? 'Save Policy' : 'Create Policy'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
