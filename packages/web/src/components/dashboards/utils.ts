import type {
  DashboardCatalog,
  DashboardPanel,
  PanelHeight,
  PanelLogsQuery,
  PanelQuery,
  PanelThresholds,
  PanelTracesQuery,
  PanelType,
  PanelWidth,
  TimeseriesSeries,
  VariableValues,
} from './types';

export const COL_SPAN_CLASS: Record<PanelWidth, string> = {
  3: 'col-span-12 lg:col-span-3',
  4: 'col-span-12 lg:col-span-4',
  6: 'col-span-12 lg:col-span-6',
  8: 'col-span-12 lg:col-span-8',
  12: 'col-span-12 lg:col-span-12',
};

export const PANEL_HEIGHT_CLASS: Record<PanelHeight, string> = {
  1: 'h-56',
  2: 'h-72',
  3: 'h-96',
};

export const PANEL_TYPE_OPTIONS: Array<{
  type: PanelType;
  label: string;
  shortDesc: string;
}> = [
  { type: 'timeseries', label: 'Line Chart', shortDesc: 'Time series trend lines' },
  { type: 'area', label: 'Area Chart', shortDesc: 'Filled time series' },
  { type: 'bar', label: 'Bar Chart', shortDesc: 'Bucketed bar comparison' },
  { type: 'stat', label: 'Stat KPI', shortDesc: 'Big number + sparkline' },
  { type: 'gauge', label: 'Gauge', shortDesc: 'Radial utilization arc' },
  { type: 'table', label: 'Table', shortDesc: 'Sorted latest values' },
  { type: 'logs', label: 'Logs', shortDesc: 'Recent matching log lines' },
  { type: 'traces', label: 'Traces', shortDesc: 'Recent distributed traces' },
  { type: 'text', label: 'Text / Notes', shortDesc: 'Plain-text runbook notes' },
];

export function isMetricPanelType(type: PanelType): boolean {
  return (
    type === 'timeseries' ||
    type === 'area' ||
    type === 'bar' ||
    type === 'stat' ||
    type === 'gauge' ||
    type === 'table'
  );
}

export function resolveVariableString(
  raw: string | undefined,
  vars: VariableValues
): string | undefined {
  if (!raw) return undefined;
  let out = raw.trim();
  if (!out) return undefined;

  if (out.includes('$service')) {
    if (!vars.service) return undefined;
    out = out.replace(/\$service/g, vars.service);
  }
  if (out.includes('$namespace')) {
    if (!vars.namespace) return undefined;
    out = out.replace(/\$namespace/g, vars.namespace);
  }

  const trimmed = out.trim();
  if (!trimmed || trimmed === 'all' || trimmed === '*') return undefined;
  return trimmed;
}

export function resolvePanelQuery(
  query: PanelQuery | undefined,
  vars: VariableValues
): PanelQuery | undefined {
  if (!query) return undefined;
  const resolvedFilters: Record<string, string> = {};
  if (query.filters) {
    for (const [key, val] of Object.entries(query.filters)) {
      const resolved = resolveVariableString(val, vars);
      if (resolved !== undefined) {
        resolvedFilters[key] = resolved;
      }
    }
  }
  return {
    ...query,
    filters: Object.keys(resolvedFilters).length > 0 ? resolvedFilters : undefined,
  };
}

export function resolveLogsQuery(
  query: PanelLogsQuery | undefined,
  vars: VariableValues
): PanelLogsQuery {
  if (!query) return {};
  return {
    ...query,
    service: resolveVariableString(query.service, vars),
    namespace: resolveVariableString(query.namespace, vars),
  };
}

export function resolveTracesQuery(
  query: PanelTracesQuery | undefined,
  vars: VariableValues
): PanelTracesQuery {
  if (!query) return {};
  return {
    ...query,
    service: resolveVariableString(query.service, vars),
    namespace: resolveVariableString(query.namespace, vars),
  };
}

