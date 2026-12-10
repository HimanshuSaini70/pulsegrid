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

export type K8sCollectorMode = 'in-cluster' | 'proxy' | 'disabled';
export type K8sProvider = 'kind' | 'gke' | 'eks' | 'aks' | 'openshift' | 'unknown';

export interface K8sNamespaceSummary {
  name: string;
  pods: number;
  runningPods: number;
  deployments: number;
}

export interface K8sSummary {
  connected: boolean;
  mode: K8sCollectorMode;
  error?: string;
  cluster: {
    name: string;
    provider: K8sProvider;
    version: string;
    nodeCount: number;
    namespaceCount: number;
    podCount: number;
    runningPods: number;
    deploymentCount: number;
  };
  namespaces: K8sNamespaceSummary[];
  lastSyncAt: string | null;
}

export type ChangeEventType = 'deployment' | 'pod_restart' | 'pod_crash' | 'node_not_ready';

export interface ChangeEvent {
  id: string;
  ts: number;
  type: ChangeEventType;
  namespace?: string;
  name: string;
  summary: string;
  details: Record<string, string | number>;
}

export interface K8sHistoryPoint {
  ts: number;
  cpuMillicores: number;
  memoryMi: number;
}

export interface K8sPodCondition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

export interface K8sPodContainerDetail {
  name: string;
  image: string;
  ready: boolean;
  restartCount: number;
  state: 'running' | 'waiting' | 'terminated';
  stateReason?: string;
  lastTerminationReason?: string;
  cpuRequest?: string;
  cpuLimit?: string;
  memoryRequest?: string;
  memoryLimit?: string;
  ports: number[];
}

export interface K8sPodDetailResponse {
  resource: InfraResource;
  pod: {
    namespace: string;
    name: string;
    node: string;
    podIP: string;
    phase: string;
    qosClass: string;
    startTime: string;
    serviceAccount: string;
    labels: Record<string, string>;
    ownerKind: string;
    ownerName: string;
    conditions: K8sPodCondition[];
    containers: K8sPodContainerDetail[];
  };
  serviceName: string | null;
  history: K8sHistoryPoint[];
  relatedAlerts: AlertIncident[];
  relatedSlos: Array<{ id: string; name: string; status: string }>;
}

export interface K8sPodEventItem {
  type: 'Normal' | 'Warning';
  reason: string;
  message: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  source: string;
}

export interface LogLine {
  ts: string;
  line: string;
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'UNKNOWN';
  traceId?: string;
  json?: Record<string, unknown>;
}

export interface LogPatternSummary {
  pattern: string;
  count: number;
  severity: LogSeverity;
  services: string[];
  firstSeen: string;
  lastSeen: string;
  sample: string;
}

export interface InfraSummary {
  total: number;
  healthy: number;
  warning: number;
  critical: number;
  byType: Record<string, number>;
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
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  status: 'healthy' | 'degraded' | 'critical';
  spansCount: number;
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
  source: 'otlp' | 'container' | 'synthetic' | 'system' | 'simulator';
  attributes: Record<string, unknown>;
}

export interface LogVolumeBucket {
  time: string;
  info: number;
  warn: number;
  error: number;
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
  enabled?: boolean;
  timeoutMs?: number;
  expectedStatus?: string;
  keyword?: string;
  keywordMode?: 'contains' | 'not_contains';
  headers?: Record<string, string>;
  body?: string;
  degradedThresholdMs?: number;
  followRedirects?: boolean;
  sslExpiryWarnDays?: number;
  tags?: string[];
  description?: string;
  createdAt?: string;
  updatedAt?: string;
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
export type AlertStatus = 'pending' | 'firing' | 'acknowledged' | 'resolved';
export type AlertCondition = '>' | '>=' | '<' | '<=' | '==';
export type AlertMetric =
  | 'errorRate'
  | 'p95Ms'
  | 'cpuPercent'
  | 'memoryPercent'
  | 'uptimeDown'
  | 'burnRate'
  | 'k8sPodCrashLoop'
  | 'k8sNodeNotReady'
  | 'logErrorCount'
  | 'logPatternCount'
  | 'rps'
  | 'k8sPodRestarts';

export interface AlertRule {
  id: string;
  name: string;
  service: string;
  metric: AlertMetric;
  condition: AlertCondition;
  threshold: number;
  severity: AlertSeverity;
  enabled: boolean;
  description: string;
  windowSec: number;
  forSec?: number;
  resolveAfterSec?: number;
  pattern?: string;
  labels?: Record<string, string>;
  channelIds?: string[];
  isBuiltin?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AlertNote {
  id: string;
  author: string;
  text: string;
  at: string;
}

export interface AlertTimelineEntry {
  at: string;
  type: string;
  actor?: string;
  detail: string;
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
  pendingSince?: string;
  healthySince?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  resolvedAt?: string;
  assignedTo?: string;
  silenced?: boolean;
  notes?: AlertNote[];
  timeline?: AlertTimelineEntry[];
  ruleSnapshot?: Partial<AlertRule>;
  labels: Record<string, string>;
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

export interface ExternalBackendStatus {
  url: string;
  reachable: boolean;
  latencyMs?: number;
  statusCode?: number;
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

export interface PersistedConfig {
  modules: Record<ModuleId, boolean>;
  integrations: Record<string, boolean>;
  demoWorkloadEnabled: boolean;
  slos: SloConfig[];
  alertRules: Record<string, boolean>;
  uptimeMonitors: Array<{
    id: string;
    name: string;
    url: string;
    method: string;
    intervalSec: number;
    enabled?: boolean;
    timeoutMs?: number;
    expectedStatus?: string;
    keyword?: string;
    keywordMode?: 'contains' | 'not_contains';
    headers?: Record<string, string>;
    body?: string;
    degradedThresholdMs?: number;
    followRedirects?: boolean;
    sslExpiryWarnDays?: number;
    tags?: string[];
    description?: string;
    createdAt?: string;
    updatedAt?: string;
  }>;
}
