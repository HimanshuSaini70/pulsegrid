export type ModuleId =
  | 'metrics'
  | 'logs'
  | 'tracing'
  | 'uptime'
  | 'alerts'
  | 'slo'
  | 'mcp'
  | 'ebpf'
  | 'grafana'
  | 'clickhouse';

export interface ModuleConfig {
  id: ModuleId;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  port: number;
  dockerProfile: string;
  helmKey: string;
  status: 'active' | 'disabled' | 'external-ready';
  features: string[];
}

export interface GeneratedConfigs {
  dockerComposeCmd: string;
  otelCollectorYaml: string;
  prometheusYaml: string;
  helmValuesYaml: string;
  envFile: string;
  enabledProfiles: string[];
}

export interface IntegrationConfig {
  id: string;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  status: 'active' | 'disabled';
  metricsCount: number;
  tags: string[];
}

export interface IntegrationSnippet {
  id: string;
  name: string;
  installScript: string;
  configYaml: string;
  verifyCommand: string;
  docsAnchor: string;
}

export type InfraType = 'vm' | 'k8s' | 'docker' | 'redis' | 'database' | 'cloud';
export type InfraTypeFilter = 'all' | InfraType;
export type K8sSubtype = 'node' | 'pod' | 'deployment';

export interface InfraResource {
  id: string;
  name: string;
  type: InfraType;
  subtype: string;
  region: string;
  status: 'healthy' | 'warning' | 'critical';
  isLiveHost?: boolean;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  networkMbps: number;
  uptimeSec: number;
  labels: Record<string, string>;
  metrics: Record<string, number | string>;
  lastSeen: string;
}

export interface InfraSummary {
  total: number;
  healthy: number;
  warning: number;
  critical: number;
  byType: Record<string, number>;
}

export interface InfraResponse {
  resources: InfraResource[];
  summary: InfraSummary;
}

export interface K8sSummary {
  connected: boolean;
  mode: 'in-cluster' | 'proxy' | 'disabled';
  error?: string;
  cluster: {
    name: string;
    provider: 'kind' | 'gke' | 'eks' | 'aks' | 'openshift' | 'unknown';
    version: string;
    nodeCount: number;
    namespaceCount: number;
    podCount: number;
    runningPods: number;
    deploymentCount: number;
  };
  namespaces: Array<{
    name: string;
    pods: number;
    runningPods: number;
    deployments: number;
  }>;
  lastSyncAt: string | null;
}

export interface HostMetrics {
  hostname: string;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  loadAvg: number[];
  totalMemGb: number;
  freeMemGb: number;
  uptimeSec: number;
}

export interface MetricSeriesPoint {
  ts: number;
  time: string;
  rps: number;
  p50: number;
  p95: number;
  p99: number;
  errorRate: number;
  cpuAvg: number;
  memAvg: number;
}

export interface ServiceStats {
  name: string;
  rps: number;
  errorRate: number;
  p50Ms?: number;
  p95Ms: number;
  p99Ms?: number;
  status?: 'healthy' | 'degraded' | 'critical';
  spansCount?: number;
}

export interface MetricsResponse {
  series: MetricSeriesPoint[];
  services: ServiceStats[];
  host: HostMetrics;
  externalBackends: Record<string, { url: string; reachable: boolean }>;
}

export type SpanKind = 'server' | 'client' | 'internal' | 'db' | 'cache';

export interface SpanRecord {
  spanId: string;
  parentSpanId?: string;
  traceId: string;
  service: string;
  operation: string;
  kind: SpanKind;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  tags: Record<string, string | number | boolean>;
  errorMessage?: string;
}

export interface TraceSummary {
  traceId: string;
  rootService: string;
  rootOperation: string;
  startTimeMs: number;
  durationMs: number;
  spanCount: number;
  hasError: boolean;
  source: 'otlp' | 'simulator';
  services: string[];
}

export interface TraceRecord extends TraceSummary {
  spans: SpanRecord[];
}

export interface TraceDetailResponse {
  trace: TraceRecord;
  correlatedLogs: LogEntry[];
}

export type LogSeverity = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  id: string;
  timestamp: string;
  severity: LogSeverity;
  service: string;
  host: string;
  traceId?: string;
  spanId?: string;
  message: string;
  source: 'otlp' | 'system' | 'simulator';
  attributes: Record<string, unknown>;
}

export interface LogVolumeBucket {
  time: string;
  info: number;
  warn: number;
  error: number;
}

export interface LogsResponse {
  logs: LogEntry[];
  volume: LogVolumeBucket[];
  total: number;
}

export type UptimeStatus = 'up' | 'degraded' | 'down';

export interface UptimeCheck {
  timestamp: string;
  status: UptimeStatus;
  latencyMs: number;
  statusCode: number;
  error?: string;
}

