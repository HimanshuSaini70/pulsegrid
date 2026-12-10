export type DashboardRange = '5m' | '15m' | '1h' | '3h' | '6h';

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
export type AggregationFn = 'avg' | 'sum' | 'max' | 'min';

export interface PanelQuery {
  metric: string;
  filters?: Record<string, string>;
  aggregation?: AggregationFn;
  groupBy?: string[];
}

export interface PanelLogsQuery {
  service?: string;
  namespace?: string;
  severity?: string;
  q?: string;
  limit?: number;
}

export interface PanelTracesQuery {
  service?: string;
  namespace?: string;
  errorsOnly?: boolean;
  minDurationMs?: number;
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
  description?: string;
  tags: string[];
  isBuiltin: boolean;
  variables: DashboardVariables;
  defaultRange: DashboardRange | string;
  refreshSec: number;
  panels: DashboardPanel[];
  createdAt?: string;
  updatedAt?: string;
}

export interface CatalogMetric {
  name: string;
  label?: string;
  description?: string;
  unit?: string;
  category?: string;
  labels?: string[];
  aggregations?: AggregationFn[];
}

export interface DashboardCatalog {
  metrics: CatalogMetric[];
  labelValues: Record<string, string[]>;
}

export interface TimeseriesPoint {
  ts: number;
  value: number | null;
}

export interface TimeseriesSeries {
  name?: string;
  labels: Record<string, string>;
  points: TimeseriesPoint[];
  latest?: number | null;
  min?: number | null;
  max?: number | null;
  avg?: number | null;
}

export interface TimeseriesQueryRequest {
  metric: string;
  range?: string;
  filters?: Record<string, string>;
  aggregation?: AggregationFn;
  groupBy?: string[];
  stepSec?: number;
}

export interface TimeseriesResponse {
  metric: string;
  unit?: string;
  range?: string;
  stepSec?: number;
  series: TimeseriesSeries[];
}

export interface CreateDashboardPayload {
  title: string;
  description?: string;
  tags?: string[];
  variables?: DashboardVariables;
  defaultRange?: DashboardRange | string;
  refreshSec?: number;
  panels?: DashboardPanel[];
}

export type UpdateDashboardPayload = Partial<CreateDashboardPayload>;

export interface VariableValues {
  service: string;
  namespace: string;
}

export const RANGE_OPTIONS: DashboardRange[] = ['5m', '15m', '1h', '3h', '6h'];

export const REFRESH_OPTIONS: Array<{ label: string; value: number }> = [
  { label: 'Off', value: 0 },
  { label: '10s', value: 10 },
  { label: '30s', value: 30 },
  { label: '1m', value: 60 },
];

export const PANEL_WIDTH_OPTIONS: PanelWidth[] = [3, 4, 6, 8, 12];
export const PANEL_HEIGHT_OPTIONS: PanelHeight[] = [1, 2, 3];
export const AGGREGATION_OPTIONS: AggregationFn[] = ['avg', 'sum', 'max', 'min'];
