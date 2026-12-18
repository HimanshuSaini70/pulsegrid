import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Download,
  EyeOff,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../../api/client';
import { useAuth } from '../AuthGate';
import { pageButtonPrimary, pageButtonSecondary } from '../PageHeader';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RedactionRules {
  emails?: boolean;
  apiKeys?: boolean;
  creditCards?: boolean;
  ipAddresses?: boolean;
}

interface CompliancePolicy {
  logsRetentionDays: number;
  tracesRetentionDays: number;
  metricsRetentionDays: number;
  auditRetentionDays: number;
  legalHold: boolean;
  piiRedactionEnabled: boolean;
  redactionRules: {
    emails: boolean;
    apiKeys: boolean;
    creditCards: boolean;
    ipAddresses: boolean;
  };
  updatedAt?: string;
  updatedBy?: string;
}

interface PurgeStats {
  lastPurgeAt?: string | null;
  lastPurgeResult?: {
    purgedLogs?: number;
    purgedTraces?: number;
    purgedMetrics?: number;
    purgedAudit?: number;
    skipped?: boolean;
    reason?: string;
  } | null;
  totalPurgedLogs?: number;
  totalPurgedTraces?: number;
  totalPurgedMetrics?: number;
  totalPurgedAudit?: number;
}

interface StorageSummary {
  logsCount: number;
  tracesCount: number;
  metricPointsCount: number;
  estimatedBytes: number;
  mode: string;
}

interface PolicyApiResponse {
  policy: Partial<CompliancePolicy> & {
    redactionRules?: RedactionRules;
    redactEmails?: boolean;
    redactApiKeys?: boolean;
    redactCreditCards?: boolean;
    redactIpAddresses?: boolean;
  };
  stats?: PurgeStats;
  storage?: Partial<StorageSummary>;
}

interface FrameworkStatus {
  id: string;
  name: string;
  readinessPct: number;
  passingCount?: number;
  warningCount?: number;
  passCount?: number;
  warnCount?: number;
  failCount?: number;
  actionRequiredCount?: number;
  passed?: number;
  warned?: number;
  failed?: number;
  totalChecks?: number;
  total?: number;
}

type CheckStatus = 'pass' | 'warn' | 'fail' | 'action_required';

interface ComplianceCheck {
  id: string;
  title?: string;
  name?: string;
  label?: string;
  status: CheckStatus | string;
  detail?: string;
  description?: string;
  frameworks?: string[];
  remediationPath?: string | null;
  category?: string;
}

interface StatusApiResponse {
  evaluatedAt: string;
  summary?: {
    readinessPct?: number;
    passCount?: number;
    warnCount?: number;
    failCount?: number;
    totalChecks?: number;
  };
  frameworks?: FrameworkStatus[];
  checks?: ComplianceCheck[];
  policy?: PolicyApiResponse['policy'];
  stats?: PurgeStats;
}

interface PurgeResponse {
  skipped?: boolean;
  reason?: string;
  purgedLogs?: number;
  purgedTraces?: number;
  purgedMetrics?: number;
  purgedAudit?: number;
}

type RetentionFieldKey =
  | 'logsRetentionDays'
  | 'tracesRetentionDays'
  | 'metricsRetentionDays'
  | 'auditRetentionDays';

type CheckFilter = 'all' | 'action' | 'warn' | 'pass';

// ---------------------------------------------------------------------------
// Constants & Helpers
// ---------------------------------------------------------------------------

const RETENTION_PRESETS = [7, 15, 30, 90, 180, 365];

const DEFAULT_POLICY: CompliancePolicy = {
  logsRetentionDays: 30,
  tracesRetentionDays: 15,
  metricsRetentionDays: 90,
  auditRetentionDays: 365,
  legalHold: false,
  piiRedactionEnabled: true,
  redactionRules: {
    emails: true,
    apiKeys: true,
    creditCards: true,
    ipAddresses: false,
  },
};

