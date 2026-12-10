import React, { useCallback, useEffect, useState } from 'react';
import { Globe, Play, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import type { UptimeCheck, UptimeMonitor, UptimeSummary } from '../types';
import { fmt, fmtTime } from '../utils/format';

export const UptimePage: React.FC = () => {
  const [monitors, setMonitors] = useState<UptimeMonitor[]>([]);
  const [summary, setSummary] = useState<UptimeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('https://httpbin.org/status/200');
  const [newMethod, setNewMethod] = useState('GET');
  const [newInterval, setNewInterval] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const loadUptime = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getUptime();
      setMonitors(data.monitors ?? []);
      setSummary(data.summary ?? null);
      setPageError(null);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to load uptime monitors');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUptime();
  }, [loadUptime]);

  const handleCheckNow = async (id: string) => {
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

  const handleDelete = async (id: string) => {
    setPageError(null);
    try {
      await api.deleteUptimeMonitor(id);
      await loadUptime();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Failed to delete monitor');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await api.createUptimeMonitor({
        name: newName.trim() || newUrl,
        url: newUrl.trim(),
        method: newMethod,
        intervalSec: Number(newInterval) || 30,
      });
      setModalOpen(false);
      setNewName('');
      await loadUptime();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create monitor');
    } finally {
      setSubmitting(false);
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
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Globe className="h-5 w-5 text-emerald-400" />
            <span>Synthetic Uptime &amp; Blackbox Probes</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Real HTTP/TLS endpoint probes with live check heartbeat history
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadUptime}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pg-surface px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Add Real URL Monitor</span>
          </button>
        </div>
      </div>

      {/* Summary Tiles */}
      {pageError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {pageError}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-3.5">
          <div className="text-[11px] text-zinc-400">Total Monitors</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {summary?.total ?? monitors.length}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-3.5">
          <div className="text-[11px] text-zinc-400">Operational (UP)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {upCount}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-3.5">
          <div className="text-[11px] text-zinc-400">Down / Failing</div>
          <div
            className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
              downCount > 0 ? 'text-rose-400' : 'text-zinc-300'
            }`}
          >
            {downCount}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-3.5">
          <div className="text-[11px] text-zinc-400">Avg Response Latency</div>
          <div className="mt-1 font-mono text-2xl font-bold text-cyan-300 tabular-nums">
            {fmt(avgLatency, 0)} ms
          </div>
        </div>
      </div>

      {/* Monitor Cards */}
      {loading && monitors.length === 0 ? (
        <div className="py-12 text-center text-xs text-zinc-500">Loading synthetic monitors...</div>
      ) : (
        <div className="space-y-3.5">
          {monitors.map((mon) => {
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
                className="rounded-xl border border-white/[0.08] bg-pg-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Badge status={mon.status} pulse={mon.status === 'down'} />
                      <h3 className="text-sm font-semibold text-white">{mon.name}</h3>
                      <span className="rounded border border-white/10 bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        {mon.method} · {mon.intervalSec}s
                      </span>
                      {mon.lastStatusCode !== undefined && (
                        <span className="rounded border border-white/10 bg-pg-bg px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                          HTTP {mon.lastStatusCode}
                        </span>
                      )}
                      {mon.sslDaysRemaining !== null && mon.sslDaysRemaining !== undefined && (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          <ShieldCheck className="h-3 w-3" />
                          TLS {mon.sslDaysRemaining}d
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-zinc-400">{mon.url}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right font-mono text-xs tabular-nums">
                      <div className="font-semibold text-cyan-300">{fmt(mon.avgLatencyMs, 0)} ms</div>
                      <div className="text-[10px] text-zinc-500">
                        24h: {fmt(mon.uptime24h, 2)}%
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={checkingId === mon.id}
                      onClick={() => handleCheckNow(mon.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      <span>{checkingId === mon.id ? 'Probing...' : 'Check Now'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(mon.id)}
                      aria-label={`Delete ${mon.name}`}
                      className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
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
                  <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-500">
                    <span>{bars.length} recent probes</span>
                    <span>Last checked: {fmtTime(mon.lastCheckedAt)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Real URL Monitor Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-white/15 bg-pg-surface p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h2 className="text-sm font-bold text-white">Add Real HTTP URL Monitor</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block text-zinc-400">Monitor Name</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Production Public API"
                  className="w-full rounded-lg border border-white/10 bg-pg-bg px-3 py-2 text-zinc-100 outline-none focus:border-emerald-500/50"
                />
              </div>

              <div>
                <label className="mb-1 block text-zinc-400">Target URL (Immediate Real HTTP Probe)</label>
                <input
                  type="url"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://example.com/health"
                  className="w-full rounded-lg border border-white/10 bg-pg-bg px-3 py-2 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-zinc-400">HTTP Method</label>
                  <select
                    value={newMethod}
                    onChange={(e) => setNewMethod(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-pg-bg px-2.5 py-2 font-mono text-zinc-100 outline-none"
                  >
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                    <option value="POST">POST</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-zinc-400">Probe Interval (seconds)</label>
                  <input
                    type="number"
                    min={5}
                    max={3600}
                    value={newInterval}
                    onChange={(e) => setNewInterval(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/10 bg-pg-bg px-3 py-2 font-mono text-zinc-100 outline-none focus:border-emerald-500/50"
                  />
                </div>
              </div>

              {formError && (
                <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-emerald-500 px-4 py-1.5 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {submitting ? 'Probing URL...' : 'Create & Run Probe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
