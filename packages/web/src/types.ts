export type HealthStatus = 'healthy' | 'degraded' | 'critical' | 'firing' | 'enabled' | 'disabled' | 'acked' | 'resolved' | 'unknown';

export type ChaosFaultType =
  | 'none'
  | 'latency_spike'
  | 'error_burst'
  | 'redis_outage'
  | 'db_saturation'
  | 'pod_crashloop'
  | 'clear';

export interface OverviewKpis {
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
}

export interface LatencyPoint {
  timestamp: string;
  time?: string;
  rps: number;
  errorRate?: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface ServiceNodeSummary {
  id?: string;
  name: string;
  status: 'healthy' | 'degraded' | 'critical';
  rps: number;
  errorRate: number;
  p50Ms?: number;
  p95Ms: number;
  p99Ms?: number;
  tier?: string;
  language?: string;
  instances?: number;
}

export interface AlertIncident {
  id: string;
  ruleId?: string;
  title: string;
  service: string;
  severity: 'critical' | 'warning' | 'info' | 'high' | 'medium' | 'low';
  status: 'firing' | 'acked' | 'resolved';
  message?: string;
  summary?: string;
  metric?: string;
  currentValue?: number | string;
  threshold?: number | string;
  firedAt: string;
  ackedAt?: string;
  resolvedAt?: string;
}

export interface AlertRule {
  id: string;
  name: string;
  service: string;
  expr?: string;
  condition?: string;
  severity: 'critical' | 'warning' | 'info';
  threshold?: string | number;
  enabled: boolean;
  forDuration?: string;
}

export interface RcaSummary {
  incidentId?: string;
  title?: string;
  rootCause: string;
  rootCauseService?: string;
  confidence: number;
  summary?: string;
  impactedServices?: string[];
  causalChain: string[];
  evidence?: string[];
  remediation?: string[];
  remediationCommands?: string[];
  generatedAt?: string;
  status?: string;
}

export interface OverviewPayload {
  kpis: OverviewKpis;
  latencySeries: LatencyPoint[];
  services: ServiceNodeSummary[];
  activeAlerts: AlertIncident[];
  rcaSummary: RcaSummary | null;
  enabledModules: string[];
  activeChaos: string | null;
  demoWorkloadEnabled: boolean;
}

export interface ModuleItem {
  id: string;
  name: string;
  description: string;
  category?: string;
  enabled: boolean;
  route?: string;
  ports?: string[];
  containers?: string[];
  dependencies?: string[];
  status?: string;
}

export interface GeneratedConfigPayload {
  dockerComposeCli?: string;
  cliCommand?: string;
  otelCollectorConfig?: string;
  otelConfig?: string;
  prometheusConfig?: string;
  helmValues?: string;
  envFlags?: string;
  enabledModules?: string[];
}

export interface IntegrationItem {
  id: string;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  protocol?: string;
  port?: number | string;
  status?: string;
  metricsCount?: number;
  tags?: string[];
}

export interface IntegrationSnippet {
  id: string;
  name?: string;
  installScript?: string;
  install?: string;
  yamlConfig?: string;
  config?: string;
  verifyCommand?: string;
  verify?: string;
}

export type InfraTypeFilter = 'all' | 'vm' | 'k8s' | 'docker' | 'redis' | 'database' | 'cloud';

export interface InfraResource {
  id: string;
  name: string;
  type: 'vm' | 'k8s' | 'docker' | 'redis' | 'database' | 'cloud' | string;
  status: 'healthy' | 'degraded' | 'critical';
  isLiveHost?: boolean;
  region?: string;
  zone?: string;
  ip?: string;
  os?: string;
  cpuPct: number;
  memPct: number;
  memUsedGb?: number;
  memTotalGb?: number;
  diskPct: number;
  networkRxMbps?: number;
  networkTxMbps?: number;
  uptimeSeconds?: number;
  details?: Record<string, string | number | boolean>;
  metrics?: Record<string, string | number>;
}

export interface MetricPoint {
  timestamp: string;
  service: string;
  rps: number;
  errorRate: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  cpuPct?: number;
  memMb?: number;
}

export interface SpanItem {
  spanId: string;
  parentSpanId?: string | null;
  traceId: string;
  service: string;
  operation: string;
  startTimeMs: number;
  durationMs: number;
  status: 'ok' | 'error' | 'unset' | string;
  kind?: string;
  attributes?: Record<string, string | number | boolean>;
  events?: Array<{ name: string; timestamp?: string; attributes?: Record<string, unknown> }>;
}

export interface TraceSummary {
  traceId: string;
  rootService: string;
  rootOperation: string;
  durationMs: number;
  spanCount: number;
  status: 'ok' | 'error';
  hasError?: boolean;
  source?: 'OTLP' | 'SIM' | string;
  timestamp: string;
  services?: string[];
  spans?: SpanItem[];
}

export interface TopologyEdge {
  source: string;
  target: string;
  rps: number;
  errorRate: number;
  latencyMs: number;
  protocol?: string;
}

export interface TopologyPayload {
  nodes: ServiceNodeSummary[];
  edges: TopologyEdge[];
}

export interface LogEntry {
  id: string;
  timestamp: string;
  severity: 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | string;
  service: string;
  message: string;
  traceId?: string;
  spanId?: string;
  host?: string;
  attributes?: Record<string, unknown>;
}

export interface UptimeMonitor {
  id: string;
  name: string;
  url: string;
  method?: string;
  intervalSeconds?: number;
  status: 'up' | 'down' | 'degraded' | 'healthy' | 'critical' | string;
  statusCode?: number;
  latencyMs: number;
  uptime24h?: number;
  uptime30d?: number;
  lastCheckedAt: string;
  history: Array<{ status: 'up' | 'down' | 'degraded' | number; latencyMs?: number; timestamp?: string }>;
  sslDaysRemaining?: number;
  error?: string;
}

export interface SloItem {
  id: string;
  name: string;
  service: string;
  type: 'availability' | 'latency' | string;
  targetPct: number;
  currentPct: number;
  window: string;
  errorBudgetRemainingPct: number;
  burnRate5m: number;
  burnRate1h: number;
  burnRate6h: number;
  status: 'healthy' | 'degraded' | 'critical' | string;
  latencyThresholdMs?: number;
}

export interface McpExecuteResult {
  tool: string;
  durationMs?: number;
  status?: string;
  result?: unknown;
  error?: string;
}

export interface StreamTelemetryEvent {
  timestamp: string;
  overview: OverviewPayload;
  latestLogs: LogEntry[];
}
