import type {
  AlertIncident,
  AlertRule,
  ChaosFaultType,
  GeneratedConfigPayload,
  InfraResource,
  InfraTypeFilter,
  IntegrationItem,
  IntegrationSnippet,
  LogEntry,
  McpExecuteResult,
  MetricPoint,
  ModuleItem,
  OverviewPayload,
  RcaSummary,
  SloItem,
  TopologyPayload,
  TraceSummary,
  UptimeMonitor,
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
      // ignore json parse failure
    }
    throw new Error(errText);
  }

  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => request<{ status: string; version?: string; uptime?: number }>('/api/health'),

  getOverview: () => request<OverviewPayload>('/api/overview'),

  getModules: async (): Promise<ModuleItem[]> => {
    const data = await request<ModuleItem[] | { modules: ModuleItem[] }>('/api/modules');
    return Array.isArray(data) ? data : data.modules ?? [];
  },

  toggleModule: (id: string, enabled?: boolean) =>
    request<{ module?: ModuleItem; modules?: ModuleItem[]; enabled?: boolean }>(
      `/api/modules/${encodeURIComponent(id)}/toggle`,
      {
        method: 'POST',
        body: enabled !== undefined ? JSON.stringify({ enabled }) : JSON.stringify({}),
      }
    ),

  getGeneratedConfig: () => request<GeneratedConfigPayload>('/api/config/generated'),

  getIntegrations: async (): Promise<IntegrationItem[]> => {
    const data = await request<IntegrationItem[] | { integrations: IntegrationItem[] }>('/api/integrations');
    return Array.isArray(data) ? data : data.integrations ?? [];
  },

  toggleIntegration: (id: string) =>
    request<{ integration?: IntegrationItem; integrations?: IntegrationItem[] }>(
      `/api/integrations/${encodeURIComponent(id)}/toggle`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  getIntegrationSnippet: (id: string) =>
    request<IntegrationSnippet>(`/api/integrations/${encodeURIComponent(id)}/snippet`),

  getInfra: async (type: InfraTypeFilter = 'all'): Promise<InfraResource[]> => {
    const data = await request<InfraResource[] | { resources: InfraResource[]; items?: InfraResource[] }>(
      `/api/infra?type=${encodeURIComponent(type)}`
    );
    if (Array.isArray(data)) return data;
    return data.resources ?? data.items ?? [];
  },

  getMetrics: async (service = '', limit = 60): Promise<MetricPoint[]> => {
    const params = new URLSearchParams();
    if (service) params.set('service', service);
    params.set('limit', String(limit));
    const data = await request<MetricPoint[] | { metrics: MetricPoint[]; series?: MetricPoint[] }>(
      `/api/metrics?${params.toString()}`
    );
    if (Array.isArray(data)) return data;
    return data.metrics ?? data.series ?? [];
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
    const data = await request<TraceSummary[] | { traces: TraceSummary[] }>(`/api/traces?${params.toString()}`);
    return Array.isArray(data) ? data : data.traces ?? [];
  },

  getTraceById: async (traceId: string): Promise<TraceSummary> => {
    const data = await request<TraceSummary | { trace: TraceSummary }>(`/api/traces/${encodeURIComponent(traceId)}`);
    return 'trace' in data && data.trace ? data.trace : (data as TraceSummary);
  },

  getTopology: () => request<TopologyPayload>('/api/topology'),

  getLogs: async (filters?: {
    q?: string;
    severity?: string;
    service?: string;
    traceId?: string;
    limit?: number;
  }): Promise<LogEntry[]> => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.severity) params.set('severity', filters.severity);
    if (filters?.service) params.set('service', filters.service);
    if (filters?.traceId) params.set('traceId', filters.traceId);
    params.set('limit', String(filters?.limit ?? 100));
    const data = await request<LogEntry[] | { logs: LogEntry[] }>(`/api/logs?${params.toString()}`);
    return Array.isArray(data) ? data : data.logs ?? [];
  },

  getUptime: async (): Promise<UptimeMonitor[]> => {
    const data = await request<UptimeMonitor[] | { monitors: UptimeMonitor[] }>('/api/uptime');
    return Array.isArray(data) ? data : data.monitors ?? [];
  },

  createUptimeMonitor: (payload: { name: string; url: string; intervalSeconds?: number }) =>
    request<{ monitor?: UptimeMonitor } & Partial<UptimeMonitor>>('/api/uptime', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteUptimeMonitor: (id: string) =>
    request<{ deleted: boolean }>(`/api/uptime/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  checkUptimeMonitor: (id: string) =>
    request<{ monitor?: UptimeMonitor } & Partial<UptimeMonitor>>(`/api/uptime/${encodeURIComponent(id)}/check`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getSlos: async (): Promise<SloItem[]> => {
    const data = await request<SloItem[] | { slos: SloItem[] }>('/api/slos');
    return Array.isArray(data) ? data : data.slos ?? [];
  },

  createSlo: (payload: {
    name: string;
    service: string;
    type: 'availability' | 'latency';
    targetPct: number;
    window: string;
    latencyThresholdMs?: number;
  }) =>
    request<{ slo?: SloItem } & Partial<SloItem>>('/api/slos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAlerts: async (): Promise<{ alerts: AlertIncident[]; rules: AlertRule[] }> => {
    const data = await request<
      { alerts?: AlertIncident[]; incidents?: AlertIncident[]; rules?: AlertRule[] } | AlertIncident[]
    >('/api/alerts');
    if (Array.isArray(data)) {
      return { alerts: data, rules: [] };
    }
    return {
      alerts: data.alerts ?? data.incidents ?? [],
      rules: data.rules ?? [],
    };
  },

  ackAlert: (id: string) =>
    request<{ alert?: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  resolveAlert: (id: string) =>
    request<{ alert?: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  toggleAlertRule: (id: string) =>
    request<{ rule?: AlertRule }>(`/api/alert-rules/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getRca: async (): Promise<RcaSummary | null> => {
    const data = await request<RcaSummary | { rca: RcaSummary }>('/api/rca');
    if (!data) return null;
    return 'rca' in data ? data.rca : data;
  },

  injectChaos: (fault: ChaosFaultType) =>
    request<{ activeChaos: string | null }>('/api/chaos', {
      method: 'POST',
      body: JSON.stringify({ fault: fault === 'clear' ? 'none' : fault, type: fault === 'clear' ? 'none' : fault }),
    }),

  toggleDemoWorkload: (enabled?: boolean) =>
    request<{ demoWorkloadEnabled: boolean }>('/api/settings/demo-workload', {
      method: 'POST',
      body: JSON.stringify(enabled !== undefined ? { enabled } : {}),
    }),

  executeMcpTool: (tool: string, args: Record<string, unknown>) =>
    request<McpExecuteResult>('/api/mcp/execute', {
      method: 'POST',
      body: JSON.stringify({ tool, arguments: args, args }),
    }),
};
