import { store } from '../../store.js';
import { evaluateSlos } from '../sloEngine.js';
import type {
  AggregationType,
  CatalogLabelValues,
  DashboardCatalogResponse,
  MetricDefinition,
  TimeRangeKey,
  TimeseriesQueryInput,
  TimeseriesQueryResult,
  TimeseriesSeriesResult,
} from './types.js';

export const STEP_SEC = 10;
export const STEP_MS = STEP_SEC * 1000;
export const BUFFER_LEN = 2160; // 6 hours * 3600 / 10
export const EVICTION_IDLE_MS = 30 * 60 * 1000; // 1_800_000 ms
export const MAX_SERIES = 1500;
export const MAX_QUERY_SERIES = 50;

export const VALID_RANGES = new Set<TimeRangeKey>(['5m', '15m', '1h', '3h', '6h']);
export const VALID_AGGS = new Set<AggregationType>(['avg', 'sum', 'max', 'min']);

const RANGE_DURATION_SEC: Record<TimeRangeKey, number> = {
  '5m': 5 * 60,
  '15m': 15 * 60,
  '1h': 60 * 60,
  '3h': 3 * 60 * 60,
  '6h': 6 * 60 * 60,
};

const AUTO_STEP_SEC: Record<TimeRangeKey, number> = {
  '5m': 10,
  '15m': 10,
  '1h': 30,
  '3h': 60,
  '6h': 120,
};

export const METRIC_CATALOG: MetricDefinition[] = [
  // Services
  {
    name: 'service.rps',
    unit: 'req/s',
    description: 'Service request throughput in requests per second',
    labels: ['service'],
  },
  {
    name: 'service.error_rate',
    unit: '%',
    description: 'Service 5xx error percentage',
    labels: ['service'],
  },
  {
    name: 'service.p50_ms',
    unit: 'ms',
    description: 'Service 50th percentile response latency',
    labels: ['service'],
  },
  {
    name: 'service.p95_ms',
    unit: 'ms',
    description: 'Service 95th percentile response latency',
    labels: ['service'],
  },
  {
    name: 'service.p99_ms',
    unit: 'ms',
    description: 'Service 99th percentile response latency',
    labels: ['service'],
  },
  // Host & VMs
  {
    name: 'host.cpu_percent',
    unit: '%',
    description: 'Host CPU utilization percentage',
    labels: ['host'],
  },
  {
    name: 'host.memory_percent',
    unit: '%',
    description: 'Host memory utilization percentage',
    labels: ['host'],
  },
  {
    name: 'host.disk_percent',
    unit: '%',
    description: 'Host root filesystem disk usage percentage',
    labels: ['host'],
  },
  {
    name: 'host.load1',
    unit: 'load',
    description: 'Host 1-minute system load average',
    labels: ['host'],
  },
  // Kubernetes Namespace
  {
    name: 'k8s.namespace.cpu_millicores',
    unit: 'm',
    description: 'Sum of Kubernetes pod CPU usage in a namespace (millicores)',
    labels: ['namespace'],
  },
  {
    name: 'k8s.namespace.memory_mi',
    unit: 'MiB',
    description: 'Sum of Kubernetes pod working-set memory in a namespace (MiB)',
    labels: ['namespace'],
  },
  {
    name: 'k8s.namespace.pods',
    unit: 'pods',
    description: 'Total Kubernetes pods in a namespace',
    labels: ['namespace'],
  },
  {
    name: 'k8s.namespace.restarts',
    unit: 'restarts',
    description: 'Sum of container restarts across pods in a namespace',
    labels: ['namespace'],
  },
  // Kubernetes Pod
  {
    name: 'k8s.pod.cpu_millicores',
    unit: 'm',
    description: 'Kubernetes pod CPU usage in millicores',
    labels: ['namespace', 'pod'],
  },
  {
    name: 'k8s.pod.memory_mi',
    unit: 'MiB',
    description: 'Kubernetes pod working-set memory in MiB',
    labels: ['namespace', 'pod'],
  },
  {
    name: 'k8s.pod.restarts',
    unit: 'restarts',
    description: 'Kubernetes pod cumulative container restarts',
    labels: ['namespace', 'pod'],
  },
  // Kubernetes Cluster
  {
    name: 'k8s.cluster.nodes_ready',
    unit: 'nodes',
    description: 'Number of Ready Kubernetes cluster nodes',
    labels: [],
  },
  {
    name: 'k8s.cluster.pods_running',
    unit: 'pods',
    description: 'Number of running Kubernetes pods across the cluster',
    labels: [],
  },
  // Logs
  {
    name: 'logs.count',
    unit: 'logs',
    description: 'New structured log entries ingested per 10s sampling interval',
    labels: ['service', 'level'],
  },
  // Uptime
  {
    name: 'uptime.latency_ms',
    unit: 'ms',
    description: 'Synthetic uptime probe response latency in milliseconds',
    labels: ['monitor'],
  },
  {
    name: 'uptime.up',
    unit: 'status',
    description: 'Synthetic uptime monitor health state (1 = up, 0 = degraded/down)',
    labels: ['monitor'],
  },
  // SLOs
  {
    name: 'slo.budget_remaining_percent',
    unit: '%',
    description: 'SLO remaining error budget percentage',
    labels: ['slo'],
  },
  {
    name: 'slo.burn_rate_1h',
    unit: 'x',
    description: 'SLO 1-hour error budget burn rate multiplier',
    labels: ['slo'],
  },
  // Alerts
  {
    name: 'alerts.firing',
    unit: 'alerts',
    description: 'Currently firing alert incidents by severity',
    labels: ['severity'],
  },
];

