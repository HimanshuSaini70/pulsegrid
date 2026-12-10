import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Edit3,
  Globe,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../api/client';
import { useChartTheme } from '../../theme/useChartTheme';
import type { UptimeMonitor } from '../../types';
import { fmt, fmtTime } from '../../utils/format';
import { Badge } from '../Badge';

interface MonitorDetailDrawerProps {
  monitor: UptimeMonitor;
  busy?: boolean;
  onClose: () => void;
  onEdit: (monitor: UptimeMonitor) => void;
  onToggle: (monitor: UptimeMonitor) => Promise<void> | void;
  onCheckNow: (id: string) => Promise<void> | void;
  onDelete: (monitor: UptimeMonitor) => Promise<void> | void;
}

export const MonitorDetailDrawer: React.FC<MonitorDetailDrawerProps> = ({
  monitor: initialMonitor,
  busy = false,
  onClose,
  onEdit,
  onToggle,
  onCheckNow,
  onDelete,
}) => {
  const chartTheme = useChartTheme();
  const [detail, setDetail] = useState<UptimeMonitor>(initialMonitor);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    setDetail(initialMonitor);
  }, [initialMonitor]);

  const fetchDetail = async () => {
    setRefreshing(true);
    try {
      const fresh = await api.getUptimeMonitor(initialMonitor.id);
      setDetail(fresh);
    } catch {
      // keep existing monitor state gracefully
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void fetchDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMonitor.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const checks = useMemo(() => [...(detail.checks ?? [])].slice(-60), [detail.checks]);
  const chartData = useMemo(
    () =>
      checks.map((c) => ({
        time: fmtTime(c.timestamp),
        latencyMs: c.latencyMs,
        status: c.status,
        statusCode: c.statusCode,
      })),
    [checks]
  );

  const isPaused = detail.enabled === false;
  const sslWarnDays = detail.sslExpiryWarnDays ?? 14;
  const sslLow =
    detail.sslDaysRemaining !== null &&
    detail.sslDaysRemaining !== undefined &&
    detail.sslDaysRemaining <= sslWarnDays;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Uptime Monitor Details"
    >
      <aside
        data-testid="monitor-detail-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-pg-border px-5 py-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="h-4 w-4 text-emerald-400" />
              <Badge status={detail.status} pulse={detail.status === 'down' && !isPaused} />
              {isPaused && <Badge status="disabled" label="PAUSED" />}
              <span className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-muted">
                {detail.method} · {detail.intervalSec}s
              </span>
            </div>
            <h2 className="truncate text-base font-bold text-pg-text">{detail.name}</h2>
            <div className="truncate font-mono text-xs text-cyan-300">{detail.url}</div>
            {detail.description && (
              <p className="text-xs text-pg-muted">{detail.description}</p>
            )}
            {detail.tags && detail.tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <Tag className="h-3 w-3 text-pg-subtle" />
                {detail.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-muted"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchDetail()}
              title="Refresh monitor details"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Monitor Drawer"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-pg-border bg-pg-bg p-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => onEdit(detail)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onToggle(detail);
                await fetchDetail();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 ${
                isPaused
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              <span>{isPaused ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onCheckNow(detail.id);
                await fetchDetail();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Check Now</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onDelete(detail)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>

          {/* KPI Tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono">
            <div className="rounded-xl border border-pg-border bg-pg-bg p-3">
              <div className="text-[10px] uppercase text-pg-subtle">24h Uptime</div>
              <div className="mt-1 text-lg font-bold text-emerald-400 tabular-nums">
                {fmt(detail.uptime24h, 2)}%
              </div>
            </div>
            <div className="rounded-xl border border-pg-border bg-pg-bg p-3">
              <div className="text-[10px] uppercase text-pg-subtle">Avg Latency</div>
              <div className="mt-1 text-lg font-bold text-cyan-300 tabular-nums">
                {fmt(detail.avgLatencyMs, 0)} ms
              </div>
            </div>
            <div className="rounded-xl border border-pg-border bg-pg-bg p-3">
              <div className="text-[10px] uppercase text-pg-subtle">Last Status</div>
              <div className="mt-1 text-lg font-bold text-pg-text tabular-nums">
                HTTP {detail.lastStatusCode ?? '—'}
              </div>
            </div>
            <div className="rounded-xl border border-pg-border bg-pg-bg p-3">
              <div className="text-[10px] uppercase text-pg-subtle">TLS Cert Expiry</div>
              <div
                className={`mt-1 flex items-center gap-1 text-lg font-bold tabular-nums ${
                  sslLow ? 'text-amber-300' : 'text-emerald-400'
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {detail.sslDaysRemaining !== null && detail.sslDaysRemaining !== undefined
                    ? `${detail.sslDaysRemaining}d`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Probe Policy Summary */}
          <div className="flex flex-wrap gap-2 rounded-xl border border-pg-border bg-pg-bg px-3.5 py-2.5 font-mono text-[11px] text-pg-muted">
            <span>timeout: {detail.timeoutMs ?? 5000}ms</span>
            <span>·</span>
            <span>expect: {detail.expectedStatus || '200-399'}</span>
            {detail.degradedThresholdMs !== undefined && (
              <>
                <span>·</span>
                <span>degraded &gt; {detail.degradedThresholdMs}ms</span>
              </>
            )}
            {detail.keyword && (
              <>
                <span>·</span>
                <span className="text-cyan-300">
                  keyword {detail.keywordMode ?? 'contains'} &quot;{detail.keyword}&quot;
                </span>
              </>
            )}
          </div>

          {/* Latency Sparkline Chart */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
                <Activity className="h-3.5 w-3.5 text-cyan-400" />
                <span>Response Latency Trend ({chartData.length} probes)</span>
              </span>
              <span className="font-mono text-[10px] text-pg-subtle">
                Last checked: {fmtTime(detail.lastCheckedAt)}
              </span>
            </div>
            {chartData.length === 0 ? (
              <div className="py-10 text-center text-xs text-pg-subtle">
                No probe history recorded yet.
              </div>
            ) : (
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                    <XAxis dataKey="time" stroke={chartTheme.axis} fontSize={10} />
                    <YAxis stroke={chartTheme.axis} fontSize={10} unit="ms" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        borderColor: chartTheme.tooltipBorder,
                        color: chartTheme.text,
                        fontSize: '11px',
                        borderRadius: '8px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="latencyMs"
                      name="Latency (ms)"
                      stroke={chartTheme.series[1]}
                      fill={chartTheme.series[1]}
                      fillOpacity={0.2}
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Check History Table */}
          <div className="rounded-xl border border-pg-border bg-pg-bg overflow-hidden">
            <div className="border-b border-pg-border px-4 py-2.5 text-xs font-semibold text-pg-text">
              Recent Probe Executions
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-surface text-pg-subtle">
                    <th className="px-3.5 py-2 font-medium">Time</th>
                    <th className="px-3.5 py-2 font-medium">Status</th>
                    <th className="px-3.5 py-2 font-medium">HTTP</th>
                    <th className="px-3.5 py-2 font-medium">Latency</th>
                    <th className="px-3.5 py-2 font-medium">Detail / Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {[...checks].reverse().map((chk, idx) => (
                    <tr key={`${chk.timestamp}-${idx}`} className="hover:bg-pg-hover">
                      <td className="px-3.5 py-2 text-pg-muted whitespace-nowrap">
                        {fmtTime(chk.timestamp)}
                      </td>
                      <td className="px-3.5 py-2">
                        <Badge status={chk.status} />
                      </td>
                      <td className="px-3.5 py-2 text-pg-text">{chk.statusCode || '—'}</td>
                      <td className="px-3.5 py-2 text-cyan-300 tabular-nums">
                        {fmt(chk.latencyMs, 0)} ms
                      </td>
                      <td className="px-3.5 py-2 text-rose-300 break-words">
                        {chk.error || <span className="text-pg-subtle">OK</span>}
                      </td>
                    </tr>
                  ))}
                  {checks.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-pg-subtle">
                        No probe checks recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
