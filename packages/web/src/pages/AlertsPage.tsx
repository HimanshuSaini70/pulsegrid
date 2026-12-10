import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  GitMerge,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import { ChannelEditorModal } from '../components/alerts/ChannelEditorModal';
import { IncidentDetailDrawer } from '../components/alerts/IncidentDetailDrawer';
import { RoutingPolicyModal } from '../components/alerts/RoutingPolicyModal';
import { RuleEditorModal } from '../components/alerts/RuleEditorModal';
import { SilenceModal } from '../components/alerts/SilenceModal';
import {
  formatDateTime,
  formatDurationSec,
  formatSilenceCountdown,
  getChannelTargetPreview,
  getMetricMeta,
  getProviderBadgeClasses,
  getProviderLabel,
} from '../components/alerts/alertUtils';
import { usePulseGrid } from '../context/PulseGridContext';
import type {
  AlertIncident,
  AlertRule,
  AlertStatsResponse,
  NotificationChannel,
  NotificationChannelTypeMeta,
  NotificationDelivery,
  NotificationPolicy,
  NotificationStatsResponse,
  RcaReport,
  SilenceRule,
} from '../types';
import { fmt, fmtTime } from '../utils/format';

type AlertsTab = 'incidents' | 'rules' | 'channels' | 'routing' | 'silences' | 'deliveries';

const VALID_TABS: readonly AlertsTab[] = [
  'incidents',
  'rules',
  'channels',
  'routing',
  'silences',
  'deliveries',
];

function parseTab(raw: string | null): AlertsTab {
  if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
    return raw as AlertsTab;
  }
  return 'incidents';
}

