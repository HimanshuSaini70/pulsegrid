import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Copy,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { LogEntry, TraceSummary } from '../../types';
import type { BrushSelectionRange } from '../charts/InteractiveTimeChart';
import { fetchPanelLogs, fetchPanelTraces, queryTimeseries } from './api';
import { LogsPanel, TextPanel, TracesPanel } from './DataPanels';
import {
  GaugePanel,
  StatPanel,
  TablePanel,
  TimeseriesChartPanel,
} from './MetricChartPanels';
import {
  PANEL_HEIGHT_OPTIONS,
  PANEL_WIDTH_OPTIONS,
  type DashboardPanel,
  type PanelHeight,
  type PanelWidth,
  type TimeseriesResponse,
  type VariableValues,
} from './types';
import {
  COL_SPAN_CLASS,
  PANEL_HEIGHT_CLASS,
  isMetricPanelType,
  resolveLogsQuery,
  resolvePanelQuery,
  resolveTracesQuery,
} from './utils';

interface PanelCardProps {
  panel: DashboardPanel;
  range: string;
  variables: VariableValues;
  refreshTick: number;
  editMode?: boolean;
  isPreview?: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
  onChangeWidth?: (w: PanelWidth) => void;
  onChangeHeight?: (h: PanelHeight) => void;
  onDuplicate?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  selectedRange?: { fromMs: number; toMs: number } | null;
  onSelectRange?: (range: BrushSelectionRange | null) => void;
}