export function formatMetricValue(
  value: number | null | undefined,
  unit?: string,
  decimals?: number
): { numberText: string; unitText: string; fullText: string } {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { numberText: '—', unitText: unit ?? '', fullText: '—' };
  }

  const normalizedUnit = (unit ?? '').trim();
  const inferredDecimals =
    typeof decimals === 'number' && Number.isFinite(decimals)
      ? Math.max(0, Math.min(4, Math.floor(decimals)))
      : Math.abs(value) >= 100
        ? 0
        : Math.abs(value) >= 10
          ? 1
          : 2;

  if (normalizedUnit === '%') {
    const numberText = value.toFixed(
      typeof decimals === 'number' ? inferredDecimals : Math.abs(value) >= 100 ? 0 : 1
    );
    return { numberText, unitText: '%', fullText: `${numberText}%` };
  }

  if (normalizedUnit === 'ms') {
    const numberText = value.toFixed(
      typeof decimals === 'number' ? inferredDecimals : Math.abs(value) >= 100 ? 0 : 1
    );
    return { numberText, unitText: 'ms', fullText: `${numberText} ms` };
  }

  if (normalizedUnit === 'rps' || normalizedUnit === 'req/s') {
    const numberText = value.toFixed(
      typeof decimals === 'number' ? inferredDecimals : value >= 100 ? 0 : 2
    );
    return { numberText, unitText: normalizedUnit, fullText: `${numberText} ${normalizedUnit}` };
  }

  if (normalizedUnit === 'Mi' || normalizedUnit === 'Gi' || normalizedUnit === 'm') {
    const numberText = value.toFixed(typeof decimals === 'number' ? inferredDecimals : 0);
    return { numberText, unitText: normalizedUnit, fullText: `${numberText} ${normalizedUnit}` };
  }

  if ((normalizedUnit === 'count' || normalizedUnit === '') && Math.abs(value) >= 1_000_000) {
    const numberText = `${(value / 1_000_000).toFixed(1)}M`;
    return { numberText, unitText: '', fullText: numberText };
  }

  if ((normalizedUnit === 'count' || normalizedUnit === '') && Math.abs(value) >= 10_000) {
    const numberText = `${(value / 1_000).toFixed(1)}k`;
    return { numberText, unitText: '', fullText: numberText };
  }

  const numberText = value.toFixed(inferredDecimals);
  const unitText = normalizedUnit === 'count' ? '' : normalizedUnit;
  return {
    numberText,
    unitText,
    fullText: unitText ? `${numberText} ${unitText}` : numberText,
  };
}

export function formatAxisValue(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return '';
  const u = (unit ?? '').trim();
  if (u === '%') return `${Math.round(value)}%`;
  if (u === 'ms') return `${value >= 100 ? Math.round(value) : value.toFixed(1)}ms`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Math.abs(value) >= 100) return String(Math.round(value));
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

export function formatSeriesName(series: TimeseriesSeries, index = 0): string {
  if (series.name && series.name.trim()) return series.name.trim();
  const entries = Object.entries(series.labels ?? {});
  if (entries.length === 0) return index === 0 ? 'value' : `series ${index + 1}`;
  if (entries.length === 1) return entries[0][1];
  return entries.map(([k, v]) => `${k}=${v}`).join(', ');
}

export function getLatestPointValue(series: TimeseriesSeries): number | null {
  if (typeof series.latest === 'number' && Number.isFinite(series.latest)) {
    return series.latest;
  }
  for (let i = series.points.length - 1; i >= 0; i -= 1) {
    const v = series.points[i]?.value;
    if (typeof v === 'number' && Number.isFinite(v)) {
      return v;
    }
  }
  return null;
}

export function computeSeriesStats(series: TimeseriesSeries): {
  latest: number | null;
  min: number | null;
  max: number | null;
  avg: number | null;
} {
  const vals = series.points
    .map((p) => p.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const latest = getLatestPointValue(series);
  if (vals.length === 0) {
    return {
      latest,
      min: typeof series.min === 'number' ? series.min : null,
      max: typeof series.max === 'number' ? series.max : null,
      avg: typeof series.avg === 'number' ? series.avg : null,
    };
  }

  let min = vals[0];
  let max = vals[0];
  let sum = 0;
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }

  return {
    latest,
    min: typeof series.min === 'number' ? series.min : min,
    max: typeof series.max === 'number' ? series.max : max,
    avg: typeof series.avg === 'number' ? series.avg : sum / vals.length,
  };
}

