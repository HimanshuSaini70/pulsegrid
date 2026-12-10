import { store } from '../store.js';
import { ExternalBackendStatus } from '../types.js';

interface BackendTarget {
  key: string;
  baseUrl: string;
  healthPath: string;
}

function getTargets(): BackendTarget[] {
  return [
    {
      key: 'prometheus',
      baseUrl: process.env.PROMETHEUS_URL || 'http://localhost:9090',
      healthPath: '/-/ready',
    },
    {
      key: 'loki',
      baseUrl: process.env.LOKI_URL || 'http://localhost:3100',
      healthPath: '/ready',
    },
    {
      key: 'tempo',
      baseUrl: process.env.TEMPO_URL || 'http://localhost:3200',
      healthPath: '/ready',
    },
    {
      key: 'alertmanager',
      baseUrl: process.env.ALERTMANAGER_URL || 'http://localhost:9093',
      healthPath: '/-/ready',
    },
    {
      key: 'grafana',
      baseUrl: process.env.GRAFANA_URL || 'http://localhost:3005',
      healthPath: '/api/health',
    },
    {
      key: 'clickhouse',
      baseUrl: process.env.CLICKHOUSE_URL || 'http://localhost:8123',
      healthPath: '/ping',
    },
  ];
}

async function probeTarget(target: BackendTarget): Promise<ExternalBackendStatus> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1200);
  const start = performance.now();
  try {
    const res = await fetch(`${target.baseUrl}${target.healthPath}`, {
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return {
      url: target.baseUrl,
      reachable: res.ok,
      latencyMs,
      statusCode: res.status,
    };
  } catch {
    return {
      url: target.baseUrl,
      reachable: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

let backendsCheckInFlight = false;

export async function checkExternalBackends(): Promise<Record<string, ExternalBackendStatus>> {
  if (backendsCheckInFlight) return store.externalBackends;
  backendsCheckInFlight = true;
  try {
    const targets = getTargets();
    const results = await Promise.all(targets.map((t) => probeTarget(t)));
    const statusMap: Record<string, ExternalBackendStatus> = {};
    targets.forEach((t, idx) => {
      statusMap[t.key] = results[idx];
    });
    store.externalBackends = statusMap;
    store.refreshModuleStatuses();
    return statusMap;
  } catch (err) {
    console.error('[PulseGrid ExternalBackends] Probe error:', err);
    return store.externalBackends;
  } finally {
    backendsCheckInFlight = false;
  }
}

export async function executePromqlQuery(query: string): Promise<{
  status: 'success' | 'error';
  source: 'prometheus' | 'pulsegrid-fallback';
  query: string;
  data: {
    resultType: 'vector';
    result: Array<{ metric: Record<string, string>; value: [number, string] }>;
  };
}> {
  const promUrl = process.env.PROMETHEUS_URL || 'http://localhost:9090';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1800);

  try {
    const res = await fetch(
      `${promUrl}/api/v1/query?query=${encodeURIComponent(query)}`,
      { signal: controller.signal }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        status?: 'success' | 'error';
        data?: {
          resultType: 'vector';
          result: Array<{ metric: Record<string, string>; value: [number, string] }>;
        };
      };
      if (json.status === 'success' && json.data) {
        return {
          status: 'success',
          source: 'prometheus',
          query,
          data: json.data,
        };
      }
    }
  } catch {
    // Graceful fallback to PulseGrid internal telemetry store
  } finally {
    clearTimeout(timeout);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const qLower = query.toLowerCase();

  let result: Array<{ metric: Record<string, string>; value: [number, string] }> = [];

  if (qLower.includes('cpu') || qLower.includes('node_cpu')) {
    result = Array.from(store.infraResources.values())
      .slice(0, 8)
      .map((r) => ({
        metric: { __name__: 'pulsegrid_cpu_usage_percent', instance: r.name, type: r.type },
        value: [nowSec, String(r.cpuPercent)],
      }));
  } else if (qLower.includes('mem') || qLower.includes('memory')) {
    result = Array.from(store.infraResources.values())
      .slice(0, 8)
      .map((r) => ({
        metric: { __name__: 'pulsegrid_memory_usage_percent', instance: r.name, type: r.type },
        value: [nowSec, String(r.memoryPercent)],
      }));
  } else if (qLower.includes('error') || qLower.includes('5xx')) {
    result = store.serviceStats.map((s) => ({
      metric: { __name__: 'pulsegrid_http_error_rate_percent', service: s.name },
      value: [nowSec, String(s.errorRate)],
    }));
  } else if (qLower.includes('latency') || qLower.includes('duration') || qLower.includes('p95')) {
    result = store.serviceStats.map((s) => ({
      metric: { __name__: 'pulsegrid_http_request_duration_p95_ms', service: s.name },
      value: [nowSec, String(s.p95Ms)],
    }));
  } else if (qLower === 'up') {
    result = [
      {
        metric: { __name__: 'up', job: 'pulsegrid-backend', instance: 'localhost:4101' },
        value: [nowSec, '1'],
      },
      ...store.serviceStats.map((s) => ({
        metric: { __name__: 'up', job: s.name, cluster: 'prod-eks-us-east-1' },
        value: [nowSec, s.status === 'critical' ? '0' : '1'] as [number, string],
      })),
    ];
  } else {
    // Default: return request rate per service
    result = store.serviceStats.map((s) => ({
      metric: { __name__: 'pulsegrid_http_requests_per_second', service: s.name },
      value: [nowSec, String(s.rps)],
    }));
  }

  return {
    status: 'success',
    source: 'pulsegrid-fallback',
    query,
    data: {
      resultType: 'vector',
      result,
    },
  };
}

let backendsTimer: NodeJS.Timeout | null = null;

export function startExternalBackendPoller(): void {
  void checkExternalBackends();
  if (backendsTimer) clearInterval(backendsTimer);
  backendsTimer = setInterval(() => {
    void checkExternalBackends();
  }, 20000);
}

export function stopExternalBackendPoller(): void {
  if (backendsTimer) {
    clearInterval(backendsTimer);
    backendsTimer = null;
  }
}
