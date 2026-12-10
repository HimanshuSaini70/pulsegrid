import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../store.js';
import {
  ExtendedSloConfig,
  MinuteBucket,
  ServiceHistoryRecord,
  SloHistoryPoint,
  SloHistoryRange,
  SloHistoryResponse,
  SloServiceSummary,
} from './sloTypes.js';

export const LATENCY_BOUNDS_MS = [
  25,
  50,
  100,
  200,
  250,
  300,
  500,
  750,
  1000,
  1500,
  2000,
  2500,
  5000,
  10000,
  Infinity,
] as const;

export const BUCKET_COUNT = LATENCY_BOUNDS_MS.length; // 15
export const RETENTION_MINUTES = 30 * 24 * 60; // 43200 (30 days)
export const MAX_TRACKED_SERVICES = 50;
const FLUSH_INTERVAL_MS = 60_000;

interface PersistedServiceBuckets {
  lastSeenMs: number;
  minutes: Array<{
    m: number;
    total: number;
    errors: number;
    buckets: number[];
  }>;
}

interface PersistedSloHistory {
  version: 1;
  savedAt: string;
  services: Record<string, PersistedServiceBuckets>;
}

const serviceHistory = new Map<string, ServiceHistoryRecord>();
let initialized = false;
let dirty = false;
let flushTimer: NodeJS.Timeout | null = null;
let lastPruneMin = 0;

function getHistoryFilePath(): string {
  return path.join(DATA_DIR, 'slo-history.json');
}

function getBucketIndexForDuration(durationMs: number): number {
  const d = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  for (let i = 0; i < BUCKET_COUNT - 1; i += 1) {
    if (d <= LATENCY_BOUNDS_MS[i]) {
      return i;
    }
  }
  return BUCKET_COUNT - 1;
}

/**
 * Snap a latency SLO threshold down to the largest finite histogram bound <= thresholdMs
 * (minimum 25ms if thresholdMs < 25).
 */
export function snapLatencyThreshold(thresholdMs: number): {
  effectiveThresholdMs: number;
  bucketIndex: number;
} {
  const raw = Number.isFinite(thresholdMs) && thresholdMs > 0 ? thresholdMs : 250;
  if (raw < LATENCY_BOUNDS_MS[0]) {
    return { effectiveThresholdMs: LATENCY_BOUNDS_MS[0], bucketIndex: 0 };
  }
  let chosenIdx = 0;
  for (let i = 0; i < BUCKET_COUNT - 1; i += 1) {
    if (LATENCY_BOUNDS_MS[i] <= raw) {
      chosenIdx = i;
    } else {
      break;
    }
  }
  return {
    effectiveThresholdMs: LATENCY_BOUNDS_MS[chosenIdx],
    bucketIndex: chosenIdx,
  };
}

function pruneExpiredBuckets(nowMs = Date.now()): void {
  const currentMin = Math.floor(nowMs / 60_000);
  const cutoffMin = currentMin - RETENTION_MINUTES;
  for (const record of serviceHistory.values()) {
    for (const minKey of record.minutes.keys()) {
      if (minKey < cutoffMin) {
        record.minutes.delete(minKey);
        dirty = true;
      }
    }
  }
  lastPruneMin = currentMin;
}

function evictLeastRecentlySeenIfNeeded(): void {
  while (serviceHistory.size > MAX_TRACKED_SERVICES) {
    let oldestName: string | null = null;
    let oldestSeen = Infinity;
    for (const [name, rec] of serviceHistory.entries()) {
      if (rec.lastSeenMs < oldestSeen) {
        oldestSeen = rec.lastSeenMs;
        oldestName = name;
      }
    }
    if (oldestName !== null) {
      serviceHistory.delete(oldestName);
      dirty = true;
    } else {
      break;
    }
  }
}

