import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  Boxes,
  FileText,
  GitBranch,
  RefreshCw,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { InfraResource, LogEntry, ServiceStats, TraceSummary } from '../types';
import { fmt, fmtTime } from '../utils/format';
import { Badge } from './Badge';

interface ServiceDrawerProps {
  serviceName: string;
  serviceStats?: ServiceStats | null;
  onClose: () => void;
}

export const ServiceDrawer: React.FC<ServiceDrawerProps> = ({
  serviceName,
  serviceStats,
  onClose,
}) => {
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [pods, setPods] = useState<InfraResource[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      const [trRes, lgRes, infraRes] = await Promise.allSettled([
        api.getTraces({ service: serviceName, limit: 8 }),
        api.getLogs({ service: serviceName, limit: 12 }),
        api.getInfra('k8s', { subtype: 'pod' }),
      ]);

      if (!active) return;
      if (trRes.status === 'fulfilled') setTraces(trRes.value);
      if (lgRes.status === 'fulfilled') setLogs(lgRes.value.logs ?? []);
      if (infraRes.status === 'fulfilled') {
        const allPods = infraRes.value.resources ?? [];
        const needle = serviceName.toLowerCase();
        const matched = allPods.filter((p) => {
          const labels = p.labels ?? {};
          return (
            p.name.toLowerCase().includes(needle) ||
            (labels.app || '').toLowerCase() === needle ||
            (labels['app.kubernetes.io/name'] || '').toLowerCase() === needle ||
            (labels.service || '').toLowerCase() === needle ||
            (labels.deployment || '').toLowerCase().includes(needle)
          );
        });
        setPods(matched);
      }
      setLoading(false);
    };

    load();
    return () => {
      active = false;
    };
  }, [serviceName]);

  const status = useMemo(() => {
    if (serviceStats?.status) return serviceStats.status;
    if ((serviceStats?.errorRate ?? 0) >= 5) return 'critical';
    if ((serviceStats?.errorRate ?? 0) >= 1.5) return 'degraded';
    return 'healthy';
  }, [serviceStats]);

  return (
    <div
      data-testid="service-drawer"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-pg-border-strong bg-pg-bg shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-pg-border bg-pg-surface px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-cyan-400" />
            <h2 className="truncate font-mono text-base font-bold text-pg-text">{serviceName}</h2>
            <Badge status={status} pulse={status !== 'healthy'} />
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-pg-muted">
            Service RED Telemetry, Traces, Logs &amp; Backing Pods
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close service drawer"
          className="rounded-lg border border-pg-border-strong p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
        {/* RED Stats */}
        <div className="grid grid-cols-3 gap-3 font-mono tabular-nums">
          <div className="rounded-lg border border-pg-border bg-pg-surface p-3">
            <div className="text-[10px] text-pg-subtle">Throughput</div>
            <div className="mt-1 text-base font-bold text-pg-text">
              {serviceStats ? fmt(serviceStats.rps, 2) : '—'}
            </div>
            <div className="text-[10px] text-pg-subtle">req / sec</div>
          </div>
          <div className="rounded-lg border border-pg-border bg-pg-surface p-3">
            <div className="text-[10px] text-pg-subtle">Error Rate</div>
            <div
              className={`mt-1 text-base font-bold ${
                (serviceStats?.errorRate ?? 0) >= 1.5 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {serviceStats ? `${fmt(serviceStats.errorRate, 2)}%` : '—'}
            </div>
            <div className="text-[10px] text-pg-subtle">5xx ratio</div>
          </div>
          <div className="rounded-lg border border-pg-border bg-pg-surface p-3">
            <div className="text-[10px] text-pg-subtle">P95 Latency</div>
            <div className="mt-1 text-base font-bold text-cyan-300">
              {serviceStats ? `${fmt(serviceStats.p95Ms, 0)}ms` : '—'}
            </div>
            <div className="text-[10px] text-pg-subtle">
              {serviceStats?.spansCount ?? 0} spans
            </div>
          </div>
        </div>

        {loading && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-pg-muted">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span>Loading correlated traces, logs, and Kubernetes pods...</span>
          </div>
        )}

        {/* Matching Pods */}
        <div className="rounded-lg border border-pg-border bg-pg-surface p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-pg-text">
              <Boxes className="h-4 w-4 text-cyan-400" />
              <span>Kubernetes Pods ({pods.length})</span>
            </span>
            <Link
              to="/console/infra?tab=k8s"
              className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
            >
              <span>All Pods</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          {pods.length === 0 ? (
            <div className="text-[11px] text-pg-subtle">
              No Kubernetes pods matched service name <code className="font-mono">{serviceName}</code>.
            </div>
          ) : (
            <div className="space-y-1.5">
              {pods.map((pod) => {
                const ns = pod.labels?.namespace || 'default';
                return (
                  <Link
                    key={pod.id}
                    to={`/console/infra?tab=k8s&pod=${encodeURIComponent(`${ns}/${pod.name}`)}`}
                    className="flex items-center justify-between gap-2 rounded border border-pg-border bg-pg-bg px-3 py-2 transition hover:border-cyan-500/40"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono font-semibold text-pg-text">
                        {pod.name}
                      </div>
                      <div className="font-mono text-[10px] text-pg-subtle">
                        ns:{ns} · CPU {fmt(pod.cpuPercent, 0)}% · Mem {fmt(pod.memoryPercent, 0)}%
                      </div>
                    </div>
                    <Badge status={pod.status} />
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Traces */}
        <div className="rounded-lg border border-pg-border bg-pg-surface p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-pg-text">
              <GitBranch className="h-4 w-4 text-emerald-400" />
              <span>Recent Traces ({traces.length})</span>
            </span>
            <Link
              to={`/console/traces?service=${encodeURIComponent(serviceName)}`}
              className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
            >
              <span>Explore Traces</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          {traces.length === 0 ? (
            <div className="text-[11px] text-pg-subtle">No recent traces recorded.</div>
          ) : (
            <div className="space-y-1.5">
              {traces.map((tr) => (
                <Link
                  key={tr.traceId}
                  to={`/console/traces?traceId=${encodeURIComponent(tr.traceId)}`}
                  className="flex items-center justify-between gap-2 rounded border border-pg-border bg-pg-bg px-3 py-2 transition hover:border-cyan-500/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge
                        status={tr.hasError ? 'error' : 'healthy'}
                        label={tr.hasError ? 'ERR' : 'OK'}
                      />
                      <span className="truncate font-mono font-medium text-pg-text">
                        {tr.rootOperation}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">
                      {tr.traceId} · {tr.spanCount} spans
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
                    {fmt(tr.durationMs, 1)} ms
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Recent Logs */}
        <div className="rounded-lg border border-pg-border bg-pg-surface p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-pg-text">
              <FileText className="h-4 w-4 text-amber-400" />
              <span>Recent Logs ({logs.length})</span>
            </span>
            <Link
              to={`/console/logs?service=${encodeURIComponent(serviceName)}`}
              className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
            >
              <span>Open Logs</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          {logs.length === 0 ? (
            <div className="text-[11px] text-pg-subtle">No recent logs recorded.</div>
          ) : (
            <div className="space-y-1.5 font-mono text-[11px]">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="rounded border border-pg-border bg-pg-bg px-2.5 py-1.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge status={log.severity} />
                    <span className="text-[10px] text-pg-subtle">{fmtTime(log.timestamp)}</span>
                  </div>
                  <div className="text-pg-text break-words">{log.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
