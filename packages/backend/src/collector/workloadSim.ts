import crypto from 'node:crypto';
import { refreshOtlpServices } from '../engine/serviceAggregator.js';
import { recordRequest } from '../engine/sloRecorder.js';
import { store } from '../store.js';
import {
  InfraResource,
  LogSeverity,
  ServiceStats,
  SpanRecord,
  TopologyEdge,
  TopologyNode,
  TraceRecord,
} from '../types.js';

const MICROSERVICES = [
  'api-gateway',
  'auth-service',
  'checkout-service',
  'payments-service',
  'inventory-service',
  'notification-worker',
] as const;

type MicroserviceName = (typeof MICROSERVICES)[number];

const BASE_SERVICE_PROFILES: Record<
  MicroserviceName,
  { rps: number; p50: number; p95: number; p99: number; err: number }
> = {
  'api-gateway': { rps: 1420, p50: 14, p95: 48, p99: 92, err: 0.02 },
  'auth-service': { rps: 680, p50: 9, p95: 32, p99: 64, err: 0.02 },
  'checkout-service': { rps: 410, p50: 34, p95: 118, p99: 210, err: 0.04 },
  'payments-service': { rps: 295, p50: 42, p95: 145, p99: 260, err: 0.02 },
  'inventory-service': { rps: 520, p50: 18, p95: 68, p99: 125, err: 0.03 },
  'notification-worker': { rps: 190, p50: 26, p95: 88, p99: 155, err: 0.05 },
};

function jitter(base: number, pct = 0.12): number {
  const delta = (Math.random() * 2 - 1) * pct;
  return Math.max(0, base * (1 + delta));
}

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString('hex');
}