const RETENTION_ROWS: Array<{
  key: RetentionFieldKey;
  label: string;
  description: string;
  min: number;
  max: number;
  recommendedNote?: string;
}> = [
  {
    key: 'logsRetentionDays',
    label: 'Application & K8s Logs',
    description: 'Structured application logs, container stdout, and Kubernetes pod events.',
    min: 1,
    max: 3650,
  },
  {
    key: 'tracesRetentionDays',
    label: 'Distributed Traces & Spans',
    description: 'Request waterfalls, spans, service edge latency samples, and error traces.',
    min: 1,
    max: 3650,
  },
  {
    key: 'metricsRetentionDays',
    label: 'Metrics & Rollups',
    description: 'Time-series host, container, service RED, and SLO rollup data points.',
    min: 1,
    max: 3650,
  },
  {
    key: 'auditRetentionDays',
    label: 'Security Audit Logs',
    description: 'IAM changes, sign-ins, policy updates, API key activity, and compliance events.',
    min: 30,
    max: 3650,
    recommendedNote: 'Minimum 30d. Recommended 365d for SOC 2, ISO 27001, and PCI-DSS.',
  },
];

const FRAMEWORK_ORDER = ['soc2', 'iso27001', 'gdpr', 'hipaa', 'pci-dss'];

const DEFAULT_FRAMEWORK_LABELS: Record<string, string> = {
  soc2: 'SOC 2 Type II',
  'soc-2': 'SOC 2 Type II',
  iso27001: 'ISO 27001',
  'iso-27001': 'ISO 27001',
  gdpr: 'GDPR',
  hipaa: 'HIPAA',
  pcidss: 'PCI-DSS',
  'pci-dss': 'PCI-DSS',
};

const REDACTION_SAMPLE_TEXT =
  'user=alice.smith@example.com api_key=sk_live_51N9xYzAbCdEfGhIj card=4242-4242-4242-4242 client_ip=203.0.113.42';

