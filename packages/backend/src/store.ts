import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import {
  ActiveChaos,
  AlertIncident,
  AlertRule,
  ChaosType,
  ExternalBackendStatus,
  HostMetrics,
  InfraResource,
  IntegrationConfig,
  IntegrationSnippet,
  K8sSummary,
  LogEntry,
  MetricSeriesPoint,
  ModuleConfig,
  ModuleId,
  PersistedConfig,
  RcaReport,
  ServiceStats,
  SloConfig,
  SloStatus,
  TopologyEdge,
  TopologyNode,
  TraceRecord,
  UptimeMonitor,
} from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Works from both packages/backend/src/store.ts and packages/backend/dist/store.js
export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(REPO_ROOT, 'data');
export const CONFIG_FILE_PATH = path.resolve(DATA_DIR, 'config.json');

const DEFAULT_MODULES: ModuleConfig[] = [
  {
    id: 'metrics',
    name: 'Metrics & Host Telemetry',
    category: 'Core Telemetry',
    description: 'Real-time RED/USE metrics, Linux host collector, and Prometheus remote scrape engine.',
    enabled: true,
    port: 9090,
    dockerProfile: 'metrics',
    helmKey: 'prometheus.enabled',
    status: 'active',
    features: ['Linux Host Collector', 'RED Service Metrics', 'PromQL Query Proxy', 'OTLP /v1/metrics'],
  },
  {
    id: 'logs',
    name: 'Logs & Stream Explorer',
    category: 'Core Telemetry',
    description: 'Structured log ingestion, trace-correlated log search, and Loki storage connector.',
    enabled: true,
    port: 3100,
    dockerProfile: 'logs',
    helmKey: 'loki.enabled',
    status: 'active',
    features: ['Full-text & Facet Search', 'Trace-to-Log Correlation', 'Volume Histograms', 'OTLP /v1/logs'],
  },
  {
    id: 'tracing',
    name: 'Distributed Tracing & Topology',
    category: 'Core Telemetry',
    description: 'End-to-end waterfall spans, service dependency graph, and Tempo backend support.',
    enabled: true,
    port: 3200,
    dockerProfile: 'tracing',
    helmKey: 'tempo.enabled',
    status: 'active',
    features: ['OTLP HTTP /v1/traces', 'Span Waterfall', 'Live Service Map', 'Tail Latency Tracking'],
  },
  {
    id: 'uptime',
    name: 'Synthetic Uptime Probes',
    category: 'Reliability',
    description: 'Active HTTP(S) endpoint availability probing with latency histograms and TLS checks.',
    enabled: true,
    port: 4101,
    dockerProfile: 'core',
    helmKey: 'uptime.enabled',
    status: 'active',
    features: ['Live Fetch Probes', 'Custom Intervals', 'SSL Expiry Checks', 'On-demand Trigger'],
  },
  {
    id: 'alerts',
    name: 'Alerting & Incident Manager',
    category: 'Reliability',
    description: 'Threshold & burn-rate alert evaluator with Alertmanager webhook ingestion and ack/resolve.',
    enabled: true,
    port: 9093,
    dockerProfile: 'alerts',
    helmKey: 'alertmanager.enabled',
    status: 'active',
    features: ['Rule Evaluation Engine', 'Alertmanager Webhook', 'Ack & Resolve Workflow', 'Chaos Detection'],
  },
  {
    id: 'slo',
    name: 'SLO & Error Budget Engine',
    category: 'Reliability',
    description: 'Availability and latency SLIs with multi-window burn rates (5m/1h/6h) and policy triggers.',
    enabled: true,
    port: 4101,
    dockerProfile: 'core',
    helmKey: 'slo.enabled',
    status: 'active',
    features: ['Multi-window Burn Rates', 'Error Budget Tracking', 'Custom SLO Creation', 'Policy Guardrails'],
  },
  {
    id: 'mcp',
    name: 'AI MCP Server & Studio',
    category: 'AI Operations',
    description: 'Model Context Protocol server exposing 15 live observability & RCA tools for AI agents.',
    enabled: true,
    port: 4102,
    dockerProfile: 'mcp',
    helmKey: 'mcp.enabled',
    status: 'active',
    features: ['15 Observability Tools', 'Automated RCA', 'Direct Web Studio', 'Claude/Cursor Ready'],
  },
  {
    id: 'ebpf',
    name: 'eBPF Zero-Code Profiler',
    category: 'Instrumentation',
    description: 'Kernel-level eBPF network flow, syscall latency, and zero-instrumentation JVM/Go tracing.',
    enabled: false,
    port: 4318,
    dockerProfile: 'ebpf',
    helmKey: 'ebpf.enabled',
    status: 'disabled',
    features: ['Zero-Code HTTP/gRPC', 'TCP Retransmit Tracking', 'CPU Flamegraphs', 'OTel Collector Bridge'],
  },
  {
    id: 'grafana',
    name: 'Grafana Dashboards',
    category: 'Visualization',
    description: 'Pre-provisioned Grafana instance wired to Prometheus, Loki, and Tempo datasources.',
    enabled: false,
    port: 3005,
    dockerProfile: 'grafana',
    helmKey: 'grafana.enabled',
    status: 'disabled',
    features: ['Provisioned Datasources', 'Golden Signal Boards', 'Kubernetes Dashboards', 'Direct Embed'],
  },
  {
    id: 'clickhouse',
    name: 'ClickHouse Telemetry Store',
    category: 'Storage',
    description: 'High-cardinality columnar storage for long-term trace, log, and OTLP metric retention.',
    enabled: false,
    port: 8123,
    dockerProfile: 'clickhouse',
    helmKey: 'clickhouse.enabled',
    status: 'disabled',
    features: ['Columnar Compression', 'Sub-second Rollups', 'OTel ClickHouse Exporter', '90d Retention'],
  },
];