function formatTimeHHMMSS(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function updateSimulatedInfra(nowIso: string): void {
  const chaos = store.getActiveChaos()?.type ?? null;

  const resources: InfraResource[] = [
    // Kubernetes cluster & pods (prod-eks-us-east-1)
    {
      id: 'k8s-cluster-prod-eks',
      name: 'prod-eks-us-east-1',
      type: 'k8s',
      subtype: 'EKS Control Plane v1.30',
      region: 'us-east-1',
      status: chaos === 'pod_crashloop' ? 'critical' : chaos ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'db_saturation' ? 76 : 44, 0.08).toFixed(1)),
      memoryPercent: Number(jitter(62, 0.06).toFixed(1)),
      diskPercent: 41.5,
      networkMbps: Number(jitter(420, 0.15).toFixed(1)),
      uptimeSec: 1842200,
      labels: { cluster: 'prod-eks-us-east-1', env: 'production', provider: 'aws' },
      metrics: {
        nodesReady: '6/6',
        podsRunning: chaos === 'pod_crashloop' ? '44/48' : '48/48',
        restarts1h: chaos === 'pod_crashloop' ? 19 : 0,
      },
      lastSeen: nowIso,
    },
    {
      id: 'k8s-pod-checkout-01',
      name: 'checkout-service-7d9c4b-x2k9p',
      type: 'k8s',
      subtype: 'Kubernetes Pod · prod-eks-us-east-1',
      region: 'us-east-1',
      status:
        chaos === 'pod_crashloop'
          ? 'critical'
          : chaos === 'latency_spike' || chaos === 'error_burst'
            ? 'warning'
            : 'healthy',
      cpuPercent: Number(
        jitter(chaos === 'pod_crashloop' ? 94 : chaos === 'latency_spike' ? 79 : 41, 0.1).toFixed(1)
      ),
      memoryPercent: Number(jitter(chaos === 'pod_crashloop' ? 91 : 58, 0.07).toFixed(1)),
      diskPercent: 22.0,
      networkMbps: Number(jitter(115, 0.18).toFixed(1)),
      uptimeSec: chaos === 'pod_crashloop' ? 28 : 420100,
      labels: {
        cluster: 'prod-eks-us-east-1',
        namespace: 'commerce',
        app: 'checkout-service',
        phase: chaos === 'pod_crashloop' ? 'CrashLoopBackOff' : 'Running',
      },
      metrics: {
        restarts: chaos === 'pod_crashloop' ? 14 : 0,
        phase: chaos === 'pod_crashloop' ? 'CrashLoopBackOff' : 'Running',
        readyContainers: chaos === 'pod_crashloop' ? '0/1' : '1/1',
      },
      lastSeen: nowIso,
    },
    {
      id: 'k8s-pod-payments-01',
      name: 'payments-service-5f88d1-m8q4w',
      type: 'k8s',
      subtype: 'Kubernetes Pod · prod-eks-us-east-1',
      region: 'us-east-1',
      status: chaos === 'error_burst' ? 'critical' : chaos === 'latency_spike' ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'error_burst' ? 84 : 38, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(54, 0.08).toFixed(1)),
      diskPercent: 19.4,
      networkMbps: Number(jitter(89, 0.15).toFixed(1)),
      uptimeSec: 612400,
      labels: { cluster: 'prod-eks-us-east-1', namespace: 'commerce', app: 'payments-service' },
      metrics: { restarts: 0, phase: 'Running', readyContainers: '1/1' },
      lastSeen: nowIso,
    },
    // 3 Cloud VMs across AWS / GCP / Azure
    {
      id: 'vm-aws-edge-01',
      name: 'aws-us-east-edge-01',
      type: 'vm',
      subtype: 'AWS EC2 c6i.2xlarge',
      region: 'us-east-1',
      status: chaos === 'latency_spike' ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'latency_spike' ? 78 : 34, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(52, 0.06).toFixed(1)),
      diskPercent: 48.2,
      networkMbps: Number(jitter(310, 0.15).toFixed(1)),
      uptimeSec: 2154000,
      labels: { provider: 'aws', instanceType: 'c6i.2xlarge', role: 'api-edge' },
      metrics: { load1m: Number(jitter(2.4, 0.2).toFixed(2)), iops: 1420 },
      lastSeen: nowIso,
    },
    {
      id: 'vm-gcp-worker-02',
      name: 'gcp-us-central-worker-02',
      type: 'vm',
      subtype: 'GCP n2-standard-8',
      region: 'us-central1',
      status: 'healthy',
      cpuPercent: Number(jitter(29, 0.12).toFixed(1)),
      memoryPercent: Number(jitter(47, 0.07).toFixed(1)),
      diskPercent: 39.1,
      networkMbps: Number(jitter(165, 0.15).toFixed(1)),
      uptimeSec: 1765000,
      labels: { provider: 'gcp', machineType: 'n2-standard-8', role: 'async-worker' },
      metrics: { load1m: Number(jitter(1.7, 0.2).toFixed(2)), iops: 890 },
      lastSeen: nowIso,
    },
    {
      id: 'vm-azure-auth-03',
      name: 'azure-westeu-auth-03',
      type: 'vm',
      subtype: 'Azure Standard_D8s_v5',
      region: 'westeurope',
      status: chaos === 'redis_outage' ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'redis_outage' ? 74 : 31, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(56, 0.06).toFixed(1)),
      diskPercent: 44.0,
      networkMbps: Number(jitter(142, 0.15).toFixed(1)),
      uptimeSec: 1432000,
      labels: { provider: 'azure', vmSize: 'Standard_D8s_v5', role: 'identity-replica' },
      metrics: { load1m: Number(jitter(1.9, 0.2).toFixed(2)), iops: 760 },
      lastSeen: nowIso,
    },
    // Docker containers
    {
      id: 'docker-envoy-gateway',
      name: 'pulsegrid-envoy-proxy',
      type: 'docker',
      subtype: 'envoyproxy/envoy:v1.31',
      region: 'prod-eks-us-east-1',
      status: chaos === 'error_burst' ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(26, 0.12).toFixed(1)),
      memoryPercent: Number(jitter(39, 0.08).toFixed(1)),
      diskPercent: 14.5,
      networkMbps: Number(jitter(480, 0.14).toFixed(1)),
      uptimeSec: 894000,
      labels: { runtime: 'docker', image: 'envoyproxy/envoy:v1.31' },
      metrics: { activeConnections: Math.round(jitter(1850, 0.1)), restarts: 0 },
      lastSeen: nowIso,
    },
    {
      id: 'docker-otel-collector',
      name: 'pulsegrid-otel-collector',
      type: 'docker',
      subtype: 'otel/opentelemetry-collector-contrib:0.114',
      region: 'prod-eks-us-east-1',
      status: 'healthy',
      cpuPercent: Number(jitter(19, 0.12).toFixed(1)),
      memoryPercent: Number(jitter(33, 0.08).toFixed(1)),
      diskPercent: 11.2,
      networkMbps: Number(jitter(210, 0.14).toFixed(1)),
      uptimeSec: 894120,
      labels: { runtime: 'docker', pipeline: 'otlp-http' },
      metrics: { spansPerSec: Math.round(jitter(4200, 0.1)), droppedSpans: 0 },
      lastSeen: nowIso,
    },
    // 2 Redis nodes
    {
      id: 'redis-primary-01',
      name: 'redis-session-primary-01',
      type: 'redis',
      subtype: 'Redis 7.2 Cluster Primary',
      region: 'us-east-1',
      status: chaos === 'redis_outage' ? 'critical' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'redis_outage' ? 92 : 24, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(chaos === 'redis_outage' ? 96 : 61, 0.05).toFixed(1)),
      diskPercent: 28.0,
      networkMbps: Number(jitter(chaos === 'redis_outage' ? 4 : 185, 0.15).toFixed(1)),
      uptimeSec: 2592000,
      labels: { role: 'primary', engine: 'redis-7.2', cluster: 'session-cache' },
      metrics: {
        hitRatePct: chaos === 'redis_outage' ? 0 : Number(jitter(98.4, 0.01).toFixed(2)),
        connectedClients: chaos === 'redis_outage' ? 0 : Math.round(jitter(412, 0.08)),
        evictedKeys: chaos === 'redis_outage' ? 4280 : 0,
      },
      lastSeen: nowIso,
    },
    {
      id: 'redis-replica-02',
      name: 'redis-session-replica-02',
      type: 'redis',
      subtype: 'Redis 7.2 Read Replica',
      region: 'us-east-1',
      status: chaos === 'redis_outage' ? 'critical' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'redis_outage' ? 88 : 18, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(59, 0.05).toFixed(1)),
      diskPercent: 27.5,
      networkMbps: Number(jitter(chaos === 'redis_outage' ? 2 : 132, 0.15).toFixed(1)),
      uptimeSec: 2591900,
      labels: { role: 'replica', engine: 'redis-7.2', cluster: 'session-cache' },
      metrics: {
        hitRatePct: chaos === 'redis_outage' ? 0 : Number(jitter(97.9, 0.01).toFixed(2)),
        replLagMs: chaos === 'redis_outage' ? 9999 : Number(jitter(1.2, 0.25).toFixed(1)),
      },
      lastSeen: nowIso,
    },
    // 2 Postgres nodes
    {
      id: 'pg-primary-01',
      name: 'postgres-orders-primary-01',
      type: 'database',
      subtype: 'PostgreSQL 16.4 Primary (RDS)',
      region: 'us-east-1',
      status: chaos === 'db_saturation' ? 'critical' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'db_saturation' ? 97 : 37, 0.04).toFixed(1)),
      memoryPercent: Number(jitter(chaos === 'db_saturation' ? 91 : 68, 0.04).toFixed(1)),
      diskPercent: 64.2,
      networkMbps: Number(jitter(240, 0.12).toFixed(1)),
      uptimeSec: 3456000,
      labels: { engine: 'postgresql-16', role: 'primary', tier: 'rds-db.r6g.2xlarge' },
      metrics: {
        activeConnections: chaos === 'db_saturation' ? 488 : Math.round(jitter(112, 0.1)),
        maxConnections: 500,
        lockWaits: chaos === 'db_saturation' ? Math.round(jitter(64, 0.15)) : 0,
        avgQueryMs: chaos === 'db_saturation' ? Number(jitter(420, 0.15).toFixed(1)) : Number(jitter(4.8, 0.15).toFixed(1)),
      },
      lastSeen: nowIso,
    },
    {
      id: 'pg-replica-02',
      name: 'postgres-orders-replica-02',
      type: 'database',
      subtype: 'PostgreSQL 16.4 Read Replica',
      region: 'us-east-1',
      status: chaos === 'db_saturation' ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos === 'db_saturation' ? 81 : 28, 0.08).toFixed(1)),
      memoryPercent: Number(jitter(65, 0.05).toFixed(1)),
      diskPercent: 64.2,
      networkMbps: Number(jitter(160, 0.12).toFixed(1)),
      uptimeSec: 3455800,
      labels: { engine: 'postgresql-16', role: 'read-replica', tier: 'rds-db.r6g.xlarge' },
      metrics: {
        activeConnections: Math.round(jitter(74, 0.1)),
        replicationLagMs: chaos === 'db_saturation' ? Number(jitter(840, 0.15).toFixed(0)) : Number(jitter(6.5, 0.2).toFixed(1)),
      },
      lastSeen: nowIso,
    },
    // Cloud summary nodes
    {
      id: 'cloud-aws-prod',
      name: 'AWS Production Account (us-east-1)',
      type: 'cloud',
      subtype: 'AWS EKS + RDS + ElastiCache',
      region: 'us-east-1',
      status: chaos ? 'warning' : 'healthy',
      cpuPercent: Number(jitter(chaos ? 68 : 39, 0.08).toFixed(1)),
      memoryPercent: Number(jitter(61, 0.05).toFixed(1)),
      diskPercent: 52.0,
      networkMbps: Number(jitter(820, 0.12).toFixed(1)),
      uptimeSec: 7776000,
      labels: { provider: 'aws', account: 'prod-849201' },
      metrics: { ec2Instances: 18, natGateways: 3, monthlySpendUsd: 4820 },
      lastSeen: nowIso,
    },
    {
      id: 'cloud-gcp-analytics',
      name: 'GCP Worker Fleet (us-central1)',
      type: 'cloud',
      subtype: 'GCP Compute + Cloud Monitoring',
      region: 'us-central1',
      status: 'healthy',
      cpuPercent: Number(jitter(29, 0.1).toFixed(1)),
      memoryPercent: Number(jitter(47, 0.06).toFixed(1)),
      diskPercent: 39.1,
      networkMbps: Number(jitter(195, 0.15).toFixed(1)),
      uptimeSec: 6912000,
      labels: { provider: 'gcp', project: 'pulsegrid-prod' },
      metrics: { computeVms: 6, pubsubBacklog: 12 },
      lastSeen: nowIso,
    },
  ];

  for (const r of resources) {
    if (r.type === 'k8s' && store.k8sSummary.connected) {
      continue;
    }
    store.infraResources.set(r.id, r);
  }
}