export interface UptimeMonitor {
  id: string;
  name: string;
  url: string;
  method: string;
  intervalSec: number;
  status: UptimeStatus;
  uptime24h: number;
  avgLatencyMs: number;
  lastStatusCode: number;
  sslDaysRemaining: number | null;
  lastCheckedAt: string;
  checks: UptimeCheck[];
}

export interface UptimeSummary {
  total: number;
  up: number;
  degraded: number;
  down: number;
  avgUptime24h: number;
  avgLatencyMs: number;
}

export interface UptimeResponse {
  monitors: UptimeMonitor[];
  summary: UptimeSummary;
}

export interface SloConfig {
  id: string;
  name: string;
  service: string;
  type: 'availability' | 'latency';
  targetPercent: number;
  thresholdMs?: number;
  windowDays: number;
}

export interface SloStatus extends SloConfig {
  currentSli: number;
  compliant: boolean;
  errorBudgetRemainingPercent: number;
  burnRate5m: number;
  burnRate1h: number;
  burnRate6h: number;
  policyAction: string;
}

export type AlertSeverity = 'critical' | 'warning' | 'info';
export type AlertStatus = 'firing' | 'acknowledged' | 'resolved';

export interface AlertRule {
  id: string;
  name: string;
  service: string;
  metric: 'errorRate' | 'p95Ms' | 'cpuPercent' | 'memoryPercent' | 'uptimeDown' | 'burnRate';
  condition: '>' | '>=' | '<';
  threshold: number;
  severity: AlertSeverity;
  enabled: boolean;
  description: string;
  windowSec: number;
}

export interface AlertIncident {
  id: string;
  ruleId: string;
  name: string;
  service: string;
  severity: AlertSeverity;
  status: AlertStatus;
  message: string;
  value: number;
  threshold: number;
  firedAt: string;
  acknowledgedAt?: string;
  resolvedAt?: string;
  labels: Record<string, string>;
}

export interface AlertsResponse {
  incidents: AlertIncident[];
  rules: AlertRule[];
  summary: {
    firing: number;
    acknowledged: number;
    resolved: number;
  };
}

export interface RcaCausalStep {
  step: number;
  component: string;
  signal: 'metric' | 'trace' | 'log' | 'infra' | 'alert';
  detail: string;
}

export interface RcaRemediation {
  title: string;
  command: string;
  priority: 'high' | 'medium' | 'low';
}

export interface RcaReport {
  generatedAt: string;
  status: 'healthy' | 'incident_detected';
  confidencePercent: number;
  rootCauseService: string;
  rootCauseTitle: string;
  summary: string;
  causalChain: RcaCausalStep[];
  affectedServices: string[];
  evidenceTraceIds: string[];
  remediations: RcaRemediation[];
}

export type ChaosType =
  | 'latency_spike'
  | 'error_burst'
  | 'redis_outage'
  | 'db_saturation'
  | 'pod_crashloop';

export interface ActiveChaos {
  type: ChaosType;
  expiresAt: number;
}

export interface TopologyNode {
  id: string;
  label: string;
  type: 'gateway' | 'service' | 'cache' | 'database';
  rps: number;
  errorRate: number;
  p95Ms: number;
  status: 'healthy' | 'degraded' | 'critical';
}

export interface TopologyEdge {
  source: string;
  target: string;
  rps: number;
  avgLatencyMs: number;
  errorRate: number;
}

export interface TopologyResponse {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

export interface HealthResponse {
  status: string;
  uptimeSec: number;
  timestamp: string;
  demoWorkloadEnabled: boolean;
  activeChaos: { type: string; expiresAt: number } | null;
  enabledModules: ModuleId[];
  host: {
    hostname: string;
    cpuPercent: number;
    memoryPercent: number;
  };
}

export interface OverviewResponse {
  kpis: {
    rps: number;
    errorRate: number;
    p95LatencyMs: number;
    p99LatencyMs: number;
    activeHosts: number;
    healthyPods: number;
    totalPods: number;
    uptimeAvg: number;
    activeAlerts: number;
    avgSloBudget: number;
  };
  latencySeries: Array<{
    ts: number;
    time: string;
    rps: number;
    p50: number;
    p95: number;
    p99: number;
    errorRate: number;
  }>;
  services: Array<{
    name: string;
    rps: number;
    errorRate: number;
    p95Ms: number;
    status: 'healthy' | 'degraded' | 'critical';
    spansCount: number;
  }>;
  activeAlerts: AlertIncident[];
  rcaSummary: RcaReport;
  enabledModules: ModuleId[];
  activeChaos: { type: string; expiresAt: number } | null;
  demoWorkloadEnabled: boolean;
}

export interface McpToolInfo {
  name: string;
  description: string;
}

export interface McpExecuteResult {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  durationMs: number;
  timestamp: string;
}

export interface StreamTelemetryEvent {
  timestamp: string;
  overview: OverviewResponse;
  latestLogs: LogEntry[];
}