const DEFAULT_INTEGRATIONS: IntegrationConfig[] = [
  {
    id: 'linux-vm',
    name: 'Linux Host & VMs',
    category: 'OS & Hosts',
    description: 'Collect CPU, memory, load average, disk I/O, and journald logs via OTel Host Metrics.',
    enabled: true,
    status: 'active',
    metricsCount: 42,
    tags: ['host', 'linux', 'node-exporter', 'otel'],
  },
  {
    id: 'windows-vm',
    name: 'Windows Server VMs',
    category: 'OS & Hosts',
    description: 'Monitor Windows Performance Counters, IIS, and Event Logs through OTel Collector.',
    enabled: false,
    status: 'disabled',
    metricsCount: 36,
    tags: ['host', 'windows', 'eventlog'],
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes Cluster',
    category: 'Containers & K8s',
    description: 'Pod health, node pressure, kube-state-metrics, and DaemonSet OTLP forwarding.',
    enabled: true,
    status: 'active',
    metricsCount: 84,
    tags: ['k8s', 'pods', 'helm', 'daemonset'],
  },
  {
    id: 'docker',
    name: 'Docker Engine',
    category: 'Containers & K8s',
    description: 'Container CPU/mem cgroups, restart counts, and stdout/stderr log collection.',
    enabled: true,
    status: 'active',
    metricsCount: 28,
    tags: ['containers', 'cgroups', 'logs'],
  },
  {
    id: 'redis',
    name: 'Redis Cache',
    category: 'Databases & Queues',
    description: 'Cache hit ratio, evicted keys, connected clients, and command latency percentiles.',
    enabled: true,
    status: 'active',
    metricsCount: 31,
    tags: ['cache', 'in-memory', 'latency'],
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    category: 'Databases & Queues',
    description: 'Active connections, lock waits, slow queries, replication lag, and buffer cache hits.',
    enabled: true,
    status: 'active',
    metricsCount: 47,
    tags: ['sql', 'database', 'locks', 'queries'],
  },
  {
    id: 'mysql',
    name: 'MySQL / InnoDB',
    category: 'Databases & Queues',
    description: 'InnoDB buffer pool utilization, threads running, slow query rate, and binlog metrics.',
    enabled: false,
    status: 'disabled',
    metricsCount: 39,
    tags: ['sql', 'database', 'innodb'],
  },
  {
    id: 'mongodb',
    name: 'MongoDB',
    category: 'Databases & Queues',
    description: 'WiredTiger cache, oplog window, read/write operation counters, and replica lag.',
    enabled: false,
    status: 'disabled',
    metricsCount: 33,
    tags: ['nosql', 'document', 'replica-set'],
  },
  {
    id: 'kafka',
    name: 'Apache Kafka',
    category: 'Databases & Queues',
    description: 'Consumer group lag, partition under-replication, broker throughput, and ISR shrinks.',
    enabled: false,
    status: 'disabled',
    metricsCount: 52,
    tags: ['streaming', 'queue', 'consumer-lag'],
  },
  {
    id: 'nginx',
    name: 'NGINX Ingress',
    category: 'Web & Mesh',
    description: 'Request rate, upstream response latency, 4xx/5xx status breakdown, and active connections.',
    enabled: true,
    status: 'active',
    metricsCount: 24,
    tags: ['proxy', 'ingress', 'http'],
  },
  {
    id: 'envoy-istio',
    name: 'Envoy & Istio Mesh',
    category: 'Web & Mesh',
    description: 'Service mesh mTLS traffic, circuit breakers, retry counts, and distributed trace headers.',
    enabled: false,
    status: 'disabled',
    metricsCount: 58,
    tags: ['mesh', 'envoy', 'istio', 'mtls'],
  },
  {
    id: 'aws',
    name: 'AWS CloudWatch & EKS',
    category: 'Cloud Providers',
    description: 'EC2, EKS, RDS, ELB, and Lambda telemetry via OTel CloudWatch Metric Streams.',
    enabled: true,
    status: 'active',
    metricsCount: 64,
    tags: ['cloud', 'aws', 'eks', 'rds'],
  },
  {
    id: 'gcp',
    name: 'Google Cloud (GCP)',
    category: 'Cloud Providers',
    description: 'GKE clusters, Cloud SQL, Pub/Sub, and Compute Engine metrics via Cloud Monitoring.',
    enabled: false,
    status: 'disabled',
    metricsCount: 54,
    tags: ['cloud', 'gcp', 'gke'],
  },
  {
    id: 'azure',
    name: 'Microsoft Azure',
    category: 'Cloud Providers',
    description: 'AKS, Azure Monitor, Cosmos DB, and Application Gateway metrics ingestion.',
    enabled: false,
    status: 'disabled',
    metricsCount: 49,
    tags: ['cloud', 'azure', 'aks'],
  },
  {
    id: 'nodejs',
    name: 'Node.js OpenTelemetry',
    category: 'Language Runtimes',
    description: 'Auto-instrument Express, Fastify, HTTP, pg, and Redis with event loop lag metrics.',
    enabled: true,
    status: 'active',
    metricsCount: 22,
    tags: ['apm', 'typescript', 'otel-sdk'],
  },
  {
    id: 'python',
    name: 'Python OpenTelemetry',
    category: 'Language Runtimes',
    description: 'Auto-instrument FastAPI, Django, Flask, SQLAlchemy, and Celery tasks.',
    enabled: true,
    status: 'active',
    metricsCount: 21,
    tags: ['apm', 'fastapi', 'otel-sdk'],
  },
  {
    id: 'golang',
    name: 'Go OpenTelemetry',
    category: 'Language Runtimes',
    description: 'Goroutine runtime stats, net/http, gRPC interceptors, and structured slog forwarding.',
    enabled: true,
    status: 'active',
    metricsCount: 19,
    tags: ['apm', 'grpc', 'otel-sdk'],
  },
  {
    id: 'java-ebpf',
    name: 'Java & eBPF Auto-Trace',
    category: 'Language Runtimes',
    description: 'JVM heap/GC telemetry plus zero-code Java agent & eBPF span injection.',
    enabled: false,
    status: 'disabled',
    metricsCount: 37,
    tags: ['apm', 'jvm', 'ebpf'],
  },
];

