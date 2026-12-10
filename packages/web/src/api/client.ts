import type {
  AlertIncident,
  AlertRule,
  AlertsResponse,
  ChaosType,
  GeneratedConfigs,
  HealthResponse,
  InfraResponse,
  InfraTypeFilter,
  IntegrationConfig,
  IntegrationSnippet,
  K8sSubtype,
  K8sSummary,
  LogsResponse,
  McpExecuteResult,
  McpToolInfo,
  MetricsResponse,
  ModuleConfig,
  OverviewResponse,
  RcaReport,
  SloStatus,
  TopologyResponse,
  TraceDetailResponse,
  TraceSummary,
  UptimeMonitor,
  UptimeResponse,
} from '../types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let errText = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error || body?.message) {
        errText = body.error || body.message;
      }
    } catch {
      // ignore non-JSON error responses
    }
    throw new Error(errText);
  }

  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => request<HealthResponse>('/api/health'),

  getOverview: () => request<OverviewResponse>('/api/overview'),

  getModules: async (): Promise<ModuleConfig[]> => {
    const data = await request<{ modules: ModuleConfig[] }>('/api/modules');
    return data.modules ?? [];
  },

  toggleModule: (id: string, enabled?: boolean) =>
    request<{ module: ModuleConfig; modules: ModuleConfig[]; generated: GeneratedConfigs }>(
      `/api/modules/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
        body: enabled !== undefined ? JSON.stringify({ enabled }) : JSON.stringify({}),
      }
    ),

  getGeneratedConfig: () => request<GeneratedConfigs>('/api/config/generated'),

  getIntegrations: async (): Promise<IntegrationConfig[]> => {
    const data = await request<{ integrations: IntegrationConfig[] }>('/api/integrations');
    return data.integrations ?? [];
  },

  toggleIntegration: (id: string, enabled?: boolean) =>
    request<{ integration: IntegrationConfig; integrations: IntegrationConfig[] }>(
      `/api/integrations/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
        body: enabled !== undefined ? JSON.stringify({ enabled }) : JSON.stringify({}),
      }
    ),

  getIntegrationSnippet: (id: string) =>
    request<IntegrationSnippet>(`/api/integrations/${encodeURIComponent(id)}/snippet`),

  getInfra: async (
    type: InfraTypeFilter = 'all',
    options?: { subtype?: K8sSubtype | ''; namespace?: string }
  ): Promise<InfraResponse> => {
    const params = new URLSearchParams();
    params.set('type', type);
    if (options?.subtype) params.set('subtype', options.subtype);
    if (options?.namespace) params.set('namespace', options.namespace);
    return request<InfraResponse>(`/api/infra?${params.toString()}`);
  },

  getK8sSummary: () => request<K8sSummary>('/api/k8s/summary'),

  getMetrics: (service = '', limit = 60): Promise<MetricsResponse> => {
    const params = new URLSearchParams();
    if (service) params.set('service', service);
    params.set('limit', String(limit));
    return request<MetricsResponse>(`/api/metrics?${params.toString()}`);
  },

  getTraces: async (filters?: {
    service?: string;
    minDurationMs?: number;
    errorsOnly?: boolean;
    limit?: number;
  }): Promise<TraceSummary[]> => {
    const params = new URLSearchParams();
    if (filters?.service) params.set('service', filters.service);
    if (filters?.minDurationMs) params.set('minDurationMs', String(filters.minDurationMs));
    if (filters?.errorsOnly) params.set('errorsOnly', 'true');
    params.set('limit', String(filters?.limit ?? 50));
    const data = await request<{ traces: TraceSummary[] }>(`/api/traces?${params.toString()}`);
    return data.traces ?? [];
  },

  getTraceById: (traceId: string) =>
    request<TraceDetailResponse>(`/api/traces/${encodeURIComponent(traceId)}`),

  getTopology: () => request<TopologyResponse>('/api/topology'),

  getLogs: (filters?: {
    q?: string;
    severity?: string;
    service?: string;
    traceId?: string;
    limit?: number;
  }): Promise<LogsResponse> => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.severity) params.set('severity', filters.severity);
    if (filters?.service) params.set('service', filters.service);
    if (filters?.traceId) params.set('traceId', filters.traceId);
    params.set('limit', String(filters?.limit ?? 100));
    return request<LogsResponse>(`/api/logs?${params.toString()}`);
  },

  getUptime: () => request<UptimeResponse>('/api/uptime'),

  createUptimeMonitor: (payload: {
    name: string;
    url: string;
    method?: string;
    intervalSec?: number;
  }) =>
    request<{ monitor: UptimeMonitor }>('/api/uptime', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteUptimeMonitor: (id: string) =>
    request<{ deleted: boolean }>(`/api/uptime/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  checkUptimeMonitor: (id: string) =>
    request<{ monitor: UptimeMonitor }>(`/api/uptime/${encodeURIComponent(id)}/check`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getSlos: async (): Promise<SloStatus[]> => {
    const data = await request<{ slos: SloStatus[] }>('/api/slos');
    return data.slos ?? [];
  },

  createSlo: (payload: {
    name: string;
    service: string;
    type: 'availability' | 'latency';
    targetPercent: number;
    thresholdMs?: number;
    windowDays?: number;
  }) =>
    request<{ slo: SloStatus }>('/api/slos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAlerts: () => request<AlertsResponse>('/api/alerts'),

  ackAlert: (id: string) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  resolveAlert: (id: string) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  toggleAlertRule: (id: string, enabled?: boolean) =>
    request<{ rule: AlertRule }>(`/api/alert-rules/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify(enabled !== undefined ? { enabled } : {}),
    }),

  getRca: async (): Promise<RcaReport | null> => {
    const data = await request<{ report: RcaReport }>('/api/rca');
    return data.report ?? null;
  },

  injectChaos: (type: ChaosType | 'clear', durationSec = 120) =>
    request<{ activeChaos: { type: string; expiresAt: number } | null }>('/api/chaos', {
      method: 'POST',
      body: JSON.stringify({ type, durationSec }),
    }),

  toggleDemoWorkload: (enabled: boolean) =>
    request<{ demoWorkloadEnabled: boolean }>('/api/settings/demo-workload', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  getMcpTools: async (): Promise<McpToolInfo[]> => {
    const data = await request<{ tools: McpToolInfo[] }>('/api/mcp/tools');
    return data.tools ?? [];
  },

  executeMcpTool: (tool: string, args: Record<string, unknown>) =>
    request<McpExecuteResult>('/api/mcp/execute', {
      method: 'POST',
      body: JSON.stringify({ tool, args }),
    }),
};