export const PanelCard: React.FC<PanelCardProps> = ({
  panel,
  range,
  variables,
  refreshTick,
  editMode = false,
  isPreview = false,
  canMoveLeft = false,
  canMoveRight = false,
  onMoveLeft,
  onMoveRight,
  onChangeWidth,
  onChangeHeight,
  onDuplicate,
  onEdit,
  onDelete,
  selectedRange,
  onSelectRange,
}) => {
  const [loading, setLoading] = useState(panel.type !== 'text');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tsData, setTsData] = useState<TimeseriesResponse | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [localTick, setLocalTick] = useState(0);

  const queryFingerprint = useMemo(
    () =>
      JSON.stringify({
        type: panel.type,
        query: panel.query,
        logsQuery: panel.logsQuery,
        tracesQuery: panel.tracesQuery,
        range,
        variables,
      }),
    [panel.type, panel.query, panel.logsQuery, panel.tracesQuery, range, variables]
  );

  const loadPanelData = useCallback(
    async (isInitial: boolean) => {
      if (panel.type === 'text') {
        setLoading(false);
        setRefreshing(false);
        setError(null);
        return;
      }

      if (isInitial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);

      try {
        if (panel.type === 'logs') {
          const resolved = resolveLogsQuery(panel.logsQuery, variables);
          const res = await fetchPanelLogs(resolved);
          setLogs(res.logs);
        } else if (panel.type === 'traces') {
          const resolved = resolveTracesQuery(panel.tracesQuery, variables);
          const list = await fetchPanelTraces(resolved);
          setTraces(list);
        } else if (isMetricPanelType(panel.type)) {
          const resolved = resolvePanelQuery(panel.query, variables);
          if (!resolved?.metric) {
            setTsData({ metric: '', series: [] });
          } else {
            const res = await queryTimeseries({
              metric: resolved.metric,
              range,
              filters: resolved.filters,
              aggregation: resolved.aggregation,
              groupBy: resolved.groupBy,
            });
            setTsData(res);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load panel');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryFingerprint]
  );

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      const hasExisting =
        (isMetricPanelType(panel.type) && tsData !== null) ||
        (panel.type === 'logs' && logs.length > 0) ||
        (panel.type === 'traces' && traces.length > 0);
      await loadPanelData(!hasExisting);
    };
    run();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadPanelData, refreshTick, localTick]);

  const hasMetricPoints = useMemo(() => {
    if (!tsData || tsData.series.length === 0) return false;
    return tsData.series.some((s) =>
      s.points.some((p) => typeof p.value === 'number' && Number.isFinite(p.value))
    );
  }, [tsData]);

  const subtitle = useMemo(() => {
    if (panel.type === 'logs') {
      const sev = panel.logsQuery?.severity || 'ALL';
      return `logs · ${sev}`;
    }
    if (panel.type === 'traces') {
      return panel.tracesQuery?.errorsOnly ? 'traces · errors only' : 'traces';
    }
    if (panel.type === 'text') return 'notes';
    if (!panel.query?.metric) return '';
    const agg = panel.query.aggregation ? `${panel.query.aggregation}(` : '';
    const close = panel.query.aggregation ? ')' : '';
    return `${agg}${panel.query.metric}${close}`;
  }, [panel.type, panel.logsQuery?.severity, panel.tracesQuery?.errorsOnly, panel.query]);

  const renderBody = () => {
    if (loading) {
      return (
        <div className="flex h-full flex-col justify-center gap-2.5 animate-pulse">
          <div className="h-4 w-1/3 rounded bg-pg-elevated" />
          <div className="h-24 w-full rounded-lg bg-pg-elevated" />
          <div className="h-3 w-1/2 rounded bg-pg-elevated" />
        </div>
      );
    }

    if (error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-center">
          <AlertTriangle className="h-5 w-5 text-rose-400" />
          <p className="text-xs font-medium text-rose-300">{error}</p>
          <button
            type="button"
            onClick={() => setLocalTick((t) => t + 1)}
            className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-pg-surface px-2.5 py-1 text-[11px] font-medium text-pg-text hover:bg-pg-hover"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      );
    }

    if (panel.type === 'text') {
      return <TextPanel text={panel.text} />;
    }

    if (panel.type === 'logs') {
      if (logs.length === 0) {
        return (
          <div className="flex h-full items-center justify-center text-center text-xs text-pg-subtle">
            No samples yet — data fills every 10s
          </div>
        );
      }
      return <LogsPanel logs={logs} />;
    }

    if (panel.type === 'traces') {
      if (traces.length === 0) {
        return (
          <div className="flex h-full items-center justify-center text-center text-xs text-pg-subtle">
            No samples yet — data fills every 10s
          </div>
        );
      }
      return <TracesPanel traces={traces} />;
    }

    if (!tsData || !hasMetricPoints) {
      return (
        <div className="flex h-full items-center justify-center text-center text-xs text-pg-subtle">
          No samples yet — data fills every 10s
        </div>
      );
    }

    switch (panel.type) {
      case 'stat':
        return <StatPanel panel={panel} data={tsData} />;
      case 'gauge':
        return <GaugePanel panel={panel} data={tsData} />;
      case 'table':
        return <TablePanel panel={panel} data={tsData} />;
      case 'timeseries':
      case 'area':
      case 'bar':
      default:
        return (
          <TimeseriesChartPanel
            panel={panel}
            data={tsData}
            selectedRange={selectedRange}
            onSelectRange={isPreview ? undefined : onSelectRange}
          />
        );
    }
  };

  const containerClasses = isPreview
    ? 'flex h-64 flex-col rounded-xl border border-pg-border bg-pg-surface p-3.5'
    : `${COL_SPAN_CLASS[panel.w]} ${PANEL_HEIGHT_CLASS[panel.h]} flex flex-col rounded-xl border ${
        editMode ? 'border-emerald-500/35' : 'border-pg-border'
      } bg-pg-surface p-3.5 transition-colors`;

  return (
    <div className={containerClasses}>
      {/* Panel Header */}
      <div className="mb-2 flex items-start justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-pg-text" title={panel.title}>
              {panel.title || 'Untitled Panel'}
            </h3>
            {refreshing && (
              <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-pg-subtle" />
            )}
          </div>
          {subtitle && (
            <p className="truncate font-mono text-[10px] text-pg-subtle" title={subtitle}>
              {subtitle}
            </p>
          )}
        </div>

        {editMode && !isPreview ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={onMoveLeft}
              disabled={!canMoveLeft}
              title="Move Left"
              aria-label="Move Left"
              className="rounded border border-pg-border bg-pg-elevated p-1 text-pg-muted hover:text-pg-text disabled:opacity-35"
            >
              <ArrowLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onMoveRight}
              disabled={!canMoveRight}
              title="Move Right"
              aria-label="Move Right"
              className="rounded border border-pg-border bg-pg-elevated p-1 text-pg-muted hover:text-pg-text disabled:opacity-35"
            >
              <ArrowRight className="h-3 w-3" />
            </button>

            <select
              value={panel.w}
              onChange={(e) => onChangeWidth?.(Number(e.target.value) as PanelWidth)}
              aria-label="Panel width"
              title="Panel width (columns)"
              className="rounded border border-pg-border bg-pg-elevated px-1 py-0.5 font-mono text-[10px] text-pg-text focus:outline-none"
            >
              {PANEL_WIDTH_OPTIONS.map((w) => (
                <option key={w} value={w}>
                  W:{w}
                </option>
              ))}
            </select>

            <select
              value={panel.h}
              onChange={(e) => onChangeHeight?.(Number(e.target.value) as PanelHeight)}
              aria-label="Panel height"
              title="Panel height"
              className="rounded border border-pg-border bg-pg-elevated px-1 py-0.5 font-mono text-[10px] text-pg-text focus:outline-none"
            >
              {PANEL_HEIGHT_OPTIONS.map((h) => (
                <option key={h} value={h}>
                  H:{h}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onDuplicate}
              title="Duplicate Panel"
              aria-label="Duplicate Panel"
              className="rounded border border-pg-border bg-pg-elevated p-1 text-pg-muted hover:text-pg-text"
            >
              <Copy className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onEdit}
              title="Edit Panel"
              aria-label="Edit Panel"
              className="rounded border border-pg-border bg-pg-elevated p-1 text-emerald-400 hover:bg-emerald-500/10"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title="Delete Panel"
              aria-label="Delete Panel"
              className="rounded border border-pg-border bg-pg-elevated p-1 text-rose-400 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ) : (
          panel.unit && (
            <span className="shrink-0 rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-muted">
              {panel.unit}
            </span>
          )
        )}
      </div>

      {/* Panel Body */}
      <div className="min-h-0 flex-1">{renderBody()}</div>
    </div>
  );
};
