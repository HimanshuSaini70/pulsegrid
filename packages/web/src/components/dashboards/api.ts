import type { LogEntry, TraceSummary } from '../../types';
import type {
  CatalogMetric,
  CreateDashboardPayload,
  Dashboard,
  DashboardCatalog,
  PanelLogsQuery,
  PanelTracesQuery,
  TimeseriesPoint,
  TimeseriesQueryRequest,
  TimeseriesResponse,
  TimeseriesSeries,
  UpdateDashboardPayload,
} from './types';

export class DashboardApiError extends Error {
  status: number;
  field?: string;

  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'DashboardApiError';
    this.status = status;
    this.field = field;
  }
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const token =
      localStorage.getItem('pulsegrid-api-token') || localStorage.getItem('pulsegrid-token');
    if (token && token.trim().length > 0) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
  return headers;
}

async function dashboardRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pulsegrid:auth-required', { detail: { path } }));
  }

  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let field: string | undefined;
    try {
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        field?: string;
      };
      if (body?.error || body?.message) {
        message = body.error || body.message || message;
      }
      if (typeof body?.field === 'string' && body.field.length > 0) {
        field = body.field;
      }
    } catch {
      // Ignore non-JSON error responses
    }
    throw new DashboardApiError(message, res.status, field);
  }

  return res.json() as Promise<T>;
}

function normalizeDashboard(raw: Dashboard): Dashboard {
  return {
    ...raw,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    variables: raw.variables ?? {},
    defaultRange: raw.defaultRange || '1h',
    refreshSec: typeof raw.refreshSec === 'number' ? raw.refreshSec : 30,
    panels: Array.isArray(raw.panels) ? raw.panels : [],
  };
}

function normalizePoint(raw: unknown): TimeseriesPoint | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    const ts = typeof raw[0] === 'number' ? raw[0] : new Date(String(raw[0])).getTime();
    const val = raw[1] === null || raw[1] === undefined ? null : Number(raw[1]);
    if (!Number.isFinite(ts)) return null;
    return { ts, value: val !== null && Number.isFinite(val) ? val : null };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { ts?: number | string; timestamp?: number | string; value?: number | null };
    const tsRaw = obj.ts ?? obj.timestamp;
    const ts = typeof tsRaw === 'number' ? tsRaw : new Date(String(tsRaw ?? '')).getTime();
    if (!Number.isFinite(ts)) return null;
    const val = obj.value === null || obj.value === undefined ? null : Number(obj.value);
    return { ts, value: val !== null && Number.isFinite(val) ? val : null };
  }
  return null;
}

export async function getCatalog(): Promise<DashboardCatalog> {
  const data = await dashboardRequest<{
    metrics?: Array<CatalogMetric | string>;
    labelValues?: Record<string, string[]>;
    catalog?: {
      metrics?: Array<CatalogMetric | string>;
      labelValues?: Record<string, string[]>;
    };
  }>('/api/dashboards/catalog');

  const source = data.catalog ?? data;
  const rawMetrics = Array.isArray(source.metrics) ? source.metrics : [];
  const metrics: CatalogMetric[] = rawMetrics.map((m) =>
    typeof m === 'string' ? { name: m, label: m } : m
  );

  return {
    metrics,
    labelValues: source.labelValues ?? {},
  };
}

