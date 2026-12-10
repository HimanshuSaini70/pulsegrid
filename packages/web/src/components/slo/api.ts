import type { AlertIncident } from '../../types';

export type SloType = 'availability' | 'latency';
export type SloHealthStatus = 'healthy' | 'at_risk' | 'breaching' | 'no_data';
export type SloAlertState = 'ok' | 'ticket' | 'page';
export type SloPolicyTier = 'normal' | 'caution' | 'freeze_non_critical' | 'feature_freeze';
export type SloBurnRateWindow = '5m' | '30m' | '1h' | '2h' | '6h' | '24h' | '72h';
export type SloBurnRates = Record<SloBurnRateWindow, number | null>;
export type SloHistoryRange = '1h' | '24h' | '7d' | '30d';

export interface SloPolicy {
  tier: SloPolicyTier;
  action: string;
  description: string;
}

export interface SloStatus {
  id: string;
  name: string;
  service: string;
  type: SloType;
  targetPercent: number;
  thresholdMs?: number;
  effectiveThresholdMs?: number;
  windowDays: number;
  description?: string;
  createdAt?: string;

  currentSli: number | null;
  compliant: boolean;
  totalEvents: number;
  goodEvents: number;
  badEvents: number;
  allowedBadEvents: number;
  errorBudgetRemainingPercent: number;
  errorBudgetConsumedPercent: number;
  timeToExhaustionHours: number | null;
  dataCoverageHours: number;

  burnRate5m: number | null;
  burnRate1h: number | null;
  burnRate6h: number | null;
  burnRates: SloBurnRates;

  status: SloHealthStatus;
  alertState: SloAlertState;
  alertReason?: string;

  policyAction: string;
  policy: SloPolicy;
}

export interface SloCreatePayload {
  name: string;
  service: string;
  type: SloType;
  targetPercent: number;
  thresholdMs?: number;
  windowDays?: number;
  description?: string;
}

export type SloUpdatePayload = Partial<SloCreatePayload>;

export interface SloHistoryPoint {
  ts: number | string;
  sli: number | null;
  errorBudgetRemainingPercent: number;
  burnRate1h: number | null;
  totalEvents: number;
  badEvents: number;
}

export interface SloHistoryResponse {
  stepSec: number;
  points: SloHistoryPoint[];
}

export interface SloServiceSummary {
  name: string;
  eventsLast1h: number;
  errorRateLast1h: number;
  p95MsLast1h: number;
}

export class SloApiError extends Error {
  status: number;
  field?: string;

  constructor(message: string, status: number, field?: string) {
    super(message);
    this.name = 'SloApiError';
    this.status = status;
    this.field = field;
  }
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const token = localStorage.getItem('pulsegrid-token');
    if (token && token.trim().length > 0) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
  return headers;
}

async function sloRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...getAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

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
    throw new SloApiError(message, res.status, field);
  }

  return res.json() as Promise<T>;
}

export async function listSlos(): Promise<SloStatus[]> {
  const data = await sloRequest<{ slos: SloStatus[] }>('/api/slos');
  return data.slos ?? [];
}

export async function getSlo(id: string): Promise<SloStatus> {
  const data = await sloRequest<{ slo: SloStatus }>(`/api/slos/${encodeURIComponent(id)}`);
  return data.slo;
}

export async function createSlo(payload: SloCreatePayload): Promise<SloStatus> {
  const data = await sloRequest<{ slo: SloStatus }>('/api/slos', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.slo;
}

export async function updateSlo(id: string, payload: SloUpdatePayload): Promise<SloStatus> {
  const data = await sloRequest<{ slo: SloStatus }>(`/api/slos/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return data.slo;
}

export async function deleteSlo(id: string): Promise<{ deleted: boolean }> {
  return sloRequest<{ deleted: boolean }>(`/api/slos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function getSloHistory(
  id: string,
  range: SloHistoryRange = '24h'
): Promise<SloHistoryResponse> {
  const params = new URLSearchParams({ range });
  return sloRequest<SloHistoryResponse>(
    `/api/slos/${encodeURIComponent(id)}/history?${params.toString()}`
  );
}

export async function listSloServices(): Promise<SloServiceSummary[]> {
  const data = await sloRequest<{ services: SloServiceSummary[] }>('/api/slo-services');
  return data.services ?? [];
}

export async function listSloAlerts(sloId: string): Promise<AlertIncident[]> {
  const data = await sloRequest<{ incidents?: AlertIncident[] }>('/api/alerts');
  const incidents = data.incidents ?? [];
  return incidents.filter((inc) => inc.labels?.sloId === sloId);
}
