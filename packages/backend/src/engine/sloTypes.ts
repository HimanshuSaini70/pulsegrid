import { SloConfig, SloStatus } from '../types.js';

export type SloWindowKey = '5m' | '30m' | '1h' | '2h' | '6h' | '24h' | '72h';

export interface SloBurnRates {
  '5m': number | null;
  '30m': number | null;
  '1h': number | null;
  '2h': number | null;
  '6h': number | null;
  '24h': number | null;
  '72h': number | null;
}

export type SloPolicyTier =
  | 'normal'
  | 'caution'
  | 'freeze_non_critical'
  | 'feature_freeze';

export interface SloPolicy {
  tier: SloPolicyTier;
  action: string;
  description: string;
}

export type SloHealthStatus = 'healthy' | 'at_risk' | 'breaching' | 'no_data';

export type SloAlertState = 'ok' | 'ticket' | 'page';

export interface ExtendedSloConfig extends SloConfig {
  description?: string;
  createdAt?: string;
}

export interface ExtendedSloStatus extends SloStatus {
  description?: string;
  createdAt?: string;
  effectiveThresholdMs?: number;
  burnRates: SloBurnRates;
  totalEvents: number;
  goodEvents: number;
  badEvents: number;
  allowedBadEvents: number;
  errorBudgetConsumedPercent: number;
  timeToExhaustionHours: number | null;
  dataCoverageHours: number;
  status: SloHealthStatus;
  alertState: SloAlertState;
  alertReason?: string;
  policy: SloPolicy;
}

export type SloHistoryRange = '1h' | '24h' | '7d' | '30d';

export interface SloHistoryPoint {
  ts: number;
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

export interface MinuteBucket {
  /** Epoch minute index: Math.floor(timestampMs / 60_000) */
  m: number;
  total: number;
  errors: number;
  /** Counts matching LATENCY_BOUNDS_MS (15 buckets) */
  buckets: number[];
}

export interface ServiceHistoryRecord {
  lastSeenMs: number;
  minutes: Map<number, MinuteBucket>;
}
