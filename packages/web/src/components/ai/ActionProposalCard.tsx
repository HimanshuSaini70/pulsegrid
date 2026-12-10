import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  ShieldAlert,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import type { AiActionProposal, AiActionRisk, AiActionStatus } from '../../types';

interface ActionProposalCardProps {
  action: AiActionProposal;
  onUpdated?: (updated: AiActionProposal) => void;
  compact?: boolean;
}

const RISK_STYLES: Record<AiActionRisk, { label: string; className: string }> = {
  low: {
    label: 'LOW',
    className: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  medium: {
    label: 'MEDIUM',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  high: {
    label: 'HIGH',
    className: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  },
};

const STATUS_META: Record<
  AiActionStatus,
  { label: string; className: string; Icon: React.FC<{ className?: string }> }
> = {
  pending: {
    label: 'Awaiting Approval',
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    Icon: Clock,
  },
  executed: {
    label: 'Executed',
    className: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
    Icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    className: 'border-pg-border-strong bg-pg-elevated text-pg-muted',
    Icon: XCircle,
  },
  blocked: {
    label: 'Blocked by Guardrail',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    Icon: Ban,
  },
  failed: {
    label: 'Failed',
    className: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    Icon: AlertTriangle,
  },
};

function inferRisk(action: AiActionProposal): AiActionRisk {
  if (action.risk === 'low' || action.risk === 'medium' || action.risk === 'high') {
    return action.risk;
  }
  if (action.scope === 'modules:write') return 'high';
  if (action.scope === 'alerts:write' || action.scope === 'silences:write') return 'medium';
  return 'low';
}

export const ActionProposalCard: React.FC<ActionProposalCardProps> = ({
  action,
  onUpdated,
  compact = false,
}) => {
  const [busyAction, setBusyAction] = useState<'approve' | 'reject' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const risk = inferRisk(action);
  const riskBadge = RISK_STYLES[risk];
  const statusInfo = STATUS_META[action.status] ?? STATUS_META.pending;
  const StatusIcon = statusInfo.Icon;

  const heading = action.label || action.title || action.toolName;
  const showToolSubtitle = heading !== action.toolName;

  const handleApprove = async () => {
    if (busyAction) return;
    setBusyAction('approve');
    setLocalError(null);
    try {
      const res = await api.approveAiAction(action.id);
      const merged: AiActionProposal = {
        ...action,
        ...(res.action ?? {}),
        status: res.action?.status ?? (res.ok ? 'executed' : 'failed'),
        output: res.output ?? res.action?.output ?? action.output,
        resourceLink: res.resourceLink ?? res.action?.resourceLink ?? action.resourceLink,
        error: res.error ?? res.action?.error,
      };
      onUpdated?.(merged);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to approve action');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReject = async () => {
    if (busyAction) return;
    setBusyAction('reject');
    setLocalError(null);
    try {
      const res = await api.rejectAiAction(action.id);
      const merged: AiActionProposal = {
        ...action,
        ...(res.action ?? {}),
        status: res.action?.status ?? 'rejected',
      };
      onUpdated?.(merged);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to reject action');
    } finally {
      setBusyAction(null);
    }
  };

  const borderTone =
    action.status === 'pending'
      ? 'border-amber-500/35 bg-pg-bg'
      : action.status === 'executed'
        ? 'border-emerald-500/30 bg-pg-bg'
        : action.status === 'blocked' || action.status === 'failed'
          ? 'border-rose-500/30 bg-pg-bg'
          : 'border-pg-border bg-pg-bg';

  return (
    <div className={`rounded-xl border ${borderTone} ${compact ? 'p-2.5' : 'p-3'} space-y-2.5`}>
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5">
            {action.status === 'blocked' ? (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            ) : (
              <Wrench className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            )}
            <span className="truncate text-xs font-semibold text-pg-text">{heading}</span>
          </div>
          {showToolSubtitle && (
            <div className="font-mono text-[10px] text-pg-subtle">{action.toolName}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {action.scope && (
            <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              {action.scope}
            </span>
          )}
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${riskBadge.className}`}
          >
            {riskBadge.label}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${statusInfo.className}`}
          >
            <StatusIcon className="h-2.5 w-2.5" />
            <span>{statusInfo.label}</span>
          </span>
        </div>
      </div>

      {/* Description / Reason / Output */}
      {action.description && (
        <p className="text-[11px] leading-relaxed text-pg-muted">{action.description}</p>
      )}

      {action.reason && (
        <div className="rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-[11px] text-pg-muted">
          {action.reason}
        </div>
      )}

      {action.output && action.status === 'executed' && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 font-mono text-[10px] text-pg-text break-words">
          {action.output}
        </div>
      )}

      {(action.error || localError) && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {localError || action.error}
        </div>
      )}

      {/* Collapsible JSON arguments preview */}
      {action.args !== undefined && (
        <details className="group rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 font-mono text-[10px] font-medium text-pg-muted select-none hover:text-pg-text">
            <ChevronRight className="h-3 w-3 text-pg-subtle transition group-open:rotate-90" />
            <span>Action Arguments (JSON)</span>
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto border-t border-pg-border pt-2 font-mono text-[10px] leading-relaxed text-cyan-300">
            {JSON.stringify(action.args, null, 2)}
          </pre>
        </details>
      )}

      {/* Action Footer: Pending Approval Buttons OR Open Created Resource Link */}
      {action.status === 'pending' && (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleReject()}
            className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1.5 text-[11px] font-medium text-pg-muted transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50 cursor-pointer"
          >
            {busyAction === 'reject' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <X className="h-3 w-3" />
            )}
            <span>Reject</span>
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleApprove()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
          >
            {busyAction === 'approve' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Check className="h-3 w-3" />
            )}
            <span>Approve &amp; Execute</span>
          </button>
        </div>
      )}

      {action.status === 'executed' && action.resourceLink && (
        <div className="flex items-center justify-end pt-0.5">
          <Link
            to={action.resourceLink}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
          >
            <span>Open Created Resource</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}
    </div>
  );
};
