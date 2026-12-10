import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, CheckCircle2, RefreshCw, Sparkles, Terminal } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import { usePulseGrid } from '../context/PulseGridContext';
import type { AlertIncident, AlertRule, RcaReport } from '../types';
import { fmt, fmtTime } from '../utils/format';

export const AlertsPage: React.FC = () => {
  const { overview, refreshOverview } = usePulseGrid();
  const [incidents, setIncidents] = useState<AlertIncident[]>([]);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [rca, setRca] = useState<RcaReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [alertsRes, rcaRes] = await Promise.all([api.getAlerts(), api.getRca()]);
      setIncidents(alertsRes.incidents ?? []);
      setRules(alertsRes.rules ?? []);
      setRca(rcaRes);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, overview?.activeChaos]);

  const handleAck = async (id: string) => {
    setBusyId(id);
    try {
      await api.ackAlert(id);
      await Promise.all([loadData(), refreshOverview()]);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (id: string) => {
    setBusyId(id);
    try {
      await api.resolveAlert(id);
      await Promise.all([loadData(), refreshOverview()]);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRule = async (id: string) => {
    setBusyId(id);
    try {
      await api.toggleAlertRule(id);
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const activeRca = rca ?? overview?.rcaSummary ?? null;
  const remediations = activeRca?.remediations ?? [];
  const remediationCode =
    remediations.length > 0
      ? remediations
          .map((r) => `# [${r.priority.toUpperCase()}] ${r.title}\n${r.command}`)
          .join('\n\n')
      : '# No active fault detected. All subsystems operating normally.';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <span>Alerts, Rules &amp; Causal Root Cause Analysis</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Incident lifecycle (Firing → Acknowledged → Resolved), alert rule evaluation, and
            automated causal RCA
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Live Causal Root Cause Analysis (RCA) Card */}
      <div className="rounded-xl border border-emerald-500/25 bg-[#0f1117] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Causal Root Cause Analysis (RCA Engine)
              </h2>
              <p className="text-[11px] text-zinc-400">
                Correlates topology upstream/downstream anomalies, error bursts, and resource
                saturation
              </p>
            </div>
          </div>

          {activeRca && (
            <div className="flex items-center gap-2">
              <Badge
                status={activeRca.status === 'incident_detected' ? 'critical' : 'healthy'}
                label={activeRca.status === 'incident_detected' ? 'INCIDENT DETECTED' : 'HEALTHY'}
              />
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 font-mono text-xs font-bold text-emerald-300 tabular-nums">
                {fmt(activeRca.confidencePercent, 0)}% Confidence
              </span>
            </div>
          )}
        </div>

        {activeRca ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-lg border border-white/[0.08] bg-[#09090b] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    Root Cause Diagnosis
                  </div>
                  {activeRca.rootCauseService && (
                    <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                      service: {activeRca.rootCauseService}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-sm font-semibold text-white">
                  {activeRca.rootCauseTitle}
                </div>
                {activeRca.summary && (
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {activeRca.summary}
                  </p>
                )}
              </div>

              {activeRca.causalChain && activeRca.causalChain.length > 0 && (
                <div className="rounded-lg border border-white/[0.08] bg-[#09090b] p-3.5">
                  <div className="mb-2.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    Causal Chain ({activeRca.causalChain.length} signals)
                  </div>
                  <div className="space-y-2">
                    {activeRca.causalChain.map((step) => (
                      <div
                        key={step.step}
                        className="flex items-start gap-2.5 rounded-md border border-white/[0.06] bg-[#0f1117] px-3 py-2 text-xs"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-cyan-500/35 bg-cyan-500/10 font-mono text-[10px] font-bold text-cyan-300">
                          {step.step}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-semibold text-white">{step.component}</span>
                            <Badge status="info" label={step.signal} />
                          </div>
                          <p className="mt-1 text-zinc-300">{step.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeRca.evidenceTraceIds && activeRca.evidenceTraceIds.length > 0 && (
                <div className="rounded-lg border border-white/[0.08] bg-[#09090b] p-3.5">
                  <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    Evidence Trace IDs
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {activeRca.evidenceTraceIds.map((traceId) => (
                      <Link
                        key={traceId}
                        to={`/console/traces?traceId=${encodeURIComponent(traceId)}`}
                        className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-300 transition hover:bg-cyan-500/20"
                      >
                        {traceId.slice(0, 16)}…
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                <span>Recommended Remediation Playbook</span>
              </div>
              <CodeBlock
                title="SRE Remediation Commands"
                language="bash"
                code={remediationCode}
              />
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-zinc-400">
            No active incident diagnosis. Inject a chaos fault from the header bar to observe Causal
            RCA.
          </div>
        )}
      </div>

      {/* Incidents Table */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117]">
        <div className="border-b border-white/[0.08] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Alert Incidents</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#09090b] text-zinc-400">
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Severity</th>
                <th className="px-4 py-2.5 font-semibold">Incident</th>
                <th className="px-4 py-2.5 font-semibold">Service</th>
                <th className="px-4 py-2.5 font-semibold">Value / Threshold</th>
                <th className="px-4 py-2.5 font-semibold">Fired At</th>
                <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {loading && incidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                    Loading incidents...
                  </td>
                </tr>
              ) : incidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                    No incidents recorded.
                  </td>
                </tr>
              ) : (
                incidents.map((al) => (
                  <tr key={al.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3">
                      <Badge status={al.status} pulse={al.status === 'firing'} />
                    </td>
                    <td className="px-4 py-3">
                      <Badge status={al.severity} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{al.name}</div>
                      <div className="text-[11px] text-zinc-400">{al.message}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-cyan-300">{al.service}</td>
                    <td className="px-4 py-3 font-mono text-zinc-300 tabular-nums">
                      {fmt(al.value, 2)} / {fmt(al.threshold, 2)}
                    </td>
                    <td className="px-4 py-3 font-mono text-zinc-400">
                      {fmtTime(al.firedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {al.status === 'firing' && (
                          <button
                            type="button"
                            disabled={busyId === al.id}
                            onClick={() => handleAck(al.id)}
                            className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-300 hover:bg-amber-500/20"
                          >
                            <Check className="h-3 w-3" />
                            <span>Ack</span>
                          </button>
                        )}
                        {al.status !== 'resolved' && (
                          <button
                            type="button"
                            disabled={busyId === al.id}
                            onClick={() => handleResolve(al.id)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Resolve</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Alert Rules Toggle Table */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0f1117]">
        <div className="border-b border-white/[0.08] px-4 py-3">
          <h2 className="text-sm font-semibold text-white">Alert Evaluation Rules</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#09090b] text-zinc-400">
                <th className="px-4 py-2.5 font-semibold">Rule Name</th>
                <th className="px-4 py-2.5 font-semibold">Target Service</th>
                <th className="px-4 py-2.5 font-semibold">Condition</th>
                <th className="px-4 py-2.5 font-semibold">Severity</th>
                <th className="px-4 py-2.5 font-semibold text-right">Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {rules.map((rule) => (
                <tr key={rule.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{rule.name}</div>
                    {rule.description && (
                      <div className="mt-0.5 text-[11px] text-zinc-500">{rule.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-cyan-300">{rule.service}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-300">
                    {rule.metric} {rule.condition} {rule.threshold} ({rule.windowSec}s)
                  </td>
                  <td className="px-4 py-3">
                    <Badge status={rule.severity} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => handleToggleRule(rule.id)}
                      aria-label={`Toggle rule ${rule.name}`}
                      className={`relative inline-flex h-5 w-9 cursor-pointer items-center rounded-full border transition ${
                        rule.enabled
                          ? 'border-emerald-400/50 bg-emerald-500/30'
                          : 'border-white/15 bg-zinc-800'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                          rule.enabled
                            ? 'translate-x-4 bg-emerald-400'
                            : 'translate-x-0.5 bg-zinc-400'
                        }`}
                      />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