export const AlertsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { overview, refreshOverview } = usePulseGrid();

  const activeTab = parseTab(searchParams.get('tab'));
  const selectedIncidentId = searchParams.get('incident');

  const [incidents, setIncidents] = useState<AlertIncident[]>([]);
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [silencedCount, setSilencedCount] = useState<number>(0);
  const [alertStats, setAlertStats] = useState<AlertStatsResponse | null>(null);
  const [notifStats, setNotifStats] = useState<NotificationStatsResponse | null>(null);
  const [rca, setRca] = useState<RcaReport | null>(null);

  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [channelTypes, setChannelTypes] = useState<NotificationChannelTypeMeta[]>([]);
  const [policies, setPolicies] = useState<NotificationPolicy[]>([]);
  const [silences, setSilences] = useState<SilenceRule[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; message: string; at: string }>
  >({});

  // Incident filters
  const [incStatusFilter, setIncStatusFilter] = useState<string>('all');
  const [incSeverityFilter, setIncSeverityFilter] = useState<string>('all');
  const [incServiceFilter, setIncServiceFilter] = useState<string>('all');
  const [incSearch, setIncSearch] = useState<string>('');
  const [showRcaPanel, setShowRcaPanel] = useState<boolean>(false);

  // Rule filters
  const [ruleSearch, setRuleSearch] = useState<string>('');

  // Delivery filters
  const [delStatusFilter, setDelStatusFilter] = useState<string>('all');
  const [delChannelFilter, setDelChannelFilter] = useState<string>('all');

  // Modals
  const [ruleModal, setRuleModal] = useState<{
    mode: 'create' | 'edit' | 'duplicate';
    rule?: AlertRule | null;
  } | null>(null);
  const [channelModal, setChannelModal] = useState<{
    channel?: NotificationChannel | null;
  } | null>(null);
  const [policyModal, setPolicyModal] = useState<{
    policy?: NotificationPolicy | null;
  } | null>(null);
  const [silenceModal, setSilenceModal] = useState<{
    silence?: SilenceRule | null;
  } | null>(null);

  const setTab = (tab: AlertsTab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next);
  };

  const openIncident = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('incident', id);
    setSearchParams(next);
  };

  const closeIncident = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('incident');
    setSearchParams(next);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        alertsRes,
        rcaRes,
        aStatsRes,
        nStatsRes,
        chRes,
        chTypesRes,
        polRes,
        silRes,
        delRes,
      ] = await Promise.allSettled([
        api.getAlerts(),
        api.getRca(),
        api.getAlertStats('24h'),
        api.getNotificationStats(),
        api.getNotificationChannels(),
        api.getNotificationChannelTypes(),
        api.getNotificationPolicies(),
        api.getSilences(),
        api.getNotificationDeliveries({ limit: 150 }),
      ]);

      if (alertsRes.status === 'fulfilled') {
        setIncidents(alertsRes.value.incidents ?? []);
        setRules(alertsRes.value.rules ?? []);
        setSilencedCount(alertsRes.value.silencedCount ?? 0);
      } else {
        throw alertsRes.reason;
      }
      if (rcaRes.status === 'fulfilled') setRca(rcaRes.value);
      if (aStatsRes.status === 'fulfilled') setAlertStats(aStatsRes.value);
      if (nStatsRes.status === 'fulfilled') setNotifStats(nStatsRes.value);
      if (chRes.status === 'fulfilled') setChannels(chRes.value);
      if (chTypesRes.status === 'fulfilled') setChannelTypes(chTypesRes.value);
      if (polRes.status === 'fulfilled') setPolicies(polRes.value);
      if (silRes.status === 'fulfilled') setSilences(silRes.value);
      if (delRes.status === 'fulfilled') setDeliveries(delRes.value);

      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerting state');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, overview?.activeChaos]);

  const showToast = (ok: boolean, text: string) => {
    setToast({ ok, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const knownServices = useMemo(() => {
    const set = new Set<string>();
    for (const s of overview?.services ?? []) set.add(s.name);
    for (const inc of incidents) if (inc.service) set.add(inc.service);
    for (const r of rules) if (r.service && r.service !== '*') set.add(r.service);
    return Array.from(set).sort();
  }, [overview?.services, incidents, rules]);

  const filteredIncidents = useMemo(() => {
    const q = incSearch.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (incStatusFilter === 'active') {
        if (inc.status === 'resolved') return false;
      } else if (incStatusFilter !== 'all' && inc.status !== incStatusFilter) {
        return false;
      }
      if (incSeverityFilter !== 'all' && inc.severity !== incSeverityFilter) return false;
      if (incServiceFilter !== 'all' && inc.service !== incServiceFilter) return false;
      if (q) {
        const hay = `${inc.name} ${inc.message} ${inc.service} ${inc.assignedTo || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [incidents, incStatusFilter, incSeverityFilter, incServiceFilter, incSearch]);

  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter((r) =>
      `${r.name} ${r.service} ${r.metric} ${r.description} ${r.pattern || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [rules, ruleSearch]);

  const filteredDeliveries = useMemo(() => {
    return deliveries.filter((d) => {
      if (delStatusFilter !== 'all' && d.status !== delStatusFilter) return false;
      if (delChannelFilter !== 'all' && d.channelId !== delChannelFilter) return false;
      return true;
    });
  }, [deliveries, delStatusFilter, delChannelFilter]);

  const counts = useMemo(() => {
    const firing =
      alertStats?.firing ?? incidents.filter((i) => i.status === 'firing').length;
    const pending =
      alertStats?.pending ?? incidents.filter((i) => i.status === 'pending').length;
    const acknowledged =
      alertStats?.acknowledged ?? incidents.filter((i) => i.status === 'acknowledged').length;
    const resolved =
      alertStats?.resolved ?? incidents.filter((i) => i.status === 'resolved').length;
    const activeSilences =
      notifStats?.activeSilences ??
      silences.filter((s) => !formatSilenceCountdown(s.endsAt).expired).length;
    return { firing, pending, acknowledged, resolved, activeSilences };
  }, [alertStats, incidents, notifStats, silences]);

  // Actions
  const handleAck = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await api.ackAlert(id, { by: 'console' });
      await Promise.all([loadAll(), refreshOverview()]);
      showToast(true, 'Incident acknowledged.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await api.resolveAlert(id, { by: 'console' });
      await Promise.all([loadAll(), refreshOverview()]);
      showToast(true, 'Incident resolved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickSilence = async (
    inc: AlertIncident,
    minutes: number,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setBusyId(inc.id);
    try {
      await api.createSilence({
        name: `Silence ${minutes / 60}h: ${inc.service}`,
        reason: `Quick silence from incident ${inc.name}`,
        match: { service: inc.service, ruleId: inc.ruleId },
        durationMinutes: minutes,
      });
      await loadAll();
      showToast(true, `Silenced ${inc.service} for ${minutes / 60}h.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create silence');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRule = async (rule: AlertRule) => {
    setBusyId(rule.id);
    try {
      await api.toggleAlertRule(rule.id, !rule.enabled);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle alert rule');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRule = async (rule: AlertRule) => {
    setBusyId(rule.id);
    try {
      await api.deleteAlertRule(rule.id);
      await loadAll();
      showToast(true, `Deleted rule "${rule.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete rule');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleChannel = async (ch: NotificationChannel) => {
    setBusyId(ch.id);
    try {
      await api.updateNotificationChannel(ch.id, { enabled: !ch.enabled });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update channel');
    } finally {
      setBusyId(null);
    }
  };

  const handleTestChannel = async (ch: NotificationChannel) => {
    setBusyId(`test-${ch.id}`);
    try {
      const res = await api.testNotificationChannel(ch.id);
      const ok = Boolean(res.ok);
      const detail = ok
        ? `Sent${res.delivery?.httpStatus ? ` (HTTP ${res.delivery.httpStatus})` : ''}`
        : res.delivery?.error || 'Test delivery failed';
      setTestResults((prev) => ({
        ...prev,
        [ch.id]: { ok, message: detail, at: new Date().toISOString() },
      }));
      showToast(ok, `${ch.name}: ${detail}`);
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test request failed';
      setTestResults((prev) => ({
        ...prev,
        [ch.id]: { ok: false, message: msg, at: new Date().toISOString() },
      }));
      showToast(false, `${ch.name}: ${msg}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteChannel = async (ch: NotificationChannel) => {
    setBusyId(ch.id);
    try {
      await api.deleteNotificationChannel(ch.id);
      await loadAll();
      showToast(true, `Deleted channel "${ch.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete channel');
    } finally {
      setBusyId(null);
    }
  };

  const handleTogglePolicy = async (pol: NotificationPolicy) => {
    setBusyId(pol.id);
    try {
      await api.updateNotificationPolicy(pol.id, { enabled: !pol.enabled });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle routing policy');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePolicy = async (pol: NotificationPolicy) => {
    setBusyId(pol.id);
    try {
      await api.deleteNotificationPolicy(pol.id);
      await loadAll();
      showToast(true, `Deleted policy "${pol.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete policy');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSilence = async (sil: SilenceRule) => {
    setBusyId(sil.id);
    try {
      await api.deleteSilence(sil.id);
      await loadAll();
      showToast(true, `Expired/deleted silence "${sil.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete silence');
    } finally {
      setBusyId(null);
    }
  };

  const handleExtendSilence = async (sil: SilenceRule, minutes = 60) => {
    setBusyId(sil.id);
    try {
      const baseTime = Math.max(Date.now(), new Date(sil.endsAt).getTime() || Date.now());
      const nextEndsAt = new Date(baseTime + minutes * 60_000).toISOString();
      await api.updateSilence(sil.id, { endsAt: nextEndsAt });
      await loadAll();
      showToast(true, `Extended silence "${sil.name}" by +1h.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to extend silence');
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

  const selectedIncident = useMemo(
    () => incidents.find((i) => i.id === selectedIncidentId) ?? null,
    [incidents, selectedIncidentId]
  );

  const channelMap = useMemo(() => {
    const m = new Map<string, NotificationChannel>();
    for (const c of channels) m.set(c.id, c);
    return m;
  }, [channels]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <span>Alerting, Hysteresis &amp; Multi-Channel Notifications</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Incident lifecycle (Pending → Firing → Acknowledged → Resolved), custom metric/log
            rules, 9 notification providers, routing policies &amp; maintenance silences
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRuleModal({ mode: 'create', rule: null })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Alert Rule</span>
          </button>

          <button
            type="button"
            onClick={() => setChannelModal({ channel: null })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Channel</span>
          </button>

          <button
            type="button"
            onClick={() => setSilenceModal({ silence: null })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20 cursor-pointer"
          >
            <BellOff className="h-3.5 w-3.5" />
            <span>Create Silence</span>
          </button>

          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Banners */}
      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}
      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            toast.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            Active Firing
          </div>
          <div className="mt-1 text-2xl font-bold text-rose-400 tabular-nums">
            {counts.firing}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            Pending (Wait)
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-400 tabular-nums">
            {counts.pending}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            Acknowledged
          </div>
          <div className="mt-1 text-2xl font-bold text-cyan-400 tabular-nums">
            {counts.acknowledged}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            Silenced
          </div>
          <div className="mt-1 text-2xl font-bold text-violet-400 tabular-nums">
            {Math.max(silencedCount, counts.activeSilences)}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            MTTA (24h)
          </div>
          <div className="mt-1 text-2xl font-bold text-pg-text tabular-nums">
            {formatDurationSec(alertStats?.mttaSec)}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            MTTR (24h)
          </div>
          <div className="mt-1 text-2xl font-bold text-pg-text tabular-nums">
            {formatDurationSec(alertStats?.mttrSec)}
          </div>
        </div>
        <div className="rounded-xl border border-pg-border bg-pg-surface p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
            Sent / Failed
          </div>
          <div className="mt-1 flex items-baseline gap-1.5 text-xl font-bold tabular-nums">
            <span className="text-emerald-400">{notifStats?.sent ?? 0}</span>
            <span className="text-pg-subtle text-sm">/</span>
            <span className={(notifStats?.failed ?? 0) > 0 ? 'text-rose-400' : 'text-pg-muted'}>
              {notifStats?.failed ?? 0}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-pg-border pb-2.5">
        {(
          [
            { id: 'incidents', label: 'Incidents', count: incidents.length, icon: AlertTriangle },
            { id: 'rules', label: 'Alert Rules', count: rules.length, icon: ShieldAlert },
            { id: 'channels', label: 'Notification Channels', count: channels.length, icon: Bell },
            { id: 'routing', label: 'Routing Policies', count: policies.length, icon: GitMerge },
            { id: 'silences', label: 'Silences', count: silences.length, icon: BellOff },
            { id: 'deliveries', label: 'Delivery Log', count: deliveries.length, icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                active
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-pg-border bg-pg-surface text-pg-muted hover:text-pg-text'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              <span className="rounded-full bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: INCIDENTS */}
      {activeTab === 'incidents' && (
        <div className="space-y-4">
          {/* Causal RCA Compact Banner / Expandable Panel */}
          <div className="rounded-xl border border-emerald-500/25 bg-pg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                  <Sparkles className="h-3.5 w-3.5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-pg-text">
                    <span>Causal Root Cause Analysis</span>
                    {activeRca && (
                      <>
                        <Badge
                          status={activeRca.status === 'incident_detected' ? 'critical' : 'healthy'}
                          label={
                            activeRca.status === 'incident_detected'
                              ? 'INCIDENT DETECTED'
                              : 'HEALTHY'
                          }
                        />
                        <span className="font-mono text-[11px] text-emerald-300">
                          {fmt(activeRca.confidencePercent, 0)}% Confidence
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-[11px] text-pg-muted">
                    {activeRca?.rootCauseTitle ||
                      'Correlates topology anomalies, error bursts, and resource saturation'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowRcaPanel((v) => !v)}
                className="rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
              >
                {showRcaPanel ? 'Hide RCA Details' : 'Inspect Causal Chain & Playbook'}
              </button>
            </div>

            {showRcaPanel && activeRca && (
              <div className="grid grid-cols-1 gap-4 border-t border-pg-border p-4 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-7">
                  {activeRca.summary && (
                    <p className="text-xs leading-relaxed text-pg-muted">{activeRca.summary}</p>
                  )}
                  {activeRca.causalChain && activeRca.causalChain.length > 0 && (
                    <div className="space-y-2">
                      {activeRca.causalChain.map((step) => (
                        <div
                          key={step.step}
                          className="flex items-start gap-2.5 rounded-lg border border-pg-border bg-pg-bg px-3 py-2 text-xs"
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-cyan-500/35 bg-cyan-500/10 font-mono text-[10px] font-bold text-cyan-300">
                            {step.step}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                              <span className="font-semibold text-pg-text">{step.component}</span>
                              <Badge status="info" label={step.signal} />
                            </div>
                            <p className="mt-1 text-pg-muted">{step.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {activeRca.evidenceTraceIds && activeRca.evidenceTraceIds.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {activeRca.evidenceTraceIds.map((traceId) => (
                        <Link
                          key={traceId}
                          to={`/console/traces?traceId=${encodeURIComponent(traceId)}`}
                          className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] text-cyan-300 hover:bg-cyan-500/20"
                        >
                          trace:{traceId.slice(0, 14)}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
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
            )}
          </div>

          {/* Filter Bar */}
          <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-pg-border bg-pg-surface p-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
              <input
                type="text"
                value={incSearch}
                onChange={(e) => setIncSearch(e.target.value)}
                placeholder="Search incidents, service, assignee..."
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
              />
            </div>

            <select
              value={incStatusFilter}
              onChange={(e) => setIncStatusFilter(e.target.value)}
              aria-label="Filter incident status"
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active (Pending + Firing + Acked)</option>
              <option value="firing">firing</option>
              <option value="pending">pending</option>
              <option value="acknowledged">acknowledged</option>
              <option value="resolved">resolved</option>
            </select>

            <select
              value={incSeverityFilter}
              onChange={(e) => setIncSeverityFilter(e.target.value)}
              aria-label="Filter incident severity"
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
            >
              <option value="all">All Severities</option>
              <option value="critical">critical</option>
              <option value="warning">warning</option>
              <option value="info">info</option>
            </select>

            <select
              value={incServiceFilter}
              onChange={(e) => setIncServiceFilter(e.target.value)}
              aria-label="Filter incident service"
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
            >
              <option value="all">All Services</option>
              {knownServices.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
          </div>

          {/* Incidents Table */}
          <div className="rounded-xl border border-pg-border bg-pg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Severity</th>
                    <th className="px-4 py-2.5 font-semibold">Incident</th>
                    <th className="px-4 py-2.5 font-semibold">Service</th>
                    <th className="px-4 py-2.5 font-semibold">Value / Threshold</th>
                    <th className="px-4 py-2.5 font-semibold">Fired At</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {loading && incidents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-pg-subtle">
                        Loading incidents...
                      </td>
                    </tr>
                  ) : filteredIncidents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-pg-subtle">
                        No incidents match the current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredIncidents.map((al) => (
                      <tr
                        key={al.id}
                        onClick={() => openIncident(al.id)}
                        className="cursor-pointer transition hover:bg-pg-hover"
                      >
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge status={al.status} pulse={al.status === 'firing'} />
                            {al.silenced && <Badge status="silenced" label="SILENCED" />}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge status={al.severity} />
                        </td>
                        <td className="px-4 py-3 max-w-md">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-pg-text">{al.name}</span>
                            {al.assignedTo && (
                              <span className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-text">
                                <UserCheck className="h-2.5 w-2.5 text-emerald-400" />
                                {al.assignedTo}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-pg-muted truncate">
                            {al.message}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-cyan-300">{al.service}</td>
                        <td className="px-4 py-3 font-mono text-pg-text tabular-nums">
                          {fmt(al.value, 2)} / {fmt(al.threshold, 2)}
                        </td>
                        <td className="px-4 py-3 font-mono text-pg-muted">
                          <div>{fmtTime(al.firedAt)}</div>
                          {al.status === 'pending' && al.pendingSince && (
                            <div className="text-[10px] text-amber-300">
                              pending {fmtTime(al.pendingSince)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {(al.status === 'firing' || al.status === 'pending') && (
                              <button
                                type="button"
                                disabled={busyId === al.id}
                                onClick={(e) => handleAck(al.id, e)}
                                className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1 font-mono text-[11px] text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                              >
                                <Check className="h-3 w-3" />
                                <span>Ack</span>
                              </button>
                            )}
                            {al.status !== 'resolved' && (
                              <button
                                type="button"
                                disabled={busyId === al.id}
                                onClick={(e) => handleResolve(al.id, e)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Resolve</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === al.id}
                              onClick={(e) => handleQuickSilence(al, 60, e)}
                              title="Silence for 1h"
                              className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-1 font-mono text-[11px] text-violet-300 hover:bg-violet-500/20 cursor-pointer"
                            >
                              <BellOff className="h-3 w-3" />
                              <span>1h</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === al.id}
                              onClick={(e) => handleQuickSilence(al, 240, e)}
                              title="Silence for 4h"
                              className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-1 font-mono text-[11px] text-violet-300 hover:bg-violet-500/20 cursor-pointer"
                            >
                              <span>4h</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ALERT RULES */}
      {activeTab === 'rules' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface p-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
              <input
                type="text"
                value={ruleSearch}
                onChange={(e) => setRuleSearch(e.target.value)}
                placeholder="Search rules by name, service, metric, pattern..."
                className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
              />
            </div>

            <button
              type="button"
              onClick={() => setRuleModal({ mode: 'create', rule: null })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Rule</span>
            </button>
          </div>

          <div className="rounded-xl border border-pg-border bg-pg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
                    <th className="px-4 py-2.5 font-semibold">Rule</th>
                    <th className="px-4 py-2.5 font-semibold">Service</th>
                    <th className="px-4 py-2.5 font-semibold">Condition &amp; Hysteresis</th>
                    <th className="px-4 py-2.5 font-semibold">Severity</th>
                    <th className="px-4 py-2.5 font-semibold">Enabled</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {filteredRules.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-pg-subtle">
                        No alert rules match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredRules.map((rule) => {
                      const meta = getMetricMeta(rule.metric);
                      return (
                        <tr key={rule.id} className="hover:bg-pg-hover">
                          <td className="px-4 py-3 max-w-sm">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-pg-text">{rule.name}</span>
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                  rule.isBuiltin
                                    ? 'border-pg-border-strong bg-pg-bg text-pg-subtle'
                                    : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300'
                                }`}
                              >
                                {rule.isBuiltin ? 'BUILT-IN' : 'CUSTOM'}
                              </span>
                            </div>
                            {rule.description && (
                              <div className="mt-0.5 text-[11px] text-pg-muted">
                                {rule.description}
                              </div>
                            )}
                            {rule.pattern && (
                              <div className="mt-1 font-mono text-[10px] text-amber-300">
                                pattern: /{rule.pattern}/
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-cyan-300">{rule.service}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-text">
                            <div>
                              {rule.metric} {rule.condition} {rule.threshold}
                              {meta.unit ? ` ${meta.unit}` : ''}
                            </div>
                            <div className="text-[10px] text-pg-subtle">
                              win:{rule.windowSec}s · for:{rule.forSec ?? 0}s · rec:
                              {rule.resolveAfterSec ?? 0}s
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge status={rule.severity} />
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              disabled={busyId === rule.id}
                              onClick={() => handleToggleRule(rule)}
                              aria-label={`Toggle rule ${rule.name}`}
                              className={`relative inline-flex h-5 w-9 cursor-pointer items-center rounded-full border transition ${
                                rule.enabled
                                  ? 'border-emerald-400/50 bg-emerald-500/30'
                                  : 'border-pg-border-strong bg-pg-elevated'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                                  rule.enabled
                                    ? 'translate-x-4 bg-emerald-400'
                                    : 'translate-x-0.5 bg-pg-subtle'
                                }`}
                              />
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setRuleModal({ mode: 'edit', rule })}
                                title="Edit rule"
                                className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-bg px-2 py-1 text-[11px] text-pg-text hover:bg-pg-hover cursor-pointer"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRuleModal({ mode: 'duplicate', rule })}
                                title="Duplicate rule"
                                className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-bg px-2 py-1 text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
                              >
                                <Copy className="h-3 w-3" />
                                <span>Duplicate</span>
                              </button>
                              {!rule.isBuiltin && (
                                <button
                                  type="button"
                                  disabled={busyId === rule.id}
                                  onClick={() => handleDeleteRule(rule)}
                                  title="Delete custom rule"
                                  className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: NOTIFICATION CHANNELS */}
      {activeTab === 'channels' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface p-4">
            <div>
              <h2 className="text-sm font-bold text-pg-text">
                Configured Notification Channels ({channels.length})
              </h2>
              <p className="text-xs text-pg-muted">
                Supports Slack, Microsoft Teams, Discord, Google Chat, Telegram, PagerDuty,
                Opsgenie, Email (SMTP), and Signed Webhooks with{' '}
                <code className="font-mono text-cyan-300">{'${env:VAR_NAME}'}</code> secret
                substitution.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setChannelModal({ channel: null })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Notification Channel</span>
            </button>
          </div>

          {channels.length === 0 ? (
            <div className="rounded-xl border border-pg-border bg-pg-surface p-10 text-center space-y-3">
              <Bell className="mx-auto h-8 w-8 text-pg-subtle" />
              <div className="text-sm font-semibold text-pg-text">
                No notification channels configured yet
              </div>
              <p className="mx-auto max-w-md text-xs text-pg-muted">
                Connect Slack, Teams, Discord, PagerDuty, Opsgenie, Email, or Signed Webhooks to
                receive real-time alerts with hysteresis protection.
              </p>
              <button
                type="button"
                onClick={() => setChannelModal({ channel: null })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Notification Channel</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {channels.map((ch) => {
                const testState = testResults[ch.id];
                const testing = busyId === `test-${ch.id}`;
                return (
                  <div
                    key={ch.id}
                    className="flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-4 space-y-3"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${getProviderBadgeClasses(
                                ch.type
                              )}`}
                            >
                              {getProviderLabel(ch.type)}
                            </span>
                            {ch.isDefault && (
                              <span className="rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                DEFAULT
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-bold text-pg-text truncate">{ch.name}</h3>
                        </div>

                        <button
                          type="button"
                          disabled={busyId === ch.id}
                          onClick={() => handleToggleChannel(ch)}
                          aria-label={`Toggle channel ${ch.name}`}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                            ch.enabled
                              ? 'border-emerald-400/50 bg-emerald-500/30'
                              : 'border-pg-border-strong bg-pg-elevated'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                              ch.enabled
                                ? 'translate-x-4 bg-emerald-400'
                                : 'translate-x-0.5 bg-pg-subtle'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-[11px] text-pg-muted truncate">
                        {getChannelTargetPreview(ch)}
                      </div>

                      {(ch.lastTestAt || ch.lastDeliveryAt || testState) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <Badge
                            status={
                              testState
                                ? testState.ok
                                  ? 'sent'
                                  : 'failed'
                                : ch.lastTestOk === false || ch.lastDeliveryStatus === 'failed'
                                  ? 'failed'
                                  : 'sent'
                            }
                            label={
                              testState
                                ? testState.ok
                                  ? 'TEST PASSED'
                                  : 'TEST FAILED'
                                : ch.lastDeliveryStatus || (ch.lastTestOk ? 'TEST OK' : 'READY')
                            }
                          />
                          <span className="font-mono text-[10px] text-pg-subtle">
                            {formatDateTime(testState?.at || ch.lastTestAt || ch.lastDeliveryAt)}
                          </span>
                        </div>
                      )}

                      {testState && (
                        <div
                          className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] ${
                            testState.ok
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                          }`}
                        >
                          {testState.message}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-pg-border pt-3">
                      <button
                        type="button"
                        disabled={testing}
                        onClick={() => handleTestChannel(ch)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        {testing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>Send Test</span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setChannelModal({ channel: ch })}
                          className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs text-pg-text hover:bg-pg-hover cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === ch.id}
                          onClick={() => handleDeleteChannel(ch)}
                          aria-label={`Delete channel ${ch.name}`}
                          className="inline-flex items-center rounded-lg border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: ROUTING POLICIES */}
      {activeTab === 'routing' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface p-4">
            <div>
              <h2 className="text-sm font-bold text-pg-text">
                Alert Routing Policies ({policies.length})
              </h2>
              <p className="text-xs text-pg-muted">
                Route incidents by severity, service, or rule to specific notification channels
                with configurable reminder intervals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPolicyModal({ policy: null })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Routing Policy</span>
            </button>
          </div>

          {policies.length === 0 ? (
            <div className="rounded-xl border border-pg-border bg-pg-surface p-10 text-center space-y-2">
              <GitMerge className="mx-auto h-8 w-8 text-pg-subtle" />
              <div className="text-sm font-semibold text-pg-text">No routing policies defined</div>
              <p className="text-xs text-pg-muted">
                Unmatched alerts fall back to channels marked as Default. Add a policy to target
                specific teams or severities.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {policies.map((pol) => (
                <div
                  key={pol.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-pg-border bg-pg-surface p-4"
                >
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-pg-text">{pol.name}</span>
                      <Badge
                        status={pol.enabled ? 'enabled' : 'disabled'}
                        label={pol.enabled ? 'ACTIVE' : 'PAUSED'}
                      />
                      {pol.repeatIntervalMin ? (
                        <span className="rounded border border-pg-border bg-pg-bg px-2 py-0.5 font-mono text-[10px] text-pg-muted">
                          repeat every {pol.repeatIntervalMin}m
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-[10px] uppercase text-pg-subtle">Match:</span>
                      {(pol.match?.severities ?? []).map((sev) => (
                        <Badge key={sev} status={sev} />
                      ))}
                      {(pol.match?.services ?? []).map((svc) => (
                        <span
                          key={svc}
                          className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300"
                        >
                          svc:{svc}
                        </span>
                      ))}
                      {(pol.match?.ruleIds ?? []).map((rid) => (
                        <span
                          key={rid}
                          className="rounded border border-pg-border-strong bg-pg-bg px-2 py-0.5 font-mono text-[10px] text-pg-muted"
                        >
                          rule:{rid}
                        </span>
                      ))}
                      {!pol.match?.severities?.length &&
                        !pol.match?.services?.length &&
                        !pol.match?.ruleIds?.length && (
                          <span className="font-mono text-[11px] text-pg-muted">All alerts</span>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-[10px] uppercase text-pg-subtle">
                        Deliver to:
                      </span>
                      {(pol.channelIds ?? []).map((cid) => {
                        const ch = channelMap.get(cid);
                        return (
                          <span
                            key={cid}
                            className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
                          >
                            {ch ? `${ch.name} (${ch.type})` : cid}
                          </span>
                        );
                      })}
                      {pol.includeDefaultChannels && (
                        <span className="rounded border border-pg-border bg-pg-bg px-2 py-0.5 font-mono text-[10px] text-pg-muted">
                          + Default Channels
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-pg-subtle">
                        on: {(pol.notifyOn ?? []).join(', ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === pol.id}
                      onClick={() => handleTogglePolicy(pol)}
                      aria-label={`Toggle policy ${pol.name}`}
                      className={`relative inline-flex h-5 w-9 cursor-pointer items-center rounded-full border transition ${
                        pol.enabled
                          ? 'border-emerald-400/50 bg-emerald-500/30'
                          : 'border-pg-border-strong bg-pg-elevated'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                          pol.enabled
                            ? 'translate-x-4 bg-emerald-400'
                            : 'translate-x-0.5 bg-pg-subtle'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPolicyModal({ policy: pol })}
                      className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-xs text-pg-text hover:bg-pg-hover cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === pol.id}
                      onClick={() => handleDeletePolicy(pol)}
                      aria-label={`Delete policy ${pol.name}`}
                      className="inline-flex items-center rounded-lg border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: SILENCES */}
      {activeTab === 'silences' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface p-4">
            <div>
              <h2 className="text-sm font-bold text-pg-text">
                Maintenance Windows &amp; Silences ({silences.length})
              </h2>
              <p className="text-xs text-pg-muted">
                Suppress outbound notifications during planned deployments, upgrades, or game days.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSilenceModal({ silence: null })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Silence</span>
            </button>
          </div>

          <div className="rounded-xl border border-pg-border bg-pg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
                    <th className="px-4 py-2.5 font-semibold">State</th>
                    <th className="px-4 py-2.5 font-semibold">Name &amp; Reason</th>
                    <th className="px-4 py-2.5 font-semibold">Scope</th>
                    <th className="px-4 py-2.5 font-semibold">Window</th>
                    <th className="px-4 py-2.5 font-semibold">Countdown</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {silences.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-pg-subtle">
                        No silences configured. Create a maintenance window to suppress alerts.
                      </td>
                    </tr>
                  ) : (
                    silences.map((sil) => {
                      const cd = formatSilenceCountdown(sil.endsAt);
                      return (
                        <tr key={sil.id} className="hover:bg-pg-hover">
                          <td className="px-4 py-3">
                            <Badge
                              status={cd.expired ? 'disabled' : 'silenced'}
                              label={cd.expired ? 'EXPIRED' : 'ACTIVE'}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-pg-text">{sil.name}</div>
                            {sil.reason && (
                              <div className="text-[11px] text-pg-muted">{sil.reason}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px]">
                            <div className="flex flex-wrap gap-1.5">
                              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-300">
                                svc:{sil.match?.service || '*'}
                              </span>
                              {sil.match?.severity && (
                                <Badge status={sil.match.severity} />
                              )}
                              {sil.match?.ruleId && (
                                <span className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 text-pg-muted">
                                  rule:{sil.match.ruleId}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">
                            <div>{formatDateTime(sil.startsAt)}</div>
                            <div className="text-pg-subtle">→ {formatDateTime(sil.endsAt)}</div>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-violet-300">
                            {cd.label}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === sil.id}
                                onClick={() => void handleExtendSilence(sil, 60)}
                                title="Extend silence by 1 hour"
                                className="inline-flex items-center gap-1 rounded-lg border border-violet-500/35 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-300 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                                <span>Extend +1h</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === sil.id}
                                onClick={() => setSilenceModal({ silence: sil })}
                                title="Edit silence"
                                className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1 text-[11px] text-pg-text hover:bg-pg-hover cursor-pointer"
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === sil.id}
                                onClick={() => handleDeleteSilence(sil)}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>{cd.expired ? 'Delete' : 'Expire'}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: DELIVERY LOG */}
      {activeTab === 'deliveries' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pg-border bg-pg-surface p-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={delStatusFilter}
                onChange={(e) => setDelStatusFilter(e.target.value)}
                aria-label="Filter delivery status"
                className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
              >
                <option value="all">All Delivery Statuses</option>
                <option value="sent">sent</option>
                <option value="failed">failed</option>
                <option value="rate_limited">rate_limited</option>
                <option value="suppressed">suppressed</option>
              </select>

              <select
                value={delChannelFilter}
                onChange={(e) => setDelChannelFilter(e.target.value)}
                aria-label="Filter delivery channel"
                className="rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text outline-none"
              >
                <option value="all">All Channels</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </div>

            <span className="font-mono text-xs text-pg-muted">
              Showing {filteredDeliveries.length} of {deliveries.length} deliveries
            </span>
          </div>

          <div className="rounded-xl border border-pg-border bg-pg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead>
                  <tr className="border-b border-pg-border bg-pg-bg text-pg-muted">
                    <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Channel</th>
                    <th className="px-4 py-2.5 font-semibold">Event</th>
                    <th className="px-4 py-2.5 font-semibold">Incident</th>
                    <th className="px-4 py-2.5 font-semibold">HTTP / Attempts</th>
                    <th className="px-4 py-2.5 font-semibold">Detail / Suppression</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {filteredDeliveries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-pg-subtle">
                        No notification deliveries recorded matching these filters.
                      </td>
                    </tr>
                  ) : (
                    filteredDeliveries.map((d) => {
                      const ch = channelMap.get(d.channelId);
                      const chType = d.channelType || ch?.type || '';
                      return (
                        <tr key={d.id} className="hover:bg-pg-hover">
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted whitespace-nowrap">
                            {formatDateTime(d.sentAt || d.timestamp || d.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge status={d.status} />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-pg-text">
                                {d.channelName || ch?.name || d.channelId}
                              </span>
                              {chType && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${getProviderBadgeClasses(
                                    chType
                                  )}`}
                                >
                                  {getProviderLabel(chType)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-text">
                            {d.eventType}
                          </td>
                          <td className="px-4 py-3">
                            {d.incidentId ? (
                              <button
                                type="button"
                                onClick={() => openIncident(d.incidentId!)}
                                className="font-mono text-[11px] text-cyan-300 hover:underline cursor-pointer"
                              >
                                {d.incidentName || d.incidentId}
                              </button>
                            ) : (
                              <span className="font-mono text-[11px] text-pg-subtle">
                                test / synthetic
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-pg-muted tabular-nums">
                            {d.httpStatus ? `HTTP ${d.httpStatus}` : '—'}
                            {d.attemptCount ? ` · ${d.attemptCount}x` : ''}
                          </td>
                          <td className="px-4 py-3 max-w-xs font-mono text-[11px]">
                            {d.error ? (
                              <span className="text-rose-300">{d.error}</span>
                            ) : d.suppressionReason ? (
                              <span className="text-amber-300">{d.suppressionReason}</span>
                            ) : (
                              <span className="text-pg-subtle">Delivered</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Drawers & Modals */}
      {selectedIncidentId && (
        <IncidentDetailDrawer
          incidentId={selectedIncidentId}
          initialIncident={selectedIncident}
          onClose={closeIncident}
          onUpdated={async () => {
            await Promise.all([loadAll(), refreshOverview()]);
          }}
        />
      )}

      {ruleModal && (
        <RuleEditorModal
          mode={ruleModal.mode}
          initialRule={ruleModal.rule}
          knownServices={knownServices}
          channels={channels}
          onClose={() => setRuleModal(null)}
          onSaved={loadAll}
        />
      )}

      {channelModal && (
        <ChannelEditorModal
          channelTypes={channelTypes}
          initialChannel={channelModal.channel}
          onClose={() => setChannelModal(null)}
          onSaved={loadAll}
        />
      )}

      {policyModal && (
        <RoutingPolicyModal
          initialPolicy={policyModal.policy}
          channels={channels}
          rules={rules}
          knownServices={knownServices}
          onClose={() => setPolicyModal(null)}
          onSaved={loadAll}
        />
      )}

      {silenceModal && (
        <SilenceModal
          knownServices={knownServices}
          rules={rules}
          initialSilence={silenceModal.silence}
          onClose={() => setSilenceModal(null)}
          onSaved={loadAll}
        />
      )}
    </div>
  );
};