function generateServiceStatsAndTopology(): ServiceStats[] {
  const chaos = store.getActiveChaos()?.type ?? null;

  const stats: ServiceStats[] = MICROSERVICES.map((name) => {
    const base = BASE_SERVICE_PROFILES[name];
    let rps = jitter(base.rps, 0.09);
    let p50Ms = jitter(base.p50, 0.12);
    let p95Ms = jitter(base.p95, 0.14);
    let p99Ms = jitter(base.p99, 0.15);
    let errorRate = jitter(base.err, 0.25);

    if (chaos === 'latency_spike') {
      if (name === 'payments-service') {
        p50Ms *= 4.8;
        p95Ms *= 5.6;
        p99Ms *= 6.2;
      } else if (name === 'checkout-service') {
        p50Ms *= 4.2;
        p95Ms *= 5.1;
        p99Ms *= 5.8;
      } else if (name === 'api-gateway') {
        p50Ms *= 2.4;
        p95Ms *= 3.8;
        p99Ms *= 4.5;
      }
    } else if (chaos === 'error_burst') {
      if (name === 'payments-service') {
        errorRate = jitter(22.5, 0.15);
        p95Ms *= 1.8;
      } else if (name === 'checkout-service') {
        errorRate = jitter(14.8, 0.15);
        p95Ms *= 1.6;
      } else if (name === 'api-gateway') {
        errorRate = jitter(6.4, 0.15);
      }
    } else if (chaos === 'redis_outage') {
      if (name === 'auth-service' || name === 'checkout-service') {
        errorRate = jitter(9.2, 0.2);
        p95Ms *= 3.2;
        p99Ms *= 3.9;
      } else if (name === 'api-gateway') {
        errorRate = jitter(4.6, 0.2);
        p95Ms *= 2.3;
      }
    } else if (chaos === 'db_saturation') {
      if (name === 'checkout-service' || name === 'inventory-service') {
        p50Ms *= 4.5;
        p95Ms *= 6.4;
        p99Ms *= 7.5;
        errorRate = jitter(7.8, 0.2);
      } else if (name === 'payments-service') {
        p95Ms *= 2.9;
        errorRate = jitter(4.1, 0.2);
      } else if (name === 'api-gateway') {
        p95Ms *= 3.1;
        errorRate = jitter(3.4, 0.2);
      }
    } else if (chaos === 'pod_crashloop') {
      if (name === 'checkout-service') {
        rps *= 0.42;
        errorRate = jitter(31.0, 0.12);
        p95Ms *= 3.4;
      } else if (name === 'api-gateway') {
        errorRate = jitter(8.9, 0.15);
        p95Ms *= 2.1;
      }
    }

    const status: 'healthy' | 'degraded' | 'critical' =
      errorRate > 5 || p95Ms > 500
        ? 'critical'
        : errorRate > 1.5 || p95Ms > 250
          ? 'degraded'
          : 'healthy';

    const existingSpansCount =
      store.serviceStats.find((s) => s.name === name)?.spansCount ?? Math.round(rps * 4);

    return {
      name,
      rps: Number(rps.toFixed(1)),
      errorRate: Number(Math.min(100, errorRate).toFixed(2)),
      p50Ms: Number(p50Ms.toFixed(1)),
      p95Ms: Number(p95Ms.toFixed(1)),
      p99Ms: Number(p99Ms.toFixed(1)),
      status,
      spansCount: existingSpansCount + Math.round(rps * 0.25),
    };
  });

  store.serviceStats = stats;

  const findStat = (n: MicroserviceName) => stats.find((s) => s.name === n)!;
  const gw = findStat('api-gateway');
  const auth = findStat('auth-service');
  const checkout = findStat('checkout-service');
  const payments = findStat('payments-service');
  const inventory = findStat('inventory-service');
  const notify = findStat('notification-worker');

  const redisStatus: 'healthy' | 'degraded' | 'critical' =
    chaos === 'redis_outage' ? 'critical' : 'healthy';
  const pgStatus: 'healthy' | 'degraded' | 'critical' =
    chaos === 'db_saturation' ? 'critical' : 'healthy';

  const nodes: TopologyNode[] = [
    {
      id: 'api-gateway',
      label: 'api-gateway',
      type: 'gateway',
      rps: gw.rps,
      errorRate: gw.errorRate,
      p95Ms: gw.p95Ms,
      status: gw.status,
    },
    {
      id: 'auth-service',
      label: 'auth-service',
      type: 'service',
      rps: auth.rps,
      errorRate: auth.errorRate,
      p95Ms: auth.p95Ms,
      status: auth.status,
    },
    {
      id: 'checkout-service',
      label: 'checkout-service',
      type: 'service',
      rps: checkout.rps,
      errorRate: checkout.errorRate,
      p95Ms: checkout.p95Ms,
      status: checkout.status,
    },
    {
      id: 'payments-service',
      label: 'payments-service',
      type: 'service',
      rps: payments.rps,
      errorRate: payments.errorRate,
      p95Ms: payments.p95Ms,
      status: payments.status,
    },
    {
      id: 'inventory-service',
      label: 'inventory-service',
      type: 'service',
      rps: inventory.rps,
      errorRate: inventory.errorRate,
      p95Ms: inventory.p95Ms,
      status: inventory.status,
    },
    {
      id: 'notification-worker',
      label: 'notification-worker',
      type: 'service',
      rps: notify.rps,
      errorRate: notify.errorRate,
      p95Ms: notify.p95Ms,
      status: notify.status,
    },
    {
      id: 'redis-session-cache',
      label: 'redis-session-cache',
      type: 'cache',
      rps: chaos === 'redis_outage' ? 12 : Number((auth.rps + checkout.rps * 0.6).toFixed(1)),
      errorRate: chaos === 'redis_outage' ? 98.5 : 0.04,
      p95Ms: chaos === 'redis_outage' ? 1250 : 2.1,
      status: redisStatus,
    },
    {
      id: 'postgres-orders-db',
      label: 'postgres-orders-db',
      type: 'database',
      rps: Number((checkout.rps * 1.3 + inventory.rps * 0.9 + payments.rps * 0.8).toFixed(1)),
      errorRate: chaos === 'db_saturation' ? 8.6 : 0.08,
      p95Ms: chaos === 'db_saturation' ? 680 : 11.4,
      status: pgStatus,
    },
  ];

  const edges: TopologyEdge[] = [
    {
      source: 'api-gateway',
      target: 'auth-service',
      rps: auth.rps,
      avgLatencyMs: auth.p50Ms,
      errorRate: auth.errorRate,
    },
    {
      source: 'api-gateway',
      target: 'checkout-service',
      rps: checkout.rps,
      avgLatencyMs: checkout.p50Ms,
      errorRate: checkout.errorRate,
    },
    {
      source: 'api-gateway',
      target: 'inventory-service',
      rps: Number((inventory.rps * 0.5).toFixed(1)),
      avgLatencyMs: inventory.p50Ms,
      errorRate: inventory.errorRate,
    },
    {
      source: 'auth-service',
      target: 'redis-session-cache',
      rps: auth.rps,
      avgLatencyMs: chaos === 'redis_outage' ? 850 : 1.8,
      errorRate: chaos === 'redis_outage' ? 95 : 0.02,
    },
    {
      source: 'checkout-service',
      target: 'payments-service',
      rps: payments.rps,
      avgLatencyMs: payments.p50Ms,
      errorRate: payments.errorRate,
    },
    {
      source: 'checkout-service',
      target: 'inventory-service',
      rps: Number((inventory.rps * 0.5).toFixed(1)),
      avgLatencyMs: inventory.p50Ms,
      errorRate: inventory.errorRate,
    },
    {
      source: 'checkout-service',
      target: 'redis-session-cache',
      rps: Number((checkout.rps * 0.6).toFixed(1)),
      avgLatencyMs: chaos === 'redis_outage' ? 920 : 2.3,
      errorRate: chaos === 'redis_outage' ? 92 : 0.05,
    },
    {
      source: 'checkout-service',
      target: 'postgres-orders-db',
      rps: Number((checkout.rps * 1.2).toFixed(1)),
      avgLatencyMs: chaos === 'db_saturation' ? 540 : 8.5,
      errorRate: chaos === 'db_saturation' ? 8.1 : 0.06,
    },
    {
      source: 'payments-service',
      target: 'postgres-orders-db',
      rps: Number((payments.rps * 0.8).toFixed(1)),
      avgLatencyMs: chaos === 'db_saturation' ? 490 : 9.4,
      errorRate: chaos === 'db_saturation' ? 6.2 : 0.05,
    },
    {
      source: 'payments-service',
      target: 'notification-worker',
      rps: notify.rps,
      avgLatencyMs: notify.p50Ms,
      errorRate: notify.errorRate,
    },
    {
      source: 'inventory-service',
      target: 'postgres-orders-db',
      rps: Number((inventory.rps * 0.9).toFixed(1)),
      avgLatencyMs: chaos === 'db_saturation' ? 610 : 7.8,
      errorRate: chaos === 'db_saturation' ? 9.2 : 0.04,
    },
  ];

  store.topology = { nodes, edges };
  return stats;
}