const DEFAULT_SLOS: SloConfig[] = [
  {
    id: 'slo-api-gateway-avail',
    name: 'API Gateway Availability',
    service: 'api-gateway',
    type: 'availability',
    targetPercent: 99.9,
    windowDays: 30,
  },
  {
    id: 'slo-checkout-latency',
    name: 'Checkout p95 Latency < 250ms',
    service: 'checkout-service',
    type: 'latency',
    targetPercent: 99.0,
    thresholdMs: 250,
    windowDays: 30,
  },
  {
    id: 'slo-payments-avail',
    name: 'Payments Processing Success',
    service: 'payments-service',
    type: 'availability',
    targetPercent: 99.95,
    windowDays: 30,
  },
  {
    id: 'slo-auth-latency',
    name: 'Auth Token Verification < 120ms',
    service: 'auth-service',
    type: 'latency',
    targetPercent: 99.5,
    thresholdMs: 120,
    windowDays: 30,
  },
];

const DEFAULT_ALERT_RULES: AlertRule[] = [
  {
    id: 'rule-high-error-rate',
    name: 'High Service Error Rate',
    service: '*',
    metric: 'errorRate',
    condition: '>',
    threshold: 3.0,
    severity: 'critical',
    enabled: true,
    description: 'Triggers when any microservice 5xx error rate exceeds 3.0%.',
    windowSec: 60,
  },
  {
    id: 'rule-high-p95-latency',
    name: 'Elevated p95 Tail Latency',
    service: '*',
    metric: 'p95Ms',
    condition: '>',
    threshold: 350,
    severity: 'warning',
    enabled: true,
    description: 'Triggers when service p95 response latency rises above 350ms.',
    windowSec: 60,
  },
  {
    id: 'rule-host-cpu-saturation',
    name: 'Infrastructure CPU Saturation',
    service: 'infra',
    metric: 'cpuPercent',
    condition: '>',
    threshold: 88,
    severity: 'critical',
    enabled: true,
    description: 'Triggers when host or database CPU utilization exceeds 88%.',
    windowSec: 120,
  },
  {
    id: 'rule-slo-burn-rate',
    name: 'SLO Fast Error Budget Burn',
    service: 'slo',
    metric: 'burnRate',
    condition: '>',
    threshold: 2.0,
    severity: 'warning',
    enabled: true,
    description: 'Triggers when 5m SLO error budget burn rate exceeds 2.0x.',
    windowSec: 300,
  },
  {
    id: 'rule-uptime-down',
    name: 'Synthetic Endpoint Down',
    service: 'uptime',
    metric: 'uptimeDown',
    condition: '>=',
    threshold: 1,
    severity: 'critical',
    enabled: true,
    description: 'Triggers when an active synthetic HTTP monitor fails consecutive checks.',
    windowSec: 30,
  },
  {
    id: 'rule-k8s-pod-crashloop',
    name: 'Kubernetes Pod CrashLoop / Critical',
    service: 'k8s',
    metric: 'k8sPodCrashLoop',
    condition: '>=',
    threshold: 1,
    severity: 'critical',
    enabled: true,
    description: 'Triggers when any Kubernetes pod is critical (CrashLoopBackOff/ImagePullBackOff/Failed) or restarts increase within 5m.',
    windowSec: 300,
  },
  {
    id: 'rule-k8s-node-not-ready',
    name: 'Kubernetes Node NotReady',
    service: 'k8s',
    metric: 'k8sNodeNotReady',
    condition: '>=',
    threshold: 1,
    severity: 'critical',
    enabled: true,
    description: 'Triggers when any Kubernetes cluster node reports NotReady status.',
    windowSec: 60,
  },
];

