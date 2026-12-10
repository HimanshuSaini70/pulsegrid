export type TimeRangeKey = '5m' | '15m' | '1h' | '3h' | '6h';
export type AggregationType = 'avg' | 'sum' | 'max' | 'min';

export interface MetricDefinition {
  name: string;
  unit: string;
  description: string;
  labels: string[];
}

export interface CatalogLabelValues {
  service: string[];
  namespace: string[];
  pod: string[];
  monitor: string[];
  slo: string[];
  level: string[];
  host: string[];
  severity: string[];
}

export interface DashboardCatalogResponse {
  metrics: MetricDefinition[];
  labelValues: CatalogLabelValues;
}

export interface TimeseriesQueryInput {
  metric: string;
  filters?: Record<string, string>;
  groupBy?: string[];
  agg?: AggregationType;
  range?: TimeRangeKey;
  stepSec?: number;
  nowMs?: number;
}

export interface TimeseriesSeriesResult {
  labels: Record<string, string>;
  points: Array<[number, number]>;
}

export interface TimeseriesQueryResult {
  metric: string;
  unit: string;
  range: TimeRangeKey;
  stepSec: number;
  series: TimeseriesSeriesResult[];
}

export type PanelType =
  | 'timeseries'
  | 'area'
  | 'bar'
  | 'stat'
  | 'gauge'
  | 'table'
  | 'logs'
  | 'traces'
  | 'text';

export type PanelWidth = 3 | 4 | 6 | 8 | 12;
export type PanelHeight = 1 | 2 | 3;

export interface PanelQuery {
  metric: string;
  filters?: Record<string, string>;
  groupBy?: string[];
  agg?: AggregationType;
}

export interface PanelLogsQuery {
  service?: string;
  severity?: string;
  q?: string;
  limit?: number;
}

export interface PanelTracesQuery {
  service?: string;
  minDurationMs?: number;
  errorsOnly?: boolean;
  limit?: number;
}

export interface PanelThresholds {
  warn?: number;
  crit?: number;
}

export interface DashboardPanel {
  id: string;
  title: string;
  type: PanelType;
  w: PanelWidth;
  h: PanelHeight;
  query?: PanelQuery;
  logsQuery?: PanelLogsQuery;
  tracesQuery?: PanelTracesQuery;
  unit?: string;
  decimals?: number;
  thresholds?: PanelThresholds;
  text?: string;
}

export interface DashboardVariables {
  service?: boolean;
  namespace?: boolean;
}

export interface Dashboard {
  id: string;
  title: string;
  description: string;
  tags: string[];
  isBuiltin: boolean;
  variables: DashboardVariables;
  defaultRange: TimeRangeKey;
  refreshSec: number;
  panels: DashboardPanel[];
  createdAt: string;
  updatedAt: string;
}

export interface DashboardSummary {
  id: string;
  title: string;
  description: string;
  tags: string[];
  isBuiltin: boolean;
  variables: DashboardVariables;
  defaultRange: TimeRangeKey;
  refreshSec: number;
  panelCount: number;
  createdAt: string;
  updatedAt: string;
}
