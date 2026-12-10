import React, { useCallback, useEffect, useState } from 'react';
import {
  BellOff,
  Check,
  CheckCircle2,
  Clock,
  History,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Tag,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { triggerAskAi } from '../ai/askAiBus';
import type { AlertDetailResponse, AlertIncident } from '../../types';
import { fmt } from '../../utils/format';
import { Badge } from '../Badge';
import {
  formatDateTime,
  formatDurationSec,
  getMetricMeta,
  getProviderBadgeClasses,
  getProviderLabel,
} from './alertUtils';

interface IncidentDetailDrawerProps {
  incidentId: string;
  initialIncident?: AlertIncident | null;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
}

const ASSIGNEE_PRESETS = ['sre-oncall', 'platform-eng', 'payments-team', 'infra-ops'];

export const IncidentDetailDrawer: React.FC<IncidentDetailDrawerProps> = ({
  incidentId,
  initialIncident,
  onClose,
  onUpdated,
}) => {
  const [detail, setDetail] = useState<AlertDetailResponse | null>(
    initialIncident ? { incident: initialIncident } : null
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [assignee, setAssignee] = useState(initialIncident?.assignedTo || '');
  const [noteText, setNoteText] = useState('');
  const [noteAuthor, setNoteAuthor] = useState('sre-operator');

  const fetchDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAlertDetail(incidentId);
      setDetail(res);
      setAssignee(res.incident.assignedTo || '');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load incident details');
    } finally {
      setLoading(false);
    }
  }, [incidentId]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const incident = detail?.incident ?? initialIncident;

  const runAction = async (fn: () => Promise<unknown>, successLabel: string) => {
    setBusy(true);
    setError(null);
    setActionMsg(null);
    try {
      await fn();
      await fetchDetail();
      await onUpdated();
      setActionMsg(successLabel);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignee.trim()) return;
    await runAction(
      () => api.assignAlert(incidentId, { assignee: assignee.trim(), by: noteAuthor || 'console' }),
      `Assigned to ${assignee.trim()}`
    );
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    const text = noteText.trim();
    await runAction(
      async () => {
        await api.addAlertNote(incidentId, {
          author: noteAuthor.trim() || 'operator',
          text,
        });
        setNoteText('');
      },
      'Note added to incident timeline'
    );
  };

  const handleQuickSilence = async (minutes: number) => {
    if (!incident) return;
    await runAction(
      () =>
        api.createSilence({
          name: `Quick silence (${minutes / 60}h): ${incident.name}`,
          reason: `Silenced from incident ${incident.id}`,
          match: {
            service: incident.service,
            ruleId: incident.ruleId,
          },
          durationMinutes: minutes,
        }),
      `Silenced ${incident.service} / rule for ${minutes / 60}h`
    );
  };

  const rule = detail?.rule ?? null;
  const deliveries = detail?.deliveries ?? [];
  const samples = detail?.samples ?? [];
  const notes = incident?.notes ?? [];
  const timeline = incident?.timeline ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Incident Details"
    >
      <aside
        data-testid="incident-detail-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-pg-border px-5 py-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {incident && (
                <>
                  <Badge status={incident.status} pulse={incident.status === 'firing'} />
                  <Badge status={incident.severity} />
                  {incident.silenced && <Badge status="silenced" label="SILENCED" />}
                </>
              )}
              <span className="font-mono text-[11px] text-pg-subtle">{incidentId}</span>
            </div>
            <h2 className="text-base font-bold text-pg-text truncate">
              {incident?.name || 'Loading Incident...'}
            </h2>
            {incident && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-pg-muted">
                <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                  {incident.service}
                </span>
                {incident.assignedTo && (
                  <span className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-bg px-2 py-0.5 font-mono text-[11px] text-pg-text">
                    <UserCheck className="h-3 w-3 text-emerald-400" />
                    {incident.assignedTo}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchDetail}
              title="Refresh incident"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Incident Drawer"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {actionMsg && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {actionMsg}
            </div>
          )}

          {incident && (
            <>
              {/* Quick Action Bar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-pg-border bg-pg-bg p-3">
                {(incident.status === 'firing' || incident.status === 'pending') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => api.ackAlert(incident.id, { by: noteAuthor || 'console' }),
                        'Incident acknowledged'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Acknowledge</span>
                  </button>
                )}

                {incident.status !== 'resolved' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        () => api.resolveAlert(incident.id, { by: noteAuthor || 'console' }),
                        'Incident resolved'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Resolve</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleQuickSilence(60)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  <span>Silence 1h</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleQuickSilence(240)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/35 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  <span>Silence 4h</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    triggerAskAi({
                      question: `Explain incident "${incident.name}" on service ${incident.service} (status: ${incident.status}, severity: ${incident.severity}, observed: ${incident.value}, threshold: ${incident.threshold}). What is the likely root cause and what should I check next?`,
                      context: {
                        page: 'alerts',
                        entity: { type: 'incident', id: incident.id },
                      },
                      autoSend: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Ask AI to explain this incident</span>
                </button>
              </div>

              {/* Message & Telemetry Summary */}
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-3">
                <div className="text-xs font-medium text-pg-text">{incident.message}</div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs">
                  <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5">
                    <div className="text-[10px] uppercase text-pg-subtle">Observed</div>
                    <div className="mt-1 font-bold text-rose-300 tabular-nums">
                      {fmt(incident.value, 2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5">
                    <div className="text-[10px] uppercase text-pg-subtle">Threshold</div>
                    <div className="mt-1 font-bold text-pg-text tabular-nums">
                      {rule ? `${rule.condition} ` : ''}
                      {fmt(incident.threshold, 2)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5">
                    <div className="text-[10px] uppercase text-pg-subtle">Fired At</div>
                    <div className="mt-1 text-[11px] text-pg-text">
                      {formatDateTime(incident.firedAt)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5">
                    <div className="text-[10px] uppercase text-pg-subtle">
                      {incident.resolvedAt
                        ? 'Resolved At'
                        : incident.acknowledgedAt
                          ? 'Acked At'
                          : incident.pendingSince
                            ? 'Pending Since'
                            : 'Rule ID'}
                    </div>
                    <div className="mt-1 text-[11px] text-pg-text truncate">
                      {incident.resolvedAt
                        ? formatDateTime(incident.resolvedAt)
                        : incident.acknowledgedAt
                          ? formatDateTime(incident.acknowledgedAt)
                          : incident.pendingSince
                            ? formatDateTime(incident.pendingSince)
                            : incident.ruleId}
                    </div>
                  </div>
                </div>

                {/* Rule Summary */}
                {rule && (
                  <div className="rounded-lg border border-pg-border bg-pg-surface p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-pg-text">
                        <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                        Rule: {rule.name}
                      </span>
                      <span className="font-mono text-[11px] text-cyan-300">
                        {getMetricMeta(rule.metric).label} ({rule.metric} {rule.condition}{' '}
                        {rule.threshold})
                      </span>
                    </div>
                    {rule.description && (
                      <p className="text-[11px] text-pg-muted">{rule.description}</p>
                    )}
                    <div className="flex flex-wrap gap-3 font-mono text-[10px] text-pg-subtle pt-1">
                      <span>Window: {formatDurationSec(rule.windowSec)}</span>
                      <span>Wait (forSec): {formatDurationSec(rule.forSec ?? 0)}</span>
                      <span>
                        Recovery (resolveAfterSec): {formatDurationSec(rule.resolveAfterSec ?? 0)}
                      </span>
                      {rule.pattern && (
                        <span className="text-amber-300">Pattern: /{rule.pattern}/</span>
                      )}
                    </div>
                  </div>
                )}

                {/* Labels */}
                {incident.labels && Object.keys(incident.labels).length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
                      <Tag className="h-3 w-3" />
                      <span>Incident Labels</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(incident.labels).map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded border border-pg-border bg-pg-surface px-2 py-0.5 font-mono text-[11px] text-pg-muted"
                        >
                          <span className="text-pg-subtle">{k}=</span>
                          <span className="text-cyan-300">{v}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Assign Owner */}
              <form
                onSubmit={handleAssign}
                className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
                    <UserCheck className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Assignee &amp; Ownership</span>
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {ASSIGNEE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAssignee(preset)}
                        className="rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[10px] text-pg-muted hover:text-pg-text cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={assignee}
                    onChange={(e) => setAssignee(e.target.value)}
                    placeholder="Assign to engineer or team (e.g. sre-oncall)..."
                    className="flex-1 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
                  />
                  <button
                    type="submit"
                    disabled={busy || !assignee.trim()}
                    className="rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    Assign
                  </button>
                </div>
              </form>

              {/* Samples (if returned by backend) */}
              {samples.length > 0 && (
                <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-2">
                  <div className="text-xs font-semibold text-pg-text">
                    Evidence Samples ({samples.length})
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1.5 font-mono text-[11px]">
                    {samples.map((s, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-pg-border bg-pg-surface px-2.5 py-1.5 text-pg-muted"
                      >
                        {s.timestamp ? (
                          <span className="mr-2 text-pg-subtle">{formatDateTime(s.timestamp)}</span>
                        ) : null}
                        <span className="text-pg-text">
                          {s.message ?? JSON.stringify(s)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Notification Deliveries for this Incident */}
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
                    <Send className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Notification Deliveries ({deliveries.length})</span>
                  </span>
                </div>
                {deliveries.length === 0 ? (
                  <div className="rounded-lg border border-pg-border bg-pg-surface px-3 py-4 text-center text-xs text-pg-subtle">
                    No notification deliveries recorded for this incident yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {deliveries.map((d) => (
                      <div
                        key={d.id}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-pg-border bg-pg-surface p-2.5 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge status={d.status} />
                            <span className="font-semibold text-pg-text">
                              {d.channelName || d.channelId}
                            </span>
                            {d.channelType && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${getProviderBadgeClasses(
                                  d.channelType
                                )}`}
                              >
                                {getProviderLabel(d.channelType)}
                              </span>
                            )}
                            <span className="font-mono text-[10px] text-pg-subtle">
                              event:{d.eventType}
                            </span>
                          </div>
                          {(d.error || d.suppressionReason) && (
                            <div className="font-mono text-[11px] text-rose-300">
                              {d.error || d.suppressionReason}
                            </div>
                          )}
                        </div>
                        <div className="text-right font-mono text-[10px] text-pg-subtle">
                          <div>{formatDateTime(d.sentAt || d.timestamp || d.createdAt)}</div>
                          <div>
                            {d.httpStatus ? `HTTP ${d.httpStatus}` : ''}
                            {d.attemptCount ? ` · ${d.attemptCount}x` : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Timeline & Notes */}
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
                  <History className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Incident Timeline &amp; Notes</span>
                </div>

                {/* Add Note Form */}
                <form onSubmit={handleAddNote} className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={noteAuthor}
                      onChange={(e) => setNoteAuthor(e.target.value)}
                      placeholder="Author"
                      className="w-36 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                    />
                    <input
                      type="text"
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="Add investigation note or handoff comment..."
                      className="flex-1 min-w-[200px] rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                    />
                    <button
                      type="submit"
                      disabled={busy || !noteText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      <span>Add Note</span>
                    </button>
                  </div>
                </form>

                {/* Notes + Timeline List */}
                <div className="space-y-2">
                  {notes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-lg border border-cyan-500/25 bg-pg-surface p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono text-[10px] text-pg-subtle">
                        <span className="font-semibold text-cyan-300">{n.author}</span>
                        <span>{formatDateTime(n.at)}</span>
                      </div>
                      <p className="mt-1 text-pg-text">{n.text}</p>
                    </div>
                  ))}

                  {timeline.map((ev, idx) => (
                    <div
                      key={`${ev.at}-${ev.type}-${idx}`}
                      className="flex items-start justify-between gap-2 rounded-lg border border-pg-border bg-pg-surface px-3 py-2 text-xs"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pg-subtle" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] font-semibold uppercase text-emerald-300">
                              {ev.type}
                            </span>
                            {ev.actor && (
                              <span className="font-mono text-[10px] text-pg-subtle">
                                by {ev.actor}
                              </span>
                            )}
                          </div>
                          <div className="text-pg-muted">{ev.detail}</div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-pg-subtle">
                        {formatDateTime(ev.at)}
                      </span>
                    </div>
                  ))}

                  {notes.length === 0 && timeline.length === 0 && (
                    <div className="py-3 text-center text-xs text-pg-subtle">
                      No timeline events or notes recorded yet.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
