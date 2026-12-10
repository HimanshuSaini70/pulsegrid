import React from 'react';

export type BadgeVariant =
  | 'healthy'
  | 'degraded'
  | 'critical'
  | 'firing'
  | 'enabled'
  | 'disabled'
  | 'active'
  | 'external-ready'
  | 'acked'
  | 'acknowledged'
  | 'resolved'
  | 'up'
  | 'down'
  | 'info'
  | 'warn'
  | 'warning'
  | 'error'
  | 'fatal'
  | 'debug'
  | 'trace'
  | 'otlp'
  | 'sim'
  | 'simulator'
  | 'live'
  | 'neutral';

interface BadgeProps {
  status?: string;
  variant?: BadgeVariant;
  label?: string;
  pulse?: boolean;
  className?: string;
}

const STYLES: Record<string, string> = {
  healthy: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  up: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  enabled: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  active: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  resolved: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  live: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',
  otlp: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',
  'external-ready': 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300',

  degraded: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  warn: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  warning: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  medium: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  acked: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  acknowledged: 'border-amber-500/30 bg-amber-500/10 text-amber-300',

  critical: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  firing: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  down: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  error: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  fatal: 'border-rose-500/50 bg-rose-600/20 text-rose-200',
  high: 'border-rose-500/40 bg-rose-500/15 text-rose-300',

  info: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  debug: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-300',
  trace: 'border-zinc-600/30 bg-zinc-700/20 text-zinc-400',
  sim: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  simulator: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  disabled: 'border-zinc-700 bg-zinc-800/70 text-zinc-400',
  neutral: 'border-white/10 bg-white/[0.04] text-zinc-300',
};

const DOT_COLORS: Record<string, string> = {
  healthy: 'bg-emerald-400',
  up: 'bg-emerald-400',
  enabled: 'bg-emerald-400',
  active: 'bg-emerald-400',
  ok: 'bg-emerald-400',
  resolved: 'bg-emerald-400',
  live: 'bg-cyan-400',
  otlp: 'bg-cyan-400',
  'external-ready': 'bg-cyan-400',
  degraded: 'bg-amber-400',
  warn: 'bg-amber-400',
  warning: 'bg-amber-400',
  acked: 'bg-amber-400',
  acknowledged: 'bg-amber-400',
  critical: 'bg-rose-400',
  firing: 'bg-rose-400',
  down: 'bg-rose-400',
  error: 'bg-rose-400',
  fatal: 'bg-rose-400',
  disabled: 'bg-zinc-500',
};

export const Badge: React.FC<BadgeProps> = ({
  status,
  variant,
  label,
  pulse = false,
  className = '',
}) => {
  const key = (variant || status || 'neutral').toLowerCase();
  const style = STYLES[key] ?? STYLES.neutral;
  const dot = DOT_COLORS[key];
  const display = label ?? status ?? variant ?? 'unknown';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide ${style} ${className}`}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5">
          {pulse && (
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${dot}`}
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot}`} />
        </span>
      )}
      <span>{display}</span>
    </span>
  );
};
