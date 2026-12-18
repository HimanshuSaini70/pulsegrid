import React, { useCallback, useEffect, useState } from 'react';
import {
  Edit3,
  Globe,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { PageHeader, pageButtonPrimary, pageButtonSecondary } from '../components/PageHeader';
import { MonitorDetailDrawer } from '../components/uptime/MonitorDetailDrawer';
import { UptimeMonitorModal } from '../components/uptime/UptimeMonitorModal';
import type { UptimeCheck, UptimeMonitor, UptimeSummary } from '../types';
import { fmt, fmtTime } from '../utils/format';

const rowButton =
  'inline-flex items-center gap-1 rounded-md border border-pg-border bg-pg-surface px-2 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover disabled:opacity-50 cursor-pointer';
const rowDangerButton =
  'inline-flex items-center gap-1 rounded-md border border-pg-border bg-pg-surface px-2 py-1.5 text-xs font-medium text-pg-muted hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-400 disabled:opacity-50 cursor-pointer';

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
    if (!window.confirm(`Delete the monitor "${mon.name}"? Its check history will be lost.`)) {
      return;
    }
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

  const openCreate = () => setModalMonitor({ open: true, monitor: null });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Uptime"
        description="Check your websites and APIs from the outside every minute."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadUptime()}
              aria-label="Refresh monitors"
              title="Refresh"
              className={`${pageButtonSecondary} px-2 cursor-pointer`}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={openCreate} className={`${pageButtonPrimary} cursor-pointer`}>
              <Plus className="h-4 w-4" />
              <span>Add monitor</span>
            </button>
          </>
        }
      />

      {pageError && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
          {pageError}
        </div>
      )}

      {monitors.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
            <div className="text-xs font-medium text-pg-muted">Monitors</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
              {summary?.total ?? monitors.length}
            </div>
          </div>
          <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
            <div className="text-xs font-medium text-pg-muted">Up</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
              {upCount}
            </div>
          </div>
          <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
            <div className="text-xs font-medium text-pg-muted">Down</div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
                downCount > 0 ? 'text-rose-400' : 'text-pg-text'
              }`}
            >
              {downCount}
            </div>
          </div>
          <div className="rounded-xl border border-pg-border bg-pg-surface px-4 py-3.5">
            <div className="text-xs font-medium text-pg-muted">Avg. response time</div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tracking-tight text-pg-text tabular-nums">
                {fmt(avgLatency, 0)}
              </span>
              <span className="font-mono text-xs text-pg-subtle">ms</span>
            </div>
          </div>
        </div>
      )}

      {loading && monitors.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-pg-border bg-pg-surface"
            />
          ))}
        </div>
      ) : monitors.length === 0 ? (
        <div className="rounded-xl border border-dashed border-pg-border-strong bg-pg-surface px-6 py-12 text-center">
          <Globe className="mx-auto h-8 w-8 text-pg-subtle" />
          <p className="mt-3 text-sm font-medium text-pg-text">No monitors yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-pg-muted">
            Add a URL and PulseGrid will check it on a schedule, alert you when it goes down and
            warn you before its TLS certificate expires.
          </p>
          <button type="button" onClick={openCreate} className={`${pageButtonPrimary} mt-4 cursor-pointer`}>
            <Plus className="h-4 w-4" />
            <span>Add your first monitor</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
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
            const tlsWarn =
              mon.sslDaysRemaining !== null &&
              mon.sslDaysRemaining !== undefined &&
              mon.sslDaysRemaining <= 14;

            return (
              <div
                key={mon.id}
                role="button"
                tabIndex={0}
                aria-label={`Open details for ${mon.name}`}
                onClick={() => setDrawerMonitor(mon)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDrawerMonitor(mon);
                  }
                }}
                className={`rounded-xl border border-pg-border bg-pg-surface p-4 transition-colors hover:border-pg-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pg-accent cursor-pointer ${
                  isPaused ? 'opacity-75' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        status={isPaused ? 'disabled' : mon.status}
                        label={isPaused ? 'Paused' : undefined}
                        pulse={mon.status === 'down' && !isPaused}
                      />
                      <h3 className="text-sm font-semibold text-pg-text">{mon.name}</h3>
                      {(mon.tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-pg-elevated px-1.5 py-0.5 text-[10px] text-pg-muted"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-pg-muted">
                      <span className="truncate font-mono">{mon.url}</span>
                      <span className="text-pg-subtle">
                        {mon.method} every {mon.intervalSec}s
                      </span>
                      {mon.lastStatusCode !== undefined && (
                        <span className="font-mono text-pg-subtle">HTTP {mon.lastStatusCode}</span>
                      )}
                      {mon.sslDaysRemaining !== null && mon.sslDaysRemaining !== undefined && (
                        <span
                          className={`inline-flex items-center gap-1 ${
                            tlsWarn ? 'text-amber-400' : 'text-pg-subtle'
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          TLS expires in {mon.sslDaysRemaining}d
                        </span>
                      )}
                      {mon.keyword && (
                        <span className="text-pg-subtle">
                          {mon.keywordMode === 'not_contains' ? 'must not contain' : 'must contain'}{' '}
                          <span className="font-mono text-pg-muted">"{mon.keyword}"</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="mr-2 text-right tabular-nums">
                      <div className="font-mono text-sm font-medium text-pg-text">
                        {fmt(mon.avgLatencyMs, 0)} ms
                      </div>
                      <div className="text-[11px] text-pg-subtle">
                        {fmt(mon.uptime24h, 2)}% up (24h)
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={checkingId === mon.id}
                      onClick={(e) => void handleCheckNow(mon.id, e)}
                      className={rowButton}
                    >
                      <RefreshCw className={`h-3 w-3 ${checkingId === mon.id ? 'animate-spin' : ''}`} />
                      <span>{checkingId === mon.id ? 'Checking…' : 'Check now'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setModalMonitor({ open: true, monitor: mon });
                      }}
                      aria-label={`Edit ${mon.name}`}
                      title="Edit"
                      className={rowButton}
                    >
                      <Edit3 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={togglingId === mon.id}
                      onClick={(e) => void handleToggle(mon, e)}
                      aria-label={`${isPaused ? 'Resume' : 'Pause'} ${mon.name}`}
                      title={isPaused ? 'Resume' : 'Pause'}
                      className={rowButton}
                    >
                      {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleDelete(mon, e)}
                      aria-label={`Delete ${mon.name}`}
                      title="Delete"
                      className={rowDangerButton}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Check history */}
                <div className="mt-3">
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
                  <div className="mt-1 flex justify-between text-[11px] text-pg-subtle">
                    <span>Last {bars.length} checks</span>
                    <span>Last checked {fmtTime(mon.lastCheckedAt)}</span>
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
