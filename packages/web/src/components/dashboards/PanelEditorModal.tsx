import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { PanelCard } from './PanelCard';
import {
  AGGREGATION_OPTIONS,
  PANEL_HEIGHT_OPTIONS,
  PANEL_WIDTH_OPTIONS,
  type AggregationFn,
  type CatalogMetric,
  type DashboardCatalog,
  type DashboardPanel,
  type PanelHeight,
  type PanelType,
  type PanelWidth,
  type VariableValues,
} from './types';
import {
  PANEL_TYPE_OPTIONS,
  createDefaultPanel,
  isMetricPanelType,
} from './utils';

interface PanelEditorModalProps {
  open: boolean;
  initialPanel: DashboardPanel | null;
  catalog: DashboardCatalog | null;
  range: string;
  variables: VariableValues;
  onClose: () => void;
  onSave: (panel: DashboardPanel) => void;
}

interface FilterRow {
  id: string;
  key: string;
  value: string;
}

function filtersToRows(filters?: Record<string, string>): FilterRow[] {
  if (!filters) return [];
  return Object.entries(filters).map(([key, value], idx) => ({
    id: `f-${idx}-${key}`,
    key,
    value,
  }));
}

function rowsToFilters(rows: FilterRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    const v = row.value.trim();
    if (k && v) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const UNIT_PRESETS = ['ms', '%', 'rps', 'Mi', 'm', 'count'];

export const PanelEditorModal: React.FC<PanelEditorModalProps> = ({
  open,
  initialPanel,
  catalog,
  range,
  variables,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<DashboardPanel>(() =>
    createDefaultPanel('timeseries', catalog)
  );
  const [filterRows, setFilterRows] = useState<FilterRow[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [previewPanel, setPreviewPanel] = useState<DashboardPanel | null>(null);
  const [previewTick, setPreviewTick] = useState(0);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const base = initialPanel
      ? structuredClone(initialPanel)
      : createDefaultPanel('timeseries', catalog);
    setDraft(base);
    setFilterRows(filtersToRows(base.query?.filters));
    setPreviewPanel(base);
    setAdvancedOpen(false);
    setValidationError(null);
  }, [open, initialPanel, catalog]);

  // Debounce live preview updates so typing doesn't fire unnecessary queries
  useEffect(() => {
    if (!open) return;
    const merged: DashboardPanel = isMetricPanelType(draft.type)
      ? {
          ...draft,
          query: {
            metric: draft.query?.metric || catalog?.metrics?.[0]?.name || '',
            aggregation: draft.query?.aggregation || 'avg',
            groupBy: draft.query?.groupBy ?? [],
            filters: rowsToFilters(filterRows),
          },
        }
      : draft;

    const timer = window.setTimeout(() => {
      setPreviewPanel(merged);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [open, draft, filterRows, catalog?.metrics]);

  const groupedMetrics = useMemo(() => {
    const metrics = catalog?.metrics ?? [];
    const groups = new Map<string, CatalogMetric[]>();
    for (const m of metrics) {
      const cat = m.category || 'Metrics';
      const list = groups.get(cat) ?? [];
      list.push(m);
      groups.set(cat, list);
    }
    return Array.from(groups.entries());
  }, [catalog?.metrics]);

  const selectedMetricMeta = useMemo(
    () => (catalog?.metrics ?? []).find((m) => m.name === draft.query?.metric),
    [catalog?.metrics, draft.query?.metric]
  );

  const availableLabels = useMemo(() => {
    const set = new Set<string>(selectedMetricMeta?.labels ?? []);
    for (const key of Object.keys(catalog?.labelValues ?? {})) {
      set.add(key);
    }
    return Array.from(set);
  }, [selectedMetricMeta?.labels, catalog?.labelValues]);

  const serviceOptions = catalog?.labelValues?.service ?? [];
  const namespaceOptions = catalog?.labelValues?.namespace ?? [];

  if (!open) return null;

  const handleTypeChange = (nextType: PanelType) => {
    setDraft((prev) => {
      const next: DashboardPanel = {
        ...prev,
        type: nextType,
      };
      if (isMetricPanelType(nextType) && !next.query?.metric) {
        const firstMetric = catalog?.metrics?.[0];
        next.query = {
          metric: firstMetric?.name || 'http.requests.rps',
          aggregation: firstMetric?.aggregations?.[0] || 'avg',
          groupBy: [],
          filters: {},
        };
        if (!next.unit && firstMetric?.unit) {
          next.unit = firstMetric.unit;
        }
      }
      if (nextType === 'logs' && !next.logsQuery) {
        next.logsQuery = { severity: 'ALL', limit: 30 };
      }
      if (nextType === 'traces' && !next.tracesQuery) {
        next.tracesQuery = { errorsOnly: false, limit: 20 };
      }
      if (nextType === 'text' && next.text === undefined) {
        next.text = '';
      }
      return next;
    });
  };

  const handleMetricChange = (metricName: string) => {
    const meta = (catalog?.metrics ?? []).find((m) => m.name === metricName);
    setDraft((prev) => ({
      ...prev,
      title:
        !initialPanel &&
        (!prev.title ||
          prev.title === 'Metric Panel' ||
          prev.title === 'New Panel' ||
          (catalog?.metrics ?? []).some((m) => (m.label || m.name) === prev.title))
          ? meta?.label || meta?.name || prev.title
          : prev.title,
      unit: meta?.unit ?? prev.unit ?? '',
      query: {
        metric: metricName,
        aggregation: prev.query?.aggregation || meta?.aggregations?.[0] || 'avg',
        groupBy: (prev.query?.groupBy ?? []).filter(
          (g) => !meta?.labels || meta.labels.includes(g)
        ),
        filters: prev.query?.filters,
      },
    }));
  };

  const toggleGroupBy = (label: string) => {
    setDraft((prev) => {
      const current = prev.query?.groupBy ?? [];
      const exists = current.includes(label);
      const nextGroupBy = exists ? current.filter((l) => l !== label) : [...current, label];
      return {
        ...prev,
        query: {
          metric: prev.query?.metric || '',
          aggregation: prev.query?.aggregation || 'avg',
          filters: prev.query?.filters,
          groupBy: nextGroupBy,
        },
      };
    });
  };

  const addFilterRow = () => {
    const defaultKey = availableLabels[0] || 'service';
    const defaultVal =
      defaultKey === 'service'
        ? '$service'
        : defaultKey === 'namespace'
          ? '$namespace'
          : (catalog?.labelValues?.[defaultKey]?.[0] ?? '');
    setFilterRows((prev) => [
      ...prev,
      { id: `f-${Date.now()}-${prev.length}`, key: defaultKey, value: defaultVal },
    ]);
  };

  const updateFilterRow = (id: string, patch: Partial<FilterRow>) => {
    setFilterRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch };
        if (patch.key && patch.key !== r.key) {
          if (patch.key === 'service') next.value = '$service';
          else if (patch.key === 'namespace') next.value = '$namespace';
          else next.value = catalog?.labelValues?.[patch.key]?.[0] ?? '';
        }
        return next;
      })
    );
  };

  const removeFilterRow = (id: string) => {
    setFilterRows((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.title.trim();
    if (!title) {
      setValidationError('Panel title is required.');
      return;
    }

    if (isMetricPanelType(draft.type) && !draft.query?.metric) {
      setValidationError('Please select a metric.');
      return;
    }

    const finalPanel: DashboardPanel = {
      ...draft,
      title,
    };

    if (isMetricPanelType(draft.type)) {
      finalPanel.query = {
        metric: draft.query?.metric || '',
        aggregation: draft.query?.aggregation || 'avg',
        groupBy: draft.query?.groupBy?.length ? draft.query.groupBy : undefined,
        filters: rowsToFilters(filterRows),
      };
      delete finalPanel.logsQuery;
      delete finalPanel.tracesQuery;
      delete finalPanel.text;
    } else if (draft.type === 'logs') {
      finalPanel.logsQuery = {
        service: draft.logsQuery?.service || undefined,
        namespace: draft.logsQuery?.namespace || undefined,
        severity: draft.logsQuery?.severity || 'ALL',
        q: draft.logsQuery?.q?.trim() || undefined,
        limit: draft.logsQuery?.limit || 30,
      };
      delete finalPanel.query;
      delete finalPanel.tracesQuery;
      delete finalPanel.text;
    } else if (draft.type === 'traces') {
      finalPanel.tracesQuery = {
        service: draft.tracesQuery?.service || undefined,
        namespace: draft.tracesQuery?.namespace || undefined,
        errorsOnly: Boolean(draft.tracesQuery?.errorsOnly),
        minDurationMs:
          typeof draft.tracesQuery?.minDurationMs === 'number' &&
          draft.tracesQuery.minDurationMs > 0
            ? draft.tracesQuery.minDurationMs
            : undefined,
        limit: draft.tracesQuery?.limit || 20,
      };
      delete finalPanel.query;
      delete finalPanel.logsQuery;
      delete finalPanel.text;
    } else {
      finalPanel.text = draft.text ?? '';
      delete finalPanel.query;
      delete finalPanel.logsQuery;
      delete finalPanel.tracesQuery;
    }

    onSave(finalPanel);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-pg-border bg-pg-surface shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold text-pg-text">
              {initialPanel ? 'Edit Panel' : 'Add Panel'}
            </h2>
            <p className="text-xs text-pg-muted">
              Configure visualization, data source, and preview live results
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg border border-pg-border bg-pg-elevated p-1.5 text-pg-muted hover:text-pg-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Two-Column Form + Live Preview */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12">
            {/* Left Column: Config Form */}
            <div className="space-y-4 lg:col-span-7">
              {validationError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {validationError}
                </div>
              )}

              {/* Title */}
              <div>
                <label className="block text-xs font-medium text-pg-muted mb-1">
                  Panel Title
                </label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder="e.g. Checkout P95 Latency"
                  className="w-full rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 text-sm text-pg-text focus:border-emerald-500/50 focus:outline-none"
                />
              </div>

              {/* Visualization Type */}
              <div>
                <label className="block text-xs font-medium text-pg-muted mb-1.5">
                  Visualization
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {PANEL_TYPE_OPTIONS.map((opt) => {
                    const active = draft.type === opt.type;
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => handleTypeChange(opt.type)}
                        className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                          active
                            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                            : 'border-pg-border bg-pg-elevated text-pg-muted hover:text-pg-text'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="truncate text-[10px] opacity-75">{opt.shortDesc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Metric Query Config */}
              {isMetricPanelType(draft.type) && (
                <div className="space-y-3 rounded-xl border border-pg-border bg-pg-bg p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Metric
                      </label>
                      <select
                        value={draft.query?.metric || ''}
                        onChange={(e) => handleMetricChange(e.target.value)}
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
                      >
                        {groupedMetrics.length === 0 && (
                          <option value={draft.query?.metric || ''}>
                            {draft.query?.metric || 'No catalog metrics loaded'}
                          </option>
                        )}
                        {groupedMetrics.map(([category, metrics]) => (
                          <optgroup key={category} label={category}>
                            {metrics.map((m) => (
                              <option key={m.name} value={m.name}>
                                {m.label ? `${m.label} (${m.name})` : m.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      {selectedMetricMeta?.description && (
                        <p className="mt-1 text-[10px] text-pg-subtle">
                          {selectedMetricMeta.description}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Aggregation
                      </label>
                      <select
                        value={draft.query?.aggregation || 'avg'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            query: {
                              ...draft.query,
                              metric: draft.query?.metric || '',
                              aggregation: e.target.value as AggregationFn,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
                      >
                        {(selectedMetricMeta?.aggregations?.length
                          ? selectedMetricMeta.aggregations
                          : AGGREGATION_OPTIONS
                        ).map((agg) => (
                          <option key={agg} value={agg}>
                            {agg}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Label Filters */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-xs font-medium text-pg-muted">Label Filters</span>
                      <button
                        type="button"
                        onClick={addFilterRow}
                        className="inline-flex items-center gap-1 rounded border border-pg-border bg-pg-elevated px-2 py-0.5 text-[11px] font-medium text-emerald-400 hover:bg-pg-hover"
                      >
                        <Plus className="h-3 w-3" />
                        Add Filter
                      </button>
                    </div>
                    {filterRows.length === 0 ? (
                      <p className="text-[11px] text-pg-subtle">
                        No filters — querying across all series.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {filterRows.map((row) => {
                          const values = catalog?.labelValues?.[row.key] ?? [];
                          return (
                            <div key={row.id} className="flex items-center gap-2">
                              <select
                                value={row.key}
                                onChange={(e) =>
                                  updateFilterRow(row.id, { key: e.target.value })
                                }
                                className="w-1/3 rounded-lg border border-pg-border bg-pg-elevated px-2 py-1 text-xs text-pg-text focus:outline-none"
                              >
                                {availableLabels.map((lbl) => (
                                  <option key={lbl} value={lbl}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                              <select
                                value={row.value}
                                onChange={(e) =>
                                  updateFilterRow(row.id, { value: e.target.value })
                                }
                                className="flex-1 rounded-lg border border-pg-border bg-pg-elevated px-2 py-1 text-xs text-pg-text focus:outline-none"
                              >
                                <option value="">Select value...</option>
                                {row.key === 'service' && (
                                  <option value="$service">$service (dashboard variable)</option>
                                )}
                                {row.key === 'namespace' && (
                                  <option value="$namespace">
                                    $namespace (dashboard variable)
                                  </option>
                                )}
                                {values.map((val) => (
                                  <option key={val} value={val}>
                                    {val}
                                  </option>
                                ))}
                                {row.value &&
                                  row.value !== '$service' &&
                                  row.value !== '$namespace' &&
                                  !values.includes(row.value) && (
                                    <option value={row.value}>{row.value}</option>
                                  )}
                              </select>
                              <button
                                type="button"
                                onClick={() => removeFilterRow(row.id)}
                                aria-label="Remove filter"
                                className="rounded border border-pg-border bg-pg-elevated p-1 text-rose-400 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Group By */}
                  {availableLabels.length > 0 && (
                    <div>
                      <span className="block text-xs font-medium text-pg-muted mb-1">
                        Group By
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {availableLabels.map((lbl) => {
                          const active = (draft.query?.groupBy ?? []).includes(lbl);
                          return (
                            <button
                              key={lbl}
                              type="button"
                              onClick={() => toggleGroupBy(lbl)}
                              className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition ${
                                active
                                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                                  : 'border-pg-border bg-pg-elevated text-pg-muted hover:text-pg-text'
                              }`}
                            >
                              {lbl}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Unit + Thresholds */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">Unit</label>
                      <input
                        type="text"
                        value={draft.unit ?? ''}
                        onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
                        placeholder="ms, %, rps..."
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs text-pg-text focus:outline-none"
                      />
                      <div className="mt-1 flex flex-wrap gap-1">
                        {UNIT_PRESETS.map((u) => (
                          <button
                            key={u}
                            type="button"
                            onClick={() => setDraft({ ...draft, unit: u })}
                            className="rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle hover:text-pg-text"
                          >
                            {u}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Warn Threshold
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={draft.thresholds?.warn ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const num = raw === '' ? undefined : Number(raw);
                          setDraft({
                            ...draft,
                            thresholds: {
                              ...draft.thresholds,
                              warn: num !== undefined && Number.isFinite(num) ? num : undefined,
                            },
                          });
                        }}
                        placeholder="Optional"
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Crit Threshold
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={draft.thresholds?.crit ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const num = raw === '' ? undefined : Number(raw);
                          setDraft({
                            ...draft,
                            thresholds: {
                              ...draft.thresholds,
                              crit: num !== undefined && Number.isFinite(num) ? num : undefined,
                            },
                          });
                        }}
                        placeholder="Optional"
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Logs Query Config */}
              {draft.type === 'logs' && (
                <div className="space-y-3 rounded-xl border border-pg-border bg-pg-bg p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Service
                      </label>
                      <select
                        value={draft.logsQuery?.service ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            logsQuery: { ...draft.logsQuery, service: e.target.value || undefined },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      >
                        <option value="">All services</option>
                        <option value="$service">$service (variable)</option>
                        {serviceOptions.map((svc) => (
                          <option key={svc} value={svc}>
                            {svc}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Namespace
                      </label>
                      <select
                        value={draft.logsQuery?.namespace ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            logsQuery: {
                              ...draft.logsQuery,
                              namespace: e.target.value || undefined,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      >
                        <option value="">All namespaces</option>
                        <option value="$namespace">$namespace (variable)</option>
                        {namespaceOptions.map((ns) => (
                          <option key={ns} value={ns}>
                            {ns}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Severity
                      </label>
                      <select
                        value={draft.logsQuery?.severity ?? 'ALL'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            logsQuery: { ...draft.logsQuery, severity: e.target.value },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      >
                        <option value="ALL">ALL</option>
                        <option value="ERROR">ERROR</option>
                        <option value="WARN">WARN</option>
                        <option value="INFO">INFO</option>
                        <option value="DEBUG">DEBUG</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Text Filter
                      </label>
                      <input
                        type="text"
                        value={draft.logsQuery?.q ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            logsQuery: { ...draft.logsQuery, q: e.target.value },
                          })
                        }
                        placeholder="e.g. timeout, OOM, 503..."
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Row Limit
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={200}
                        value={draft.logsQuery?.limit ?? 30}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            logsQuery: {
                              ...draft.logsQuery,
                              limit: Math.max(5, Math.min(200, Number(e.target.value) || 30)),
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Traces Query Config */}
              {draft.type === 'traces' && (
                <div className="space-y-3 rounded-xl border border-pg-border bg-pg-bg p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Service
                      </label>
                      <select
                        value={draft.tracesQuery?.service ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tracesQuery: {
                              ...draft.tracesQuery,
                              service: e.target.value || undefined,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      >
                        <option value="">All services</option>
                        <option value="$service">$service (variable)</option>
                        {serviceOptions.map((svc) => (
                          <option key={svc} value={svc}>
                            {svc}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Namespace
                      </label>
                      <select
                        value={draft.tracesQuery?.namespace ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tracesQuery: {
                              ...draft.tracesQuery,
                              namespace: e.target.value || undefined,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 text-xs text-pg-text focus:outline-none"
                      >
                        <option value="">All namespaces</option>
                        <option value="$namespace">$namespace (variable)</option>
                        {namespaceOptions.map((ns) => (
                          <option key={ns} value={ns}>
                            {ns}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Min Duration (ms)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={draft.tracesQuery?.minDurationMs ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDraft({
                            ...draft,
                            tracesQuery: {
                              ...draft.tracesQuery,
                              minDurationMs: v === '' ? undefined : Number(v),
                            },
                          });
                        }}
                        placeholder="0"
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Row Limit
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={100}
                        value={draft.tracesQuery?.limit ?? 20}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tracesQuery: {
                              ...draft.tracesQuery,
                              limit: Math.max(5, Math.min(100, Number(e.target.value) || 20)),
                            },
                          })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>

                    <label className="flex items-center gap-2 py-1.5 text-xs text-pg-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.tracesQuery?.errorsOnly)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tracesQuery: {
                              ...draft.tracesQuery,
                              errorsOnly: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-pg-border bg-pg-elevated"
                      />
                      Errors only
                    </label>
                  </div>
                </div>
              )}

              {/* Text Config */}
              {draft.type === 'text' && (
                <div className="rounded-xl border border-pg-border bg-pg-bg p-3.5">
                  <label className="block text-xs font-medium text-pg-muted mb-1">
                    Notes / Runbook Content (plain text)
                  </label>
                  <textarea
                    rows={5}
                    value={draft.text ?? ''}
                    onChange={(e) => setDraft({ ...draft, text: e.target.value })}
                    placeholder="Write triage steps, SLO targets, or service ownership notes..."
                    className="w-full rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
                  />
                </div>
              )}

              {/* Collapsible Advanced / Layout */}
              <div className="rounded-xl border border-pg-border bg-pg-bg">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-pg-muted hover:text-pg-text"
                >
                  <span>Advanced / Layout</span>
                  {advancedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                {advancedOpen && (
                  <div className="grid grid-cols-3 gap-3 border-t border-pg-border p-3.5">
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Width (Cols)
                      </label>
                      <select
                        value={draft.w}
                        onChange={(e) =>
                          setDraft({ ...draft, w: Number(e.target.value) as PanelWidth })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      >
                        {PANEL_WIDTH_OPTIONS.map((w) => (
                          <option key={w} value={w}>
                            {w} / 12 cols
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Height
                      </label>
                      <select
                        value={draft.h}
                        onChange={(e) =>
                          setDraft({ ...draft, h: Number(e.target.value) as PanelHeight })
                        }
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      >
                        {PANEL_HEIGHT_OPTIONS.map((h) => (
                          <option key={h} value={h}>
                            {h === 1 ? '1 (Compact)' : h === 2 ? '2 (Standard)' : '3 (Tall)'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-pg-muted mb-1">
                        Decimals
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={4}
                        value={draft.decimals ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDraft({
                            ...draft,
                            decimals: v === '' ? undefined : Math.max(0, Math.min(4, Number(v))),
                          });
                        }}
                        placeholder="Auto"
                        className="w-full rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1.5 font-mono text-xs text-pg-text focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Live Preview */}
            <div className="flex flex-col gap-2 lg:col-span-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-pg-muted">
                  Live Preview
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewTick((t) => t + 1)}
                  className="inline-flex items-center gap-1 rounded border border-pg-border bg-pg-elevated px-2 py-1 text-[11px] text-pg-muted hover:text-pg-text"
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh Preview
                </button>
              </div>
              {previewPanel && (
                <PanelCard
                  panel={previewPanel}
                  range={range}
                  variables={variables}
                  refreshTick={previewTick}
                  isPreview
                />
              )}
              <p className="text-[11px] text-pg-subtle">
                Preview resolves active dashboard variables (
                <span className="font-mono">
                  $service={variables.service || 'all'}, $namespace={variables.namespace || 'all'}
                </span>
                ) over range <span className="font-mono">{range}</span>.
              </p>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-pg-border bg-pg-bg px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border bg-pg-elevated px-3.5 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition"
            >
              {initialPanel ? 'Apply Panel Changes' : 'Add Panel to Dashboard'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
