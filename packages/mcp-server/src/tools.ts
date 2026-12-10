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
      'List all synthetic HTTP/TLS uptime monitors with 24h availability and latency, or trigger an immediate live probe on a specific monitor.',
    category: 'uptime',
    method: 'GET',
    endpoint: '/api/uptime | POST /api/uptime/:id/check',
    readOnly: true,
    parameters: [
      {
        name: 'triggerCheckMonitorId',
        type: 'string',
        required: false,
        description: 'Optional monitor ID to immediately run an active probe',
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

  // 7. check_uptime_monitors
  server.registerTool(
    'check_uptime_monitors',
    {
      title: 'Check Uptime & Synthetic Monitors',
      description:
        'List all configured synthetic HTTP/HTTPS uptime monitors with availability, average latency, HTTP status code, and SSL certificate expiry; or pass triggerCheckMonitorId to immediately execute an active probe.',
      inputSchema: {
        triggerCheckMonitorId: z
          .string()
          .optional()
          .describe(
            'Optional uptime monitor ID to trigger an immediate live check (POST /api/uptime/:id/check)'
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ triggerCheckMonitorId }) =>
      runApiTool(() => {
        if (triggerCheckMonitorId) {
          return callPulseGridApi(
            `/api/uptime/${encodeURIComponent(triggerCheckMonitorId)}/check`,
            { method: 'POST', body: {} }
          );
        }
        return callPulseGridApi('/api/uptime');
      })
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