export async function queryTimeseries(
  payload: TimeseriesQueryRequest
): Promise<TimeseriesResponse> {
  const data = await dashboardRequest<{
    metric?: string;
    unit?: string;
    range?: string;
    stepSec?: number;
    series?: Array<{
      name?: string;
      labels?: Record<string, string>;
      points?: unknown[];
      latest?: number | null;
      min?: number | null;
      max?: number | null;
      avg?: number | null;
    }>;
  }>('/api/dashboards/query', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  const series: TimeseriesSeries[] = (data.series ?? []).map((s) => {
    const pts = (s.points ?? [])
      .map(normalizePoint)
      .filter((pt): pt is TimeseriesPoint => pt !== null);
    return {
      name: s.name,
      labels: s.labels ?? {},
      points: pts,
      latest: s.latest,
      min: s.min,
      max: s.max,
      avg: s.avg,
    };
  });

  return {
    metric: data.metric ?? payload.metric,
    unit: data.unit,
    range: data.range ?? payload.range,
    stepSec: data.stepSec,
    series,
  };
}

export async function listDashboards(): Promise<Dashboard[]> {
  const data = await dashboardRequest<{ dashboards?: Dashboard[] } | Dashboard[]>(
    '/api/dashboards'
  );
  const list = Array.isArray(data) ? data : data.dashboards ?? [];
  return list.map(normalizeDashboard);
}

export async function getDashboard(id: string): Promise<Dashboard> {
  const data = await dashboardRequest<{ dashboard?: Dashboard } | Dashboard>(
    `/api/dashboards/${encodeURIComponent(id)}`
  );
  const raw = 'dashboard' in data && data.dashboard ? data.dashboard : (data as Dashboard);
  return normalizeDashboard(raw);
}

export async function createDashboard(payload: CreateDashboardPayload): Promise<Dashboard> {
  const data = await dashboardRequest<{ dashboard?: Dashboard } | Dashboard>('/api/dashboards', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const raw = 'dashboard' in data && data.dashboard ? data.dashboard : (data as Dashboard);
  return normalizeDashboard(raw);
}

export async function updateDashboard(
  id: string,
  payload: UpdateDashboardPayload
): Promise<Dashboard> {
  const data = await dashboardRequest<{ dashboard?: Dashboard } | Dashboard>(
    `/api/dashboards/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  const raw = 'dashboard' in data && data.dashboard ? data.dashboard : (data as Dashboard);
  return normalizeDashboard(raw);
}

export async function deleteDashboard(id: string): Promise<{ deleted: boolean }> {
  return dashboardRequest<{ deleted: boolean }>(`/api/dashboards/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function duplicateDashboard(id: string, title?: string): Promise<Dashboard> {
  const data = await dashboardRequest<{ dashboard?: Dashboard } | Dashboard>(
    `/api/dashboards/${encodeURIComponent(id)}/duplicate`,
    {
      method: 'POST',
      body: JSON.stringify(title ? { title } : {}),
    }
  );
  const raw = 'dashboard' in data && data.dashboard ? data.dashboard : (data as Dashboard);
  return normalizeDashboard(raw);
}

export async function importDashboard(json: unknown): Promise<Dashboard> {
  const payload = typeof json === 'string' ? JSON.parse(json) : json;
  const data = await dashboardRequest<{ dashboard?: Dashboard } | Dashboard>(
    '/api/dashboards/import',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  const raw = 'dashboard' in data && data.dashboard ? data.dashboard : (data as Dashboard);
  return normalizeDashboard(raw);
}

export async function fetchPanelLogs(query: PanelLogsQuery): Promise<{
  logs: LogEntry[];
  total: number;
}> {
  const params = new URLSearchParams();
  if (query.service) params.set('service', query.service);
  if (query.namespace) params.set('namespace', query.namespace);
  if (query.severity && query.severity !== 'ALL') params.set('severity', query.severity);
  if (query.q) params.set('q', query.q);
  params.set('limit', String(query.limit ?? 30));

  const data = await dashboardRequest<{ logs?: LogEntry[]; total?: number }>(
    `/api/logs?${params.toString()}`
  );
  const logs = data.logs ?? [];
  return {
    logs,
    total: typeof data.total === 'number' ? data.total : logs.length,
  };
}

export async function fetchPanelTraces(query: PanelTracesQuery): Promise<TraceSummary[]> {
  const params = new URLSearchParams();
  if (query.service) params.set('service', query.service);
  if (query.namespace) params.set('namespace', query.namespace);
  if (query.errorsOnly) params.set('errorsOnly', 'true');
  if (typeof query.minDurationMs === 'number' && query.minDurationMs > 0) {
    params.set('minDurationMs', String(query.minDurationMs));
  }
  params.set('limit', String(query.limit ?? 20));

  const data = await dashboardRequest<{ traces?: TraceSummary[] }>(
    `/api/traces?${params.toString()}`
  );
  return data.traces ?? [];
}