export type ThresholdState = 'critical' | 'warning' | 'healthy' | 'neutral';

export function evaluateThresholdState(
  value: number | null | undefined,
  thresholds?: PanelThresholds
): ThresholdState {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'neutral';
  }
  if (!thresholds) return 'neutral';
  const hasCrit = typeof thresholds.crit === 'number' && Number.isFinite(thresholds.crit);
  const hasWarn = typeof thresholds.warn === 'number' && Number.isFinite(thresholds.warn);
  if (hasCrit && value >= (thresholds.crit as number)) return 'critical';
  if (hasWarn && value >= (thresholds.warn as number)) return 'warning';
  if (hasCrit || hasWarn) return 'healthy';
  return 'neutral';
}

export function getThresholdTextClass(state: ThresholdState): string {
  switch (state) {
    case 'critical':
      return 'text-rose-400';
    case 'warning':
      return 'text-amber-400';
    case 'healthy':
      return 'text-emerald-400';
    default:
      return 'text-pg-text';
  }
}

export function getThresholdBadgeClass(state: ThresholdState): string {
  switch (state) {
    case 'critical':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    case 'warning':
      return 'border-amber-500/35 bg-amber-500/10 text-amber-300';
    case 'healthy':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    default:
      return 'border-pg-border bg-pg-elevated text-pg-muted';
  }
}

export interface MergedChartData {
  rows: Array<Record<string, number | string | null>>;
  keys: string[];
  labels: Record<string, string>;
}

export function mergeTimeseriesForChart(seriesList: TimeseriesSeries[]): MergedChartData {
  if (seriesList.length === 0) {
    return { rows: [], keys: [], labels: {} };
  }

  const keys: string[] = [];
  const labels: Record<string, string> = {};
  const byTs = new Map<number, Record<string, number | string | null>>();

  seriesList.forEach((series, idx) => {
    const key = `s_${idx}`;
    keys.push(key);
    labels[key] = formatSeriesName(series, idx);

    for (const pt of series.points) {
      let row = byTs.get(pt.ts);
      if (!row) {
        row = {
          ts: pt.ts,
          label: new Date(pt.ts).toLocaleTimeString([], {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }),
        };
        byTs.set(pt.ts, row);
      }
      row[key] = pt.value;
    }
  });

  const rows = Array.from(byTs.values()).sort(
    (a, b) => Number(a.ts ?? 0) - Number(b.ts ?? 0)
  );

  return { rows, keys, labels };
}

export function generatePanelId(): string {
  return `panel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultPanel(
  type: PanelType = 'timeseries',
  catalog?: DashboardCatalog | null
): DashboardPanel {
  const firstMetric = catalog?.metrics?.[0];
  const base: DashboardPanel = {
    id: generatePanelId(),
    title: 'New Panel',
    type,
    w: type === 'stat' || type === 'gauge' ? 3 : 6,
    h: type === 'stat' || type === 'gauge' ? 1 : 2,
  };

  if (isMetricPanelType(type)) {
    return {
      ...base,
      title: firstMetric?.label || firstMetric?.name || 'Metric Panel',
      unit: firstMetric?.unit || '',
      query: {
        metric: firstMetric?.name || 'http.requests.rps',
        aggregation: firstMetric?.aggregations?.[0] || 'avg',
        groupBy: [],
        filters: {},
      },
    };
  }

  if (type === 'logs') {
    return {
      ...base,
      title: 'Service Logs',
      logsQuery: {
        severity: 'ALL',
        limit: 30,
      },
    };
  }

  if (type === 'traces') {
    return {
      ...base,
      title: 'Recent Traces',
      tracesQuery: {
        errorsOnly: false,
        limit: 20,
      },
    };
  }

  return {
    ...base,
    title: 'Notes',
    text: 'Add operational notes, SLO links, or triage checklist here.',
  };
}
