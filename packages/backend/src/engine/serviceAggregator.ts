import { store } from '../store.js';
import {
  ServiceStats,
  SpanRecord,
  TopologyEdge,
  TopologyNode,
} from '../types.js';

const WINDOW_MS = 5 * 60 * 1000;
const WINDOW_SEC = 300;

const trackedOtlpServices = new Set<string>();
const trackedOtlpNodeIds = new Set<string>();
const trackedOtlpEdgeKeys = new Set<string>();

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Number(sorted[idx].toFixed(1));
}

function computeStatus(errorRate: number, p95Ms: number): 'healthy' | 'degraded' | 'critical' {
  if (errorRate > 5 || p95Ms > 1000) return 'critical';
  if (errorRate > 1 || p95Ms > 500) return 'degraded';
  return 'healthy';
}

function roundRps(count: number): number {
  if (count <= 0) return 0;
  const raw = count / WINDOW_SEC;
  return raw < 0.01 ? Number(raw.toFixed(3)) : Number(raw.toFixed(2));
}

function formatTimeHHMMSS(ts: number): string {
  return new Date(ts).toTimeString().slice(0, 8);
}

interface EdgeAccumulator {
  source: string;
  target: string;
  count: number;
  totalDurationMs: number;
  errorCount: number;
}

interface DepAccumulator {
  id: string;
  type: 'cache' | 'database';
  durations: number[];
  errorCount: number;
}

export function clearSimulatorEntries(): void {
  for (const [key, res] of store.infraResources.entries()) {
    if (!res.isLiveHost && res.labels?.source !== 'kubernetes-api') {
      store.infraResources.delete(key);
    }
  }
  store.traces = store.traces.filter((t) => t.source !== 'simulator');
  store.logs = store.logs.filter((l) => l.source !== 'simulator');
  store.metricSeries = [];
}