function loadFromDisk(): void {
  const filePath = getHistoryFilePath();
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedSloHistory>;
    if (!parsed || typeof parsed !== 'object' || !parsed.services) return;

    const currentMin = Math.floor(Date.now() / 60_000);
    const cutoffMin = currentMin - RETENTION_MINUTES;

    for (const [svcName, svcData] of Object.entries(parsed.services)) {
      if (!svcName || !svcData || !Array.isArray(svcData.minutes)) continue;
      const minutes = new Map<number, MinuteBucket>();
      let maxBucketTs = 0;

      for (const item of svcData.minutes) {
        if (
          !item ||
          typeof item.m !== 'number' ||
          item.m < cutoffMin ||
          typeof item.total !== 'number' ||
          typeof item.errors !== 'number' ||
          !Array.isArray(item.buckets)
        ) {
          continue;
        }
        const normalizedBuckets = new Array<number>(BUCKET_COUNT).fill(0);
        for (let i = 0; i < BUCKET_COUNT; i += 1) {
          const val = Number(item.buckets[i] ?? 0);
          normalizedBuckets[i] = Number.isFinite(val) && val > 0 ? val : 0;
        }
        minutes.set(item.m, {
          m: item.m,
          total: Math.max(0, item.total),
          errors: Math.max(0, item.errors),
          buckets: normalizedBuckets,
        });
        if (item.m * 60_000 > maxBucketTs) {
          maxBucketTs = item.m * 60_000;
        }
      }

      const lastSeenMs =
        typeof svcData.lastSeenMs === 'number' && Number.isFinite(svcData.lastSeenMs)
          ? svcData.lastSeenMs
          : maxBucketTs || Date.now();

      serviceHistory.set(svcName, { lastSeenMs, minutes });
    }

    evictLeastRecentlySeenIfNeeded();
  } catch (err) {
    console.error('[PulseGrid SLO Recorder] Failed to load slo-history.json:', err);
  }
}

/**
 * Initialize the SLO event recorder: loads persisted 1-minute buckets from disk
 * and starts the 60s periodic atomic flush timer.
 */
export function initSloRecorder(): void {
  if (initialized) return;
  initialized = true;
  loadFromDisk();

  if (flushTimer) clearInterval(flushTimer);
  flushTimer = setInterval(() => {
    if (dirty) {
      flushSloHistory();
    }
  }, FLUSH_INTERVAL_MS);
  flushTimer.unref();
}

export function stopSloRecorder(): void {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (dirty) {
    flushSloHistory();
  }
}

/**
 * Atomically persist all 1-minute service SLI buckets to DATA_DIR/slo-history.json.
 */
export function flushSloHistory(): void {
  pruneExpiredBuckets();
  const filePath = getHistoryFilePath();
  const dir = path.dirname(filePath);
  const servicesObj: Record<string, PersistedServiceBuckets> = {};

  for (const [name, rec] of serviceHistory.entries()) {
    const minutes = Array.from(rec.minutes.values())
      .sort((a, b) => a.m - b.m)
      .map((b) => ({
        m: b.m,
        total: b.total,
        errors: b.errors,
        buckets: b.buckets,
      }));
    servicesObj[name] = {
      lastSeenMs: rec.lastSeenMs,
      minutes,
    };
  }

  const payload: PersistedSloHistory = {
    version: 1,
    savedAt: new Date().toISOString(),
    services: servicesObj,
  };

  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
    fs.renameSync(tmpPath, filePath);
    dirty = false;
  } catch (err) {
    console.error('[PulseGrid SLO Recorder] Failed to flush slo-history.json:', err);
  }
}

/**
 * Record a single request event for a service into 1-minute buckets.
 */
export function recordRequest(
  service: string,
  durationMs: number,
  isError: boolean,
  tsMs = Date.now()
): void {
  initSloRecorder();
  const cleanService = service.trim();
  if (!cleanService) return;

  const ts = Number.isFinite(tsMs) ? tsMs : Date.now();
  const currentMin = Math.floor(Date.now() / 60_000);
  const bucketMin = Math.floor(ts / 60_000);
  if (bucketMin < currentMin - RETENTION_MINUTES) {
    return;
  }

  let rec = serviceHistory.get(cleanService);
  if (!rec) {
    rec = {
      lastSeenMs: ts,
      minutes: new Map<number, MinuteBucket>(),
    };
    serviceHistory.set(cleanService, rec);
    evictLeastRecentlySeenIfNeeded();
  } else if (ts > rec.lastSeenMs) {
    rec.lastSeenMs = ts;
  }

  let mb = rec.minutes.get(bucketMin);
  if (!mb) {
    mb = {
      m: bucketMin,
      total: 0,
      errors: 0,
      buckets: new Array<number>(BUCKET_COUNT).fill(0),
    };
    rec.minutes.set(bucketMin, mb);
  }

  mb.total += 1;
  if (isError) {
    mb.errors += 1;
  }
  const idx = getBucketIndexForDuration(durationMs);
  mb.buckets[idx] += 1;
  dirty = true;

  if (currentMin > lastPruneMin) {
    pruneExpiredBuckets();
  }
}

