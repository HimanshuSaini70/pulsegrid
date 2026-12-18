import type { Response } from 'express';
import { evaluateAlerts } from '../engine/alertEngine.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { evaluateSlos } from '../engine/sloEngine.js';
import { store } from '../store.js';
import type { LogEntry, LogVolumeBucket, OverviewResponse } from '../types.js';

export const MAX_SSE_CLIENTS = 50;

export const VALID_CHAOS_TYPES = new Set<string>([
  'latency_spike',
  'error_burst',
  'redis_outage',
  'db_saturation',
  'pod_crashloop',
  'clear',
]);

export const activeSseClients = new Set<Response>();

export function broadcastSse(event: string, data: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of activeSseClients) {
    if (client.writableEnded || client.destroyed) {
      activeSseClients.delete(client);
      continue;
    }
    if (client.writableNeedDrain) {
      continue;
    }
    try {
      client.write(frame);
    } catch {
      activeSseClients.delete(client);
    }
  }
}

export function runEngines(): void {
  evaluateSlos();
  evaluateAlerts();
  evaluateRca();
}

export function buildOverviewResponse(): OverviewResponse {
  const latestMetric = store.metricSeries[store.metricSeries.length - 1];
  const gw = store.demoWorkloadEnabled
    ? store.serviceStats.find((s) => s.name === 'api-gateway')
    : undefined;
  const rps = gw
    ? gw.rps
    : store.serviceStats.length > 0
      ? Number(store.serviceStats.reduce((sum, s) => sum + s.rps, 0).toFixed(2))
      : store.demoWorkloadEnabled
        ? latestMetric?.rps ?? 0
        : 0;
  const errorRate =
    store.serviceStats.length > 0
      ? Number(
          (
            store.serviceStats.reduce((sum, s) => sum + s.errorRate, 0) /
            store.serviceStats.length
          ).toFixed(2)
        )
      : store.demoWorkloadEnabled
        ? latestMetric?.errorRate ?? 0
        : 0;
  const p95LatencyMs =
    store.serviceStats.length > 0
      ? Number(Math.max(...store.serviceStats.map((s) => s.p95Ms)).toFixed(1))
      : store.demoWorkloadEnabled
        ? latestMetric?.p95 ?? 0
        : 0;
  const p99LatencyMs =
    store.serviceStats.length > 0
      ? Number(Math.max(...store.serviceStats.map((s) => s.p99Ms)).toFixed(1))
      : store.demoWorkloadEnabled
        ? latestMetric?.p99 ?? 0
        : 0;

  const infraList = Array.from(store.infraResources.values());
  const activeHosts = infraList.filter((r) => r.type === 'vm').length;
  let totalPods: number;
  let healthyPods: number;
  if (store.k8sSummary.connected) {
    totalPods = store.k8sSummary.cluster.podCount;
    healthyPods = store.k8sSummary.cluster.runningPods;
  } else {
    const k8sPods = infraList.filter((r) => r.id.startsWith('k8s-pod-'));
    totalPods = Math.max(k8sPods.length, 2);
    healthyPods = k8sPods.filter((p) => p.status === 'healthy').length;
  }

  const uptimeAvg =
    store.uptimeMonitors.length > 0
      ? Number(
          (
            store.uptimeMonitors.reduce((acc, m) => acc + m.uptime24h, 0) /
            store.uptimeMonitors.length
          ).toFixed(2)
        )
      : 100;

  const activeAlertsList = store.incidents.filter((i) => i.status !== 'resolved');
  const avgSloBudget =
    store.sloStatuses.length > 0
      ? Number(
          (
            store.sloStatuses.reduce((acc, s) => acc + s.errorBudgetRemainingPercent, 0) /
            store.sloStatuses.length
          ).toFixed(1)
        )
      : 100;

  const latencySeries = store.metricSeries.slice(-60).map((pt) => ({
    ts: pt.ts,
    time: pt.time,
    rps: pt.rps,
    p50: pt.p50,
    p95: pt.p95,
    p99: pt.p99,
    errorRate: pt.errorRate,
  }));

  const services = store.serviceStats.map((s) => ({
    name: s.name,
    rps: s.rps,
    errorRate: s.errorRate,
    p95Ms: s.p95Ms,
    status: s.status,
    spansCount: s.spansCount,
  }));

  return {
    kpis: {
      rps,
      errorRate,
      p95LatencyMs,
      p99LatencyMs,
      activeHosts,
      healthyPods,
      totalPods,
      uptimeAvg,
      activeAlerts: activeAlertsList.length,
      avgSloBudget,
    },
    latencySeries,
    services,
    activeAlerts: activeAlertsList,
    rcaSummary: store.rcaReport,
    enabledModules: store.getEnabledModuleIds(),
    activeChaos: store.getActiveChaos(),
    demoWorkloadEnabled: store.demoWorkloadEnabled,
  };
}

export function buildLogVolume(logs: LogEntry[]): LogVolumeBucket[] {
  const buckets = new Map<string, LogVolumeBucket>();
  const slice = logs.slice(0, 300).reverse();
  for (const log of slice) {
    const timeKey = log.timestamp.slice(11, 19); // HH:MM:SS
    // Group into 10-second buckets
    const bucketKey = `${timeKey.slice(0, 7)}0`;
    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, { time: bucketKey, info: 0, warn: 0, error: 0 });
    }
    const b = buckets.get(bucketKey)!;
    if (log.severity === 'ERROR') b.error += 1;
    else if (log.severity === 'WARN') b.warn += 1;
    else b.info += 1;
  }
  return Array.from(buckets.values()).slice(-24);
}