export function refreshOtlpServices(options?: { recordMetricPoint?: boolean }): void {
  const cutoff = Date.now() - WINDOW_MS;
  const recentOtlpTraces = store.traces.filter(
    (t) => t.source === 'otlp' && t.startTimeMs + t.durationMs >= cutoff
  );

  const spansByService = new Map<string, SpanRecord[]>();
  const edgeMap = new Map<string, EdgeAccumulator>();
  const depMap = new Map<string, DepAccumulator>();

  const recordEdge = (source: string, target: string, span: SpanRecord): void => {
    const key = `${source}->${target}`;
    let acc = edgeMap.get(key);
    if (!acc) {
      acc = { source, target, count: 0, totalDurationMs: 0, errorCount: 0 };
      edgeMap.set(key, acc);
    }
    acc.count += 1;
    acc.totalDurationMs += span.durationMs;
    if (span.status === 'error') {
      acc.errorCount += 1;
    }
  };

  for (const trace of recentOtlpTraces) {
    const spanById = new Map<string, SpanRecord>();
    for (const sp of trace.spans) {
      spanById.set(sp.spanId, sp);
      let list = spansByService.get(sp.service);
      if (!list) {
        list = [];
        spansByService.set(sp.service, list);
      }
      list.push(sp);
    }

    for (const sp of trace.spans) {
      if (sp.parentSpanId) {
        const parent = spanById.get(sp.parentSpanId);
        if (parent && parent.service !== sp.service) {
          recordEdge(parent.service, sp.service, sp);
        }
      }

      if (sp.kind === 'client' || sp.kind === 'db' || sp.kind === 'cache') {
        const rawDb = sp.tags['db.system'];
        const dbSystem = rawDb !== undefined ? String(rawDb).trim() : '';
        if (dbSystem) {
          const lower = dbSystem.toLowerCase();
          const depType: 'cache' | 'database' =
            lower === 'redis' || lower === 'memcached' ? 'cache' : 'database';
          let dep = depMap.get(dbSystem);
          if (!dep) {
            dep = { id: dbSystem, type: depType, durations: [], errorCount: 0 };
            depMap.set(dbSystem, dep);
          }
          dep.durations.push(sp.durationMs);
          if (sp.status === 'error') {
            dep.errorCount += 1;
          }
          if (sp.service !== dbSystem) {
            recordEdge(sp.service, dbSystem, sp);
          }
        }
      }
    }
  }

  const otlpServiceStats: ServiceStats[] = [];
  const otlpNodes: TopologyNode[] = [];
  const newServiceNames = new Set<string>();
  const newNodeIds = new Set<string>();

  for (const [serviceName, allSpans] of spansByService.entries()) {
    const serverSpans = allSpans.filter((s) => s.kind === 'server');
    const metricSpans = serverSpans.length > 0 ? serverSpans : allSpans;
    const rps = roundRps(metricSpans.length);
    const errorCount = metricSpans.filter((s) => s.status === 'error').length;
    const errorRate = Number(((errorCount / Math.max(1, metricSpans.length)) * 100).toFixed(2));
    const durations = metricSpans.map((s) => s.durationMs).sort((a, b) => a - b);

    const p50Ms = percentile(durations, 50);
    const p95Ms = percentile(durations, 95);
    const p99Ms = percentile(durations, 99);
    const status = computeStatus(errorRate, p95Ms);

    otlpServiceStats.push({
      name: serviceName,
      rps,
      errorRate,
      p50Ms,
      p95Ms,
      p99Ms,
      status,
      spansCount: allSpans.length,
    });
    newServiceNames.add(serviceName);

    const lowerName = serviceName.toLowerCase();
    const nodeType: TopologyNode['type'] =
      lowerName.includes('gateway') || lowerName.includes('ingress')
        ? 'gateway'
        : 'service';

    otlpNodes.push({
      id: serviceName,
      label: serviceName,
      type: nodeType,
      rps,
      errorRate,
      p95Ms,
      status,
    });
    newNodeIds.add(serviceName);
  }

  for (const dep of depMap.values()) {
    if (newNodeIds.has(dep.id)) continue;
    const count = dep.durations.length;
    const sorted = [...dep.durations].sort((a, b) => a - b);
    const p95Ms = percentile(sorted, 95);
    const rps = roundRps(count);
    const errorRate = Number(((dep.errorCount / Math.max(1, count)) * 100).toFixed(2));

    otlpNodes.push({
      id: dep.id,
      label: dep.id,
      type: dep.type,
      rps,
      errorRate,
      p95Ms,
      status: computeStatus(errorRate, p95Ms),
    });
    newNodeIds.add(dep.id);
  }

  const otlpEdges: TopologyEdge[] = [];
  const newEdgeKeys = new Set<string>();
  for (const [key, acc] of edgeMap.entries()) {
    otlpEdges.push({
      source: acc.source,
      target: acc.target,
      rps: roundRps(acc.count),
      avgLatencyMs: Number((acc.totalDurationMs / Math.max(1, acc.count)).toFixed(1)),
      errorRate: Number(((acc.errorCount / Math.max(1, acc.count)) * 100).toFixed(2)),
    });
    newEdgeKeys.add(key);
  }

  if (!store.demoWorkloadEnabled) {
    for (const [key, res] of store.infraResources.entries()) {
      if (!res.isLiveHost && res.labels?.source !== 'kubernetes-api') {
        store.infraResources.delete(key);
      }
    }
    store.serviceStats = otlpServiceStats;
    store.topology = { nodes: otlpNodes, edges: otlpEdges };
  } else {
    const filteredServices = store.serviceStats.filter(
      (s) => !trackedOtlpServices.has(s.name) && !newServiceNames.has(s.name)
    );
    store.serviceStats = [...filteredServices, ...otlpServiceStats];

    const filteredNodes = store.topology.nodes.filter(
      (n) => !trackedOtlpNodeIds.has(n.id) && !newNodeIds.has(n.id)
    );
    const filteredEdges = store.topology.edges.filter((e) => {
      const k = `${e.source}->${e.target}`;
      return !trackedOtlpEdgeKeys.has(k) && !newEdgeKeys.has(k);
    });
    store.topology = {
      nodes: [...filteredNodes, ...otlpNodes],
      edges: [...filteredEdges, ...otlpEdges],
    };
  }

  trackedOtlpServices.clear();
  for (const name of newServiceNames) trackedOtlpServices.add(name);

  trackedOtlpNodeIds.clear();
  for (const id of newNodeIds) trackedOtlpNodeIds.add(id);

  trackedOtlpEdgeKeys.clear();
  for (const key of newEdgeKeys) trackedOtlpEdgeKeys.add(key);

  if (options?.recordMetricPoint) {
    const now = Date.now();
    const active = store.serviceStats;
    const totalRps = active.reduce((sum, s) => sum + s.rps, 0);
    const avgErr =
      active.length > 0
        ? active.reduce((sum, s) => sum + s.errorRate, 0) / active.length
        : 0;
    const avgP50 =
      active.length > 0
        ? active.reduce((sum, s) => sum + s.p50Ms, 0) / active.length
        : 0;
    const maxP95 = active.length > 0 ? Math.max(...active.map((s) => s.p95Ms)) : 0;
    const maxP99 = active.length > 0 ? Math.max(...active.map((s) => s.p99Ms)) : 0;

    const infraList = Array.from(store.infraResources.values());
    const cpuAvg =
      infraList.length > 0
        ? infraList.reduce((acc, r) => acc + r.cpuPercent, 0) / infraList.length
        : store.hostMetrics.cpuPercent;
    const memAvg =
      infraList.length > 0
        ? infraList.reduce((acc, r) => acc + r.memoryPercent, 0) / infraList.length
        : store.hostMetrics.memoryPercent;

    store.addMetricPoint({
      ts: now,
      time: formatTimeHHMMSS(now),
      rps: Number(totalRps.toFixed(2)),
      p50: Number(avgP50.toFixed(1)),
      p95: Number(maxP95.toFixed(1)),
      p99: Number(maxP99.toFixed(1)),
      errorRate: Number(avgErr.toFixed(2)),
      cpuAvg: Number(cpuAvg.toFixed(1)),
      memAvg: Number(memAvg.toFixed(1)),
    });
  }
}