function generateDistributedTraceAndLogs(ts: number): void {
  const chaos = store.getActiveChaos()?.type ?? null;
  const traceId = randomHex(16);
  const nowIso = new Date(ts).toISOString();

  const rootSpanId = randomHex(8);
  const authSpanId = randomHex(8);
  const redisSpanId = randomHex(8);
  const checkoutSpanId = randomHex(8);
  const inventorySpanId = randomHex(8);
  const dbSpanId = randomHex(8);
  const paymentsSpanId = randomHex(8);
  const notifySpanId = randomHex(8);

  const authDur = chaos === 'redis_outage' ? Math.round(jitter(420, 0.2)) : Math.round(jitter(14, 0.25));
  const redisDur = chaos === 'redis_outage' ? Math.round(jitter(390, 0.2)) : Math.round(jitter(2, 0.3));
  const invDur = chaos === 'db_saturation' ? Math.round(jitter(310, 0.2)) : Math.round(jitter(21, 0.25));
  const dbDur = chaos === 'db_saturation' ? Math.round(jitter(640, 0.2)) : Math.round(jitter(11, 0.25));
  const payDur =
    chaos === 'latency_spike'
      ? Math.round(jitter(720, 0.2))
      : chaos === 'error_burst'
        ? Math.round(jitter(240, 0.25))
        : Math.round(jitter(48, 0.25));
  const notifyDur = Math.round(jitter(18, 0.25));
  const checkoutOverhead = chaos === 'pod_crashloop' ? Math.round(jitter(450, 0.2)) : 12;
  const checkoutDur = Math.max(invDur, dbDur) + payDur + checkoutOverhead;
  const rootDur = authDur + checkoutDur + 8;

  const redisErr = chaos === 'redis_outage';
  const dbErr = chaos === 'db_saturation' && Math.random() < 0.65;
  const payErr =
    (chaos === 'error_burst' && Math.random() < 0.75) ||
    (chaos === 'latency_spike' && Math.random() < 0.2);
  const podErr = chaos === 'pod_crashloop' && Math.random() < 0.8;
  const randomErr = !chaos && Math.random() < 0.04;

  const hasError = redisErr || dbErr || payErr || podErr || randomErr;

  const spans: SpanRecord[] = [
    {
      spanId: rootSpanId,
      traceId,
      service: 'api-gateway',
      operation: 'POST /api/v2/checkout',
      kind: 'server',
      startOffsetMs: 0,
      durationMs: rootDur,
      status: hasError ? 'error' : 'ok',
      tags: {
        'http.method': 'POST',
        'http.route': '/api/v2/checkout',
        'http.status_code': hasError ? (podErr ? 503 : 500) : 200,
        'net.host.name': 'aws-us-east-edge-01',
      },
      ...(hasError
        ? {
            errorMessage: podErr
              ? 'upstream connect error: checkout-service pod in CrashLoopBackOff'
              : redisErr
                ? 'session cache unavailable: ECONNREFUSED redis-session-primary-01:6379'
                : dbErr
                  ? 'SQLSTATE 40P01: deadlock detected on orders_table'
                  : 'payment gateway upstream returned HTTP 502',
          }
        : {}),
    },
    {
      spanId: authSpanId,
      parentSpanId: rootSpanId,
      traceId,
      service: 'auth-service',
      operation: 'VerifyBearerJWT',
      kind: 'server',
      startOffsetMs: 3,
      durationMs: authDur,
      status: redisErr ? 'error' : 'ok',
      tags: { 'auth.scheme': 'Bearer', 'user.tier': 'enterprise' },
      ...(redisErr ? { errorMessage: 'Redis session lookup timed out after 380ms' } : {}),
    },
    {
      spanId: redisSpanId,
      parentSpanId: authSpanId,
      traceId,
      service: 'auth-service',
      operation: 'REDIS GET session:usr_8842',
      kind: 'cache',
      startOffsetMs: 5,
      durationMs: redisDur,
      status: redisErr ? 'error' : 'ok',
      tags: { 'db.system': 'redis', 'db.operation': 'GET', 'cache.hit': !redisErr },
      ...(redisErr ? { errorMessage: 'ECONNREFUSED 10.24.18.9:6379' } : {}),
    },
    {
      spanId: checkoutSpanId,
      parentSpanId: rootSpanId,
      traceId,
      service: 'checkout-service',
      operation: 'OrchestrateOrder',
      kind: 'server',
      startOffsetMs: authDur + 4,
      durationMs: checkoutDur,
      status: podErr || dbErr || payErr ? 'error' : 'ok',
      tags: { 'k8s.pod.name': 'checkout-service-7d9c4b-x2k9p', 'order.currency': 'USD' },
      ...(podErr ? { errorMessage: 'OOMKilled / CrashLoopBackOff during cart hydration' } : {}),
    },
    {
      spanId: inventorySpanId,
      parentSpanId: checkoutSpanId,
      traceId,
      service: 'inventory-service',
      operation: 'ReserveStockBatch',
      kind: 'client',
      startOffsetMs: authDur + 9,
      durationMs: invDur,
      status: 'ok',
      tags: { 'inventory.sku_count': 3, 'warehouse': 'us-east' },
    },
    {
      spanId: dbSpanId,
      parentSpanId: checkoutSpanId,
      traceId,
      service: 'checkout-service',
      operation: 'SELECT * FROM orders FOR UPDATE',
      kind: 'db',
      startOffsetMs: authDur + 11,
      durationMs: dbDur,
      status: dbErr ? 'error' : 'ok',
      tags: {
        'db.system': 'postgresql',
        'db.name': 'orders',
        'db.pool.active': chaos === 'db_saturation' ? 488 : 42,
      },
      ...(dbErr ? { errorMessage: 'pq: canceling statement due to lock timeout (500ms)' } : {}),
    },
    {
      spanId: paymentsSpanId,
      parentSpanId: checkoutSpanId,
      traceId,
      service: 'payments-service',
      operation: 'ChargeCardIntent',
      kind: 'client',
      startOffsetMs: authDur + Math.max(invDur, dbDur) + 2,
      durationMs: payDur,
      status: payErr || randomErr ? 'error' : 'ok',
      tags: { 'payment.provider': 'stripe-gateway', 'retry.attempt': payErr ? 2 : 0 },
      ...(payErr || randomErr
        ? { errorMessage: 'Stripe upstream 502 Bad Gateway: connection reset by peer' }
        : {}),
    },
    {
      spanId: notifySpanId,
      parentSpanId: paymentsSpanId,
      traceId,
      service: 'notification-worker',
      operation: 'EnqueueOrderReceipt',
      kind: 'internal',
      startOffsetMs: authDur + Math.max(invDur, dbDur) + payDur - 5,
      durationMs: notifyDur,
      status: 'ok',
      tags: { 'messaging.system': 'kafka', 'messaging.destination': 'order.receipts' },
    },
  ];

  const trace: TraceRecord = {
    traceId,
    rootService: 'api-gateway',
    rootOperation: 'POST /api/v2/checkout',
    startTimeMs: ts,
    durationMs: rootDur,
    spanCount: spans.length,
    hasError,
    source: 'simulator',
    services: Array.from(new Set(spans.map((s) => s.service))),
    spans,
  };
  store.addTrace(trace);

  // Correlated logs sharing exact traceId
  const rootLogSeverity: LogSeverity = hasError ? 'ERROR' : rootDur > 350 ? 'WARN' : 'INFO';
  store.addLog({
    id: `log-${ts}-${randomHex(4)}`,
    timestamp: nowIso,
    severity: rootLogSeverity,
    service: 'api-gateway',
    host: 'aws-us-east-edge-01',
    traceId,
    spanId: rootSpanId,
    message: hasError
      ? `POST /api/v2/checkout failed status=${podErr ? 503 : 500} duration=${rootDur}ms`
      : `POST /api/v2/checkout completed status=200 duration=${rootDur}ms`,
    source: 'simulator',
    attributes: {
      httpMethod: 'POST',
      httpRoute: '/api/v2/checkout',
      durationMs: rootDur,
      chaos: chaos ?? 'none',
    },
  });

  if (redisErr) {
    store.addLog({
      id: `log-${ts}-${randomHex(4)}`,
      timestamp: nowIso,
      severity: 'ERROR',
      service: 'auth-service',
      host: 'azure-westeu-auth-03',
      traceId,
      spanId: redisSpanId,
      message: 'Redis connection pool exhausted: ECONNREFUSED redis-session-primary-01:6379',
      source: 'simulator',
      attributes: { redisHost: 'redis-session-primary-01', port: 6379 },
    });
  }
  if (dbErr) {
    store.addLog({
      id: `log-${ts}-${randomHex(4)}`,
      timestamp: nowIso,
      severity: 'ERROR',
      service: 'checkout-service',
      host: 'checkout-service-7d9c4b-x2k9p',
      traceId,
      spanId: dbSpanId,
      message: 'PostgreSQL lock wait timeout exceeded (488/500 active connections)',
      source: 'simulator',
      attributes: { dbHost: 'postgres-orders-primary-01', activeConnections: 488 },
    });
  }
  if (payErr || randomErr) {
    store.addLog({
      id: `log-${ts}-${randomHex(4)}`,
      timestamp: nowIso,
      severity: 'ERROR',
      service: 'payments-service',
      host: 'payments-service-5f88d1-m8q4w',
      traceId,
      spanId: paymentsSpanId,
      message: `Payment authorization failed after ${payDur}ms: upstream 502 Bad Gateway`,
      source: 'simulator',
      attributes: { provider: 'stripe-gateway', durationMs: payDur },
    });
  }
  if (podErr) {
    store.addLog({
      id: `log-${ts}-${randomHex(4)}`,
      timestamp: nowIso,
      severity: 'ERROR',
      service: 'checkout-service',
      host: 'prod-eks-us-east-1',
      traceId,
      spanId: checkoutSpanId,
      message: 'Pod checkout-service-7d9c4b-x2k9p entered CrashLoopBackOff (exit code 137 OOMKilled)',
      source: 'simulator',
      attributes: { namespace: 'commerce', exitCode: 137 },
    });
  }
  if (!hasError && chaos === 'latency_spike') {
    store.addLog({
      id: `log-${ts}-${randomHex(4)}`,
      timestamp: nowIso,
      severity: 'WARN',
      service: 'payments-service',
      host: 'payments-service-5f88d1-m8q4w',
      traceId,
      spanId: paymentsSpanId,
      message: `Slow upstream payment gateway call detected (${payDur}ms > 350ms threshold)`,
      source: 'simulator',
      attributes: { durationMs: payDur, thresholdMs: 350 },
    });
  }
}