const DEFAULT_UPTIME_SEED = [
  {
    id: 'mon-control-plane',
    name: 'PulseGrid Control Plane Health',
    url: 'http://localhost:4101/api/health',
    method: 'GET',
    intervalSec: 15,
  },
  {
    id: 'mon-mcp-http',
    name: 'PulseGrid MCP HTTP Endpoint',
    url: process.env.MCP_HEALTH_URL || 'http://localhost:4102/health',
    method: 'GET',
    intervalSec: 15,
  },
  {
    id: 'mon-example-api',
    name: 'Public Edge Reference (example.com)',
    url: 'https://example.com',
    method: 'GET',
    intervalSec: 30,
  },
  {
    id: 'mon-httpbin-status',
    name: 'HTTPBin Edge Probe',
    url: 'https://httpbin.org/status/200',
    method: 'GET',
    intervalSec: 30,
  },
];

class TelemetryStore {
  public startedAt = Date.now();
  public modules: ModuleConfig[] = structuredClone(DEFAULT_MODULES);
  public integrations: IntegrationConfig[] = structuredClone(DEFAULT_INTEGRATIONS);
  public demoWorkloadEnabled = true;
  public activeChaos: ActiveChaos | null = null;

  public hostMetrics: HostMetrics = {
    hostname: os.hostname(),
    cpuPercent: 18.4,
    memoryPercent: 46.2,
    diskPercent: 34.0,
    loadAvg: os.loadavg().map((v) => Number(v.toFixed(2))),
    totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
    freeMemGb: Number((os.freemem() / 1024 ** 3).toFixed(2)),
    uptimeSec: Math.round(os.uptime()),
  };

  public metricSeries: MetricSeriesPoint[] = [];
  public serviceStats: ServiceStats[] = [];
  public traces: TraceRecord[] = [];
  public logs: LogEntry[] = [];
  public infraResources = new Map<string, InfraResource>();
  public k8sSummary: K8sSummary = {
    connected: false,
    mode: 'disabled',
    cluster: {
      name: process.env.CLUSTER_NAME?.trim() || 'k8s-cluster',
      provider: 'unknown',
      version: '',
      nodeCount: 0,
      namespaceCount: 0,
      podCount: 0,
      runningPods: 0,
      deploymentCount: 0,
    },
    namespaces: [],
    lastSyncAt: null,
  };
  public k8sRestartEvents: Array<{
    podId: string;
    podName: string;
    namespace: string;
    delta: number;
    ts: number;
  }> = [];
  public topology: { nodes: TopologyNode[]; edges: TopologyEdge[] } = {
    nodes: [],
    edges: [],
  };

  public uptimeMonitors: UptimeMonitor[] = [];
  public sloConfigs: SloConfig[] = structuredClone(DEFAULT_SLOS);
  public sloStatuses: SloStatus[] = [];
  public alertRules: AlertRule[] = structuredClone(DEFAULT_ALERT_RULES);
  public incidents: AlertIncident[] = [];
  public rcaReport: RcaReport = {
    generatedAt: new Date().toISOString(),
    status: 'healthy',
    confidencePercent: 98,
    rootCauseService: 'none',
    rootCauseTitle: 'All systems operating within nominal SLO thresholds',
    summary:
      'No active anomalies detected across distributed traces, RED metrics, infrastructure telemetry, or synthetic probes.',
    causalChain: [],
    affectedServices: [],
    evidenceTraceIds: [],
    remediations: [],
  };