const METRIC_MAP = new Map<string, MetricDefinition>(
  METRIC_CATALOG.map((m) => [m.name, m])
);

export class TimeseriesQueryError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'TimeseriesQueryError';
  }
}

export interface RingSeries {
  key: string;
  metric: string;
  labels: Record<string, string>;
  values: Float64Array;
  headIndex: number;
  headEpoch: number;
  lastUpdatedAt: number;
}

const seriesMap = new Map<string, RingSeries>();
let lastSeenLogIds = new Set<string>();
let lastSampledMs = 0;
let recorderTimer: NodeJS.Timeout | null = null;

function canonicalSeriesKey(metric: string, labels: Record<string, string>): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  return `${metric}\u0000${entries.map(([k, v]) => `${k}=${v}`).join('\u0001')}`;
}

function canonicalLabelsKey(labels: Record<string, string>): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([k, v]) => `${k}=${v}`).join('\u0001');
}

function writeRingValue(series: RingSeries, epoch: number, value: number): void {
  if (series.headEpoch === -1) {
    series.headIndex = 0;
    series.headEpoch = epoch;
    series.values[0] = value;
    return;
  }

  if (epoch === series.headEpoch) {
    series.values[series.headIndex] = value;
    return;
  }

  if (epoch > series.headEpoch) {
    const delta = epoch - series.headEpoch;
    if (delta >= BUFFER_LEN) {
      series.values.fill(Number.NaN);
      series.headIndex = (series.headIndex + delta) % BUFFER_LEN;
      series.headEpoch = epoch;
      series.values[series.headIndex] = value;
      return;
    }

    for (let i = 1; i < delta; i += 1) {
      const idx = (series.headIndex + i) % BUFFER_LEN;
      series.values[idx] = Number.NaN;
    }
    series.headIndex = (series.headIndex + delta) % BUFFER_LEN;
    series.headEpoch = epoch;
    series.values[series.headIndex] = value;
    return;
  }

  // Backfill within ring window
  const age = series.headEpoch - epoch;
  if (age < BUFFER_LEN) {
    const idx = (((series.headIndex - age) % BUFFER_LEN) + BUFFER_LEN) % BUFFER_LEN;
    series.values[idx] = value;
  }
}

export function readRingValue(series: RingSeries, epoch: number): number {
  if (series.headEpoch === -1 || epoch > series.headEpoch) {
    return Number.NaN;
  }
  const age = series.headEpoch - epoch;
  if (age < 0 || age >= BUFFER_LEN) {
    return Number.NaN;
  }
  const idx = (((series.headIndex - age) % BUFFER_LEN) + BUFFER_LEN) % BUFFER_LEN;
  return series.values[idx];
}

function evictOldestIfAtCap(): void {
  while (seriesMap.size >= MAX_SERIES) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, s] of seriesMap.entries()) {
      if (s.lastUpdatedAt < oldestTs) {
        oldestTs = s.lastUpdatedAt;
        oldestKey = k;
      }
    }
    if (oldestKey === null) break;
    seriesMap.delete(oldestKey);
  }
}