function normalizePolicy(raw?: PolicyApiResponse['policy']): CompliancePolicy {
  if (!raw) return DEFAULT_POLICY;
  const rules: RedactionRules = raw.redactionRules ?? {};
  return {
    logsRetentionDays:
      typeof raw.logsRetentionDays === 'number' ? raw.logsRetentionDays : DEFAULT_POLICY.logsRetentionDays,
    tracesRetentionDays:
      typeof raw.tracesRetentionDays === 'number' ? raw.tracesRetentionDays : DEFAULT_POLICY.tracesRetentionDays,
    metricsRetentionDays:
      typeof raw.metricsRetentionDays === 'number' ? raw.metricsRetentionDays : DEFAULT_POLICY.metricsRetentionDays,
    auditRetentionDays:
      typeof raw.auditRetentionDays === 'number'
        ? Math.max(30, raw.auditRetentionDays)
        : DEFAULT_POLICY.auditRetentionDays,
    legalHold: Boolean(raw.legalHold),
    piiRedactionEnabled:
      typeof raw.piiRedactionEnabled === 'boolean'
        ? raw.piiRedactionEnabled
        : DEFAULT_POLICY.piiRedactionEnabled,
    redactionRules: {
      emails: rules.emails ?? raw.redactEmails ?? DEFAULT_POLICY.redactionRules.emails,
      apiKeys: rules.apiKeys ?? raw.redactApiKeys ?? DEFAULT_POLICY.redactionRules.apiKeys,
      creditCards: rules.creditCards ?? raw.redactCreditCards ?? DEFAULT_POLICY.redactionRules.creditCards,
      ipAddresses: rules.ipAddresses ?? raw.redactIpAddresses ?? DEFAULT_POLICY.redactionRules.ipAddresses,
    },
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

function normalizeCheckStatus(status: string): 'pass' | 'warn' | 'action' {
  const s = status.toLowerCase();
  if (s === 'pass' || s === 'passing' || s === 'ok' || s === 'compliant') return 'pass';
  if (s === 'warn' || s === 'warning' || s === 'partial') return 'warn';
  return 'action';
}

function policiesEqual(a: CompliancePolicy, b: CompliancePolicy): boolean {
  return (
    a.logsRetentionDays === b.logsRetentionDays &&
    a.tracesRetentionDays === b.tracesRetentionDays &&
    a.metricsRetentionDays === b.metricsRetentionDays &&
    a.auditRetentionDays === b.auditRetentionDays &&
    a.legalHold === b.legalHold &&
    a.piiRedactionEnabled === b.piiRedactionEnabled &&
    a.redactionRules.emails === b.redactionRules.emails &&
    a.redactionRules.apiKeys === b.redactionRules.apiKeys &&
    a.redactionRules.creditCards === b.redactionRules.creditCards &&
    a.redactionRules.ipAddresses === b.redactionRules.ipAddresses
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value >= 10 || unitIdx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIdx]}`;
}

function formatCount(n: number | undefined | null): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString();
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFrameworkLabel(idOrName: string): string {
  const key = idOrName.toLowerCase().trim();
  return DEFAULT_FRAMEWORK_LABELS[key] ?? idOrName;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) message = body.error;
      else if (body?.message) message = body.message;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Subcomponents
// ---------------------------------------------------------------------------

interface ToggleProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
  tone?: 'accent' | 'amber';
}

const ToggleSwitch: React.FC<ToggleProps> = ({
  checked,
  disabled,
  label,
  onChange,
  tone = 'accent',
}) => {
  const activeBg = tone === 'amber' ? 'bg-amber-500' : 'bg-pg-accent';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pg-accent disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
        checked ? `border-transparent ${activeBg}` : 'border-pg-border-strong bg-pg-elevated'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform ${
          checked ? 'translate-x-[18px] bg-[#ffffff]' : 'translate-x-0.5 bg-pg-subtle'
        }`}
      />
    </button>
  );
};

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export const RetentionCompliancePanel: React.FC = () => {
  const { isDemoViewer } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'info' | 'warning'; text: string } | null>(null);

  const [savedPolicy, setSavedPolicy] = useState<CompliancePolicy>(DEFAULT_POLICY);
  const [draft, setDraft] = useState<CompliancePolicy>(DEFAULT_POLICY);
  const [stats, setStats] = useState<PurgeStats | null>(null);
  const [storage, setStorage] = useState<StorageSummary>({
    logsCount: 0,
    tracesCount: 0,
    metricPointsCount: 0,
    estimatedBytes: 0,
    mode: 'single-node',
  });
  const [statusData, setStatusData] = useState<StatusApiResponse | null>(null);

  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Redaction live tester
  const [sampleInput, setSampleInput] = useState(REDACTION_SAMPLE_TEXT);
  const [redactedOutput, setRedactedOutput] = useState<string>('');
  const [redacting, setRedacting] = useState(false);
  const [redactError, setRedactError] = useState<string | null>(null);

  // Checklist filter
  const [checkFilter, setCheckFilter] = useState<CheckFilter>('all');

  const isDirty = useMemo(() => !policiesEqual(savedPolicy, draft), [savedPolicy, draft]);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [policyRes, statusRes] = await Promise.all([
        apiJson<PolicyApiResponse>('/api/compliance/policy'),
        apiJson<StatusApiResponse>('/api/compliance/status'),
      ]);
      const normalized = normalizePolicy(policyRes.policy);
      setSavedPolicy(normalized);
      setDraft(normalized);
      setStats(policyRes.stats ?? statusRes.stats ?? null);
      if (policyRes.storage) {
        setStorage({
          logsCount: policyRes.storage.logsCount ?? 0,
          tracesCount: policyRes.storage.tracesCount ?? 0,
          metricPointsCount: policyRes.storage.metricPointsCount ?? 0,
          estimatedBytes: policyRes.storage.estimatedBytes ?? 0,
          mode: policyRes.storage.mode ?? 'single-node',
        });
      }
      setStatusData(statusRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load retention and compliance settings.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Run live redaction preview whenever input or toggle changes (debounced)
  useEffect(() => {
    if (loading) return;
    if (!sampleInput.trim()) {
      setRedactedOutput('');
      setRedactError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setRedacting(true);
      setRedactError(null);
      try {
        const res = await apiJson<{ redacted: string }>('/api/compliance/redact-preview', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            text: sampleInput,
            piiRedactionEnabled: draft.piiRedactionEnabled,
            redactionRules: draft.redactionRules,
          }),
        });
        setRedactedOutput(res.redacted ?? sampleInput);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setRedactError(err instanceof Error ? err.message : 'Redaction preview failed.');
        }
      } finally {
        setRedacting(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sampleInput, draft.piiRedactionEnabled, draft.redactionRules, loading]);

  const updateRetention = (key: RetentionFieldKey, value: number) => {
    const row = RETENTION_ROWS.find((r) => r.key === key);
    const min = row?.min ?? 1;
    const max = row?.max ?? 3650;
    const clamped = Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : min;
    setDraft((prev) => ({ ...prev, [key]: clamped }));
    setNotice(null);
  };

  const updateRedactionRule = (key: keyof CompliancePolicy['redactionRules'], value: boolean) => {
    setDraft((prev) => ({
      ...prev,
      redactionRules: {
        ...prev.redactionRules,
        [key]: value,
      },
    }));
    setNotice(null);
  };

  const handleSave = async () => {
    if (isDemoViewer || !isDirty || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        logsRetentionDays: draft.logsRetentionDays,
        tracesRetentionDays: draft.tracesRetentionDays,
        metricsRetentionDays: draft.metricsRetentionDays,
        auditRetentionDays: Math.max(30, draft.auditRetentionDays),
        legalHold: draft.legalHold,
        piiRedactionEnabled: draft.piiRedactionEnabled,
        redactionRules: draft.redactionRules,
      };
      const res = await apiJson<PolicyApiResponse>('/api/compliance/policy', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const updated = normalizePolicy(res.policy ?? payload);
      setSavedPolicy(updated);
      setDraft(updated);
      if (res.stats) setStats(res.stats);
      if (res.storage) {
        setStorage((prev) => ({ ...prev, ...res.storage }));
      }
      // Refresh compliance readiness after policy update
      const statusRes = await apiJson<StatusApiResponse>('/api/compliance/status');
      setStatusData(statusRes);
      setNotice({ kind: 'success', text: 'Retention and compliance policy saved.' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save policy.');
    } finally {
      setSaving(false);
    }
  };

  const handlePurgeNow = async () => {
    if (isDemoViewer || purging) return;
    setPurging(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiJson<PurgeResponse>('/api/compliance/purge-now', {
        method: 'POST',
      });
      if (res.skipped) {
        setNotice({
          kind: 'warning',
          text: res.reason || 'Purge skipped because legal hold is active.',
        });
      } else {
        const total =
          (res.purgedLogs ?? 0) +
          (res.purgedTraces ?? 0) +
          (res.purgedMetrics ?? 0) +
          (res.purgedAudit ?? 0);
        setNotice({
          kind: total > 0 ? 'success' : 'info',
          text:
            total > 0
              ? `Purged ${formatCount(res.purgedLogs)} logs, ${formatCount(res.purgedTraces)} traces, ${formatCount(res.purgedMetrics)} metric points, and ${formatCount(res.purgedAudit)} audit records.`
              : 'No expired records needed purging.',
        });
      }
      await loadData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not purge expired records.');
    } finally {
      setPurging(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    try {
      const res = await fetch('/api/compliance/export', {
        credentials: 'include',
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pulsegrid-compliance-evidence.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice({ kind: 'success', text: 'Downloaded pulsegrid-compliance-evidence.json.' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export compliance evidence.');
    } finally {
      setExporting(false);
    }
  };

  const frameworks = useMemo(() => {
    const raw = statusData?.frameworks ?? [];
    const sorted = [...raw].sort((a, b) => {
      const ai = FRAMEWORK_ORDER.indexOf(a.id.toLowerCase());
      const bi = FRAMEWORK_ORDER.indexOf(b.id.toLowerCase());
      if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
    return sorted;
  }, [statusData?.frameworks]);

  const checks = useMemo(() => statusData?.checks ?? [], [statusData?.checks]);

  const checkCounts = useMemo(() => {
    let pass = 0;
    let warn = 0;
    let action = 0;
    for (const c of checks) {
      const norm = normalizeCheckStatus(c.status);
      if (norm === 'pass') pass += 1;
      else if (norm === 'warn') warn += 1;
      else action += 1;
    }
    return { all: checks.length, pass, warn, action };
  }, [checks]);

  const filteredChecks = useMemo(() => {
    if (checkFilter === 'all') return checks;
    return checks.filter((c) => normalizeCheckStatus(c.status) === checkFilter);
  }, [checks, checkFilter]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-lg border border-pg-border bg-pg-surface" />
        <div className="h-64 animate-pulse rounded-lg border border-pg-border bg-pg-surface" />
        <div className="h-56 animate-pulse rounded-lg border border-pg-border bg-pg-surface" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Top Action Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="max-w-3xl text-sm text-pg-muted">
            Control how long telemetry and audit records are kept, redact sensitive data, and track
            security framework readiness.
          </p>
          {isDemoViewer && (
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-amber-500 dark:text-amber-400">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              Read-only demo session — you can inspect policies, run redaction tests, and export
              evidence, but saving or purging is disabled.
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className={`${pageButtonSecondary} cursor-pointer`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting ? 'Exporting…' : 'Export Evidence JSON'}</span>
          </button>
          <button
            type="button"
            disabled={isDemoViewer || !isDirty || saving}
            onClick={() => void handleSave()}
            className={`${pageButtonPrimary} cursor-pointer`}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving…' : 'Save Policy'}</span>
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            notice.kind === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : notice.kind === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                : 'border-pg-border bg-pg-elevated text-pg-text'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* 2. Data Retention Windows Card */}
      <section className="rounded-lg border border-pg-border bg-pg-surface">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-pg-border px-4 py-4 sm:px-5">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-pg-accent" />
              <h2 className="text-sm font-semibold text-pg-text">Data Retention Windows</h2>
            </div>
            <p className="mt-1 text-xs text-pg-muted">
              Choose how many days each telemetry signal is retained before automatic expiry.
            </p>
          </div>
          {isDirty && !isDemoViewer && (
            <span className="rounded-full border border-pg-accent/30 bg-pg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-pg-accent">
              Unsaved changes
            </span>
          )}
        </div>

        <div className="divide-y divide-pg-border">
          {RETENTION_ROWS.map((row) => {
            const value = draft[row.key];
            return (
              <div
                key={row.key}
                className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 max-w-md">
                  <div className="text-sm font-medium text-pg-text">{row.label}</div>
                  <p className="mt-0.5 text-xs text-pg-muted">{row.description}</p>
                  {row.recommendedNote && (
                    <p className="mt-1 text-[11px] text-pg-subtle">{row.recommendedNote}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {RETENTION_PRESETS.filter((d) => d >= row.min).map((days) => {
                      const active = value === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          disabled={isDemoViewer}
                          onClick={() => updateRetention(row.key, days)}
                          className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                            active
                              ? 'border-pg-accent/40 bg-pg-accent/10 text-pg-accent'
                              : 'border-pg-border bg-pg-bg text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                          }`}
                        >
                          {days}d
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label htmlFor={`retention-${row.key}`} className="sr-only">
                      {row.label} retention days
                    </label>
                    <input
                      id={`retention-${row.key}`}
                      type="number"
                      min={row.min}
                      max={row.max}
                      disabled={isDemoViewer}
                      value={value}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (!Number.isNaN(next)) updateRetention(row.key, next);
                      }}
                      className="w-20 rounded-md border border-pg-border bg-pg-bg px-2.5 py-1 text-right text-xs font-medium tabular-nums text-pg-text outline-none focus:border-pg-accent focus:ring-1 focus:ring-pg-accent disabled:opacity-50"
                    />
                    <span className="text-xs text-pg-subtle">days</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Buffer stats & purge action */}
        <div className="flex flex-col gap-3 border-t border-pg-border bg-pg-elevated/40 px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-pg-muted">
            <span>
              Logs:{' '}
              <strong className="font-medium tabular-nums text-pg-text">
                {formatCount(storage.logsCount)}
              </strong>
            </span>
            <span>
              Traces:{' '}
              <strong className="font-medium tabular-nums text-pg-text">
                {formatCount(storage.tracesCount)}
              </strong>
            </span>
            <span>
              Metric points:{' '}
              <strong className="font-medium tabular-nums text-pg-text">
                {formatCount(storage.metricPointsCount)}
              </strong>
            </span>
            <span>
              Estimated size:{' '}
              <strong className="font-medium tabular-nums text-pg-text">
                {formatBytes(storage.estimatedBytes)}
              </strong>
            </span>
            <span>
              Last purge:{' '}
              <strong className="font-medium text-pg-text">
                {formatTimestamp(stats?.lastPurgeAt)}
              </strong>
            </span>
          </div>

          <button
            type="button"
            disabled={isDemoViewer || purging || savedPolicy.legalHold}
            title={
              savedPolicy.legalHold
                ? 'Release Legal Hold before purging expired records.'
                : 'Delete records older than the saved retention windows.'
            }
            onClick={() => void handlePurgeNow()}
            className={`${pageButtonSecondary} shrink-0 self-start cursor-pointer lg:self-auto`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{purging ? 'Purging…' : 'Purge Expired Now'}</span>
          </button>
        </div>

        <div className="border-t border-pg-border px-4 py-2.5 text-[11px] leading-relaxed text-pg-subtle sm:px-5">
          In single-node mode, retention prunes rolling in-memory buffers and local files. In
          production scale mode, the same policy maps to ClickHouse TTL and S3/R2 archive lifecycle
          rules.
        </div>
      </section>

      {/* 3. Privacy, PII Redaction & Legal Hold Card */}
      <section className="rounded-lg border border-pg-border bg-pg-surface">
        <div className="border-b border-pg-border px-4 py-4 sm:px-5">
          <div className="flex items-center gap-2">
            <EyeOff className="h-4 w-4 text-pg-accent" />
            <h2 className="text-sm font-semibold text-pg-text">
              Privacy, PII Redaction &amp; Legal Hold
            </h2>
          </div>
          <p className="mt-1 text-xs text-pg-muted">
            Mask sensitive fields before data is exposed and freeze deletion during active
            investigations or audits.
          </p>
        </div>

        <div className="divide-y divide-pg-border">
          {/* Legal Hold */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
            <div className="min-w-0 max-w-2xl">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-pg-text">Legal Hold</span>
                {draft.legalHold && (
                  <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    Active
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-pg-muted">
                Prevents automatic and manual deletion of telemetry and audit records until
                released.
              </p>
              {draft.legalHold && (
                <div className="mt-2.5 flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Legal hold is enabled. Scheduled retention purges and manual deletion are
                    blocked until this switch is turned off and saved.
                  </span>
                </div>
              )}
            </div>
            <ToggleSwitch
              checked={draft.legalHold}
              disabled={isDemoViewer}
              tone="amber"
              label="Toggle legal hold"
              onChange={(next) => {
                setDraft((prev) => ({ ...prev, legalHold: next }));
                setNotice(null);
              }}
            />
          </div>

          {/* PII & Secret Redaction */}
          <div className="space-y-4 px-4 py-4 sm:px-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 max-w-2xl">
                <span className="text-sm font-medium text-pg-text">PII &amp; Secret Redaction</span>
                <p className="mt-0.5 text-xs text-pg-muted">
                  Automatically scrub sensitive patterns from ingested logs, trace attributes, and
                  diagnostic previews.
                </p>
              </div>
              <ToggleSwitch
                checked={draft.piiRedactionEnabled}
                disabled={isDemoViewer}
                label="Toggle PII and secret redaction"
                onChange={(next) => {
                  setDraft((prev) => ({ ...prev, piiRedactionEnabled: next }));
                  setNotice(null);
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  { key: 'emails', label: 'Emails', hint: 'name@domain.com' },
                  { key: 'apiKeys', label: 'API Keys & Tokens', hint: 'sk_live_…, Bearer …' },
                  { key: 'creditCards', label: 'Credit Cards', hint: '13–19 digit PANs' },
                  { key: 'ipAddresses', label: 'IP Addresses', hint: 'IPv4 / IPv6 addresses' },
                ] as const
              ).map((item) => {
                const enabled = draft.piiRedactionEnabled && draft.redactionRules[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2.5 transition-colors ${
                      !draft.piiRedactionEnabled
                        ? 'border-pg-border bg-pg-bg/50 opacity-50'
                        : enabled
                          ? 'border-pg-accent/30 bg-pg-accent/5'
                          : 'border-pg-border bg-pg-bg'
                    } ${isDemoViewer || !draft.piiRedactionEnabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-pg-text">{item.label}</div>
                      <div className="truncate text-[11px] text-pg-subtle">{item.hint}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.redactionRules[item.key]}
                      disabled={isDemoViewer || !draft.piiRedactionEnabled}
                      onChange={(e) => updateRedactionRule(item.key, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 accent-[var(--pg-accent)]"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Interactive Test Redaction */}
          <div className="space-y-3 px-4 py-4 sm:px-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-pg-text">Test Redaction</h3>
                <p className="text-[11px] text-pg-muted">
                  Paste sample log text to verify live masking rules immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSampleInput(REDACTION_SAMPLE_TEXT)}
                className="text-[11px] font-medium text-pg-accent hover:underline cursor-pointer"
              >
                Reset sample
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div>
                <label
                  htmlFor="redaction-preview-input"
                  className="mb-1 block text-[11px] font-medium text-pg-subtle"
                >
                  Sample input
                </label>
                <textarea
                  id="redaction-preview-input"
                  rows={3}
                  value={sampleInput}
                  onChange={(e) => setSampleInput(e.target.value)}
                  placeholder="Paste a log line containing emails, tokens, card numbers, or IPs…"
                  className="w-full rounded-md border border-pg-border bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-pg-accent focus:ring-1 focus:ring-pg-accent"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-pg-subtle">
                  <span>Masked output</span>
                  {redacting && <span>Checking…</span>}
                </div>
                <div
                  className="min-h-[76px] w-full break-all rounded-md border border-pg-border bg-pg-elevated/60 px-3 py-2 font-mono text-xs text-pg-text"
                  aria-live="polite"
                >
                  {redactError ? (
                    <span className="text-rose-500 dark:text-rose-400">{redactError}</span>
                  ) : redactedOutput ? (
                    redactedOutput
                  ) : (
                    <span className="text-pg-subtle">Enter text on the left to preview output.</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Security & Compliance Framework Readiness Card */}
      <section className="rounded-lg border border-pg-border bg-pg-surface">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-pg-border px-4 py-4 sm:px-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-pg-accent" />
              <h2 className="text-sm font-semibold text-pg-text">
                Security &amp; Compliance Framework Readiness
              </h2>
            </div>
            <p className="mt-1 text-xs text-pg-muted">
              Live posture evaluated from your current retention windows, redaction settings, access
              controls, and audit configuration.
              {statusData?.evaluatedAt && (
                <span className="text-pg-subtle">
                  {' '}
                  · Last evaluated {formatTimestamp(statusData.evaluatedAt)}
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadData(true)}
            className={`${pageButtonSecondary} cursor-pointer`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Framework Tiles */}
        <div className="p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {frameworks.map((fw) => {
              const pct = Math.max(0, Math.min(100, Math.round(fw.readinessPct ?? 0)));
              const pass = fw.passingCount ?? fw.passCount ?? fw.passed ?? 0;
              const warn = fw.warningCount ?? fw.warnCount ?? fw.warned ?? 0;
              const action = fw.actionRequiredCount ?? fw.failCount ?? fw.failed ?? 0;
              const barColor =
                pct >= 85 ? 'bg-emerald-500' : pct >= 60 ? 'bg-amber-500' : 'bg-rose-500';
              return (
                <div
                  key={fw.id}
                  className="rounded-md border border-pg-border bg-pg-bg p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-pg-text">
                      {fw.name || formatFrameworkLabel(fw.id)}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-pg-text">{pct}%</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pg-elevated">
                    <div
                      className={`h-full rounded-full transition-all ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                    <span className="text-emerald-600 dark:text-emerald-400">{pass} pass</span>
                    <span className="text-amber-600 dark:text-amber-400">{warn} warn</span>
                    <span className="text-rose-600 dark:text-rose-400">{action} action</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-y border-pg-border bg-pg-elevated/40 px-4 py-2.5 sm:px-5">
          {(
            [
              { id: 'all', label: 'All', count: checkCounts.all },
              { id: 'action', label: 'Action Required', count: checkCounts.action },
              { id: 'warn', label: 'Warning', count: checkCounts.warn },
              { id: 'pass', label: 'Passing', count: checkCounts.pass },
            ] as const
          ).map((f) => {
            const active = checkFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setCheckFilter(f.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-pg-accent/40 bg-pg-accent/10 text-pg-accent'
                    : 'border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                }`}
              >
                <span>{f.label}</span>
                <span className="rounded bg-pg-surface px-1.5 py-0.5 text-[10px] tabular-nums text-pg-subtle">
                  {f.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Control checklist table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-pg-border text-[11px] font-medium uppercase tracking-wider text-pg-subtle">
                <th className="px-4 py-2.5 sm:px-5">Status</th>
                <th className="px-3 py-2.5">Control</th>
                <th className="px-3 py-2.5">Detail</th>
                <th className="px-3 py-2.5">Frameworks</th>
                <th className="px-4 py-2.5 text-right sm:px-5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pg-border">
              {filteredChecks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-pg-muted sm:px-5">
                    No controls match this filter.
                  </td>
                </tr>
              ) : (
                filteredChecks.map((check) => {
                  const norm = normalizeCheckStatus(check.status);
                  const title = check.title ?? check.name ?? check.label ?? check.id;
                  const detail = check.detail ?? check.description ?? '';
                  return (
                    <tr key={check.id} className="align-top hover:bg-pg-hover/50">
                      <td className="whitespace-nowrap px-4 py-3 sm:px-5">
                        {norm === 'pass' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            Pass
                          </span>
                        ) : norm === 'warn' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="h-3 w-3" />
                            Warning
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-400">
                            <XCircle className="h-3 w-3" />
                            Action Required
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-medium text-pg-text">{title}</td>
                      <td className="max-w-md px-3 py-3 leading-relaxed text-pg-muted">
                        {detail}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(check.frameworks ?? []).map((fw) => (
                            <span
                              key={fw}
                              className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 text-[10px] font-medium text-pg-muted"
                            >
                              {formatFrameworkLabel(fw)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                        {check.remediationPath ? (
                          <Link
                            to={check.remediationPath}
                            className="inline-flex items-center gap-1 text-xs font-medium text-pg-accent hover:underline"
                          >
                            <span>Configure</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        ) : (
                          <span className="text-pg-subtle">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export default RetentionCompliancePanel;
