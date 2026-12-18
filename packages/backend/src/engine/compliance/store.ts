import fs from 'node:fs';
import path from 'node:path';
import { store } from '../../store.js';
import { DEFAULT_PII_REDACTION } from './redact.js';
import {
  ComplianceError,
  type FrameworkId,
  type PiiRedactionConfig,
  type RetentionPolicy,
  type RetentionPolicyPatch,
  type RetentionPurgeResult,
  type RetentionPurgeStats,
  type StorageSnapshot,
  VALID_FRAMEWORK_SET,
} from './types.js';

const MS_PER_DAY = 86_400_000;
const SCHEDULER_INTERVAL_MS = 15 * 60 * 1000;

interface PersistedRetentionFile {
  policy: RetentionPolicy;
  stats: RetentionPurgeStats;
}

let cachedFilePath: string | null = null;
let cachedPolicy: RetentionPolicy | null = null;
let cachedStats: RetentionPurgeStats | null = null;
let retentionTimer: NodeJS.Timeout | null = null;

export function getRetentionFilePath(): string {
  const dataDir = process.env.DATA_DIR || './data';
  return path.resolve(dataDir, 'retention-policy.json');
}

export function createDefaultRetentionPolicy(updatedBy = 'system'): RetentionPolicy {
  return {
    logsRetentionDays: 15,
    tracesRetentionDays: 15,
    metricsRetentionDays: 30,
    auditRetentionDays: 365,
    legalHold: false,
    piiRedaction: { ...DEFAULT_PII_REDACTION },
    activeFrameworkTargets: ['soc2', 'iso27001', 'gdpr'],
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
}

function createDefaultPurgeStats(): RetentionPurgeStats {
  return {
    lastPurgeAt: null,
    totalPurgedLogs: 0,
    totalPurgedTraces: 0,
    totalPurgedMetrics: 0,
    totalPurgedAudit: 0,
  };
}

function validateIntegerDays(
  value: unknown,
  field: string,
  min: number,
  max: number
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ComplianceError(400, `${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function validateBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ComplianceError(400, `${field} must be a boolean`);
  }
  return value;
}

function normalizePiiRedaction(
  raw: Partial<PiiRedactionConfig> | undefined,
  base: PiiRedactionConfig
): PiiRedactionConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...base };
  }
  return {
    enabled:
      raw.enabled !== undefined
        ? validateBoolean(raw.enabled, 'piiRedaction.enabled')
        : base.enabled,
    redactEmails:
      raw.redactEmails !== undefined
        ? validateBoolean(raw.redactEmails, 'piiRedaction.redactEmails')
        : base.redactEmails,
    redactTokens:
      raw.redactTokens !== undefined
        ? validateBoolean(raw.redactTokens, 'piiRedaction.redactTokens')
        : base.redactTokens,
    redactCreditCards:
      raw.redactCreditCards !== undefined
        ? validateBoolean(raw.redactCreditCards, 'piiRedaction.redactCreditCards')
        : base.redactCreditCards,
    redactIpAddresses:
      raw.redactIpAddresses !== undefined
        ? validateBoolean(raw.redactIpAddresses, 'piiRedaction.redactIpAddresses')
        : base.redactIpAddresses,
  };
}

function normalizeFrameworkTargets(value: unknown): FrameworkId[] {
  if (!Array.isArray(value)) {
    throw new ComplianceError(400, 'activeFrameworkTargets must be an array');
  }
  const seen = new Set<FrameworkId>();
  const result: FrameworkId[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !VALID_FRAMEWORK_SET.has(item as FrameworkId)) {
      throw new ComplianceError(400, `Unsupported compliance framework target: ${String(item)}`);
    }
    const id = item as FrameworkId;
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

function safeLoadPolicy(raw: unknown): RetentionPolicy {
  const defaults = createDefaultRetentionPolicy();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const tryInt = (val: unknown, min: number, max: number, fallback: number): number =>
    typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max ? val : fallback;

  const piiRaw =
    obj.piiRedaction && typeof obj.piiRedaction === 'object'
      ? (obj.piiRedaction as Record<string, unknown>)
      : {};

  const targetsRaw = Array.isArray(obj.activeFrameworkTargets)
    ? obj.activeFrameworkTargets.filter(
        (item): item is FrameworkId =>
          typeof item === 'string' && VALID_FRAMEWORK_SET.has(item as FrameworkId)
      )
    : defaults.activeFrameworkTargets;

  return {
    logsRetentionDays: tryInt(obj.logsRetentionDays, 1, 3650, defaults.logsRetentionDays),
    tracesRetentionDays: tryInt(obj.tracesRetentionDays, 1, 3650, defaults.tracesRetentionDays),
    metricsRetentionDays: tryInt(obj.metricsRetentionDays, 1, 3650, defaults.metricsRetentionDays),
    auditRetentionDays: tryInt(obj.auditRetentionDays, 30, 3650, defaults.auditRetentionDays),
    legalHold: typeof obj.legalHold === 'boolean' ? obj.legalHold : defaults.legalHold,
    piiRedaction: {
      enabled: typeof piiRaw.enabled === 'boolean' ? piiRaw.enabled : DEFAULT_PII_REDACTION.enabled,
      redactEmails:
        typeof piiRaw.redactEmails === 'boolean'
          ? piiRaw.redactEmails
          : DEFAULT_PII_REDACTION.redactEmails,
      redactTokens:
        typeof piiRaw.redactTokens === 'boolean'
          ? piiRaw.redactTokens
          : DEFAULT_PII_REDACTION.redactTokens,
      redactCreditCards:
        typeof piiRaw.redactCreditCards === 'boolean'
          ? piiRaw.redactCreditCards
          : DEFAULT_PII_REDACTION.redactCreditCards,
      redactIpAddresses:
        typeof piiRaw.redactIpAddresses === 'boolean'
          ? piiRaw.redactIpAddresses
          : DEFAULT_PII_REDACTION.redactIpAddresses,
    },
    activeFrameworkTargets: [...new Set(targetsRaw)],
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : defaults.updatedAt,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : defaults.updatedBy,
  };
}

function safeLoadStats(raw: unknown): RetentionPurgeStats {
  const defaults = createDefaultPurgeStats();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const tryCount = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

  return {
    lastPurgeAt: typeof obj.lastPurgeAt === 'string' ? obj.lastPurgeAt : null,
    totalPurgedLogs: tryCount(obj.totalPurgedLogs),
    totalPurgedTraces: tryCount(obj.totalPurgedTraces),
    totalPurgedMetrics: tryCount(obj.totalPurgedMetrics),
    totalPurgedAudit: tryCount(obj.totalPurgedAudit),
  };
}

function persistState(): void {
  const filePath = getRetentionFilePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const payload: PersistedRetentionFile = {
    policy: cachedPolicy ?? createDefaultRetentionPolicy(),
    stats: cachedStats ?? createDefaultPurgeStats(),
  };

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore on filesystems that disallow chmod
  }
}

function ensureLoaded(): { policy: RetentionPolicy; stats: RetentionPurgeStats } {
  const filePath = getRetentionFilePath();
  if (cachedFilePath !== filePath || !cachedPolicy || !cachedStats) {
    cachedFilePath = filePath;
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
        cachedPolicy = safeLoadPolicy(parsed.policy);
        cachedStats = safeLoadStats(parsed.stats);
      } catch {
        cachedPolicy = createDefaultRetentionPolicy();
        cachedStats = createDefaultPurgeStats();
      }
    } else {
      cachedPolicy = createDefaultRetentionPolicy();
      cachedStats = createDefaultPurgeStats();
    }
  }
  return { policy: cachedPolicy, stats: cachedStats };
}

export function clonePolicy(policy: RetentionPolicy): RetentionPolicy {
  return {
    ...policy,
    piiRedaction: { ...policy.piiRedaction },
    activeFrameworkTargets: [...policy.activeFrameworkTargets],
  };
}

export function getRetentionPolicy(): RetentionPolicy {
  return clonePolicy(ensureLoaded().policy);
}

export function getRetentionStats(): RetentionPurgeStats {
  return { ...ensureLoaded().stats };
}

export function updateRetentionPolicy(
  patch: RetentionPolicyPatch,
  updatedBy = 'system'
): RetentionPolicy {
  if (!patch || typeof patch !== 'object') {
    throw new ComplianceError(400, 'Policy update body must be a JSON object');
  }

  const { policy } = ensureLoaded();
  const next: RetentionPolicy = clonePolicy(policy);

  if (patch.logsRetentionDays !== undefined) {
    next.logsRetentionDays = validateIntegerDays(
      patch.logsRetentionDays,
      'logsRetentionDays',
      1,
      3650
    );
  }
  if (patch.tracesRetentionDays !== undefined) {
    next.tracesRetentionDays = validateIntegerDays(
      patch.tracesRetentionDays,
      'tracesRetentionDays',
      1,
      3650
    );
  }
  if (patch.metricsRetentionDays !== undefined) {
    next.metricsRetentionDays = validateIntegerDays(
      patch.metricsRetentionDays,
      'metricsRetentionDays',
      1,
      3650
    );
  }
  if (patch.auditRetentionDays !== undefined) {
    next.auditRetentionDays = validateIntegerDays(
      patch.auditRetentionDays,
      'auditRetentionDays',
      30,
      3650
    );
  }
  if (patch.legalHold !== undefined) {
    next.legalHold = validateBoolean(patch.legalHold, 'legalHold');
  }
  if (patch.piiRedaction !== undefined) {
    next.piiRedaction = normalizePiiRedaction(patch.piiRedaction, next.piiRedaction);
  }
  if (patch.activeFrameworkTargets !== undefined) {
    next.activeFrameworkTargets = normalizeFrameworkTargets(patch.activeFrameworkTargets);
  }

  next.updatedAt = new Date().toISOString();
  next.updatedBy = updatedBy;

  cachedPolicy = next;
  persistState();
  return clonePolicy(next);
}

export function getStorageSnapshot(): StorageSnapshot {
  const logsCount = store.logs.length;
  const tracesCount = store.traces.length;
  const metricPointsCount = store.metricSeries.length;

  // Conservative rough byte estimate for single-node in-memory telemetry buffers
  let estimatedBytes = metricPointsCount * 160;
  for (const log of store.logs) {
    estimatedBytes += 128 + (log.message?.length ?? 0) * 2;
  }
  for (const trace of store.traces) {
    estimatedBytes += 256 + (trace.spans?.length ?? 0) * 220;
  }

  return {
    logsCount,
    tracesCount,
    metricPointsCount,
    estimatedBytes,
    mode: 'single-node',
  };
}

export function enforceRetentionNow(_options?: { force?: boolean }): RetentionPurgeResult {
  const { policy, stats } = ensureLoaded();
  const executedAt = new Date().toISOString();

  if (policy.legalHold) {
    return {
      skipped: true,
      reason: 'legal_hold',
      purgedLogs: 0,
      purgedTraces: 0,
      purgedMetrics: 0,
      purgedAudit: 0,
      executedAt,
    };
  }

  const nowMs = Date.now();
  const logsCutoff = nowMs - policy.logsRetentionDays * MS_PER_DAY;
  const tracesCutoff = nowMs - policy.tracesRetentionDays * MS_PER_DAY;
  const metricsCutoff = nowMs - policy.metricsRetentionDays * MS_PER_DAY;

  const prevLogs = store.logs.length;
  store.logs = store.logs.filter((entry) => {
    const parsed = Date.parse(entry.timestamp);
    return Number.isNaN(parsed) || parsed >= logsCutoff;
  });
  const purgedLogs = prevLogs - store.logs.length;

  const prevTraces = store.traces.length;
  store.traces = store.traces.filter((entry) => entry.startTimeMs >= tracesCutoff);
  const purgedTraces = prevTraces - store.traces.length;

  const prevMetrics = store.metricSeries.length;
  store.metricSeries = store.metricSeries.filter((entry) => entry.ts >= metricsCutoff);
  const purgedMetrics = prevMetrics - store.metricSeries.length;

  // Audit logs remain retained in IAM store (single-node ring buffer capped at 1000 events)
  const purgedAudit = 0;

  stats.lastPurgeAt = executedAt;
  stats.totalPurgedLogs += purgedLogs;
  stats.totalPurgedTraces += purgedTraces;
  stats.totalPurgedMetrics += purgedMetrics;
  stats.totalPurgedAudit += purgedAudit;
  cachedStats = stats;

  persistState();

  return {
    skipped: false,
    purgedLogs,
    purgedTraces,
    purgedMetrics,
    purgedAudit,
    executedAt,
  };
}

export function startRetentionScheduler(): void {
  if (retentionTimer) return;
  retentionTimer = setInterval(() => {
    try {
      enforceRetentionNow();
    } catch (err) {
      console.error('[PulseGrid Compliance] Retention purge scheduler error:', err);
    }
  }, SCHEDULER_INTERVAL_MS);
  retentionTimer.unref();
}

export function stopRetentionScheduler(): void {
  if (retentionTimer) {
    clearInterval(retentionTimer);
    retentionTimer = null;
  }
}

export function __resetComplianceCacheForTests(): void {
  cachedFilePath = null;
  cachedPolicy = null;
  cachedStats = null;
}