export function evictStaleSeries(nowMs: number): number {
  let evicted = 0;
  for (const [key, series] of seriesMap.entries()) {
    if (nowMs - series.lastUpdatedAt >= EVICTION_IDLE_MS) {
      seriesMap.delete(key);
      evicted += 1;
    }
  }
  return evicted;
}

export function recordMetricSample(
  metric: string,
  labels: Record<string, string>,
  nowMs: number,
  value: number,
  updateLastUpdatedAt = true
): void {
  if (!Number.isFinite(value)) return;
  const epoch = Math.floor(nowMs / STEP_MS);
  const key = canonicalSeriesKey(metric, labels);
  let series = seriesMap.get(key);
  if (!series) {
    evictOldestIfAtCap();
    const values = new Float64Array(BUFFER_LEN);
    values.fill(Number.NaN);
    series = {
      key,
      metric,
      labels: { ...labels },
      values,
      headIndex: 0,
      headEpoch: -1,
      lastUpdatedAt: nowMs,
    };
    seriesMap.set(key, series);
  }
  writeRingValue(series, epoch, value);
  if (updateLastUpdatedAt) {
    series.lastUpdatedAt = nowMs;
  }
}

function parseRatioFirstInt(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const match = /^\s*(\d+)/.exec(raw);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

function sampleServices(nowMs: number): void {
  for (const svc of store.serviceStats) {
    if (!svc?.name) continue;
    const labels = { service: svc.name };
    recordMetricSample('service.rps', labels, nowMs, svc.rps);
    recordMetricSample('service.error_rate', labels, nowMs, svc.errorRate);
    recordMetricSample('service.p50_ms', labels, nowMs, svc.p50Ms);
    recordMetricSample('service.p95_ms', labels, nowMs, svc.p95Ms);
    recordMetricSample('service.p99_ms', labels, nowMs, svc.p99Ms);
  }
}

function sampleHosts(nowMs: number): void {
  if (store.hostMetrics?.hostname) {
    const labels = { host: store.hostMetrics.hostname };
    recordMetricSample('host.cpu_percent', labels, nowMs, store.hostMetrics.cpuPercent);
    recordMetricSample('host.memory_percent', labels, nowMs, store.hostMetrics.memoryPercent);
    recordMetricSample('host.disk_percent', labels, nowMs, store.hostMetrics.diskPercent);
    recordMetricSample('host.load1', labels, nowMs, store.hostMetrics.loadAvg?.[0] ?? 0);
  }

  for (const res of store.infraResources.values()) {
    if (res.type === 'vm' && res.id !== 'live-host' && res.name) {
      const labels = { host: res.name };
      recordMetricSample('host.cpu_percent', labels, nowMs, res.cpuPercent);
      recordMetricSample('host.memory_percent', labels, nowMs, res.memoryPercent);
      recordMetricSample('host.disk_percent', labels, nowMs, res.diskPercent);
      const load1 =
        typeof res.metrics?.load1m === 'number' && Number.isFinite(res.metrics.load1m)
          ? res.metrics.load1m
          : 0;
      recordMetricSample('host.load1', labels, nowMs, load1);
    }
  }
}

function sampleK8s(nowMs: number): void {
  const nsAgg = new Map<
    string,
    { cpuMillicores: number; memoryMi: number; pods: number; restarts: number }
  >();

  let nodeCount = 0;
  let nodesReadyCount = 0;
  let podRunningFallback = 0;

  for (const res of store.infraResources.values()) {
    if (res.type !== 'k8s') continue;

    if (res.subtype === 'node') {
      nodeCount += 1;
      if (res.metrics?.ready === 'Ready' || res.status === 'healthy') {
        nodesReadyCount += 1;
      }
      continue;
    }

    const isPod = res.subtype === 'pod' || res.id.startsWith('k8s-pod-');
    if (!isPod) continue;

    const namespace = res.labels?.namespace || 'default';
    const pod = res.name;
    const cpuMillicores =
      typeof res.metrics?.cpuMillicores === 'number' && Number.isFinite(res.metrics.cpuMillicores)
        ? res.metrics.cpuMillicores
        : Number((res.cpuPercent * 10).toFixed(1));
    const memoryMi =
      typeof res.metrics?.memoryMi === 'number' && Number.isFinite(res.metrics.memoryMi)
        ? res.metrics.memoryMi
        : Number((res.memoryPercent * 5.12).toFixed(1));
    const restarts =
      typeof res.metrics?.restarts === 'number' && Number.isFinite(res.metrics.restarts)
        ? res.metrics.restarts
        : 0;

    recordMetricSample('k8s.pod.cpu_millicores', { namespace, pod }, nowMs, cpuMillicores);
    recordMetricSample('k8s.pod.memory_mi', { namespace, pod }, nowMs, memoryMi);
    recordMetricSample('k8s.pod.restarts', { namespace, pod }, nowMs, restarts);

    const agg = nsAgg.get(namespace) ?? {
      cpuMillicores: 0,
      memoryMi: 0,
      pods: 0,
      restarts: 0,
    };
    agg.cpuMillicores += cpuMillicores;
    agg.memoryMi += memoryMi;
    agg.pods += 1;
    agg.restarts += restarts;
    nsAgg.set(namespace, agg);

    if (res.metrics?.phase === 'Running' || res.status === 'healthy') {
      podRunningFallback += 1;
    }
  }

  for (const ns of store.k8sSummary.namespaces ?? []) {
    if (!ns?.name) continue;
    const existing = nsAgg.get(ns.name);
    if (!existing) {
      nsAgg.set(ns.name, {
        cpuMillicores: 0,
        memoryMi: 0,
        pods: ns.pods ?? 0,
        restarts: 0,
      });
    } else if (typeof ns.pods === 'number' && ns.pods > existing.pods) {
      existing.pods = ns.pods;
    }
  }

  for (const [namespace, agg] of nsAgg.entries()) {
    const labels = { namespace };
    recordMetricSample(
      'k8s.namespace.cpu_millicores',
      labels,
      nowMs,
      Number(agg.cpuMillicores.toFixed(1))
    );
    recordMetricSample(
      'k8s.namespace.memory_mi',
      labels,
      nowMs,
      Number(agg.memoryMi.toFixed(1))
    );
    recordMetricSample('k8s.namespace.pods', labels, nowMs, agg.pods);
    recordMetricSample('k8s.namespace.restarts', labels, nowMs, agg.restarts);
  }

  const simCluster = store.infraResources.get('k8s-cluster-prod-eks');
  let nodesReady = 0;
  if (nodeCount > 0) {
    nodesReady = nodesReadyCount;
  } else if (store.k8sSummary.connected) {
    nodesReady = store.k8sSummary.cluster.nodeCount;
  } else {
    nodesReady = parseRatioFirstInt(simCluster?.metrics?.nodesReady) ?? 0;
  }

  let podsRunning = 0;
  if (store.k8sSummary.connected) {
    podsRunning = store.k8sSummary.cluster.runningPods;
  } else {
    podsRunning = parseRatioFirstInt(simCluster?.metrics?.podsRunning) ?? podRunningFallback;
  }

  recordMetricSample('k8s.cluster.nodes_ready', {}, nowMs, nodesReady);
  recordMetricSample('k8s.cluster.pods_running', {}, nowMs, podsRunning);
}

function getLogDedupeKey(entry: {
  id?: string;
  timestamp: string;
  service: string;
  severity: string;
  message: string;
}): string {
  if (entry.id && entry.id.trim() !== '') {
    return entry.id;
  }
  return `${entry.timestamp}|${entry.service}|${entry.severity}|${entry.message}`;
}

function sampleLogsDelta(nowMs: number): void {
  const currentIds = new Set<string>();
  const batchSeen = new Set<string>();
  const counts = new Map<string, { service: string; level: string; count: number }>();

  for (const entry of store.logs) {
    if (!entry) continue;
    const id = getLogDedupeKey(entry);
    currentIds.add(id);
    if (lastSeenLogIds.has(id) || batchSeen.has(id)) {
      continue;
    }
    batchSeen.add(id);
    const service = entry.service || 'unknown';
    const level = entry.severity || 'INFO';
    const bucketKey = `${service}\u0000${level}`;
    const existing = counts.get(bucketKey);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(bucketKey, { service, level, count: 1 });
    }
  }

  lastSeenLogIds = currentIds;

  const updatedKeys = new Set<string>();
  for (const item of counts.values()) {
    const labels = { service: item.service, level: item.level };
    recordMetricSample('logs.count', labels, nowMs, item.count, true);
    updatedKeys.add(canonicalSeriesKey('logs.count', labels));
  }

  // Record 0 for active logs.count series that had no new entries this interval
  // without bumping lastUpdatedAt so idle series still expire after 30 minutes.
  for (const series of seriesMap.values()) {
    if (series.metric === 'logs.count' && !updatedKeys.has(series.key)) {
      recordMetricSample('logs.count', series.labels, nowMs, 0, false);
    }
  }
}

