import React, { useCallback, useEffect, useState } from 'react';
import {
  Edit3,
  Globe,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { MonitorDetailDrawer } from '../components/uptime/MonitorDetailDrawer';
import { UptimeMonitorModal } from '../components/uptime/UptimeMonitorModal';
import type { UptimeCheck, UptimeMonitor, UptimeSummary } from '../types';
import { fmt, fmtTime } from '../utils/format';

export const UptimePage: React.FC = () => {
  const [monitors, setMonitors] = useState<UptimeMonitor[]>([]);
  const [summary, setSummary] = useState<UptimeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const [modalMonitor, setModalMonitor] = useState<{
    open: boolean;
    monitor: UptimeMonitor | null;
  }>({ open: false, monitor: null });
  const [drawerMonitor, setDrawerMonitor] = useState<UptimeMonitor | null>(null);

  const loadUptime = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getUptime();
      const nextMonitors = data.monitors ?? [];
      setMonitors(nextMonitors);
      setSummary(data.summary ?? null);
      setDrawerMonitor((cur) =>
        cur ? nextMonitors.find((m) => m.id === cur.id) ?? cur : null
      );
      setPageError(null);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to load uptime monitors');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUptime();
  }, [loadUptime]);

  const handleCheckNow = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setCheckingId(id);
    setPageError(null);
    try {
      await api.checkUptimeMonitor(id);
      await loadUptime();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to run uptime check');
    } finally {
      setCheckingId(null);
    }
  };

  const handleToggle = async (mon: UptimeMonitor, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setTogglingId(mon.id);
    setPageError(null);
    try {
      const nextEnabled = mon.enabled === false;
      await api.toggleUptimeMonitor(mon.id, nextEnabled);
      await loadUptime();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to toggle monitor');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (mon: UptimeMonitor, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setPageError(null);
    try {
      await api.deleteUptimeMonitor(mon.id);
      if (drawerMonitor?.id === mon.id) {
        setDrawerMonitor(null);
      }
      await loadUptime();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to delete monitor');
    }
  };

  const upCount = summary?.up ?? monitors.filter((m) => m.status === 'up').length;
  const downCount = summary?.down ?? monitors.filter((m) => m.status === 'down').length;
  const avgLatency =
    summary?.avgLatencyMs ??
    (monitors.length > 0
      ? Math.round(monitors.reduce((acc, m) => acc + (m.avgLatencyMs || 0), 0) / monitors.length)
      : 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <Globe className="h-5 w-5 text-emerald-400" />
            <span>Synthetic Uptime &amp; Blackbox Probes</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Real HTTP/TLS endpoint probes with live check heartbeat history — click any monitor to
            inspect latency trends &amp; probe logs
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadUptime()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setModalMonitor({ open: true, monitor: null })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Add Monitor</span>
          </button>
        </div>
      </div>

      {/* Summary Tiles */}
      {pageError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {pageError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="text-[11px] text-pg-muted">Total Monitors</div>
          <div className="mt-1 font-mono text-2xl font-bold text-pg-text tabular-nums">
            {summary?.total ?? monitors.length}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="text-[11px] text-pg-muted">Operational (UP)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {upCount}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="text-[11px] text-pg-muted">Down / Failing</div>
          <div
            className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
              downCount > 0 ? 'text-rose-400' : 'text-pg-text'
            }`}
          >
            {downCount}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="text-[11px] text-pg-muted">Avg Response Latency</div>
          <div className="mt-1 font-mono text-2xl font-bold text-cyan-300 tabular-nums">
            {fmt(avgLatency, 0)} ms
          </div>
        </div>
      </div>

      {/* Monitor Cards */}
      {loading && monitors.length === 0 ? (
        <div className="py-12 text-center text-xs text-pg-subtle">
          Loading synthetic monitors...
        </div>
      ) : (
        <div className="space-y-3.5">
          {monitors.map((mon) => {
            const isPaused = mon.enabled === false;
            const bars: UptimeCheck[] = (
              mon.checks && mon.checks.length > 0
                ? mon.checks
                : [
                    {
                      timestamp: mon.lastCheckedAt,
                      status: mon.status,
                      latencyMs: mon.avgLatencyMs,
                      statusCode: mon.lastStatusCode,
                    },
                  ]
            ).slice(-90);

            return (
              <div
                key={mon.id}
                role="button"
                tabIndex={0}
                onClick={() => setDrawerMonitor(mon)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDrawerMonitor(mon);
                  }
                }}
                className={`rounded-xl border bg-pg-surface p-4 transition hover:border-cyan-500/40 cursor-pointer ${
                  isPaused ? 'border-pg-border opacity-80' : 'border-pg-border'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge status={mon.status} pulse={mon.status === 'down' && !isPaused} />
                      {isPaused && <Badge status="disabled" label="PAUSED" />}
                      <h3 className="text-sm font-semibold text-pg-text">{mon.name}</h3>
                      <span className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-muted">
                        {mon.method} · {mon.intervalSec}s
                      </span>
                      {mon.lastStatusCode !== undefined && (
                        <span className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[11px] text-pg-text">
                          HTTP {mon.lastStatusCode}
                        </span>
                      )}
                      {mon.sslDaysRemaining !== null && mon.sslDaysRemaining !== undefined && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          TLS {mon.sslDaysRemaining}d
                        </span>
                      )}
                      {mon.keyword && (
                        <span className="inline-flex items-center gap-1 rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                          <Search className="h-2.5 w-2.5" />
                          {mon.keywordMode === 'not_contains' ? 'not_contains' : 'contains'}:{' '}
                          {mon.keyword}
                        </span>
                      )}
                      {(mon.tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-pg-muted">{mon.url}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="mr-1 text-right font-mono text-xs tabular-nums">
                      <div className="font-semibold text-cyan-300">
                        {fmt(mon.avgLatencyMs, 0)} ms
                      </div>
                      <div className="text-[10px] text-pg-subtle">
                        24h: {fmt(mon.uptime24h, 2)}%
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setModalMonitor({ open: true, monitor: mon });
                      }}
                      title="Edit monitor"
                      className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      disabled={togglingId === mon.id}
                      onClick={(e) => void handleToggle(mon, e)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 cursor-pointer ${
                        isPaused
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                      }`}
                    >
                      {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                      <span>{isPaused ? 'Resume' : 'Pause'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={checkingId === mon.id}
                      onClick={(e) => void handleCheckNow(mon.id, e)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      <span>{checkingId === mon.id ? 'Probing...' : 'Check'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => void handleDelete(mon, e)}
                      aria-label={`Delete ${mon.name}`}
                      className="rounded-lg border border-pg-border-strong p-1.5 text-pg-muted hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Heartbeat History */}
                <div className="mt-3.5">
                  <div className="flex h-6 items-end gap-[2px]">
                    {bars.map((bar, idx) => {
                      const st = String(bar.status).toLowerCase();
                      const barColor =
                        st === 'down'
                          ? 'bg-rose-500'
                          : st === 'degraded'
                            ? 'bg-amber-400'
                            : 'bg-emerald-500/85';
                      return (
                        <div
                          key={`${bar.timestamp}-${idx}`}
                          title={`${fmtTime(bar.timestamp)} · ${bar.status} · ${bar.latencyMs}ms (HTTP ${bar.statusCode})${bar.error ? ` — ${bar.error}` : ''}`}
                          className={`h-full flex-1 rounded-[1px] transition hover:opacity-80 ${barColor}`}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-pg-subtle">
                    <span>{bars.length} recent probes</span>
                    <span>Last checked: {fmtTime(mon.lastCheckedAt)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalMonitor.open && (
        <UptimeMonitorModal
          initialMonitor={modalMonitor.monitor}
          onClose={() => setModalMonitor({ open: false, monitor: null })}
          onSaved={async () => {
            await loadUptime();
          }}
        />
      )}

      {drawerMonitor && (
        <MonitorDetailDrawer
          monitor={drawerMonitor}
          busy={checkingId === drawerMonitor.id || togglingId === drawerMonitor.id}
          onClose={() => setDrawerMonitor(null)}
          onEdit={(mon) => setModalMonitor({ open: true, monitor: mon })}
          onToggle={(mon) => handleToggle(mon)}
          onCheckNow={(id) => handleCheckNow(id)}
          onDelete={(mon) => handleDelete(mon)}
        />
      )}
    </div>
  );
};