function sampleSimulatedDurationMs(svc: ServiceStats): number {
  const u = Math.random();
  let val: number;
  if (u < 0.5) {
    val = svc.p50Ms * (0.4 + Math.random() * 0.6);
  } else if (u < 0.95) {
    val = svc.p50Ms + Math.random() * Math.max(1, svc.p95Ms - svc.p50Ms);
  } else if (u < 0.99) {
    val = svc.p95Ms + Math.random() * Math.max(1, svc.p99Ms - svc.p95Ms);
  } else {
    val = svc.p99Ms * (1 + Math.random() * 0.35);
  }
  return Math.max(1, Math.round(val));
}

function recordSimulatedRequests(stats: ServiceStats[], ts: number): void {
  const errProbScale = 1 / 100;
  for (const svc of stats) {
    const count = Math.max(12, Math.min(80, Math.round(svc.rps * 0.05)));
    const errProb = Math.min(1, Math.max(0, svc.errorRate * errProbScale));
    for (let i = 0; i < count; i += 1) {
      const durationMs = sampleSimulatedDurationMs(svc);
      const isError = Math.random() < errProb;
      recordRequest(svc.name, durationMs, isError, ts);
    }
  }
}

export function runSimulationTick(customTs?: number): void {
  const ts = customTs ?? Date.now();
  const nowIso = new Date(ts).toISOString();

  updateSimulatedInfra(nowIso);
  const stats = generateServiceStatsAndTopology();
  recordSimulatedRequests(stats, ts);
  generateDistributedTraceAndLogs(ts);

  const gw = stats.find((s) => s.name === 'api-gateway')!;
  const avgErr =
    stats.reduce((acc, s) => acc + s.errorRate, 0) / Math.max(1, stats.length);
  const maxP95 = Math.max(...stats.map((s) => s.p95Ms));
  const maxP99 = Math.max(...stats.map((s) => s.p99Ms));
  const avgP50 =
    stats.reduce((acc, s) => acc + s.p50Ms, 0) / Math.max(1, stats.length);

  const infraList = Array.from(store.infraResources.values());
  const cpuAvg =
    infraList.reduce((acc, r) => acc + r.cpuPercent, 0) / Math.max(1, infraList.length);
  const memAvg =
    infraList.reduce((acc, r) => acc + r.memoryPercent, 0) / Math.max(1, infraList.length);

  store.addMetricPoint({
    ts,
    time: formatTimeHHMMSS(ts),
    rps: Number(gw.rps.toFixed(1)),
    p50: Number(avgP50.toFixed(1)),
    p95: Number(maxP95.toFixed(1)),
    p99: Number(maxP99.toFixed(1)),
    errorRate: Number(avgErr.toFixed(2)),
    cpuAvg: Number(cpuAvg.toFixed(1)),
    memAvg: Number(memAvg.toFixed(1)),
  });

  refreshOtlpServices();
}

export function seedInitialWorkload(ticks = 20): void {
  const now = Date.now();
  for (let i = ticks; i >= 1; i -= 1) {
    runSimulationTick(now - i * 2500);
  }
}

let simTimer: NodeJS.Timeout | null = null;

export function startWorkloadSimulator(): void {
  if (simTimer) clearInterval(simTimer);
  simTimer = setInterval(() => {
    if (store.demoWorkloadEnabled) {
      runSimulationTick();
    }
  }, 2500);
}

export function stopWorkloadSimulator(): void {
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
}