function sampleUptime(nowMs: number): void {
  for (const mon of store.uptimeMonitors) {
    if (!mon) continue;
    const monitorLabel = mon.name || mon.id;
    const latestCheck =
      mon.checks && mon.checks.length > 0 ? mon.checks[mon.checks.length - 1] : null;
    const latencyMs = latestCheck ? latestCheck.latencyMs : mon.avgLatencyMs;
    const isUp = mon.status === 'up' ? 1 : 0;
    recordMetricSample('uptime.latency_ms', { monitor: monitorLabel }, nowMs, latencyMs);
    recordMetricSample('uptime.up', { monitor: monitorLabel }, nowMs, isUp);
  }
}

function sampleSlos(nowMs: number): void {
  const slos = store.sloStatuses.length > 0 ? store.sloStatuses : evaluateSlos();
  for (const slo of slos) {
    if (!slo) continue;
    const sloLabel = slo.name || slo.id;
    recordMetricSample(
      'slo.budget_remaining_percent',
      { slo: sloLabel },
      nowMs,
      slo.errorBudgetRemainingPercent
    );
    recordMetricSample('slo.burn_rate_1h', { slo: sloLabel }, nowMs, slo.burnRate1h);
  }
}

function sampleAlerts(nowMs: number): void {
  const severityCounts: Record<'critical' | 'warning' | 'info', number> = {
    critical: 0,
    warning: 0,
    info: 0,
  };
  for (const inc of store.incidents) {
    if (inc && inc.status === 'firing') {
      if (inc.severity === 'critical' || inc.severity === 'warning' || inc.severity === 'info') {
        severityCounts[inc.severity] += 1;
      }
    }
  }
  recordMetricSample('alerts.firing', { severity: 'critical' }, nowMs, severityCounts.critical);
  recordMetricSample('alerts.firing', { severity: 'warning' }, nowMs, severityCounts.warning);
  recordMetricSample('alerts.firing', { severity: 'info' }, nowMs, severityCounts.info);
}

