import type {
  AiActionDecisionResponse,
  AiActionsResponse,
  AiSettings,
  AiStatusResponse,
  AlertDetailResponse,
  AlertIncident,
  AlertRule,
  AlertRulePreviewPayload,
  AlertRulePreviewResponse,
  AlertsResponse,
  AlertStatsResponse,
  AuthCheckResponse,
  ChangeEvent,
  ChaosType,
  GeneratedConfigs,
  HealthResponse,
  InfraResponse,
  InfraTypeFilter,
  IntegrationConfig,
  IntegrationSnippet,
  K8sPodDetail,
  K8sPodEvent,
  K8sPodLogsResponse,
  K8sSubtype,
  K8sSummary,
  LogPattern,
  LogsResponse,
  McpExecuteResult,
  McpToolInfo,
  MetricsResponse,
  ModuleConfig,
  NotificationChannel,
  NotificationChannelTypeMeta,
  NotificationDelivery,
  NotificationPolicy,
  NotificationStatsResponse,
  OverviewResponse,
  RcaReport,
  SilenceRule,
  SloStatus,
  TopologyResponse,
  TraceDetailResponse,
  TraceSummary,
  UptimeMonitor,
  UptimeMonitorPayload,
  UptimeResponse,
} from '../types';

const TOKEN_STORAGE_KEY = 'pulsegrid-api-token';
export const AUTH_REQUIRED_EVENT = 'pulsegrid:auth-required';
export const AUTH_CHANGED_EVENT = 'pulsegrid:auth-changed';