function getBadCountFromBucket(
  bucket: MinuteBucket,
  type: 'availability' | 'latency',
  latencyBucketIdx: number
): number {
  if (type === 'availability') {
    return bucket.errors;
  }
  let good = 0;
  for (let i = 0; i <= latencyBucketIdx; i += 1) {
    good += bucket.buckets[i];
  }
  return Math.max(0, bucket.total - good);
}

/**
 * Aggregate total/good/bad events for a service over the last `windowMinutes` minutes.
 */
export function queryWindowCounts(
  service: string,
  windowMinutes: number,
  type: 'availability' | 'latency',
  latencyBucketIdx = 0,
  nowMs = Date.now()
): {
  total: number;
  good: number;
  bad: number;
  earliestMin: number | null;
} {
  initSloRecorder();
  const rec = serviceHistory.get(service);
  if (!rec || rec.minutes.size === 0) {
    return { total: 0, good: 0, bad: 0, earliestMin: null };
  }

  const endMin = Math.floor(nowMs / 60_000);
  const startMin = endMin - Math.max(1, windowMinutes) + 1;

  let total = 0;
  let bad = 0;
  let earliestMin: number | null = null;

  for (const mb of rec.minutes.values()) {
    if (mb.m < startMin || mb.m > endMin || mb.total <= 0) continue;
    total += mb.total;
    bad += getBadCountFromBucket(mb, type, latencyBucketIdx);
    if (earliestMin === null || mb.m < earliestMin) {
      earliestMin = mb.m;
    }
  }

  const good = Math.max(0, total - bad);
  return { total, good, bad, earliestMin };
}

const HISTORY_RANGE_CONFIG: Record<
  SloHistoryRange,
  { durationMinutes: number; stepSec: number }
> = {
  '1h': { durationMinutes: 60, stepSec: 60 },
  '24h': { durationMinutes: 24 * 60, stepSec: 900 },
  '7d': { durationMinutes: 7 * 24 * 60, stepSec: 7200 },
  '30d': { durationMinutes: 30 * 24 * 60, stepSec: 43200 },
};

/**
 * Build downsampled time-series history points for an SLO over 1h | 24h | 7d | 30d.
 */