export function sampleNow(nowMs = Date.now()): void {
  lastSampledMs = nowMs;
  evictStaleSeries(nowMs);
  sampleServices(nowMs);
  sampleHosts(nowMs);
  sampleK8s(nowMs);
  sampleLogsDelta(nowMs);
  sampleUptime(nowMs);
  sampleSlos(nowMs);
  sampleAlerts(nowMs);
}

export function startTsdbRecorder(): void {
  if (recorderTimer) {
    clearInterval(recorderTimer);
    recorderTimer = null;
  }
  try {
    sampleNow(Date.now());
  } catch (err) {
    console.error('[PulseGrid TSDB] Initial sample failed:', err);
  }
  recorderTimer = setInterval(() => {
    try {
      sampleNow(Date.now());
    } catch (err) {
      console.error('[PulseGrid TSDB] Sample tick failed:', err);
    }
  }, STEP_MS);
  recorderTimer.unref();
}

export function stopTsdbRecorder(): void {
  if (recorderTimer) {
    clearInterval(recorderTimer);
    recorderTimer = null;
  }
}

function matchesFilters(
  labels: Record<string, string>,
  filters?: Record<string, string>
): boolean {
  if (!filters) return true;
  for (const [k, rawVal] of Object.entries(filters)) {
    if (rawVal === undefined || rawVal === null) continue;
    const v = String(rawVal).trim();
    if (v === '' || v === '*') continue;
    if (labels[k] !== v) return false;
  }
  return true;
}