export function getStoredToken(): string | null {
  try {
    const val = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function clearStoredToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function appendAuthToken(url: string): string {
  const token = getStoredToken();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail: { path } }));
    }
  }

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
  checkAuth: async (): Promise<AuthCheckResponse> => {
    const res = await fetch('/api/auth/check', {
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
    });
    if (res.status === 404) {
      return { authRequired: false, authenticated: true };
    }
    if (res.status === 401) {
      return { authRequired: true, authenticated: false };
    }
    if (!res.ok) {
      return { authRequired: false, authenticated: true };
    }
    return (await res.json()) as AuthCheckResponse;
  },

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

  getK8sPodDetail: async (ns: string, name: string): Promise<K8sPodDetail> => {
    const data = await request<K8sPodDetail | { pod: K8sPodDetail }>(
      `/api/k8s/pods/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`
    );
    return 'pod' in data && data.pod ? data.pod : (data as K8sPodDetail);
  },

  getK8sPodEvents: async (ns: string, name: string): Promise<K8sPodEvent[]> => {
    const data = await request<{ events?: K8sPodEvent[] } | K8sPodEvent[]>(
      `/api/k8s/pods/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/events`
    );
    return Array.isArray(data) ? data : data.events ?? [];
  },

  getK8sPodLogs: (
    ns: string,
    name: string,
    opts?: { container?: string; tailLines?: number; sinceSeconds?: number }
  ): Promise<K8sPodLogsResponse> => {
    const params = new URLSearchParams();
    if (opts?.container) params.set('container', opts.container);
    if (opts?.tailLines !== undefined) params.set('tailLines', String(opts.tailLines));
    if (opts?.sinceSeconds !== undefined) params.set('sinceSeconds', String(opts.sinceSeconds));
    const qs = params.toString();
    return request<K8sPodLogsResponse>(
      `/api/k8s/pods/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/logs${qs ? `?${qs}` : ''}`
    );
  },

  getChanges: async (since?: string, namespace?: string): Promise<ChangeEvent[]> => {
    const params = new URLSearchParams();
    if (since) params.set('since', since);
    if (namespace) params.set('namespace', namespace);
    const qs = params.toString();
    const data = await request<{ changes?: ChangeEvent[] } | ChangeEvent[]>(
      `/api/changes${qs ? `?${qs}` : ''}`
    );
    return Array.isArray(data) ? data : data.changes ?? [];
  },

  getMetrics: (service = '', limit = 60): Promise<MetricsResponse> => {
    const params = new URLSearchParams();
    if (service) params.set('service', service);
    params.set('limit', String(limit));
    return request<MetricsResponse>(`/api/metrics?${params.toString()}`);
  },

  getTraces: async (filters?: {
    service?: string;
    pod?: string;
    namespace?: string;
    minDurationMs?: number;
    errorsOnly?: boolean;
    limit?: number;
  }): Promise<TraceSummary[]> => {
    const params = new URLSearchParams();
    if (filters?.service) params.set('service', filters.service);
    if (filters?.pod) params.set('pod', filters.pod);
    if (filters?.namespace) params.set('namespace', filters.namespace);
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
    pod?: string;
    namespace?: string;
    limit?: number;
  }): Promise<LogsResponse> => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.severity) params.set('severity', filters.severity);
    if (filters?.service) params.set('service', filters.service);
    if (filters?.traceId) params.set('traceId', filters.traceId);
    if (filters?.pod) params.set('pod', filters.pod);
    if (filters?.namespace) params.set('namespace', filters.namespace);
    params.set('limit', String(filters?.limit ?? 100));
    return request<LogsResponse>(`/api/logs?${params.toString()}`);
  },

  getLogPatterns: async (filters?: {
    q?: string;
    severity?: string;
    service?: string;
    pod?: string;
    namespace?: string;
  }): Promise<LogPattern[]> => {
    const params = new URLSearchParams();
    if (filters?.q) params.set('q', filters.q);
    if (filters?.severity) params.set('severity', filters.severity);
    if (filters?.service) params.set('service', filters.service);
    if (filters?.pod) params.set('pod', filters.pod);
    if (filters?.namespace) params.set('namespace', filters.namespace);
    const qs = params.toString();
    const data = await request<{ patterns?: LogPattern[] } | LogPattern[]>(
      `/api/logs/patterns${qs ? `?${qs}` : ''}`
    );
    return Array.isArray(data) ? data : data.patterns ?? [];
  },

  getUptime: () => request<UptimeResponse>('/api/uptime'),

  getUptimeMonitor: async (id: string): Promise<UptimeMonitor> => {
    const data = await request<UptimeMonitor | { monitor: UptimeMonitor }>(
      `/api/uptime/${encodeURIComponent(id)}`
    );
    return 'monitor' in data && data.monitor ? data.monitor : (data as UptimeMonitor);
  },

  createUptimeMonitor: (payload: UptimeMonitorPayload) =>
    request<{ monitor: UptimeMonitor }>('/api/uptime', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUptimeMonitor: (id: string, payload: Partial<UptimeMonitorPayload>) =>
    request<{ monitor: UptimeMonitor }>(`/api/uptime/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  toggleUptimeMonitor: (id: string, enabled?: boolean) =>
    request<{ monitor: UptimeMonitor }>(`/api/uptime/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify(enabled !== undefined ? { enabled } : {}),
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

  getAlerts: (filters?: {
    status?: string;
    severity?: string;
    service?: string;
    limit?: number;
  }): Promise<AlertsResponse> => {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.severity) params.set('severity', filters.severity);
    if (filters?.service) params.set('service', filters.service);
    if (filters?.limit !== undefined) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return request<AlertsResponse>(`/api/alerts${qs ? `?${qs}` : ''}`);
  },

  getAlertDetail: async (id: string) => {
    const res = await request<AlertDetailResponse>(`/api/alerts/${encodeURIComponent(id)}`);
    if (Array.isArray(res.deliveries)) {
      res.deliveries = res.deliveries.map((d) => ({
        ...d,
        attemptCount: d.attemptCount ?? (d as unknown as { attempts?: number }).attempts,
        httpStatus: d.httpStatus ?? (d as unknown as { statusCode?: number }).statusCode,
        suppressionReason: d.suppressionReason ?? (d as unknown as { reason?: string }).reason,
      }));
    }
    return res;
  },

  ackAlert: (id: string, payload?: { by?: string; note?: string }) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  resolveAlert: (id: string, payload?: { by?: string; note?: string }) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  addAlertNote: (id: string, payload: { author?: string; text: string }) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  assignAlert: (id: string, payload: { assignee: string; by?: string }) =>
    request<{ incident: AlertIncident }>(`/api/alerts/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAlertRules: async (): Promise<AlertRule[]> => {
    const data = await request<{ rules: AlertRule[] }>('/api/alert-rules');
    return data.rules ?? [];
  },

  createAlertRule: (payload: Omit<AlertRule, 'id'>) =>
    request<{ rule: AlertRule }>('/api/alert-rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAlertRule: (id: string, payload: Partial<AlertRule>) =>
    request<{ rule: AlertRule }>(`/api/alert-rules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteAlertRule: (id: string) =>
    request<{ deleted?: boolean }>(`/api/alert-rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  toggleAlertRule: (id: string, enabled?: boolean) =>
    request<{ rule: AlertRule }>(`/api/alert-rules/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify(enabled !== undefined ? { enabled } : {}),
    }),

  previewAlertRule: (payload: AlertRulePreviewPayload) =>
    request<AlertRulePreviewResponse>('/api/alert-rules/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAlertStats: (range = '24h') =>
    request<AlertStatsResponse>(`/api/alerts/stats?range=${encodeURIComponent(range)}`),

  getNotificationChannelTypes: async (): Promise<NotificationChannelTypeMeta[]> => {
    const data = await request<{
      channelTypes?: Array<NotificationChannelTypeMeta & { channelType?: string }>;
      types?: Array<NotificationChannelTypeMeta & { channelType?: string }>;
    }>('/api/notifications/channel-types');
    const list = data.channelTypes ?? data.types ?? [];
    return list.map((t) => ({
      ...t,
      type: t.type ?? t.channelType ?? '',
    }));
  },

  getNotificationChannels: async (): Promise<NotificationChannel[]> => {
    const data = await request<{
      channels: Array<NotificationChannel & { channelType?: string }>;
    }>('/api/notifications/channels');
    return (data.channels ?? []).map((ch) => ({
      ...ch,
      type: ch.type ?? ch.channelType ?? '',
    }));
  },

  createNotificationChannel: async (payload: {
    name: string;
    type: string;
    enabled: boolean;
    isDefault?: boolean;
    config: Record<string, unknown>;
  }) => {
    const data = await request<{
      channel: NotificationChannel & { channelType?: string };
    }>('/api/notifications/channels', {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name,
        channelType: payload.type,
        type: payload.type,
        enabled: payload.enabled,
        isDefault: payload.isDefault,
        config: payload.config,
      }),
    });
    return {
      channel: {
        ...data.channel,
        type: data.channel.type ?? data.channel.channelType ?? payload.type,
      },
    };
  },

  updateNotificationChannel: async (
    id: string,
    payload: Partial<Omit<NotificationChannel, 'id'>>
  ) => {
    const data = await request<{
      channel: NotificationChannel & { channelType?: string };
    }>(`/api/notifications/channels/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return {
      channel: {
        ...data.channel,
        type: data.channel.type ?? data.channel.channelType ?? '',
      },
    };
  },

  deleteNotificationChannel: (id: string) =>
    request<{ deleted?: boolean }>(`/api/notifications/channels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testNotificationChannel: async (id: string) => {
    const data = await request<{ ok: boolean; delivery: NotificationDelivery & { attempts?: number; statusCode?: number; reason?: string } }>(
      `/api/notifications/channels/${encodeURIComponent(id)}/test`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
    return {
      ok: data.ok,
      delivery: {
        ...data.delivery,
        attemptCount: data.delivery.attemptCount ?? data.delivery.attempts,
        httpStatus: data.delivery.httpStatus ?? data.delivery.statusCode,
        suppressionReason: data.delivery.suppressionReason ?? data.delivery.reason,
      },
    };
  },

  getNotificationPolicies: async (): Promise<NotificationPolicy[]> => {
    const data = await request<{ policies: NotificationPolicy[] }>('/api/notifications/policies');
    return data.policies ?? [];
  },

  createNotificationPolicy: (payload: Omit<NotificationPolicy, 'id'>) =>
    request<{ policy: NotificationPolicy }>('/api/notifications/policies', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNotificationPolicy: (
    id: string,
    payload: Partial<Omit<NotificationPolicy, 'id'>>
  ) =>
    request<{ policy: NotificationPolicy }>(
      `/api/notifications/policies/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  deleteNotificationPolicy: (id: string) =>
    request<{ deleted?: boolean }>(`/api/notifications/policies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getSilences: async (): Promise<SilenceRule[]> => {
    const data = await request<{ silences: SilenceRule[] }>('/api/silences');
    return data.silences ?? [];
  },

  createSilence: (payload: {
    name: string;
    reason?: string;
    match: { service?: string; severity?: string; ruleId?: string };
    startsAt?: string;
    endsAt?: string;
    durationMinutes?: number;
  }) =>
    request<{ silence: SilenceRule }>('/api/silences', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSilence: (
    id: string,
    payload: {
      name?: string;
      reason?: string;
      match?: { service?: string; severity?: string; ruleId?: string };
      startsAt?: string;
      endsAt?: string;
    }
  ) =>
    request<{ silence: SilenceRule }>(`/api/silences/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteSilence: (id: string) =>
    request<{ deleted?: boolean }>(`/api/silences/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getNotificationDeliveries: async (filters?: {
    channelId?: string;
    incidentId?: string;
    status?: string;
    limit?: number;
  }): Promise<NotificationDelivery[]> => {
    const params = new URLSearchParams();
    if (filters?.channelId) params.set('channelId', filters.channelId);
    if (filters?.incidentId) params.set('incidentId', filters.incidentId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.limit !== undefined) params.set('limit', String(filters.limit));
    const qs = params.toString();
    const data = await request<{
      deliveries: Array<
        NotificationDelivery & { attempts?: number; statusCode?: number; reason?: string }
      >;
    }>(`/api/notifications/deliveries${qs ? `?${qs}` : ''}`);
    return (data.deliveries ?? []).map((d) => ({
      ...d,
      attemptCount: d.attemptCount ?? d.attempts,
      httpStatus: d.httpStatus ?? d.statusCode,
      suppressionReason: d.suppressionReason ?? d.reason,
    }));
  },

  getNotificationStats: () => request<NotificationStatsResponse>('/api/notifications/stats'),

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

  getAiStatus: () => request<AiStatusResponse>('/api/ai/status'),

  getAiModels: async (): Promise<string[]> => {
    const data = await request<{ models?: string[] }>('/api/ai/models');
    return data.models ?? [];
  },

  getAiSettings: async (): Promise<AiSettings> => {
    const data = await request<AiSettings | { settings: AiSettings }>('/api/ai/settings');
    return 'settings' in data && data.settings ? data.settings : (data as AiSettings);
  },

  updateAiSettings: async (payload: Partial<AiSettings>): Promise<AiSettings> => {
    const data = await request<AiSettings | { settings: AiSettings }>('/api/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    return 'settings' in data && data.settings ? data.settings : (data as AiSettings);
  },

  getAiActions: async (): Promise<AiActionsResponse> => {
    const data = await request<Partial<AiActionsResponse>>('/api/ai/actions');
    return {
      pending: Array.isArray(data.pending) ? data.pending : [],
      audit: Array.isArray(data.audit) ? data.audit : [],
    };
  },

  approveAiAction: (id: string) =>
    request<AiActionDecisionResponse>(`/api/ai/actions/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  rejectAiAction: (id: string) =>
    request<AiActionDecisionResponse>(`/api/ai/actions/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
};
