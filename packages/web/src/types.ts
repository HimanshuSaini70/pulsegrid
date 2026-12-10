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
  source: 'otlp' | 'container' | 'system' | 'synthetic' | 'simulator' | string;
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
  keywordMatched?: boolean;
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
}

export interface UptimeMonitorPayload {
  name: string;
  url: string;
  method?: string;
  intervalSec?: number;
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
export type AlertStatus = 'pending' | 'firing' | 'acknowledged' | 'resolved';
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
export type AlertCondition = '>' | '>=' | '<' | '<=' | '==';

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
  isBuiltin?: boolean;
  channelIds?: string[];
}

export interface AlertNote {
  id: string;
  author: string;
  text: string;
  at: string;
}

export interface AlertTimelineEvent {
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
  labels: Record<string, string>;
  notes?: AlertNote[];
  timeline?: AlertTimelineEvent[];
}

export interface AlertCounts {
  pending?: number;
  firing: number;
  acknowledged: number;
  resolved: number;
  total?: number;
}

export interface AlertsResponse {
  incidents: AlertIncident[];
  rules: AlertRule[];
  counts?: AlertCounts;
  summary?: {
    firing: number;
    acknowledged: number;
    resolved: number;
    pending?: number;
  };
  silencedCount?: number;
}

export interface AlertSample {
  ts?: number | string;
  timestamp?: string;
  value?: number;
  message?: string;
  service?: string;
  [key: string]: unknown;
}

export interface AlertDetailResponse {
  incident: AlertIncident;
  rule?: AlertRule | null;
  deliveries?: NotificationDelivery[];
  samples?: AlertSample[];
}

export interface AlertRulePreviewPayload {
  service: string;
  metric: AlertMetric;
  condition: AlertCondition;
  threshold: number;
  windowSec: number;
  pattern?: string;
}

export interface AlertRulePreviewResponse {
  currentValue: number;
  threshold: number;
  condition: AlertCondition;
  wouldTrigger: boolean;
  matchingSamples?: Array<Record<string, unknown> | string>;
  evaluatedAt: string;
}

export interface AlertStatsResponse {
  range: string;
  totalIncidents: number;
  firing: number;
  pending: number;
  acknowledged: number;
  resolved: number;
  mttaSec: number | null;
  mttrSec: number | null;
  topNoisyRules: Array<{ ruleId: string; name: string; count: number }>;
  bySeverity: Record<string, number>;
  byService: Record<string, number>;
}

export interface NotificationChannelField {
  name: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'boolean' | 'select' | 'textarea' | string;
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  helpText?: string;
  options?: Array<string | { label: string; value: string }>;
}

export interface NotificationChannelTypeMeta {
  type: string;
  label: string;
  description: string;
  fields: NotificationChannelField[];
}

