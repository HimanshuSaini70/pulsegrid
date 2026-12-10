import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export interface ToolCatalogEntry {
  name: string;
  title: string;
  description: string;
  category:
    | 'observability'
    | 'tracing'
    | 'logs'
    | 'uptime'
    | 'slo'
    | 'alerting'
    | 'infrastructure'
    | 'rca'
    | 'configuration';
  method: 'GET' | 'POST';
  endpoint: string;
  readOnly: boolean;
  parameters: Array<{
    name: string;
    type: string;
    required: boolean;
    description: string;
  }>;
}

export const TOOL_CATALOG: ToolCatalogEntry[] = [
  {
    name: 'get_system_overview',
    title: 'Get System Overview',
    description:
      'Retrieve PulseGrid platform KPIs, active alerts, service health summary, latency series, RCA status, and enabled modules.',
    category: 'observability',
    method: 'GET',
    endpoint: '/api/overview',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'query_metrics',
    title: 'Query Metrics & PromQL',
    description:
      'Fetch time-series RED/USE metrics from PulseGrid or evaluate a PromQL expression against the Prometheus/metrics query engine.',
    category: 'observability',
    method: 'GET',
    endpoint: '/api/metrics | POST /api/query/promql',
    readOnly: true,
    parameters: [
      {
        name: 'service',
        type: 'string',
        required: false,
        description: 'Optional service name to filter metric series',
      },
      {
        name: 'promql',
        type: 'string',
        required: false,
        description: 'Optional PromQL expression (routes to POST /api/query/promql)',
      },
      {
        name: 'limit',
        type: 'number',
        required: false,
        description: 'Maximum number of metric points to return (1-1000)',
      },
    ],
  },
  {
    name: 'search_logs',
    title: 'Search Structured Logs',
    description:
      'Search and filter structured application and system logs by text query, severity, service, or correlated traceId.',
    category: 'logs',
    method: 'GET',
    endpoint: '/api/logs',
    readOnly: true,
    parameters: [
      {
        name: 'query',
        type: 'string',
        required: false,
        description: 'Search text matched against log messages and attributes',
      },
      {
        name: 'severity',
        type: 'DEBUG | INFO | WARN | ERROR',
        required: false,
        description: 'Filter by log severity level',
      },
      {
        name: 'service',
        type: 'string',
        required: false,
        description: 'Filter by originating service name',
      },
      {
        name: 'traceId',
        type: 'string',
        required: false,
        description: 'Filter logs correlated with a specific distributed trace ID',
      },
      {
        name: 'limit',
        type: 'number',
        required: false,
        description: 'Maximum log entries to return (1-1000)',
      },
    ],
  },
  {
    name: 'search_traces',
    title: 'Search Distributed Traces',
    description:
      'Query distributed traces with optional filters for service involvement, minimum duration latency, and error status.',
    category: 'tracing',
    method: 'GET',
    endpoint: '/api/traces',
    readOnly: true,
    parameters: [
      {
        name: 'service',
        type: 'string',
        required: false,
        description: 'Filter traces passing through this service',
      },
      {
        name: 'minDurationMs',
        type: 'number',
        required: false,
        description: 'Minimum total trace duration in milliseconds',
      },
      {
        name: 'errorsOnly',
        type: 'boolean',
        required: false,
        description: 'Return only traces containing error spans',
      },
      {
        name: 'limit',
        type: 'number',
        required: false,
        description: 'Maximum trace summaries to return (1-500)',
      },
    ],
  },
  {
    name: 'get_trace_details',
    title: 'Get Trace Waterfall Details',
    description:
      'Fetch the complete span waterfall, timing offsets, tags, and error messages for a specific distributed trace ID.',
    category: 'tracing',
    method: 'GET',
    endpoint: '/api/traces/:traceId',
    readOnly: true,
    parameters: [
      {
        name: 'traceId',
        type: 'string',
        required: true,
        description: 'Distributed trace ID to inspect',
      },
    ],
  },
  {
    name: 'get_service_topology',
    title: 'Get Service Dependency Topology',
    description:
      'Retrieve the live service dependency graph with node health, RPS, error rates, p95 latency, and inter-service call edges.',
    category: 'tracing',
    method: 'GET',
    endpoint: '/api/topology',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'check_uptime_monitors',
    title: 'Check Uptime & Synthetic Monitors',
    description:
      'List all synthetic HTTP/TLS uptime monitors with 24h availability, average latency, HTTP status code, and TLS certificate expiry.',
    category: 'uptime',
    method: 'GET',
    endpoint: '/api/uptime',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'trigger_uptime_check',
    title: 'Trigger Immediate Uptime Probe',
    description:
      'Execute an immediate live HTTP/TLS probe against a configured uptime monitor by ID.',
    category: 'uptime',
    method: 'POST',
    endpoint: '/api/uptime/:id/check',
    readOnly: false,
    parameters: [
      {
        name: 'monitorId',
        type: 'string',
        required: true,
        description: 'Uptime monitor ID to probe immediately',
      },
    ],
  },
  {
    name: 'get_slo_status',
    title: 'Get SLO & Error Budget Status',
    description:
      'Inspect all Service Level Objectives including current SLI, compliance, remaining error budget, and 5m/1h/6h multi-window burn rates.',
    category: 'slo',
    method: 'GET',
    endpoint: '/api/slos',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'list_alerts',
    title: 'List Alert Incidents & Rules',
    description:
      'Retrieve active, acknowledged, and resolved SRE alert incidents along with configured alerting rules.',
    category: 'alerting',
    method: 'GET',
    endpoint: '/api/alerts',
    readOnly: true,
    parameters: [
      {
        name: 'status',
        type: 'firing | acknowledged | resolved',
        required: false,
        description: 'Optional incident lifecycle status filter',
      },
    ],
  },
  {
    name: 'triage_alert',
    title: 'Triage Alert Incident',
    description:
      'Acknowledge or resolve a firing alert incident in the PulseGrid control plane.',
    category: 'alerting',
    method: 'POST',
    endpoint: '/api/alerts/:id/ack|resolve',
    readOnly: false,
    parameters: [
      {
        name: 'incidentId',
        type: 'string',
        required: true,
        description: 'Target alert incident ID',
      },
      {
        name: 'action',
        type: 'ack | resolve',
        required: true,
        description: 'Triage transition to execute',
      },
    ],
  },
  {
    name: 'get_infrastructure_inventory',
    title: 'Get Infrastructure Inventory',
    description:
      'Inspect live host, VM, Kubernetes pod/node, Docker container, Redis, database, and cloud resource utilization and status.',
    category: 'infrastructure',
    method: 'GET',
    endpoint: '/api/infra',
    readOnly: true,
    parameters: [
      {
        name: 'type',
        type: 'all | vm | k8s | docker | redis | database | cloud',
        required: false,
        description: 'Filter infrastructure inventory by resource category',
      },
    ],
  },
  {
    name: 'run_root_cause_analysis',
    title: 'Run Automated Root Cause Analysis',
    description:
      'Execute PulseGrid cross-signal RCA correlating metrics, traces, logs, infrastructure health, and firing alerts into a causal chain and remediation plan.',
    category: 'rca',
    method: 'GET',
    endpoint: '/api/rca',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'toggle_feature_module',
    title: 'Toggle PulseGrid Feature Module',
    description:
      'Enable or disable a modular PulseGrid observability capability (metrics, logs, tracing, uptime, alerts, slo, mcp, ebpf, grafana, clickhouse).',
    category: 'configuration',
    method: 'POST',
    endpoint: '/api/modules/:id/toggle',
    readOnly: false,
    parameters: [
      {
        name: 'moduleId',
        type: 'string',
        required: true,
        description: 'Identifier of the PulseGrid module to toggle',
      },
      {
        name: 'enabled',
        type: 'boolean',
        required: true,
        description: 'Target enabled state (true or false)',
      },
    ],
  },
  {
    name: 'get_integration_snippet',
    title: 'Get Integration Setup Snippet',
    description:
      'Retrieve install scripts, YAML configuration, and verification commands for connecting an external integration to PulseGrid.',
    category: 'configuration',
    method: 'GET',
    endpoint: '/api/integrations/:id/snippet',
    readOnly: true,
    parameters: [
      {
        name: 'integrationId',
        type: 'string',
        required: true,
        description: 'Integration identifier (e.g., otel-collector, prometheus, kubernetes, postgres)',
      },
    ],
  },
  {
    name: 'get_kubernetes_overview',
    title: 'Get Kubernetes Cluster Overview',
    description:
      'Retrieve live Kubernetes cluster summary (provider, version, node/namespace/pod/deployment counts, per-namespace status) and filtered Kubernetes nodes, pods, or deployments.',
    category: 'infrastructure',
    method: 'GET',
    endpoint: '/api/k8s/summary | /api/infra?type=k8s',
    readOnly: true,
    parameters: [
      {
        name: 'namespace',
        type: 'string',
        required: false,
        description: 'Optional Kubernetes namespace filter (e.g., shoplite, kube-system)',
      },
      {
        name: 'subtype',
        type: 'node | pod | deployment',
        required: false,
        description: 'Optional Kubernetes resource subtype filter (node, pod, deployment)',
      },
    ],
  },
  {
    name: 'get_pod_details',
    title: 'Get Kubernetes Pod Details',
    description:
      'Retrieve deep Kubernetes pod specification, container states/restarts/resources, pod conditions, 120-sample CPU/memory history, resolved service name, related alerts, and related SLOs.',
    category: 'infrastructure',
    method: 'GET',
    endpoint: '/api/k8s/pods/:namespace/:name',
    readOnly: true,
    parameters: [
      {
        name: 'namespace',
        type: 'string',
        required: true,
        description: 'Kubernetes namespace containing the pod',
      },
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Kubernetes pod name',
      },
    ],
  },
  {
    name: 'get_pod_logs',
    title: 'Get Kubernetes Pod Logs',
    description:
      'Fetch recent timestamped container logs from a Kubernetes pod with automatic severity level classification and traceId extraction.',
    category: 'logs',
    method: 'GET',
    endpoint: '/api/k8s/pods/:namespace/:name/logs',
    readOnly: true,
    parameters: [
      {
        name: 'namespace',
        type: 'string',
        required: true,
        description: 'Kubernetes namespace containing the pod',
      },
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Kubernetes pod name',
      },
      {
        name: 'container',
        type: 'string',
        required: false,
        description: 'Optional container name (defaults to first container)',
      },
      {
        name: 'tailLines',
        type: 'number',
        required: false,
        description: 'Number of trailing log lines to return (1-500, default 200)',
      },
    ],
  },
  {
    name: 'get_change_events',
    title: 'Get Cluster Change Events',
    description:
      'Retrieve recent Kubernetes change events including deployment rollouts (with image diffs), pod restarts, pod crashes, and node NotReady transitions.',
    category: 'infrastructure',
    method: 'GET',
    endpoint: '/api/changes',
    readOnly: true,
    parameters: [
      {
        name: 'sinceMinutes',
        type: 'number',
        required: false,
        description: 'Optional lookback window in minutes',
      },
      {
        name: 'namespace',
        type: 'string',
        required: false,
        description: 'Optional Kubernetes namespace filter',
      },
    ],
  },
  {
    name: 'list_notification_channels',
    title: 'List Notification Channels',
    description:
      'List all configured PulseGrid alert notification channels (Slack, Teams, Discord, Google Chat, Telegram, PagerDuty, Opsgenie, Email, Webhook) with secrets masked.',
    category: 'alerting',
    method: 'GET',
    endpoint: '/api/notifications/channels',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'send_test_notification',
    title: 'Send Test Notification',
    description:
      'Send a synthetic test alert through a configured notification channel to verify formatting, connectivity, and credentials.',
    category: 'alerting',
    method: 'POST',
    endpoint: '/api/notifications/channels/:id/test',
    readOnly: false,
    parameters: [
      {
        name: 'channelId',
        type: 'string',
        required: true,
        description: 'Target notification channel ID',
      },
    ],
  },
  {
    name: 'create_silence',
    title: 'Create Alert Silence Window',
    description:
      'Create a time-bounded alert silence window matching optional service, severity, or ruleId predicates so matching alerts are suppressed.',
    category: 'alerting',
    method: 'POST',
    endpoint: '/api/silences',
    readOnly: false,
    parameters: [
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Descriptive name for the silence window',
      },
      {
        name: 'durationMinutes',
        type: 'number',
        required: true,
        description: 'Duration of the silence window in minutes (1-43200)',
      },
      {
        name: 'service',
        type: 'string',
        required: false,
        description: 'Optional service name to match (or "*" for all services)',
      },
      {
        name: 'severity',
        type: 'critical | warning | info | *',
        required: false,
        description: 'Optional alert severity to match',
      },
      {
        name: 'ruleId',
        type: 'string',
        required: false,
        description: 'Optional alert rule ID to match',
      },
      {
        name: 'reason',
        type: 'string',
        required: false,
        description: 'Optional maintenance or triage reason',
      },
    ],
  },
  {
    name: 'list_dashboards',
    title: 'List Observability Dashboards',
    description:
      'List all built-in and custom PulseGrid observability dashboards with their IDs, titles, tags, variable bindings, and panel counts.',
    category: 'observability',
    method: 'GET',
    endpoint: '/api/dashboards',
    readOnly: true,
    parameters: [],
  },
  {
    name: 'query_timeseries',
    title: 'Query TSDB Timeseries Metrics',
    description:
      'Query PulseGrid 10s-resolution TSDB time-series metrics (service RED metrics, host CPU/memory/disk/load, Kubernetes pod/namespace/cluster metrics, log counts, uptime probes, SLO burn rates, and firing alerts) with label filtering, grouping, and aggregation.',
    category: 'observability',
    method: 'POST',
    endpoint: '/api/dashboards/query',
    readOnly: true,
    parameters: [
      {
        name: 'metric',
        type: 'string',
        required: true,
        description: 'Metric name from /api/dashboards/catalog (e.g., service.rps, host.cpu_percent, k8s.pod.memory_mi, logs.count)',
      },
      {
        name: 'filters',
        type: 'Record<string, string>',
        required: false,
        description: 'Optional label filters map (e.g., { service: "api-gateway" })',
      },
      {
        name: 'range',
        type: '5m | 15m | 1h | 3h | 6h',
        required: false,
        description: 'Lookback time range (default: "1h")',
      },
      {
        name: 'agg',
        type: 'avg | sum | max | min',
        required: false,
        description: 'Aggregation operator applied when grouping series (default: "avg")',
      },
      {
        name: 'groupBy',
        type: 'string[]',
        required: false,
        description: 'Optional label keys to group by (pass [] to aggregate all matching series)',
      },
    ],
  },
  {
    name: 'create_dashboard',
    title: 'Create Observability Dashboard',
    description:
      'Create a custom PulseGrid observability dashboard with panels (timeseries, area, bar, stat, gauge, table, logs, traces, text) backed by TSDB metrics (service.rps, service.error_rate, service.p95_ms, k8s.pod.memory_mi, logs.count, etc.).',
    category: 'observability',
    method: 'POST',
    endpoint: '/api/dashboards',
    readOnly: false,
    parameters: [
      {
        name: 'title',
        type: 'string',
        required: true,
        description: 'Dashboard title',
      },
      {
        name: 'description',
        type: 'string',
        required: false,
        description: 'Optional dashboard description',
      },
      {
        name: 'tags',
        type: 'string[]',
        required: false,
        description: 'Optional tags for categorizing the dashboard',
      },
      {
        name: 'variables',
        type: '{ service?: boolean; namespace?: boolean }',
        required: false,
        description: 'Optional template variable toggles',
      },
      {
        name: 'panels',
        type: 'DashboardPanel[]',
        required: false,
        description: 'Optional panel definitions (defaults to a 2-panel P95 latency & error rate layout when omitted)',
      },
    ],
  },
  {
    name: 'create_alert_rule',
    title: 'Create Alert Rule',
    description:
      'Create a new PulseGrid threshold or log-pattern alerting rule for a service or infrastructure metric.',
    category: 'alerting',
    method: 'POST',
    endpoint: '/api/alert-rules',
    readOnly: false,
    parameters: [
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Descriptive alert rule name',
      },
      {
        name: 'service',
        type: 'string',
        required: true,
        description: 'Target service name (or "*" for all services)',
      },
      {
        name: 'metric',
        type: 'string',
        required: true,
        description: 'Metric to evaluate (e.g., error_rate, p95_latency, rps, cpu_percent, memory_percent, log_pattern_count)',
      },
      {
        name: 'condition',
        type: 'gt | gte | lt | lte | eq',
        required: true,
        description: 'Comparison operator',
      },
      {
        name: 'threshold',
        type: 'number',
        required: true,
        description: 'Numeric threshold value that triggers the alert',
      },
      {
        name: 'severity',
        type: 'critical | warning | info',
        required: true,
        description: 'Alert severity level',
      },
      {
        name: 'windowSec',
        type: 'number',
        required: false,
        description: 'Optional evaluation window in seconds',
      },
      {
        name: 'forSec',
        type: 'number',
        required: false,
        description: 'Optional pending duration in seconds before firing',
      },
      {
        name: 'resolveAfterSec',
        type: 'number',
        required: false,
        description: 'Optional cool-down duration in seconds before auto-resolving',
      },
      {
        name: 'pattern',
        type: 'string',
        required: false,
        description: 'Optional log search/regex pattern when metric is a log pattern rule',
      },
      {
        name: 'description',
        type: 'string',
        required: false,
        description: 'Optional human-readable alert runbook or description',
      },
    ],
  },
  {
    name: 'create_uptime_monitor',
    title: 'Create Uptime Monitor',
    description:
      'Create a synthetic HTTP/HTTPS uptime monitor with optional status code and keyword assertions.',
    category: 'uptime',
    method: 'POST',
    endpoint: '/api/uptime',
    readOnly: false,
    parameters: [
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Display name for the uptime monitor',
      },
      {
        name: 'url',
        type: 'string',
        required: true,
        description: 'HTTP/HTTPS endpoint URL to probe',
      },
      {
        name: 'method',
        type: 'GET | HEAD | POST',
        required: false,
        description: 'HTTP method (default: GET)',
      },
      {
        name: 'intervalSec',
        type: 'number',
        required: false,
        description: 'Probe interval in seconds (default: 60)',
      },
      {
        name: 'expectedStatus',
        type: 'string',
        required: false,
        description: 'Expected HTTP status expression (e.g., "200", "2xx")',
      },
      {
        name: 'keyword',
        type: 'string',
        required: false,
        description: 'Optional response body keyword assertion',
      },
      {
        name: 'keywordMode',
        type: 'contains | not_contains',
        required: false,
        description: 'Keyword matching mode',
      },
      {
        name: 'tags',
        type: 'string[]',
        required: false,
        description: 'Optional categorization tags',
      },
    ],
  },
  {
    name: 'create_slo',
    title: 'Create Service Level Objective (SLO)',
    description:
      'Create an availability or latency Service Level Objective (SLO) with error budget and multi-window burn-rate tracking.',
    category: 'slo',
    method: 'POST',
    endpoint: '/api/slos',
    readOnly: false,
    parameters: [
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'SLO display name',
      },
      {
        name: 'service',
        type: 'string',
        required: true,
        description: 'Target service name',
      },
      {
        name: 'type',
        type: 'availability | latency',
        required: true,
        description: 'SLI type: availability or latency',
      },
      {
        name: 'targetPercent',
        type: 'number',
        required: true,
        description: 'Target compliance percentage strictly between 0 and 100 (e.g., 99.9)',
      },
      {
        name: 'thresholdMs',
        type: 'number',
        required: false,
        description: 'Latency threshold in milliseconds (required for latency SLOs)',
      },
      {
        name: 'windowDays',
        type: '7 | 28 | 30',
        required: false,
        description: 'Rolling compliance window in days (default: 28)',
      },
    ],
  },
];

