import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  RadialBar,
  RadialBarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useChartTheme } from '../../theme/useChartTheme';
import type { DashboardPanel, TimeseriesResponse, TimeseriesSeries } from './types';
import {
  computeSeriesStats,
  evaluateThresholdState,
  formatAxisValue,
  formatMetricValue,
  formatSeriesName,
  getThresholdBadgeClass,
  getThresholdTextClass,
  mergeTimeseriesForChart,
} from './utils';

interface MetricPanelProps {
  panel: DashboardPanel;
  data: TimeseriesResponse;
}

function sanitizeDomId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export const TimeseriesChartPanel: React.FC<MetricPanelProps> = ({ panel, data }) => {
  const chartTheme = useChartTheme();
  const unit = panel.unit || data.unit || '';
  const merged = useMemo(() => mergeTimeseriesForChart(data.series), [data.series]);
  const safeId = useMemo(() => sanitizeDomId(panel.id), [panel.id]);

  const tooltipStyle: React.CSSProperties = {
    backgroundColor: chartTheme.tooltipBg,
    borderColor: chartTheme.tooltipBorder,
    color: chartTheme.text,
    fontSize: '12px',
    borderRadius: '8px',
  };

  const warnVal =
    typeof panel.thresholds?.warn === 'number' && Number.isFinite(panel.thresholds.warn)
      ? panel.thresholds.warn
      : undefined;
  const critVal =
    typeof panel.thresholds?.crit === 'number' && Number.isFinite(panel.thresholds.crit)
      ? panel.thresholds.crit
      : undefined;

  const formatTooltipValue = (value: number | string) => {
    const num = typeof value === 'number' ? value : Number(value);
    return formatMetricValue(num, unit, panel.decimals).fullText;
  };

  if (panel.type === 'area') {
    return (
      <div className="h-full w-full min-h-[120px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={merged.rows} margin={{ top: 6, right: 10, left: -8, bottom: 0 }}>
            <defs>
              {merged.keys.map((key, idx) => {
                const color = chartTheme.series[idx % chartTheme.series.length];
                return (
                  <linearGradient
                    key={key}
                    id={`pg-area-${safeId}-${idx}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="5%" stopColor={color} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={color} stopOpacity={0.02} />
                  </linearGradient>
                );
              })}
            </defs>
            <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
            <XAxis dataKey="label" stroke={chartTheme.axis} fontSize={10} minTickGap={24} />
            <YAxis
              stroke={chartTheme.axis}
              fontSize={10}
              width={48}
              tickFormatter={(v) => formatAxisValue(Number(v), unit)}
            />
            <Tooltip contentStyle={tooltipStyle} formatter={formatTooltipValue} />
            {merged.keys.length > 1 && (
              <Legend wrapperStyle={{ fontSize: '11px', color: chartTheme.mutedText }} />
            )}
            {warnVal !== undefined && (
              <ReferenceLine
                y={warnVal}
                stroke={chartTheme.series[2]}
                strokeDasharray="4 4"
                strokeWidth={1.25}
              />
            )}
            {critVal !== undefined && (
              <ReferenceLine
                y={critVal}
                stroke={chartTheme.series[3]}
                strokeDasharray="4 4"
                strokeWidth={1.25}
              />
            )}
            {merged.keys.map((key, idx) => {
              const color = chartTheme.series[idx % chartTheme.series.length];
              return (
                <Area
                  key={key}
                  type="monotone"
                  dataKey={key}
                  name={merged.labels[key]}
                  stroke={color}
                  strokeWidth={2}
                  fill={`url(#pg-area-${safeId}-${idx})`}
                  connectNulls
                  isAnimationActive={false}
                />
              );
            })}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (panel.type === 'bar') {
    return (
      <div className="h-full w-full min-h-[120px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={merged.rows} margin={{ top: 6, right: 10, left: -8, bottom: 0 }}>
            <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
            <XAxis dataKey="label" stroke={chartTheme.axis} fontSize={10} minTickGap={24} />
            <YAxis
              stroke={chartTheme.axis}
              fontSize={10}
              width={48}
              tickFormatter={(v) => formatAxisValue(Number(v), unit)}
            />
            <Tooltip contentStyle={tooltipStyle} formatter={formatTooltipValue} />
            {merged.keys.length > 1 && (
              <Legend wrapperStyle={{ fontSize: '11px', color: chartTheme.mutedText }} />
            )}
            {warnVal !== undefined && (
              <ReferenceLine y={warnVal} stroke={chartTheme.series[2]} strokeDasharray="4 4" />
            )}
            {critVal !== undefined && (
              <ReferenceLine y={critVal} stroke={chartTheme.series[3]} strokeDasharray="4 4" />
            )}
            {merged.keys.map((key, idx) => {
              const color = chartTheme.series[idx % chartTheme.series.length];
              return (
                <Bar
                  key={key}
                  dataKey={key}
                  name={merged.labels[key]}
                  fill={color}
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
              );
            })}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="h-full w-full min-h-[120px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={merged.rows} margin={{ top: 6, right: 10, left: -8, bottom: 0 }}>
          <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
          <XAxis dataKey="label" stroke={chartTheme.axis} fontSize={10} minTickGap={24} />
          <YAxis
            stroke={chartTheme.axis}
            fontSize={10}
            width={48}
            tickFormatter={(v) => formatAxisValue(Number(v), unit)}
          />
          <Tooltip contentStyle={tooltipStyle} formatter={formatTooltipValue} />
          {merged.keys.length > 1 && (
            <Legend wrapperStyle={{ fontSize: '11px', color: chartTheme.mutedText }} />
          )}
          {warnVal !== undefined && (
            <ReferenceLine y={warnVal} stroke={chartTheme.series[2]} strokeDasharray="4 4" />
          )}
          {critVal !== undefined && (
            <ReferenceLine y={critVal} stroke={chartTheme.series[3]} strokeDasharray="4 4" />
          )}
          {merged.keys.map((key, idx) => {
            const color = chartTheme.series[idx % chartTheme.series.length];
            return (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={merged.labels[key]}
                stroke={color}
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            );
          })}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

export const StatPanel: React.FC<MetricPanelProps> = ({ panel, data }) => {
  const chartTheme = useChartTheme();
  const unit = panel.unit || data.unit || '';
  const primary = data.series[0];
  const stats = useMemo(
    () => (primary ? computeSeriesStats(primary) : { latest: null, min: null, max: null, avg: null }),
    [primary]
  );

  const thresholdState = evaluateThresholdState(stats.latest, panel.thresholds);
  const formatted = formatMetricValue(stats.latest, unit, panel.decimals);
  const safeId = sanitizeDomId(panel.id);

  const sparkColor =
    thresholdState === 'critical'
      ? chartTheme.series[3]
      : thresholdState === 'warning'
        ? chartTheme.series[2]
        : chartTheme.series[0];

  const sparkData = useMemo(
    () =>
      (primary?.points ?? []).map((pt) => ({
        ts: pt.ts,
        label: new Date(pt.ts).toLocaleTimeString([], { hour12: false }),
        value: pt.value,
      })),
    [primary]
  );

  return (
    <div className="flex h-full flex-col justify-between gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span
              className={`font-mono text-3xl font-bold tracking-tight tabular-nums ${getThresholdTextClass(
                thresholdState
              )}`}
            >
              {formatted.numberText}
            </span>
            {formatted.unitText && (
              <span className="font-mono text-sm font-medium text-pg-muted">
                {formatted.unitText}
              </span>
            )}
          </div>
          {primary && Object.keys(primary.labels ?? {}).length > 0 && (
            <div className="mt-0.5 truncate font-mono text-[11px] text-pg-subtle">
              {formatSeriesName(primary)}
            </div>
          )}
        </div>

        {thresholdState !== 'neutral' && (
          <span
            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium uppercase ${getThresholdBadgeClass(
              thresholdState
            )}`}
          >
            {thresholdState === 'critical'
              ? 'Crit'
              : thresholdState === 'warning'
                ? 'Warn'
                : 'OK'}
          </span>
        )}
      </div>

      {sparkData.length > 1 && (
        <div className="min-h-[48px] flex-1 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={sparkData} margin={{ top: 4, right: 2, left: 2, bottom: 0 }}>
              <defs>
                <linearGradient id={`pg-spark-${safeId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={sparkColor} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={sparkColor} stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <Tooltip
                contentStyle={{
                  backgroundColor: chartTheme.tooltipBg,
                  borderColor: chartTheme.tooltipBorder,
                  color: chartTheme.text,
                  fontSize: '11px',
                  borderRadius: '6px',
                }}
                labelFormatter={(label) => String(label)}
                formatter={(val: number | string) =>
                  formatMetricValue(Number(val), unit, panel.decimals).fullText
                }
              />
              <Area
                type="monotone"
                dataKey="value"
                name={panel.title}
                stroke={sparkColor}
                strokeWidth={2}
                fill={`url(#pg-spark-${safeId})`}
                connectNulls
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-pg-border/60 pt-1.5 font-mono text-[10px] text-pg-subtle tabular-nums">
        <span>min {formatMetricValue(stats.min, unit, panel.decimals).fullText}</span>
        <span>avg {formatMetricValue(stats.avg, unit, panel.decimals).fullText}</span>
        <span>max {formatMetricValue(stats.max, unit, panel.decimals).fullText}</span>
      </div>
    </div>
  );
};

export const GaugePanel: React.FC<MetricPanelProps> = ({ panel, data }) => {
  const chartTheme = useChartTheme();
  const unit = panel.unit || data.unit || '';
  const primary = data.series[0];
  const stats = useMemo(
    () => (primary ? computeSeriesStats(primary) : { latest: null, min: null, max: null, avg: null }),
    [primary]
  );

  const val = stats.latest ?? 0;
  const thresholdState = evaluateThresholdState(stats.latest, panel.thresholds);
  const formatted = formatMetricValue(stats.latest, unit, panel.decimals);

  const isPercent = unit.trim() === '%';
  const maxScale = useMemo(() => {
    if (isPercent) return 100;
    const crit = panel.thresholds?.crit ?? 0;
    const warn = panel.thresholds?.warn ?? 0;
    const seriesMax = stats.max ?? 0;
    const candidate = Math.max(val * 1.25, seriesMax * 1.15, crit * 1.2, warn * 1.4, 100);
    return candidate > 0 ? Math.ceil(candidate) : 100;
  }, [isPercent, panel.thresholds?.crit, panel.thresholds?.warn, stats.max, val]);

  const clampedValue = Math.max(0, Math.min(maxScale, val));
  const arcColor =
    thresholdState === 'critical'
      ? chartTheme.series[3]
      : thresholdState === 'warning'
        ? chartTheme.series[2]
        : thresholdState === 'healthy'
          ? chartTheme.series[0]
          : chartTheme.series[1];

  const gaugeData = useMemo(
    () => [{ name: panel.title, value: clampedValue, fill: arcColor }],
    [panel.title, clampedValue, arcColor]
  );

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center">
      <div className="h-full w-full min-h-[120px]">
        <ResponsiveContainer width="100%" height="100%">
          <RadialBarChart
            cx="50%"
            cy="56%"
            innerRadius="68%"
            outerRadius="96%"
            barSize={14}
            data={gaugeData}
            startAngle={210}
            endAngle={-30}
          >
            <PolarAngleAxis type="number" domain={[0, maxScale]} angleAxisId={0} tick={false} />
            <RadialBar
              background={{ fill: chartTheme.elevatedBg }}
              dataKey="value"
              cornerRadius={8}
              isAnimationActive={false}
            />
          </RadialBarChart>
        </ResponsiveContainer>
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-3">
        <div className={`font-mono text-2xl font-bold tabular-nums ${getThresholdTextClass(thresholdState)}`}>
          {formatted.numberText}
          {formatted.unitText ? (
            <span className="ml-0.5 text-xs font-medium text-pg-muted">{formatted.unitText}</span>
          ) : null}
        </div>
        <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">
          0 – {formatAxisValue(maxScale, unit)}
        </div>
      </div>
    </div>
  );
};

type TableSortField = 'label' | 'latest' | 'avg' | 'max';

export const TablePanel: React.FC<MetricPanelProps> = ({ panel, data }) => {
  const unit = panel.unit || data.unit || '';
  const [sortField, setSortField] = useState<TableSortField>('latest');
  const [sortAsc, setSortAsc] = useState(false);

  const rows = useMemo(() => {
    const computed = data.series.map((s: TimeseriesSeries, idx: number) => {
      const stats = computeSeriesStats(s);
      return {
        id: `${idx}-${formatSeriesName(s, idx)}`,
        label: formatSeriesName(s, idx),
        labels: s.labels ?? {},
        latest: stats.latest,
        avg: stats.avg,
        max: stats.max,
      };
    });

    computed.sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortField === 'label') {
        return a.label.localeCompare(b.label) * dir;
      }
      const av = a[sortField] ?? -Infinity;
      const bv = b[sortField] ?? -Infinity;
      return (av - bv) * dir;
    });
    return computed;
  }, [data.series, sortAsc, sortField]);

  const toggleSort = (field: TableSortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'label');
    }
  };

  const renderSortIcon = (field: TableSortField) => {
    if (sortField !== field) return null;
    return sortAsc ? (
      <ArrowUp className="inline h-3 w-3 text-emerald-400" />
    ) : (
      <ArrowDown className="inline h-3 w-3 text-emerald-400" />
    );
  };

  return (
    <div className="h-full overflow-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 bg-pg-surface text-[10px] uppercase tracking-wider text-pg-subtle">
          <tr className="border-b border-pg-border">
            <th className="py-1.5 pr-3 font-medium">
              <button
                type="button"
                onClick={() => toggleSort('label')}
                className="inline-flex items-center gap-1 hover:text-pg-text"
              >
                Series {renderSortIcon('label')}
              </button>
            </th>
            <th className="py-1.5 px-2 text-right font-medium">
              <button
                type="button"
                onClick={() => toggleSort('latest')}
                className="inline-flex items-center gap-1 hover:text-pg-text"
              >
                Latest {renderSortIcon('latest')}
              </button>
            </th>
            <th className="py-1.5 px-2 text-right font-medium">
              <button
                type="button"
                onClick={() => toggleSort('avg')}
                className="inline-flex items-center gap-1 hover:text-pg-text"
              >
                Avg {renderSortIcon('avg')}
              </button>
            </th>
            <th className="py-1.5 pl-2 text-right font-medium">
              <button
                type="button"
                onClick={() => toggleSort('max')}
                className="inline-flex items-center gap-1 hover:text-pg-text"
              >
                Max {renderSortIcon('max')}
              </button>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-pg-border/60">
          {rows.map((row) => {
            const state = evaluateThresholdState(row.latest, panel.thresholds);
            return (
              <tr key={row.id} className="hover:bg-pg-hover">
                <td className="py-1.5 pr-3 font-mono text-[11px] text-pg-text">
                  <div className="truncate max-w-[260px]" title={row.label}>
                    {row.label}
                  </div>
                </td>
                <td
                  className={`py-1.5 px-2 text-right font-mono text-[11px] font-semibold tabular-nums ${getThresholdTextClass(
                    state
                  )}`}
                >
                  {formatMetricValue(row.latest, unit, panel.decimals).fullText}
                </td>
                <td className="py-1.5 px-2 text-right font-mono text-[11px] text-pg-muted tabular-nums">
                  {formatMetricValue(row.avg, unit, panel.decimals).fullText}
                </td>
                <td className="py-1.5 pl-2 text-right font-mono text-[11px] text-pg-muted tabular-nums">
                  {formatMetricValue(row.max, unit, panel.decimals).fullText}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
