import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  ClipboardList,
  Clock,
  Lock,
  RefreshCw,
  Shield,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import type { AiActionProposal, AiActionStatus, AiMode } from '../../types';
import { fmtTime } from '../../utils/format';
import { ActionProposalCard } from './ActionProposalCard';

interface AiAuditPanelProps {
  open: boolean;
  onClose: () => void;
  onActionUpdated?: (updated: AiActionProposal) => void;
}

const MODE_LABELS: Record<AiMode, { label: string; className: string }> = {
  readonly: {
    label: 'Read-Only',
    className: 'border-pg-border-strong bg-pg-elevated text-pg-muted',
  },
  plan: {
    label: 'Plan',
    className: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  },
  action: {
    label: 'Action',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
};

const AUDIT_STATUS_STYLE: Record<AiActionStatus, { label: string; className: string }> = {
  pending: {
    label: 'Pending',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  executed: {
    label: 'Executed',
    className: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  rejected: {
    label: 'Rejected',
    className: 'border-pg-border-strong bg-pg-elevated text-pg-muted',
  },
  blocked: {
    label: 'Blocked',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
  failed: {
    label: 'Failed',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
};

function ModeIcon({ mode }: { mode?: AiMode }) {
  if (mode === 'action') return <Zap className="h-2.5 w-2.5" />;
  if (mode === 'plan') return <Shield className="h-2.5 w-2.5" />;
  return <Lock className="h-2.5 w-2.5" />;
}

export const AiAuditPanel: React.FC<AiAuditPanelProps> = ({
  open,
  onClose,
  onActionUpdated,
}) => {
  const [pending, setPending] = useState<AiActionProposal[]>([]);
  const [audit, setAudit] = useState<AiActionProposal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadActions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAiActions();
      setPending(res.pending);
      setAudit(res.audit);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI action audit log');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadActions();
  }, [open, loadActions]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleActionDecision = (updated: AiActionProposal) => {
    setPending((prev) => prev.filter((a) => a.id !== updated.id));
    setAudit((prev) => [updated, ...prev.filter((a) => a.id !== updated.id)]);
    onActionUpdated?.(updated);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI Action Audit Log"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-pg-text">AI Action Proposals &amp; Audit Log</h2>
            {pending.length > 0 && (
              <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                {pending.length} pending
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadActions()}
              disabled={loading}
              title="Refresh Audit Log"
              className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1 text-[11px] font-medium text-pg-muted hover:text-pg-text disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Audit Log"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-rose-300">
              {error}
            </div>
          )}

          {/* Pending Approvals Section */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-semibold text-pg-text">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span>Pending Approvals</span>
              </h3>
              <span className="font-mono text-[10px] text-pg-subtle">{pending.length} items</span>
            </div>

            {loading && pending.length === 0 && audit.length === 0 ? (
              <div className="rounded-xl border border-pg-border bg-pg-bg p-6 text-center text-pg-subtle">
                Loading action history...
              </div>
            ) : pending.length === 0 ? (
              <div className="rounded-xl border border-dashed border-pg-border bg-pg-bg px-4 py-4 text-center text-[11px] text-pg-subtle">
                No actions currently awaiting approval.
              </div>
            ) : (
              <div className="space-y-2.5">
                {pending.map((item) => (
                  <ActionProposalCard
                    key={item.id}
                    action={item}
                    compact
                    onUpdated={handleActionDecision}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Historical Audit Log Section */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-pg-text">Audit History</h3>
              <span className="font-mono text-[10px] text-pg-subtle">{audit.length} entries</span>
            </div>

            {audit.length === 0 ? (
              <div className="rounded-xl border border-dashed border-pg-border bg-pg-bg px-4 py-6 text-center text-[11px] text-pg-subtle">
                No historical AI actions recorded yet. Switch to Plan or Action mode and ask the
                Copilot to create a dashboard or alert rule.
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-pg-border bg-pg-bg">
                <div className="divide-y divide-pg-border">
                  {audit.map((entry) => {
                    const modeMeta = MODE_LABELS[entry.mode ?? 'plan'] ?? MODE_LABELS.plan;
                    const statusMeta =
                      AUDIT_STATUS_STYLE[entry.status] ?? AUDIT_STATUS_STYLE.executed;
                    const ts = entry.executedAt || entry.decidedAt || entry.createdAt;

                    return (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-pg-hover"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] text-pg-subtle">
                              {ts ? fmtTime(ts) : '—'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] ${modeMeta.className}`}
                            >
                              <ModeIcon mode={entry.mode} />
                              <span>{modeMeta.label}</span>
                            </span>
                            <span className="truncate font-semibold text-pg-text">
                              {entry.label || entry.title || entry.toolName}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                            <span className="text-pg-subtle">{entry.toolName}</span>
                            {entry.scope && (
                              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-300">
                                {entry.scope}
                              </span>
                            )}
                            {entry.reason && (
                              <span className="truncate text-pg-muted">{entry.reason}</span>
                            )}
                            {entry.error && (
                              <span className="truncate text-rose-300">{entry.error}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${statusMeta.className}`}
                          >
                            {statusMeta.label}
                          </span>
                          {entry.resourceLink && (
                            <Link
                              to={entry.resourceLink}
                              onClick={onClose}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <span>Open</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