export function querySloHistory(
  slo: ExtendedSloConfig,
  range: SloHistoryRange,
  nowMs = Date.now()
): SloHistoryResponse {
  initSloRecorder();
  const cfg = HISTORY_RANGE_CONFIG[range];
  const stepMinutes = Math.max(1, Math.round(cfg.stepSec / 60));
  const numPoints = Math.ceil(cfg.durationMinutes / stepMinutes);

  const endMin = Math.floor(nowMs / 60_000);
  const rangeStartMin = endMin - numPoints * stepMinutes + 1;

  const latencyBucketIdx =
    slo.type === 'latency'
      ? snapLatencyThreshold(slo.thresholdMs ?? 250).bucketIndex
      : 0;
  const sloWindowMinutes = Math.max(1, (slo.windowDays || 28) * 24 * 60);
  const minNeededMin = rangeStartMin - sloWindowMinutes;
  const allowedErrorRatio = Math.max(1e-9, 1 - slo.targetPercent / 100);

  const rec = serviceHistory.get(slo.service);
  const sortedBuckets: MinuteBucket[] = [];
  if (rec) {
    for (const mb of rec.minutes.values()) {
      if (mb.m >= minNeededMin && mb.m <= endMin && mb.total > 0) {
        sortedBuckets.push(mb);
      }
    }
    sortedBuckets.sort((a, b) => a.m - b.m);
  }

  const n = sortedBuckets.length;
  const mins = new Array<number>(n);
  const prefTotal = new Array<number>(n + 1).fill(0);
  const prefBad = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) {
    const mb = sortedBuckets[i];
    mins[i] = mb.m;
    prefTotal[i + 1] = prefTotal[i] + mb.total;
    prefBad[i + 1] = prefBad[i] + getBadCountFromBucket(mb, slo.type, latencyBucketIdx);
  }

  // Index of first element >= target
  const lowerBound = (target: number): number => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (mins[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  // Index of first element > target
  const upperBound = (target: number): number => {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (mins[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const sumRange = (fromMin: number, toMin: number): { total: number; bad: number } => {
    if (n === 0 || toMin < fromMin) return { total: 0, bad: 0 };
    const l = lowerBound(fromMin);
    const r = upperBound(toMin);
    return {
      total: prefTotal[r] - prefTotal[l],
      bad: prefBad[r] - prefBad[l],
    };
  };

  const points: SloHistoryPoint[] = [];
  for (let i = 0; i < numPoints; i += 1) {
    const stepStartMin = rangeStartMin + i * stepMinutes;
    const stepEndMin = stepStartMin + stepMinutes - 1;
    const ts = stepEndMin * 60_000;

    const stepAgg = sumRange(stepStartMin, stepEndMin);
    const sli =
      stepAgg.total > 0
        ? Number((((stepAgg.total - stepAgg.bad) / stepAgg.total) * 100).toFixed(3))
        : null;

    const rolling1h = sumRange(stepEndMin - 59, stepEndMin);
    const burnRate1h =
      rolling1h.total >= 10
        ? Number(((rolling1h.bad / rolling1h.total) / allowedErrorRatio).toFixed(2))
        : null;

    const rollingWindow = sumRange(stepEndMin - sloWindowMinutes + 1, stepEndMin);
    let errorBudgetRemainingPercent = 100;
    if (rollingWindow.total > 0) {
      const consumedRatio = (rollingWindow.bad / rollingWindow.total) / allowedErrorRatio;
      errorBudgetRemainingPercent = Number(
        Math.max(0, Math.min(100, (1 - consumedRatio) * 100)).toFixed(2)
      );
    }

    points.push({
      ts,
      sli,
      errorBudgetRemainingPercent,
      burnRate1h,
      totalEvents: stepAgg.total,
      badEvents: stepAgg.bad,
    });
  }

  return {
    stepSec: cfg.stepSec,
    points,
  };
}

function computeHistogramP95(buckets: number[], total: number): number {
  if (total <= 0) return 0;
  const targetRank = 0.95 * total;
  let cumulative = 0;
  for (let i = 0; i < BUCKET_COUNT; i += 1) {
    const count = buckets[i];
    if (count <= 0) continue;
    const prevCumulative = cumulative;
    cumulative += count;
    if (cumulative >= targetRank) {
      if (i === BUCKET_COUNT - 1) {
        return LATENCY_BOUNDS_MS[BUCKET_COUNT - 2]; // Cap finite p95 at 10000ms
      }
      const upper = LATENCY_BOUNDS_MS[i];
      const lower = i === 0 ? 0 : LATENCY_BOUNDS_MS[i - 1];
      const frac = Math.min(1, Math.max(0, (targetRank - prevCumulative) / count));
      return Number((lower + frac * (upper - lower)).toFixed(1));
    }
  }
  return 0;
}

/**
 * Summarize per-service last-1h request volume, error rate, and p95 latency from 1-minute buckets.
 */
export function getSloServicesSummary(nowMs = Date.now()): SloServiceSummary[] {
  initSloRecorder();
  const endMin = Math.floor(nowMs / 60_000);
  const startMin = endMin - 59;
  const summaries: SloServiceSummary[] = [];

  for (const [name, rec] of serviceHistory.entries()) {
    let total = 0;
    let errors = 0;
    const aggBuckets = new Array<number>(BUCKET_COUNT).fill(0);

    for (const mb of rec.minutes.values()) {
      if (mb.m < startMin || mb.m > endMin || mb.total <= 0) continue;
      total += mb.total;
      errors += mb.errors;
      for (let i = 0; i < BUCKET_COUNT; i += 1) {
        aggBuckets[i] += mb.buckets[i];
      }
    }

    const errorRateLast1h =
      total > 0 ? Number(((errors / total) * 100).toFixed(2)) : 0;
    const p95MsLast1h = computeHistogramP95(aggBuckets, total);

    summaries.push({
      name,
      eventsLast1h: total,
      errorRateLast1h,
      p95MsLast1h,
    });
  }

  summaries.sort((a, b) => {
    if (b.eventsLast1h !== a.eventsLast1h) return b.eventsLast1h - a.eventsLast1h;
    return a.name.localeCompare(b.name);
  });

  return summaries;
}