export interface NotificationChannel {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  isDefault?: boolean;
  config: Record<string, unknown>;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestError?: string;
  lastDeliveryAt?: string;
  lastDeliveryStatus?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NotificationPolicy {
  id: string;
  name: string;
  enabled: boolean;
  match: {
    severities?: AlertSeverity[];
    services?: string[];
    ruleIds?: string[];
  };
  channelIds: string[];
  includeDefaultChannels?: boolean;
  notifyOn: Array<'firing' | 'acknowledged' | 'resolved' | string>;
  repeatIntervalMin?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SilenceRule {
  id: string;
  name: string;
  reason?: string;
  match: {
    service?: string;
    severity?: AlertSeverity | string;
    ruleId?: string;
  };
  startsAt: string;
  endsAt: string;
  createdBy?: string;
  active?: boolean;
}

export interface NotificationDelivery {
  id: string;
  incidentId?: string;
  incidentName?: string;
  ruleId?: string;
  channelId: string;
  channelName?: string;
  channelType?: string;
  eventType: string;
  status: 'sent' | 'failed' | 'rate_limited' | 'suppressed' | string;
  httpStatus?: number;
  attemptCount?: number;
  error?: string;
  suppressionReason?: string;
  sentAt?: string;
  timestamp?: string;
  createdAt?: string;
}

export interface NotificationStatsResponse {
  totalDeliveries: number;
  sent: number;
  failed: number;
  suppressed: number;
  byChannelType: Record<string, { total: number; sent: number; failed: number } | number>;
  activeSilences: number;
  enabledChannels: number;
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

export interface AuthCheckResponse {
  authRequired: boolean;
  authenticated?: boolean;
}

export interface K8sPodContainer {
  name: string;
  image: string;
  ready: boolean;
  restartCount: number;
  state: string;
  reason?: string;
  message?: string;
  ports?: Array<{ name?: string; containerPort: number; protocol?: string }>;
  resources?: {
    requests?: { cpu?: string; memory?: string };
    limits?: { cpu?: string; memory?: string };
  };
}

export interface K8sPodCondition {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

export interface K8sPodMetricPoint {
  ts: number;
  time: string;
  cpuPercent: number;
  memoryPercent: number;
  cpuMillicores?: number;
  memoryMi?: number;
}

export interface K8sPodDetail {
  name: string;
  namespace: string;
  status: 'healthy' | 'warning' | 'critical';
  phase: string;
  nodeName: string;
  podIP: string;
  hostIP?: string;
  qosClass?: string;
  age?: string;
  createdAt?: string;
  restarts: number;
  ownerKind?: string;
  ownerName?: string;
  serviceName?: string;
  labels: Record<string, string>;
  annotations?: Record<string, string>;
  containers: K8sPodContainer[];
  conditions: K8sPodCondition[];
  metricsHistory?: K8sPodMetricPoint[];
  cpuPercent?: number;
  memoryPercent?: number;
  cpuMillicores?: number;
  memoryMi?: number;
}

export interface K8sPodEvent {
  id?: string;
  type: 'Normal' | 'Warning' | string;
  reason: string;
  message: string;
  count?: number;
  firstTimestamp?: string;
  lastTimestamp?: string;
  timestamp?: string;
  source?: string;
}

export interface K8sPodLogLine {
  id?: string;
  timestamp?: string;
  ts?: string;
  level?: string;
  severity?: string;
  container?: string;
  message?: string;
  line?: string;
  json?: Record<string, unknown> | null;
  traceId?: string;
  raw?: string;
}

export interface K8sPodLogsResponse {
  pod?: string;
  namespace?: string;
  container?: string;
  lines?: K8sPodLogLine[];
  logs?: K8sPodLogLine[] | string[];
}

export interface ChangeEvent {
  id: string;
  timestamp: string;
  ts?: number;
  type: string;
  title: string;
  service?: string;
  namespace?: string;
  version?: string;
  author?: string;
  summary?: string;
}

export interface LogPattern {
  id?: string;
  template: string;
  pattern?: string;
  count: number;
  severity: LogSeverity | string;
  services: string[];
  sampleMessage?: string;
  lastSeen?: string;
}

export type AiProvider = 'ollama' | 'openai' | 'none';
export type AiMode = 'readonly' | 'plan' | 'action';
export type AiActionScope =
  | 'dashboards:write'
  | 'alerts:write'
  | 'silences:write'
  | 'uptime:write'
  | 'slos:write'
  | 'modules:write';
export type AiActionRisk = 'low' | 'medium' | 'high';
export type AiActionStatus = 'pending' | 'executed' | 'rejected' | 'blocked' | 'failed';

export interface AiStatusResponse {
  provider: AiProvider | string;
  model: string;
  baseUrl: string;
  reachable: boolean;
  mcpConnected: boolean;
  toolsCount: number;
  readOnly: boolean;
  mode?: AiMode;
  scopes?: AiActionScope[];
  maxActionsPerTurn?: number;
  pendingActionsCount?: number;
}

export interface AiSettings {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  apiKey?: string;
  hasApiKey?: boolean;
  allowWrite?: boolean;
  mode?: AiMode;
  scopes?: AiActionScope[];
  maxActionsPerTurn?: number;
  timeoutMs?: number;
  mcpUrl?: string;
}

export interface AiActionProposal {
  id: string;
  toolName: string;
  label?: string;
  title?: string;
  description?: string;
  scope: AiActionScope | string;
  risk?: AiActionRisk;
  args?: Record<string, unknown> | unknown;
  status: AiActionStatus;
  mode?: AiMode;
  reason?: string;
  error?: string;
  output?: string;
  resourceLink?: string;
  createdAt: string;
  decidedAt?: string;
  executedAt?: string;
}

export interface AiActionsResponse {
  pending: AiActionProposal[];
  audit: AiActionProposal[];
}

export interface AiActionDecisionResponse {
  ok: boolean;
  action: AiActionProposal;
  output?: string;
  resourceLink?: string;
  error?: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatEntityContext {
  type: 'pod' | 'incident' | 'service' | 'trace' | 'monitor';
  id: string;
}

export interface AiChatContext {
  page?: string;
  entity?: AiChatEntityContext;
}

export interface AiToolStep {
  id: string;
  toolName: string;
  args?: unknown;
  status: 'running' | 'ok' | 'error';
  preview?: string;
  durationMs?: number;
}