  public externalBackends: Record<string, ExternalBackendStatus> = {
    prometheus: { url: 'http://localhost:9090', reachable: false },
    loki: { url: 'http://localhost:3100', reachable: false },
    tempo: { url: 'http://localhost:3200', reachable: false },
    alertmanager: { url: 'http://localhost:9093', reachable: false },
    grafana: { url: 'http://localhost:3005', reachable: false },
    clickhouse: { url: 'http://localhost:8123', reachable: false },
  };

  private writeChain: Promise<void> = Promise.resolve();

  constructor() {
    this.loadPersistedConfig();
  }

  public loadPersistedConfig(): void {
    try {
      if (fs.existsSync(CONFIG_FILE_PATH)) {
        const raw = fs.readFileSync(CONFIG_FILE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedConfig>;

        if (parsed.modules) {
          for (const mod of this.modules) {
            if (typeof parsed.modules[mod.id] === 'boolean') {
              mod.enabled = parsed.modules[mod.id];
              mod.status = this.computeModuleStatus(mod);
            }
          }
        }
        if (parsed.integrations) {
          for (const integ of this.integrations) {
            if (typeof parsed.integrations[integ.id] === 'boolean') {
              integ.enabled = parsed.integrations[integ.id];
              integ.status = integ.enabled ? 'active' : 'disabled';
            }
          }
        }
        if (typeof parsed.demoWorkloadEnabled === 'boolean') {
          this.demoWorkloadEnabled = parsed.demoWorkloadEnabled;
        }
        if (Array.isArray(parsed.slos) && parsed.slos.length > 0) {
          this.sloConfigs = parsed.slos;
        }
        if (parsed.alertRules) {
          for (const rule of this.alertRules) {
            if (typeof parsed.alertRules[rule.id] === 'boolean') {
              rule.enabled = parsed.alertRules[rule.id];
            }
          }
        }
        if (Array.isArray(parsed.uptimeMonitors) && parsed.uptimeMonitors.length > 0) {
          this.uptimeMonitors = parsed.uptimeMonitors.map((m) => this.createEmptyMonitor(m));
          if (process.env.MCP_HEALTH_URL) {
            const mcpMon = this.uptimeMonitors.find((m) => m.id === 'mon-mcp-http');
            if (mcpMon) {
              mcpMon.url = process.env.MCP_HEALTH_URL;
            }
          }
        } else {
          this.uptimeMonitors = DEFAULT_UPTIME_SEED.map((m) => this.createEmptyMonitor(m));
        }
      } else {
        this.uptimeMonitors = DEFAULT_UPTIME_SEED.map((m) => this.createEmptyMonitor(m));
        this.persistSync();
      }
    } catch {
      this.uptimeMonitors = DEFAULT_UPTIME_SEED.map((m) => this.createEmptyMonitor(m));
    }
  }

  private createEmptyMonitor(seed: {
    id: string;
    name: string;
    url: string;
    method: string;
    intervalSec: number;
  }): UptimeMonitor {
    return {
      id: seed.id,
      name: seed.name,
      url: seed.url,
      method: seed.method || 'GET',
      intervalSec: seed.intervalSec || 15,
      status: 'up',
      uptime24h: 100,
      avgLatencyMs: 0,
      lastStatusCode: 200,
      sslDaysRemaining: seed.url.startsWith('https://') ? 82 : null,
      lastCheckedAt: new Date().toISOString(),
      checks: [],
    };
  }

  public computeModuleStatus(mod: ModuleConfig): 'active' | 'disabled' | 'external-ready' {
    if (!mod.enabled) return 'disabled';
    if (mod.id === 'grafana') {
      return this.externalBackends.grafana?.reachable ? 'active' : 'external-ready';
    }
    if (mod.id === 'clickhouse') {
      return this.externalBackends.clickhouse?.reachable ? 'active' : 'external-ready';
    }
    if (mod.id === 'ebpf') {
      return 'external-ready';
    }
    return 'active';
  }

  public refreshModuleStatuses(): void {
    for (const mod of this.modules) {
      mod.status = this.computeModuleStatus(mod);
    }
  }

  private buildPersistedPayload(): PersistedConfig {
    const modulesMap = {} as Record<ModuleId, boolean>;
    for (const mod of this.modules) {
      modulesMap[mod.id] = mod.enabled;
    }
    const integrationsMap: Record<string, boolean> = {};
    for (const integ of this.integrations) {
      integrationsMap[integ.id] = integ.enabled;
    }
    const alertRulesMap: Record<string, boolean> = {};
    for (const rule of this.alertRules) {
      alertRulesMap[rule.id] = rule.enabled;
    }
    return {
      modules: modulesMap,
      integrations: integrationsMap,
      demoWorkloadEnabled: this.demoWorkloadEnabled,
      slos: this.sloConfigs,
      alertRules: alertRulesMap,
      uptimeMonitors: this.uptimeMonitors.map((m) => ({
        id: m.id,
        name: m.name,
        url: m.url,
        method: m.method,
        intervalSec: m.intervalSec,
      })),
    };
  }

  public persistSync(): void {
    const dir = path.dirname(CONFIG_FILE_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${CONFIG_FILE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.buildPersistedPayload(), null, 2), 'utf-8');
    fs.renameSync(tmpPath, CONFIG_FILE_PATH);
  }

  public persist(): Promise<void> {
    const payload = JSON.stringify(this.buildPersistedPayload(), null, 2);
    this.writeChain = this.writeChain
      .then(async () => {
        const dir = path.dirname(CONFIG_FILE_PATH);
        await fs.promises.mkdir(dir, { recursive: true });
        const tmpPath = `${CONFIG_FILE_PATH}.${process.pid}.${Date.now()}.tmp`;
        await fs.promises.writeFile(tmpPath, payload, 'utf-8');
        await fs.promises.rename(tmpPath, CONFIG_FILE_PATH);
      })
      .catch((err) => {
        console.error('[PulseGrid Store] Persist error:', err);
      });
    return this.writeChain;
  }

  public getEnabledModuleIds(): ModuleId[] {
    return this.modules.filter((m) => m.enabled).map((m) => m.id);
  }

  public getActiveChaos(): ActiveChaos | null {
    if (this.activeChaos && Date.now() >= this.activeChaos.expiresAt) {
      this.activeChaos = null;
    }
    return this.activeChaos;
  }

  public setChaos(type: ChaosType | 'clear', durationSec = 120): ActiveChaos | null {
    if (type === 'clear') {
      this.activeChaos = null;
      return null;
    }
    this.activeChaos = {
      type,
      expiresAt: Date.now() + Math.max(10, durationSec) * 1000,
    };
    return this.activeChaos;
  }

  public addMetricPoint(point: MetricSeriesPoint): void {
    this.metricSeries.push(point);
    if (this.metricSeries.length > 180) {
      this.metricSeries.splice(0, this.metricSeries.length - 180);
    }
  }

  public addTrace(trace: TraceRecord): void {
    this.traces.unshift(trace);
    if (this.traces.length > 200) {
      this.traces.length = 200;
    }
  }

  public addLog(entry: LogEntry): void {
    this.logs.unshift(entry);
    if (this.logs.length > 1000) {
      this.logs.length = 1000;
    }
  }

  public pruneOldRestartEvents(now = Date.now()): void {
    const cutoff = now - 5 * 60 * 1000;
    this.k8sRestartEvents = this.k8sRestartEvents.filter((ev) => ev.ts >= cutoff);
  }

  public recordPodRestartEvent(
    podId: string,
    podName: string,
    namespace: string,
    delta: number,
    now = Date.now()
  ): void {
    this.k8sRestartEvents.push({ podId, podName, namespace, delta, ts: now });
    this.pruneOldRestartEvents(now);
  }

  public getRecentPodRestartDelta(podId: string, now = Date.now()): number {
    this.pruneOldRestartEvents(now);
    let total = 0;
    for (const ev of this.k8sRestartEvents) {
      if (ev.podId === podId) {
        total += ev.delta;
      }
    }
    return total;
  }

  public hasRecentPodRestart(podId: string, now = Date.now()): boolean {
    return this.getRecentPodRestartDelta(podId, now) > 0;
  }

  public getIntegrationSnippet(id: string): IntegrationSnippet | null {
    const integ = this.integrations.find((i) => i.id === id);
    if (!integ) return null;

    const templates: Record<string, Omit<IntegrationSnippet, 'id' | 'name'>> = {
      'linux-vm': {
        installScript: `curl -sSL https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v0.114.0/otelcol-contrib_0.114.0_linux_amd64.tar.gz | tar xz
./otelcol-contrib --config=pulsegrid-linux-vm.yaml`,
        configYaml: `receivers:
  hostmetrics:
    collection_interval: 10s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      filesystem: {}
      load: {}
      network: {}
  filelog:
    include: [/var/log/syslog, /var/log/auth.log]
exporters:
  otlphttp:
    endpoint: http://localhost:4101
    tls:
      insecure: true
service:
  pipelines:
    metrics:
      receivers: [hostmetrics]
      exporters: [otlphttp]
    logs:
      receivers: [filelog]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s http://localhost:4101/api/infra?type=vm | jq '.resources[] | {name, cpuPercent, memoryPercent}'`,
        docsAnchor: '#integration-linux-vm',
      },
      'windows-vm': {
        installScript: `Invoke-WebRequest -Uri https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v0.114.0/otelcol-contrib_0.114.0_windows_amd64.tar.gz -OutFile otelcol.tar.gz
tar -xf otelcol.tar.gz
.\\otelcol-contrib.exe --config=pulsegrid-windows.yaml`,
        configYaml: `receivers:
  hostmetrics:
    collection_interval: 15s
    scrapers:
      cpu: {}
      memory: {}
      logicaldisk: {}
  windowseventlog:
    channel: Application
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [hostmetrics]
      exporters: [otlphttp]
    logs:
      receivers: [windowseventlog]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s http://localhost:4101/api/logs?q=windows | jq '.total'`,
        docsAnchor: '#integration-windows-vm',
      },
      kubernetes: {
        installScript: `helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts
helm upgrade --install pulsegrid-agent open-telemetry/opentelemetry-collector -f pulsegrid-k8s-values.yaml`,
        configYaml: `mode: daemonset
presets:
  kubernetesAttributes:
    enabled: true
  kubeletMetrics:
    enabled: true
  logsCollection:
    enabled: true
config:
  exporters:
    otlphttp:
      endpoint: http://host.docker.internal:4101
  service:
    pipelines:
      traces:
        exporters: [otlphttp]
      metrics:
        exporters: [otlphttp]
      logs:
        exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=k8s" | jq '.summary'`,
        docsAnchor: '#integration-kubernetes',
      },
      docker: {
        installScript: `docker run -d --name pulsegrid-docker-agent --pid=host \\
  -v /var/run/docker.sock:/var/run/docker.sock:ro \\
  -v $(pwd)/pulsegrid-docker.yaml:/etc/otelcol/config.yaml \\
  otel/opentelemetry-collector-contrib:0.114.0`,
        configYaml: `receivers:
  docker_stats:
    endpoint: unix:///var/run/docker.sock
    collection_interval: 10s
exporters:
  otlphttp:
    endpoint: http://host.docker.internal:4101
service:
  pipelines:
    metrics:
      receivers: [docker_stats]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=docker" | jq '.resources | length'`,
        docsAnchor: '#integration-docker',
      },
      redis: {
        installScript: `otelcol-contrib --config=pulsegrid-redis.yaml`,
        configYaml: `receivers:
  redis:
    endpoint: localhost:6379
    collection_interval: 10s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [redis]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=redis" | jq '.resources'`,
        docsAnchor: '#integration-redis',
      },
      postgresql: {
        installScript: `psql -c "CREATE USER pulsegrid WITH PASSWORD 'pulsegrid'; GRANT pg_monitor TO pulsegrid;"
otelcol-contrib --config=pulsegrid-postgres.yaml`,
        configYaml: `receivers:
  postgresql:
    endpoint: localhost:5432
    username: pulsegrid
    password: \${env:PG_PASSWORD}
    databases: [postgres, appdb]
    collection_interval: 10s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [postgresql]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=database" | jq '.resources'`,
        docsAnchor: '#integration-postgresql',
      },
      mysql: {
        installScript: `mysql -e "CREATE USER 'pulsegrid'@'%' IDENTIFIED BY 'pulsegrid'; GRANT PROCESS, REPLICATION CLIENT, SELECT ON *.* TO 'pulsegrid'@'%';"
otelcol-contrib --config=pulsegrid-mysql.yaml`,
        configYaml: `receivers:
  mysql:
    endpoint: localhost:3306
    username: pulsegrid
    password: \${env:MYSQL_PASSWORD}
    collection_interval: 10s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [mysql]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s http://localhost:4101/api/metrics | jq '.externalBackends'`,
        docsAnchor: '#integration-mysql',
      },
      mongodb: {
        installScript: `otelcol-contrib --config=pulsegrid-mongodb.yaml`,
        configYaml: `receivers:
  mongodb:
    hosts:
      - endpoint: localhost:27017
    collection_interval: 15s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [mongodb]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=database" | jq '.summary'`,
        docsAnchor: '#integration-mongodb',
      },
      kafka: {
        installScript: `otelcol-contrib --config=pulsegrid-kafka.yaml`,
        configYaml: `receivers:
  kafkametrics:
    brokers: [localhost:9092]
    scrapers: [brokers, topics, consumers]
    collection_interval: 15s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [kafkametrics]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s http://localhost:4101/api/metrics | jq '.services'`,
        docsAnchor: '#integration-kafka',
      },
      nginx: {
        installScript: `# Enable stub_status on NGINX and run OTel nginx receiver
otelcol-contrib --config=pulsegrid-nginx.yaml`,
        configYaml: `receivers:
  nginx:
    endpoint: http://localhost:8080/nginx_status
    collection_interval: 10s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [nginx]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s http://localhost:4101/api/topology | jq '.nodes'`,
        docsAnchor: '#integration-nginx',
      },
      'envoy-istio': {
        installScript: `kubectl apply -f istio-pulsegrid-telemetry.yaml`,
        configYaml: `apiVersion: telemetry.istio.io/v1alpha1
kind: Telemetry
metadata:
  name: pulsegrid-mesh-tracing
  namespace: istio-system
spec:
  tracing:
    - providers:
        - name: otel-http
      randomSamplingPercentage: 100.0
  # Configure meshConfig extensionProvider -> http://localhost:4318`,
        verifyCommand: `curl -s http://localhost:4101/api/traces | jq '.traces | length'`,
        docsAnchor: '#integration-envoy-istio',
      },
      aws: {
        installScript: `# Deploy AWS Distro for OpenTelemetry (ADOT) forwarding to PulseGrid
export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4318"`,
        configYaml: `receivers:
  awscontainerinsightreceiver:
    collection_interval: 30s
  awscloudwatch:
    region: us-east-1
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [awscontainerinsightreceiver]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=cloud" | jq '.resources'`,
        docsAnchor: '#integration-aws',
      },
      gcp: {
        installScript: `gcloud services enable monitoring.googleapis.com
otelcol-contrib --config=pulsegrid-gcp.yaml`,
        configYaml: `receivers:
  googlecloudmonitoring:
    project_id: \${env:GCP_PROJECT_ID}
    collection_interval: 60s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [googlecloudmonitoring]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=cloud" | jq '.resources'`,
        docsAnchor: '#integration-gcp',
      },
      azure: {
        installScript: `az extension add --name monitor-control-service
otelcol-contrib --config=pulsegrid-azure.yaml`,
        configYaml: `receivers:
  azuremonitor:
    subscription_id: \${env:AZURE_SUBSCRIPTION_ID}
    tenant_id: \${env:AZURE_TENANT_ID}
    collection_interval: 60s
exporters:
  otlphttp:
    endpoint: http://localhost:4101
service:
  pipelines:
    metrics:
      receivers: [azuremonitor]
      exporters: [otlphttp]`,
        verifyCommand: `curl -s "http://localhost:4101/api/infra?type=cloud" | jq '.resources'`,
        docsAnchor: '#integration-azure',
      },
      nodejs: {
        installScript: `npm install @opentelemetry/api @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node @opentelemetry/exporter-trace-otlp-http
export OTEL_SERVICE_NAME="my-node-service"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4101"
node --require @opentelemetry/auto-instrumentations-node/register dist/index.js`,
        configYaml: `OTEL_SERVICE_NAME=my-node-service
OTEL_TRACES_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4101`,
        verifyCommand: `curl -s "http://localhost:4101/api/traces?service=my-node-service" | jq '.traces'`,
        docsAnchor: '#integration-nodejs',
      },
      python: {
        installScript: `pip install opentelemetry-distro opentelemetry-exporter-otlp-proto-http
opentelemetry-bootstrap -a install
export OTEL_SERVICE_NAME="my-python-api"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4101"
opentelemetry-instrument uvicorn app:app --host 0.0.0.0 --port 8000`,
        configYaml: `OTEL_SERVICE_NAME=my-python-api
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4101
OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true`,
        verifyCommand: `curl -s "http://localhost:4101/api/traces?service=my-python-api" | jq '.traces'`,
        docsAnchor: '#integration-python',
      },
      golang: {
        installScript: `go get go.opentelemetry.io/otel go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp
export OTEL_SERVICE_NAME="my-go-service"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4318"
go run ./cmd/server`,
        configYaml: `OTEL_SERVICE_NAME=my-go-service
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_EXPORTER_OTLP_INSECURE=true
# Or send OTLP HTTP/JSON directly to http://localhost:4101/v1/traces`,
        verifyCommand: `curl -s "http://localhost:4101/api/traces?service=my-go-service" | jq '.traces'`,
        docsAnchor: '#integration-golang',
      },
      'java-ebpf': {
        installScript: `curl -L https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar -o opentelemetry-javaagent.jar
OTEL_SERVICE_NAME=my-java-service OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 java -javaagent:opentelemetry-javaagent.jar -jar app.jar`,
        configYaml: `# Zero-code OTel eBPF & Java Agent configuration
OTEL_SERVICE_NAME=my-java-service
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_METRICS_EXPORTER=otlp`,
        verifyCommand: `curl -s http://localhost:4101/api/traces | jq '.traces[:3]'`,
        docsAnchor: '#integration-java-ebpf',
      },
    };

    const selected = templates[id] ?? {
      installScript: `export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4101"`,
      configYaml: `endpoint: http://localhost:4101/v1/traces`,
      verifyCommand: `curl -s http://localhost:4101/api/health`,
      docsAnchor: `#integration-${id}`,
    };

    return {
      id: integ.id,
      name: integ.name,
      ...selected,
    };
  }
}

export const store = new TelemetryStore();
