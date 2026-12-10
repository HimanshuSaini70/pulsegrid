import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Badge } from '../Badge';
import type { LogEntry, TraceSummary } from '../../types';
import { fmt, fmtTime } from '../../utils/format';

interface LogsPanelProps {
  logs: LogEntry[];
}

function severityToBadgeStatus(severity: string): string {
  switch (severity.toUpperCase()) {
    case 'ERROR':
    case 'FATAL':
      return 'error';
    case 'WARN':
    case 'WARNING':
      return 'warn';
    case 'DEBUG':
      return 'debug';
    default:
      return 'info';
  }
}

export const LogsPanel: React.FC<LogsPanelProps> = ({ logs }) => {
  return (
    <div className="h-full overflow-auto divide-y divide-pg-border/60">
      {logs.map((log) => (
        <div
          key={log.id}
          className="flex items-start gap-2 py-1.5 px-1 text-xs hover:bg-pg-hover rounded transition-colors"
        >
          <span className="shrink-0 font-mono text-[10px] text-pg-subtle tabular-nums pt-0.5">
            {fmtTime(log.timestamp)}
          </span>
          <div className="shrink-0 pt-0.5">
            <Badge
              status={severityToBadgeStatus(log.severity)}
              label={log.severity}
              className="px-1.5 py-0 text-[9px]"
            />
          </div>
          <span className="shrink-0 max-w-[110px] truncate font-mono text-[11px] font-medium text-cyan-400 pt-0.5">
            {log.service}
          </span>
          <span
            className="min-w-0 flex-1 truncate font-mono text-[11px] text-pg-text pt-0.5"
            title={log.message}
          >
            {log.message}
          </span>
          {log.traceId && (
            <Link
              to={`/console/traces?traceId=${encodeURIComponent(log.traceId)}`}
              className="shrink-0 inline-flex items-center gap-0.5 rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-emerald-400 hover:border-emerald-500/40"
              title={`Inspect trace ${log.traceId}`}
            >
              <span>{log.traceId.slice(0, 8)}</span>
              <ArrowUpRight className="h-2.5 w-2.5" />
            </Link>
          )}
        </div>
      ))}
    </div>
  );
};

interface TracesPanelProps {
  traces: TraceSummary[];
}

export const TracesPanel: React.FC<TracesPanelProps> = ({ traces }) => {
  return (
    <div className="h-full overflow-auto divide-y divide-pg-border/60">
      {traces.map((trace) => (
        <Link
          key={trace.traceId}
          to={`/console/traces?traceId=${encodeURIComponent(trace.traceId)}`}
          className="flex items-center justify-between gap-2 py-1.5 px-1.5 text-xs hover:bg-pg-hover rounded transition-colors group"
        >
          <div className="min-w-0 flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                trace.hasError ? 'bg-rose-400' : 'bg-emerald-400'
              }`}
            />
            <span className="shrink-0 font-mono text-[11px] font-semibold text-pg-text">
              {trace.rootService}
            </span>
            <span className="truncate font-mono text-[11px] text-pg-muted" title={trace.rootOperation}>
              {trace.rootOperation}
            </span>
          </div>

          <div className="shrink-0 flex items-center gap-2.5 font-mono text-[10px] tabular-nums">
            <span className="text-pg-subtle">{trace.spanCount} spans</span>
            <span
              className={`font-semibold ${
                trace.hasError ? 'text-rose-400' : 'text-cyan-400'
              }`}
            >
              {fmt(trace.durationMs, 1)} ms
            </span>
            <span className="hidden sm:inline text-pg-subtle">{fmtTime(trace.startTimeMs)}</span>
            <ArrowUpRight className="h-3 w-3 text-pg-subtle opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
        </Link>
      ))}
    </div>
  );
};

interface TextPanelProps {
  text?: string;
}

export const TextPanel: React.FC<TextPanelProps> = ({ text }) => {
  return (
    <div className="h-full overflow-auto pr-1">
      <div className="whitespace-pre-wrap text-xs leading-relaxed text-pg-muted">
        {text && text.trim().length > 0 ? text : 'No notes added yet.'}
      </div>
    </div>
  );
};