export function getPulseGridApiUrl(): string {
  const raw = process.env.PULSEGRID_API_URL || 'http://localhost:4101';
  return raw.replace(/\/+$/, '');
}

interface ApiCallOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  timeoutMs?: number;
}

export async function callPulseGridApi<T = unknown>(
  path: string,
  options: ApiCallOptions = {}
): Promise<T> {
  const baseUrl = getPulseGridApiUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${baseUrl}${normalizedPath}`);

  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const apiToken = process.env.PULSEGRID_API_TOKEN?.trim();
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }
  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: serializedBody,
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `PulseGrid control plane unreachable at ${baseUrl} (${method} ${normalizedPath}): ${detail}. Verify the backend service is running and PULSEGRID_API_URL is configured.`
    );
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText.length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }

  if (!response.ok) {
    let apiError = `${response.status} ${response.statusText}`;
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.error === 'string' && obj.error.length > 0) {
        apiError = obj.error;
      } else if (typeof obj.message === 'string' && obj.message.length > 0) {
        apiError = obj.message;
      }
    } else if (typeof parsed === 'string' && parsed.trim().length > 0) {
      apiError = parsed.trim();
    }
    throw new Error(
      `PulseGrid API error on ${method} ${normalizedPath} (HTTP ${response.status}): ${apiError}`
    );
  }

  return parsed as T;
}

function jsonToolResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorToolResult(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
  };
}

async function runApiTool(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await fn();
    return jsonToolResult(result);
  } catch (err) {
    return errorToolResult(err);
  }
}

export function registerPulseGridCapabilities(server: McpServer): void {
  // 1. get_system_overview
  server.registerTool(
    'get_system_overview',
    {
      title: 'Get System Overview',
      description:
        'Retrieve a holistic snapshot of the PulseGrid platform including golden-signal KPIs (RPS, error rate, p95/p99 latency, active hosts, healthy pods, uptime, active alerts, SLO budget), recent latency series, per-service health, RCA summary, and active chaos state.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/overview'))
  );

  // 2. query_metrics
  server.registerTool(
    'query_metrics',
    {
      title: 'Query Metrics & PromQL',
      description:
        'Query time-series infrastructure and application metrics from PulseGrid. Provide an optional service name and limit for GET /api/metrics, or supply a PromQL expression to execute via POST /api/query/promql.',
      inputSchema: {
        service: z
          .string()
          .optional()
          .describe('Optional service name to filter metrics (e.g., api-gateway, checkout-service)'),
        promql: z
          .string()
          .optional()
          .describe(
            'Optional PromQL expression to evaluate (when provided, routes to POST /api/query/promql)'
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe('Maximum number of metric points to return (default: 60)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ service, promql, limit }) =>
      runApiTool(async () => {
        const trimmedPromql = promql?.trim();
        if (trimmedPromql) {
          return callPulseGridApi('/api/query/promql', {
            method: 'POST',
            body: {
              query: trimmedPromql,
              promql: trimmedPromql,
              ...(service ? { service } : {}),
              ...(limit !== undefined ? { limit } : {}),
            },
          });
        }
        return callPulseGridApi('/api/metrics', {
          query: {
            service,
            limit,
          },
        });
      })
  );

  // 3. search_logs
  server.registerTool(
    'search_logs',
    {
      title: 'Search Structured Logs',
      description:
        'Search ingested OpenTelemetry, system, and service logs. Filter by full-text query, severity (DEBUG, INFO, WARN, ERROR), service name, or traceId for trace-to-log correlation.',
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe('Search substring to match against log message and attributes'),
        severity: z
          .enum(['DEBUG', 'INFO', 'WARN', 'ERROR'])
          .optional()
          .describe('Filter logs by severity level'),
        service: z
          .string()
          .optional()
          .describe('Filter logs by originating service name'),
        traceId: z
          .string()
          .optional()
          .describe('Filter logs associated with a specific distributed traceId'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe('Maximum number of log entries to return (default: 100)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ query, severity, service, traceId, limit }) =>
      runApiTool(() =>
        callPulseGridApi('/api/logs', {
          query: {
            q: query,
            severity,
            service,
            traceId,
            limit,
          },
        })
      )
  );

  // 4. search_traces
  server.registerTool(
    'search_traces',
    {
      title: 'Search Distributed Traces',
      description:
        'Search distributed OpenTelemetry traces across microservices. Filter by participating service, minimum total latency (minDurationMs), and error status (errorsOnly) to isolate slow or failing requests.',
      inputSchema: {
        service: z
          .string()
          .optional()
          .describe('Filter traces involving a specific service'),
        minDurationMs: z
          .number()
          .min(0)
          .optional()
          .describe('Minimum trace duration in milliseconds'),
        errorsOnly: z
          .boolean()
          .optional()
          .describe('When true, only return traces that contain at least one error span'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe('Maximum number of trace summaries to return (default: 50)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ service, minDurationMs, errorsOnly, limit }) =>
      runApiTool(() =>
        callPulseGridApi('/api/traces', {
          query: {
            service,
            minDurationMs,
            errorsOnly: errorsOnly ? 'true' : undefined,
            limit,
          },
        })
      )
  );

  // 5. get_trace_details
  server.registerTool(
    'get_trace_details',
    {
      title: 'Get Trace Waterfall Details',
      description:
        'Fetch full span-level waterfall breakdown for a distributed trace including parent-child span relationships, start offsets, durations, service/operation names, tags, and error payloads.',
      inputSchema: {
        traceId: z
          .string()
          .min(1)
          .describe('The distributed traceId to inspect'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ traceId }) =>
      runApiTool(() =>
        callPulseGridApi(`/api/traces/${encodeURIComponent(traceId)}`)
      )
  );

  // 6. get_service_topology
  server.registerTool(
    'get_service_topology',
    {
      title: 'Get Service Dependency Topology',
      description:
        'Inspect the live service-to-service dependency map including gateways, microservices, caches, and databases with per-node RPS, error rate, p95 latency, health status, and directed call edges.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/topology'))
  );

  // 7. check_uptime_monitors (read-only listing)
  server.registerTool(
    'check_uptime_monitors',
    {
      title: 'Check Uptime & Synthetic Monitors',
      description:
        'List all configured synthetic HTTP/HTTPS uptime monitors with availability, average latency, HTTP status code, and SSL certificate expiry.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/uptime'))
  );

  // 7b. trigger_uptime_check (mutating active probe)
  server.registerTool(
    'trigger_uptime_check',
    {
      title: 'Trigger Immediate Uptime Probe',
      description:
        'Execute an immediate live synthetic HTTP/TLS probe on a specific uptime monitor by ID (POST /api/uptime/:id/check).',
      inputSchema: {
        monitorId: z
          .string()
          .min(1)
          .describe('Uptime monitor ID to trigger an immediate live check'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ monitorId }) =>
      runApiTool(() =>
        callPulseGridApi(
          `/api/uptime/${encodeURIComponent(monitorId)}/check`,
          { method: 'POST', body: {} }
        )
      )
  );

  // 8. get_slo_status
  server.registerTool(
    'get_slo_status',
    {
      title: 'Get SLO & Error Budget Status',
      description:
        'Retrieve all availability and latency Service Level Objectives (SLOs) with current SLI measurements, compliance state, remaining error budget percentage, multi-window burn rates (5m, 1h, 6h), and policy action.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/slos'))
  );

  // 9. list_alerts
  server.registerTool(
    'list_alerts',
    {
      title: 'List Alert Incidents & Rules',
      description:
        'List SRE alert incidents and alerting rules. Optionally filter incidents by status: firing, acknowledged, or resolved.',
      inputSchema: {
        status: z
          .enum(['firing', 'acknowledged', 'resolved'])
          .optional()
          .describe('Optional filter for alert incident lifecycle status'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ status }) =>
      runApiTool(() =>
        callPulseGridApi('/api/alerts', {
          query: { status },
        })
      )
  );

  // 10. triage_alert
  server.registerTool(
    'triage_alert',
    {
      title: 'Triage Alert Incident',
      description:
        'Acknowledge ("ack") or resolve ("resolve") an alert incident in PulseGrid after investigation or remediation.',
      inputSchema: {
        incidentId: z
          .string()
          .min(1)
          .describe('The alert incident ID to triage'),
        action: z
          .enum(['ack', 'resolve'])
          .describe('Action to apply: "ack" to acknowledge or "resolve" to close the incident'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ incidentId, action }) =>
      runApiTool(() =>
        callPulseGridApi(
          `/api/alerts/${encodeURIComponent(incidentId)}/${action}`,
          { method: 'POST', body: {} }
        )
      )
  );

  // 11. get_infrastructure_inventory
  server.registerTool(
    'get_infrastructure_inventory',
    {
      title: 'Get Infrastructure Inventory',
      description:
        'Inspect monitored infrastructure resources (live host OS metrics, VMs, Kubernetes nodes/pods, Docker containers, Redis clusters, PostgreSQL databases, and cloud resources).',
      inputSchema: {
        type: z
          .enum(['all', 'vm', 'k8s', 'docker', 'redis', 'database', 'cloud'])
          .optional()
          .describe('Infrastructure resource type filter (defaults to "all")'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ type }) =>
      runApiTool(() =>
        callPulseGridApi('/api/infra', {
          query: { type: type ?? 'all' },
        })
      )
  );

  // 12. run_root_cause_analysis
  server.registerTool(
    'run_root_cause_analysis',
    {
      title: 'Run Automated Root Cause Analysis',
      description:
        'Run PulseGrid automated cross-signal Root Cause Analysis (RCA) correlating metrics anomalies, error traces, logs, infrastructure saturation, and active alerts to produce a ranked causal chain, evidence trace IDs, and remediation commands.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/rca'))
  );

  // 13. toggle_feature_module
  server.registerTool(
    'toggle_feature_module',
    {
      title: 'Toggle PulseGrid Feature Module',
      description:
        'Enable or disable a PulseGrid platform module (metrics, logs, tracing, uptime, alerts, slo, mcp, ebpf, grafana, clickhouse) and update generated deployment configurations.',
      inputSchema: {
        moduleId: z
          .string()
          .min(1)
          .describe('PulseGrid module ID (e.g., metrics, logs, tracing, uptime, alerts, slo, mcp, ebpf, grafana, clickhouse)'),
        enabled: z
          .boolean()
          .describe('Set to true to enable the module or false to disable it'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ moduleId, enabled }) =>
      runApiTool(() =>
        callPulseGridApi(`/api/modules/${encodeURIComponent(moduleId)}/toggle`, {
          method: 'POST',
          body: { enabled },
        })
      )
  );

  // 14. get_integration_snippet
  server.registerTool(
    'get_integration_snippet',
    {
      title: 'Get Integration Setup Snippet',
      description:
        'Retrieve ready-to-run installation commands, YAML configuration, and verification CLI commands for an infrastructure or telemetry integration.',
      inputSchema: {
        integrationId: z
          .string()
          .min(1)
          .describe('Integration ID (e.g., otel-collector, prometheus, kubernetes, docker, postgres, redis)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ integrationId }) =>
      runApiTool(() =>
        callPulseGridApi(`/api/integrations/${encodeURIComponent(integrationId)}/snippet`)
      )
  );

  // 15. get_kubernetes_overview
  server.registerTool(
    'get_kubernetes_overview',
    {
      title: 'Get Kubernetes Cluster Overview',
      description:
        'Retrieve live Kubernetes cluster summary (connection state, mode, provider, version, node/namespace/pod/deployment counts, per-namespace pod breakdown) along with Kubernetes nodes, pods, and deployments.',
      inputSchema: {
        namespace: z
          .string()
          .optional()
          .describe('Optional Kubernetes namespace filter (e.g., shoplite, kube-system)'),
        subtype: z
          .enum(['node', 'pod', 'deployment'])
          .optional()
          .describe('Optional Kubernetes resource subtype filter: node, pod, or deployment'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ namespace, subtype }) =>
      runApiTool(async () => {
        const [summary, infra] = await Promise.all([
          callPulseGridApi('/api/k8s/summary'),
          callPulseGridApi('/api/infra', {
            query: {
              type: 'k8s',
              subtype,
              namespace,
            },
          }),
        ]);
        return {
          summary,
          resources: (infra as { resources?: unknown[] }).resources ?? [],
        };
      })
  );

  // 16. get_pod_details
  server.registerTool(
    'get_pod_details',
    {
      title: 'Get Kubernetes Pod Details',
      description:
        'Retrieve deep Kubernetes pod details including phase, QoS class, node, conditions, container states/restarts/limits, 120-sample CPU/memory history, resolved OTLP serviceName, related alerts, and related SLOs.',
      inputSchema: {
        namespace: z
          .string()
          .min(1)
          .describe('Kubernetes namespace of the pod (e.g., shoplite, pulsegrid-system)'),
        name: z
          .string()
          .min(1)
          .describe('Exact Kubernetes pod name'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ namespace, name }) =>
      runApiTool(() =>
        callPulseGridApi(
          `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`
        )
      )
  );

  // 17. get_pod_logs
  server.registerTool(
    'get_pod_logs',
    {
      title: 'Get Kubernetes Pod Logs',
      description:
        'Fetch recent container logs from a Kubernetes pod with timestamp parsing, severity level classification (ERROR/WARN/INFO/DEBUG/UNKNOWN), and traceId extraction.',
      inputSchema: {
        namespace: z
          .string()
          .min(1)
          .describe('Kubernetes namespace of the pod'),
        name: z
          .string()
          .min(1)
          .describe('Exact Kubernetes pod name'),
        container: z
          .string()
          .optional()
          .describe('Optional container name within the pod'),
        tailLines: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe('Maximum number of trailing log lines to fetch (1-500, default: 200)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ namespace, name, container, tailLines }) =>
      runApiTool(() =>
        callPulseGridApi(
          `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/logs`,
          {
            query: {
              container,
              tailLines,
            },
          }
        )
      )
  );

  // 18. get_change_events
  server.registerTool(
    'get_change_events',
    {
      title: 'Get Cluster Change Events',
      description:
        'List recent Kubernetes infrastructure and deployment change events (deployment rollouts with image diffs, pod restarts, pod crashes, and node NotReady events) for change correlation.',
      inputSchema: {
        sinceMinutes: z
          .number()
          .min(1)
          .optional()
          .describe('Optional lookback window in minutes (e.g., 30)'),
        namespace: z
          .string()
          .optional()
          .describe('Optional Kubernetes namespace filter'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ sinceMinutes, namespace }) =>
      runApiTool(() => {
        const since =
          sinceMinutes !== undefined && sinceMinutes > 0
            ? Math.floor(Date.now() - sinceMinutes * 60_000)
            : undefined;
        return callPulseGridApi('/api/changes', {
          query: {
            since,
            namespace,
          },
        });
      })
  );

  // 19. list_notification_channels
  server.registerTool(
    'list_notification_channels',
    {
      title: 'List Notification Channels',
      description:
        'List all configured PulseGrid alert notification channels (Slack, Teams, Discord, Google Chat, Telegram, PagerDuty, Opsgenie, Email, Webhook) with secrets safely masked.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/notifications/channels'))
  );

  // 20. send_test_notification
  server.registerTool(
    'send_test_notification',
    {
      title: 'Send Test Notification',
      description:
        'Send a synthetic test alert through a configured notification channel to verify end-to-end delivery and payload formatting.',
      inputSchema: {
        channelId: z
          .string()
          .min(1)
          .describe('ID of the notification channel to test'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ channelId }) =>
      runApiTool(() =>
        callPulseGridApi(
          `/api/notifications/channels/${encodeURIComponent(channelId)}/test`,
          { method: 'POST', body: {} }
        )
      )
  );

  // 21. create_silence
  server.registerTool(
    'create_silence',
    {
      title: 'Create Alert Silence Window',
      description:
        'Create a time-bounded alert silence window (maintenance window) to suppress notifications matching optional service, severity, or ruleId predicates.',
      inputSchema: {
        name: z
          .string()
          .min(1)
          .describe('Human-readable name for the silence window'),
        durationMinutes: z
          .number()
          .min(1)
          .max(43200)
          .describe('Duration of the silence window in minutes (1 to 43200)'),
        service: z
          .string()
          .optional()
          .describe('Optional service name to silence (or "*" for all)'),
        severity: z
          .enum(['critical', 'warning', 'info', '*'])
          .optional()
          .describe('Optional alert severity to silence'),
        ruleId: z
          .string()
          .optional()
          .describe('Optional alert rule ID to silence'),
        reason: z
          .string()
          .optional()
          .describe('Optional explanation or change ticket reference'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ name, durationMinutes, service, severity, ruleId, reason }) =>
      runApiTool(() => {
        const startsAtMs = Date.now();
        const endsAtMs = startsAtMs + durationMinutes * 60_000;
        const match: Record<string, string> = {};
        if (service) match.service = service;
        if (severity) match.severity = severity;
        if (ruleId) match.ruleId = ruleId;

        return callPulseGridApi('/api/silences', {
          method: 'POST',
          body: {
            name,
            reason,
            match,
            startsAt: new Date(startsAtMs).toISOString(),
            endsAt: new Date(endsAtMs).toISOString(),
          },
        });
      })
  );

  // 22. list_dashboards
  server.registerTool(
    'list_dashboards',
    {
      title: 'List Observability Dashboards',
      description:
        'List all built-in and custom PulseGrid observability dashboards including their IDs, titles, descriptions, tags, variable flags, default time ranges, and panel counts.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => runApiTool(() => callPulseGridApi('/api/dashboards'))
  );

  // 23. query_timeseries
  server.registerTool(
    'query_timeseries',
    {
      title: 'Query TSDB Timeseries Metrics',
      description:
        'Query PulseGrid in-memory TSDB time-series metrics (e.g., service.rps, service.p95_ms, host.cpu_percent, k8s.pod.cpu_millicores, logs.count, uptime.up, slo.burn_rate_1h, alerts.firing) with optional label filters, range, groupBy, and aggregation.',
      inputSchema: {
        metric: z
          .string()
          .min(1)
          .describe('Metric name from /api/dashboards/catalog (e.g., service.rps, host.cpu_percent, k8s.pod.memory_mi, logs.count)'),
        filters: z
          .record(z.string())
          .optional()
          .describe('Optional label filters map (e.g., { service: "api-gateway" })'),
        range: z
          .enum(['5m', '15m', '1h', '3h', '6h'])
          .optional()
          .describe('Lookback time range (defaults to "1h")'),
        agg: z
          .enum(['avg', 'sum', 'max', 'min'])
          .optional()
          .describe('Aggregation function when grouping series (defaults to "avg")'),
        groupBy: z
          .array(z.string())
          .optional()
          .describe('Optional label keys to group by (pass [] to aggregate across all matching series)'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ metric, filters, range, agg, groupBy }) =>
      runApiTool(() =>
        callPulseGridApi('/api/dashboards/query', {
          method: 'POST',
          body: {
            metric,
            ...(filters !== undefined ? { filters } : {}),
            ...(range !== undefined ? { range } : {}),
            ...(agg !== undefined ? { agg } : {}),
            ...(groupBy !== undefined ? { groupBy } : {}),
          },
        })
      )
  );

  // 25. create_dashboard
  server.registerTool(
    'create_dashboard',
    {
      title: 'Create Observability Dashboard',
      description:
        'Create a custom PulseGrid observability dashboard via POST /api/dashboards. Valid TSDB metrics include: service.rps, service.error_rate, service.p95_ms, service.p99_ms, host.cpu_percent, host.memory_percent, k8s.pod.cpu_millicores, k8s.pod.memory_mi, logs.count, uptime.up, slo.burn_rate_1h, alerts.firing. Valid panel types: timeseries, area, bar, stat, gauge, table, logs, traces, text. Valid panel widths (w): 3, 4, 6, 8, 12; heights (h): 1, 2, 3. If panels is omitted or empty, a default 2-panel layout (service.p95_ms + service.error_rate) is created automatically.',
      inputSchema: {
        title: z
          .string()
          .min(1)
          .max(120)
          .describe('Dashboard title (e.g., "Checkout Service Golden Signals")'),
        description: z
          .string()
          .max(400)
          .optional()
          .describe('Optional dashboard description'),
        tags: z
          .array(z.string())
          .optional()
          .describe('Optional list of tags (e.g., ["sre", "checkout"])'),
        variables: z
          .object({
            service: z.boolean().optional(),
            namespace: z.boolean().optional(),
          })
          .optional()
          .describe('Optional template variable toggles ({ service?: boolean, namespace?: boolean })'),
        panels: z
          .array(
            z.object({
              id: z.string().optional(),
              title: z.string().min(1),
              type: z.enum([
                'timeseries',
                'area',
                'bar',
                'stat',
                'gauge',
                'table',
                'logs',
                'traces',
                'text',
              ]),
              w: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]).optional(),
              h: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
              query: z
                .object({
                  metric: z.string().min(1),
                  filters: z.record(z.string()).optional(),
                  groupBy: z.array(z.string()).optional(),
                  agg: z.enum(['avg', 'sum', 'max', 'min']).optional(),
                })
                .optional(),
              logsQuery: z
                .object({
                  service: z.string().optional(),
                  severity: z.string().optional(),
                  q: z.string().optional(),
                  limit: z.number().int().optional(),
                })
                .optional(),
              tracesQuery: z
                .object({
                  service: z.string().optional(),
                  minDurationMs: z.number().optional(),
                  errorsOnly: z.boolean().optional(),
                  limit: z.number().int().optional(),
                })
                .optional(),
              unit: z.string().optional(),
              decimals: z.number().int().optional(),
              thresholds: z
                .object({
                  warn: z.number().optional(),
                  crit: z.number().optional(),
                })
                .optional(),
              text: z.string().optional(),
            })
          )
          .optional()
          .describe('Optional array of dashboard panels; defaults to P95 latency + error rate panels when omitted'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ title, description, tags, variables, panels }) =>
      runApiTool(() => {
        const effectivePanels =
          Array.isArray(panels) && panels.length > 0
            ? panels.map((p, idx) => ({
                ...p,
                id: p.id && p.id.trim() ? p.id.trim() : `panel-${idx + 1}`,
                w: p.w ?? 6,
                h: p.h ?? 2,
              }))
            : [
                {
                  id: 'panel-p95-latency',
                  title: 'P95 Latency',
                  type: 'timeseries',
                  w: 6,
                  h: 2,
                  query: {
                    metric: 'service.p95_ms',
                    agg: 'avg',
                    groupBy: ['service'],
                  },
                  unit: 'ms',
                },
                {
                  id: 'panel-error-rate',
                  title: 'Error Rate',
                  type: 'area',
                  w: 6,
                  h: 2,
                  query: {
                    metric: 'service.error_rate',
                    agg: 'avg',
                    groupBy: ['service'],
                  },
                  unit: '%',
                },
              ];

        return callPulseGridApi('/api/dashboards', {
          method: 'POST',
          body: {
            title,
            ...(description !== undefined ? { description } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(variables !== undefined ? { variables } : {}),
            panels: effectivePanels,
          },
        });
      })
  );

  // 26. create_alert_rule
  server.registerTool(
    'create_alert_rule',
    {
      title: 'Create Alert Rule',
      description:
        'Create a new PulseGrid alert rule via POST /api/alert-rules to monitor service latency, error rate, RPS, infrastructure saturation, or log patterns.',
      inputSchema: {
        name: z.string().min(1).describe('Alert rule name'),
        service: z.string().min(1).describe('Target service name (or "*" for all services)'),
        metric: z
          .string()
          .min(1)
          .describe('Alert metric (e.g., error_rate, p95_latency, p99_latency, rps, cpu_percent, memory_percent, log_error_count, log_pattern_count)'),
        condition: z.string().min(1).describe('Comparison operator (e.g., gt, gte, lt, lte, eq, >, >=, <, <=)'),
        threshold: z.number().describe('Numeric threshold value'),
        severity: z.enum(['critical', 'warning', 'info']).describe('Alert severity level'),
        windowSec: z.number().int().positive().optional().describe('Evaluation window in seconds'),
        forSec: z.number().int().min(0).optional().describe('Duration condition must hold before firing (seconds)'),
        resolveAfterSec: z.number().int().min(0).optional().describe('Cool-down duration before auto-resolving (seconds)'),
        pattern: z.string().optional().describe('Optional log pattern or regex for log-based rules'),
        description: z.string().optional().describe('Optional rule description or remediation notes'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({
      name,
      service,
      metric,
      condition,
      threshold,
      severity,
      windowSec,
      forSec,
      resolveAfterSec,
      pattern,
      description,
    }) =>
      runApiTool(() =>
        callPulseGridApi('/api/alert-rules', {
          method: 'POST',
          body: {
            name,
            service,
            metric,
            condition,
            threshold,
            severity,
            ...(windowSec !== undefined ? { windowSec } : {}),
            ...(forSec !== undefined ? { forSec } : {}),
            ...(resolveAfterSec !== undefined ? { resolveAfterSec } : {}),
            ...(pattern !== undefined ? { pattern } : {}),
            ...(description !== undefined ? { description } : {}),
          },
        })
      )
  );

  // 27. create_uptime_monitor
  server.registerTool(
    'create_uptime_monitor',
    {
      title: 'Create Uptime Monitor',
      description:
        'Create a new synthetic HTTP/HTTPS uptime monitor via POST /api/uptime with optional expected status code and keyword validation.',
      inputSchema: {
        name: z.string().min(1).describe('Uptime monitor display name'),
        url: z.string().url().describe('HTTP or HTTPS URL to monitor'),
        method: z.string().optional().describe('HTTP method (e.g., GET, HEAD, POST; default GET)'),
        intervalSec: z.number().int().positive().optional().describe('Check interval in seconds'),
        expectedStatus: z.string().optional().describe('Expected HTTP status expression (e.g., "200", "2xx")'),
        keyword: z.string().optional().describe('Optional body keyword to assert'),
        keywordMode: z
          .enum(['contains', 'not_contains'])
          .optional()
          .describe('Keyword assertion mode (contains or not_contains)'),
        tags: z.array(z.string()).optional().describe('Optional list of tags'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ name, url, method, intervalSec, expectedStatus, keyword, keywordMode, tags }) =>
      runApiTool(() =>
        callPulseGridApi('/api/uptime', {
          method: 'POST',
          body: {
            name,
            url,
            ...(method !== undefined ? { method } : {}),
            ...(intervalSec !== undefined ? { intervalSec } : {}),
            ...(expectedStatus !== undefined ? { expectedStatus } : {}),
            ...(keyword !== undefined ? { keyword } : {}),
            ...(keywordMode !== undefined ? { keywordMode } : {}),
            ...(tags !== undefined ? { tags } : {}),
          },
        })
      )
  );

  // 28. create_slo
  server.registerTool(
    'create_slo',
    {
      title: 'Create Service Level Objective (SLO)',
      description:
        'Create a new availability or latency Service Level Objective (SLO) via POST /api/slos with rolling window error budget tracking.',
      inputSchema: {
        name: z.string().min(1).describe('SLO name (e.g., "API Gateway Availability")'),
        service: z.string().min(1).describe('Target service name'),
        type: z.enum(['availability', 'latency']).describe('SLO type: availability or latency'),
        targetPercent: z
          .number()
          .gt(0)
          .lt(100)
          .describe('Target compliance percentage strictly between 0 and 100 (e.g., 99.9)'),
        thresholdMs: z
          .number()
          .positive()
          .optional()
          .describe('Latency threshold in milliseconds (used when type is "latency")'),
        windowDays: z
          .union([z.literal(7), z.literal(28), z.literal(30)])
          .optional()
          .describe('Rolling SLO window in days: 7, 28, or 30 (default 28)'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ name, service, type, targetPercent, thresholdMs, windowDays }) =>
      runApiTool(() =>
        callPulseGridApi('/api/slos', {
          method: 'POST',
          body: {
            name,
            service,
            type,
            targetPercent,
            ...(thresholdMs !== undefined ? { thresholdMs } : {}),
            ...(windowDays !== undefined ? { windowDays } : {}),
          },
        })
      )
  );

  // Register 3 MCP Resources
  server.registerResource(
    'overview',
    'pulsegrid://overview',
    {
      title: 'PulseGrid System Overview',
      description: 'Live platform KPIs, service health, active alerts, and RCA summary.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const data = await callPulseGridApi('/api/overview');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'modules',
    'pulsegrid://modules',
    {
      title: 'PulseGrid Modular Stack Configuration',
      description: 'Current status and profile mappings of all modular PulseGrid observability components.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const data = await callPulseGridApi('/api/modules');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'generated-configs',
    'pulsegrid://generated-configs',
    {
      title: 'PulseGrid Generated Deployment Configs',
      description:
        'Auto-generated Docker Compose command, OpenTelemetry Collector YAML, Prometheus config, Helm values, and .env configuration for the currently enabled modules.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const data = await callPulseGridApi('/api/config/generated');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
  );

  // Register 3 MCP Prompts
  server.registerPrompt(
    'incident_triage',
    {
      title: 'SRE Incident Triage Playbook',
      description:
        'Systematic incident triage workflow correlating firing alerts, automated RCA, distributed traces, error logs, and infrastructure saturation.',
      argsSchema: {
        incidentId: z
          .string()
          .optional()
          .describe('Optional specific alert incident ID to triage'),
        service: z
          .string()
          .optional()
          .describe('Optional impacted service name to focus investigation'),
      },
    },
    async ({ incidentId, service }) => {
      const scopeHint = [
        incidentId ? `Focus on alert incident "${incidentId}".` : null,
        service ? `Prioritize telemetry for service "${service}".` : null,
      ]
        .filter(Boolean)
        .join(' ');

      return {
        description: 'Step-by-step SRE incident triage playbook using PulseGrid MCP tools.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                'Perform a structured SRE incident triage on PulseGrid.',
                scopeHint,
                '',
                'Follow this investigation sequence:',
                '1. Call `get_system_overview` and `list_alerts` (status="firing") to assess blast radius and active incidents.',
                '2. Call `run_root_cause_analysis` to obtain cross-signal causal chains and evidence trace IDs.',
                '3. Call `search_traces` (errorsOnly=true) and inspect key evidence traces via `get_trace_details`.',
                '4. Call `search_logs` (severity="ERROR", plus traceId if identified) and `get_infrastructure_inventory` to check host/pod/DB saturation.',
                '5. Summarize root cause, affected services, and concrete remediation steps. Only call `triage_alert` if remediation or acknowledgement is confirmed.',
              ]
                .filter((line) => line !== undefined)
                .join('\n'),
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'latency_investigation',
    {
      title: 'Tail Latency Investigation',
      description:
        'Diagnose p95/p99 latency regressions across service dependencies, trace waterfalls, and infrastructure bottlenecks.',
      argsSchema: {
        service: z
          .string()
          .optional()
          .describe('Service exhibiting elevated latency'),
        thresholdMs: z
          .string()
          .optional()
          .describe('Minimum latency threshold in milliseconds (e.g., "250")'),
      },
    },
    async ({ service, thresholdMs }) => {
      const parsedThreshold = thresholdMs ? Number(thresholdMs) : 200;
      const effectiveThreshold = Number.isFinite(parsedThreshold) && parsedThreshold > 0 ? parsedThreshold : 200;

      return {
        description: 'Tail latency root-cause investigation using metrics, topology, and trace waterfalls.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Investigate latency degradation${service ? ` for service "${service}"` : ''} (threshold: ${effectiveThreshold}ms).`,
                '',
                'Execute the following diagnostic workflow:',
                `1. Call \`query_metrics\`${service ? ` with service="${service}"` : ''} to examine p50/p95/p99 trends and request rate.`,
                '2. Call `get_service_topology` to pinpoint edges and downstream dependencies (DB, Redis, downstream services) with elevated avgLatencyMs.',
                `3. Call \`search_traces\` with minDurationMs=${effectiveThreshold}${service ? ` and service="${service}"` : ''} to capture slow request traces.`,
                '4. Call `get_trace_details` on the slowest trace(s) to identify the critical-path span and blocking operation.',
                '5. Cross-check `get_infrastructure_inventory` (e.g., k8s, database, redis) for CPU/memory throttling or saturation, then report actionable optimization steps.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );

  server.registerPrompt(
    'slo_burn_analysis',
    {
      title: 'SLO Error Budget & Burn Rate Analysis',
      description:
        'Evaluate multi-window SLO burn rates (5m, 1h, 6h), error budget depletion, and reliability risks.',
      argsSchema: {
        service: z
          .string()
          .optional()
          .describe('Optional service name to focus SLO analysis on'),
        sloId: z
          .string()
          .optional()
          .describe('Optional specific SLO ID to inspect'),
      },
    },
    async ({ service, sloId }) => {
      const targetScope = [
        service ? `service "${service}"` : null,
        sloId ? `SLO "${sloId}"` : null,
      ]
        .filter(Boolean)
        .join(' and ');

      return {
        description: 'Multi-window SLO burn rate and error budget protection analysis.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Conduct an SLO error budget and burn-rate analysis${targetScope ? ` focused on ${targetScope}` : ''}.`,
                '',
                'Follow these steps:',
                '1. Call `get_slo_status` to inspect current SLI, compliance, remaining error budget %, and 5m/1h/6h burn rates.',
                '2. Call `list_alerts` and `check_uptime_monitors` to verify whether active outages or probe failures are driving budget burn.',
                `3. Call \`query_metrics\`${service ? ` with service="${service}"` : ''} and \`run_root_cause_analysis\` to correlate error rate or latency violations with underlying faults.`,
                '4. Recommend release freeze / rollback / mitigation policies based on the observed burn-rate severity and remaining error budget.',
              ].join('\n'),
            },
          },
        ],
      };
    }
  );
}

export function createPulseGridMcpServer(): McpServer {
  const server = new McpServer({
    name: 'pulsegrid-mcp-server',
    version: '1.0.0',
  });
  registerPulseGridCapabilities(server);
  return server;
}
