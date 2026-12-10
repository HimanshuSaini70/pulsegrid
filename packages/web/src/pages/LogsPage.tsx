import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, FileText, Pause, Play, RefreshCw, Search } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { usePulseGrid } from '../context/PulseGridContext';
import type { LogEntry } from '../types';
import { fmtTime } from '../utils/format';

const SEVERITIES = ['', 'INFO', 'WARN', 'ERROR', 'DEBUG'];

export const LogsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { latestLogs, overview } = usePulseGrid();

  const [q, setQ] = useState('');
  const [severity, setSeverity] = useState('');
  const [service, setService] = useState('');
  const [traceIdFilter, setTraceIdFilter] = useState(searchParams.get('traceId') || '');
  const [paused, setPaused] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [totalLogs, setTotalLogs] = useState<number>(0);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const paramTrace = searchParams.get('traceId') || '';
    if (paramTrace !== traceIdFilter) {
      setTraceIdFilter(paramTrace);
    }
  }, [searchParams, traceIdFilter]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLogs({
        q: q || undefined,
        severity: severity || undefined,
        service: service || undefined,
        traceId: traceIdFilter || undefined,
        limit: 100,
      });
      setLogs(res.logs ?? []);
      setTotalLogs(res.total ?? (res.logs?.length ?? 0));
    } finally {
      setLoading(false);
    }
  }, [q, severity, service, traceIdFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const serviceOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of overview?.services ?? []) set.add(s.name);
    for (const l of logs) if (l.service) set.add(l.service);
    for (const l of latestLogs) if (l.service) set.add(l.service);
    return Array.from(set).sort();
  }, [overview?.services, logs, latestLogs]);

  // Merge SSE live logs when tailing is active
  const displayedLogs = useMemo(() => {
    if (paused) return logs;
    const map = new Map<string, LogEntry>();
    for (const l of latestLogs) {
      const matchesQ = !q || l.message.toLowerCase().includes(q.toLowerCase());
      const matchesSev = !severity || l.severity.toUpperCase() === severity.toUpperCase();
      const matchesSvc = !service || l.service === service;
      const matchesTrace = !traceIdFilter || l.traceId === traceIdFilter;
      if (matchesQ && matchesSev && matchesSvc && matchesTrace) {
        map.set(l.id, l);
      }
    }
    for (const l of logs) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 150);
  }, [logs, latestLogs, paused, q, severity, service, traceIdFilter]);

  // Build severity histogram buckets
  const histogramData = useMemo(() => {
    const buckets = new Map<
      string,
      { time: string; INFO: number; WARN: number; ERROR: number; DEBUG: number }
    >();
    for (const l of [...displayedLogs].reverse()) {
      const time = fmtTime(l.timestamp);
      if (!buckets.has(time)) {
        buckets.set(time, { time, INFO: 0, WARN: 0, ERROR: 0, DEBUG: 0 });
      }
      const b = buckets.get(time)!;
      const sev = (l.severity || 'INFO').toUpperCase();
      if (sev === 'ERROR') b.ERROR += 1;
      else if (sev === 'WARN') b.WARN += 1;
      else if (sev === 'DEBUG') b.DEBUG += 1;
      else b.INFO += 1;
    }
    return Array.from(buckets.values()).slice(-24);
  }, [displayedLogs]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <FileText className="h-5 w-5 text-emerald-400" />
            <span>Structured Logs Explorer</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Live-tail correlated logs with instant <code className="text-cyan-300">traceId</code>{' '}
            jump to distributed span waterfalls
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              paused
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            <span>{paused ? 'Resume Live Tail' : 'Live Tail Active'}</span>
          </button>
          <button
            type="button"
            onClick={loadLogs}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-white/[0.08] bg-[#0f1117] p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search log message..."
            className="w-full rounded-lg border border-white/10 bg-[#09090b] py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-emerald-500/50"
          />
        </div>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-200 outline-none focus:border-emerald-500/50"
        >
          <option value="">All Severities</option>
          {SEVERITIES.filter(Boolean).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={service}
          onChange={(e) => setService(e.target.value)}
          className="rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-200 outline-none focus:border-emerald-500/50"
        >
          <option value="">All Services</option>
          {serviceOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={traceIdFilter}
            onChange={(e) => {
              const v = e.target.value;
              setTraceIdFilter(v);
              if (v) setSearchParams({ traceId: v });
              else setSearchParams({});
            }}
            placeholder="Filter by traceId..."
            className="w-full rounded-lg border border-white/10 bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-cyan-300 placeholder-zinc-500 outline-none focus:border-cyan-500/50"
          />
          {traceIdFilter && (
            <button
              type="button"
              onClick={() => {
                setTraceIdFilter('');
                setSearchParams({});
              }}
              className="rounded border border-white/10 px-2 py-1.5 text-[11px] text-zinc-400 hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Log Severity Histogram */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Log Volume by Severity</h2>
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            {displayedLogs.length} shown ({totalLogs} matched)
          </span>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={histogramData}>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
              <XAxis dataKey="time" stroke="#71717a" fontSize={10} />
              <YAxis stroke="#71717a" fontSize={10} allowDecimals={false} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#09090b',
                  borderColor: 'rgba(255,255,255,0.12)',
                  fontSize: '12px',
                  borderRadius: '8px',
                }}
              />
              <Bar dataKey="INFO" stackId="a" fill="#10b981" isAnimationActive={false} />
              <Bar dataKey="DEBUG" stackId="a" fill="#6366f1" isAnimationActive={false} />
              <Bar dataKey="WARN" stackId="a" fill="#f59e0b" isAnimationActive={false} />
              <Bar dataKey="ERROR" stackId="a" fill="#f43f5e" isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Log Stream Rows */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117] divide-y divide-white/[0.06]">
        {loading && displayedLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">Loading structured logs...</div>
        ) : displayedLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No logs match the current query.
          </div>
        ) : (
          displayedLogs.map((log) => {
            const expanded = !!expandedIds[log.id];
            return (
              <div key={log.id} className="transition hover:bg-white/[0.02]">
                <div
                  onClick={() => toggleExpand(log.id)}
                  className="flex cursor-pointer flex-wrap items-center gap-2.5 px-4 py-2.5 text-xs"
                >
                  <span className="text-zinc-500">
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                    {fmtTime(log.timestamp)}
                  </span>
                  <Badge status={log.severity} />
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                    {log.service}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-zinc-200">
                    {log.message}
                  </span>
                  {log.traceId && (
                    <Link
                      to={`/console/traces?traceId=${encodeURIComponent(log.traceId)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300 hover:bg-cyan-500/20"
                    >
                      trace:{log.traceId.slice(0, 12)}
                    </Link>
                  )}
                </div>

                {expanded && (
                  <div className="border-t border-white/[0.05] bg-[#09090b] px-10 py-3">
                    <pre className="overflow-x-auto font-mono text-[11px] text-zinc-300">
                      {JSON.stringify(
                        {
                          id: log.id,
                          timestamp: log.timestamp,
                          severity: log.severity,
                          service: log.service,
                          host: log.host,
                          source: log.source,
                          traceId: log.traceId,
                          spanId: log.spanId,
                          message: log.message,
                          attributes: log.attributes ?? {},
                        },
                        null,
                        2
                      )}
                    </pre>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