function aggregateValues(values: number[], agg: AggregationType): number {
  if (values.length === 0) return Number.NaN;
  if (agg === 'sum') {
    let sum = 0;
    for (const v of values) sum += v;
    return sum;
  }
  if (agg === 'max') {
    let m = -Infinity;
    for (const v of values) if (v > m) m = v;
    return m;
  }
  if (agg === 'min') {
    let m = Infinity;
    for (const v of values) if (v < m) m = v;
    return m;
  }
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function downsampleSeriesToBuckets(
  series: RingSeries,
  startEpoch: number,
  endEpoch: number,
  stepSec: number
): Map<number, number> {
  const stepMs = stepSec * 1000;
  const buckets = new Map<number, { sum: number; count: number }>();

  for (let epoch = startEpoch; epoch <= endEpoch; epoch += 1) {
    const val = readRingValue(series, epoch);
    if (!Number.isFinite(val)) continue;
    const rawTsMs = epoch * STEP_MS;
    const bucketTsMs = Math.floor(rawTsMs / stepMs) * stepMs;
    const acc = buckets.get(bucketTsMs);
    if (acc) {
      acc.sum += val;
      acc.count += 1;
    } else {
      buckets.set(bucketTsMs, { sum: val, count: 1 });
    }
  }

  const out = new Map<number, number>();
  for (const [tsMs, acc] of buckets.entries()) {
    out.set(tsMs, acc.sum / acc.count);
  }
  return out;
}

export function isKnownMetric(metric: string): boolean {
  return METRIC_MAP.has(metric);
}

export function queryTimeseries(q: TimeseriesQueryInput): TimeseriesQueryResult {
  const metricDef = METRIC_MAP.get(q.metric);
  if (!metricDef) {
    throw new TimeseriesQueryError(`Unknown metric: ${q.metric}`);
  }

  const range: TimeRangeKey = q.range ?? '1h';
  if (!VALID_RANGES.has(range)) {
    throw new TimeseriesQueryError(
      `Invalid range '${String(range)}'. Must be one of: 5m, 15m, 1h, 3h, 6h`
    );
  }

  const agg: AggregationType = q.agg ?? 'avg';
  if (!VALID_AGGS.has(agg)) {
    throw new TimeseriesQueryError(
      `Invalid agg '${String(agg)}'. Must be one of: avg, sum, max, min`
    );
  }

  let stepSec = AUTO_STEP_SEC[range];
  if (q.stepSec !== undefined) {
    if (!Number.isFinite(q.stepSec) || q.stepSec < STEP_SEC || q.stepSec > 3600) {
      throw new TimeseriesQueryError('stepSec must be a finite number between 10 and 3600');
    }
    stepSec = Math.max(STEP_SEC, Math.round(q.stepSec / STEP_SEC) * STEP_SEC);
  }

  const nowMs = q.nowMs ?? (lastSampledMs > 0 && Math.abs(Date.now() - lastSampledMs) < STEP_MS ? Math.max(Date.now(), lastSampledMs) : Date.now());
  const endEpoch = Math.floor(nowMs / STEP_MS);
  const startEpoch = endEpoch - Math.floor(RANGE_DURATION_SEC[range] / STEP_SEC);

  const matching: RingSeries[] = [];
  for (const series of seriesMap.values()) {
    if (series.metric !== q.metric) continue;
    if (!matchesFilters(series.labels, q.filters)) continue;
    matching.push(series);
  }

  const downsampled = matching.map((s) => ({
    labels: s.labels,
    buckets: downsampleSeriesToBuckets(s, startEpoch, endEpoch, stepSec),
  }));

  let resultSeries: TimeseriesSeriesResult[];

  if (q.groupBy !== undefined) {
    const groupKeys = q.groupBy;
    const groups = new Map<
      string,
      {
        labels: Record<string, string>;
        tsValues: Map<number, number[]>;
      }
    >();

    for (const item of downsampled) {
      const groupedLabels: Record<string, string> = {};
      for (const gk of groupKeys) {
        if (item.labels[gk] !== undefined) {
          groupedLabels[gk] = item.labels[gk];
        }
      }
      const gKey = canonicalLabelsKey(groupedLabels);
      let group = groups.get(gKey);
      if (!group) {
        group = { labels: groupedLabels, tsValues: new Map<number, number[]>() };
        groups.set(gKey, group);
      }
      for (const [tsMs, val] of item.buckets.entries()) {
        let arr = group.tsValues.get(tsMs);
        if (!arr) {
          arr = [];
          group.tsValues.set(tsMs, arr);
        }
        arr.push(val);
      }
    }

    resultSeries = [];
    for (const group of groups.values()) {
      const sortedTs = Array.from(group.tsValues.keys()).sort((a, b) => a - b);
      const points: Array<[number, number]> = [];
      for (const tsMs of sortedTs) {
        const vals = group.tsValues.get(tsMs)!;
        const aggVal = aggregateValues(vals, agg);
        if (Number.isFinite(aggVal)) {
          points.push([tsMs, Number(aggVal.toFixed(4))]);
        }
      }
      if (points.length > 0) {
        resultSeries.push({ labels: group.labels, points });
      }
    }
  } else {
    resultSeries = [];
    for (const item of downsampled) {
      const sortedTs = Array.from(item.buckets.keys()).sort((a, b) => a - b);
      const points: Array<[number, number]> = [];
      for (const tsMs of sortedTs) {
        const val = item.buckets.get(tsMs)!;
        if (Number.isFinite(val)) {
          points.push([tsMs, Number(val.toFixed(4))]);
        }
      }
      if (points.length > 0) {
        resultSeries.push({ labels: { ...item.labels }, points });
      }
    }
  }

  if (resultSeries.length > MAX_QUERY_SERIES) {
    resultSeries.sort((a, b) => {
      const aLast = a.points[a.points.length - 1]?.[1] ?? 0;
      const bLast = b.points[b.points.length - 1]?.[1] ?? 0;
      return bLast - aLast;
    });
    resultSeries = resultSeries.slice(0, MAX_QUERY_SERIES);
  }

  resultSeries.sort((a, b) =>
    canonicalLabelsKey(a.labels).localeCompare(canonicalLabelsKey(b.labels))
  );

  return {
    metric: metricDef.name,
    unit: metricDef.unit,
    range,
    stepSec,
    series: resultSeries,
  };
}

export function getCatalog(): DashboardCatalogResponse {
  const sets: Record<keyof CatalogLabelValues, Set<string>> = {
    service: new Set<string>(),
    namespace: new Set<string>(),
    pod: new Set<string>(),
    monitor: new Set<string>(),
    slo: new Set<string>(),
    level: new Set<string>(['DEBUG', 'INFO', 'WARN', 'ERROR']),
    host: new Set<string>(),
    severity: new Set<string>(['critical', 'warning', 'info']),
  };

  for (const s of seriesMap.values()) {
    for (const [k, v] of Object.entries(s.labels)) {
      if (k in sets && v) {
        sets[k as keyof CatalogLabelValues].add(v);
      }
    }
  }

  for (const svc of store.serviceStats) {
    if (svc?.name) sets.service.add(svc.name);
  }
  if (store.hostMetrics?.hostname) {
    sets.host.add(store.hostMetrics.hostname);
  }
  for (const res of store.infraResources.values()) {
    if (res.type === 'vm' && res.id !== 'live-host' && res.name) {
      sets.host.add(res.name);
    }
    if (res.type === 'k8s' && (res.subtype === 'pod' || res.id.startsWith('k8s-pod-'))) {
      if (res.labels?.namespace) sets.namespace.add(res.labels.namespace);
      if (res.name) sets.pod.add(res.name);
    }
  }
  for (const ns of store.k8sSummary.namespaces ?? []) {
    if (ns?.name) sets.namespace.add(ns.name);
  }
  for (const mon of store.uptimeMonitors) {
    if (mon?.name || mon?.id) sets.monitor.add(mon.name || mon.id);
  }
  for (const slo of store.sloConfigs) {
    if (slo?.name || slo?.id) sets.slo.add(slo.name || slo.id);
  }

  return {
    metrics: METRIC_CATALOG,
    labelValues: {
      service: Array.from(sets.service).sort(),
      namespace: Array.from(sets.namespace).sort(),
      pod: Array.from(sets.pod).sort(),
      monitor: Array.from(sets.monitor).sort(),
      slo: Array.from(sets.slo).sort(),
      level: Array.from(sets.level).sort(),
      host: Array.from(sets.host).sort(),
      severity: Array.from(sets.severity).sort(),
    },
  };
}

export function getTsdbStats(): { seriesCount: number; lastSampledMs: number } {
  return {
    seriesCount: seriesMap.size,
    lastSampledMs,
  };
}

export function getSeriesForTest(): Map<string, RingSeries> {
  return seriesMap;
}

export function resetTsdbForTest(): void {
  seriesMap.clear();
  lastSeenLogIds.clear();
  lastSampledMs = 0;
}
