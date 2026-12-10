import React from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  RANGE_OPTIONS,
  REFRESH_OPTIONS,
  type Dashboard,
  type DashboardCatalog,
  type VariableValues,
} from './types';

interface DashboardToolbarProps {
  dashboard: Dashboard;
  catalog: DashboardCatalog | null;
  range: string;
  onRangeChange: (nextRange: string) => void;
  refreshSec: number;
  onRefreshSecChange: (sec: number) => void;
  variables: VariableValues;
  onVariablesChange: (next: VariableValues) => void;
  onRefreshNow: () => void;
  editMode: boolean;
  hasUnsavedChanges: boolean;
  saving: boolean;
  duplicating: boolean;
  onEnterEditMode: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onAddPanel: () => void;
  onDuplicateToCustomize: () => void;
  onExportJson: () => void;
  onRequestDelete: () => void;
}

export const DashboardToolbar: React.FC<DashboardToolbarProps> = ({
  dashboard,
  catalog,
  range,
  onRangeChange,
  refreshSec,
  onRefreshSecChange,
  variables,
  onVariablesChange,
  onRefreshNow,
  editMode,
  hasUnsavedChanges,
  saving,
  duplicating,
  onEnterEditMode,
  onSaveEdit,
  onCancelEdit,
  onAddPanel,
  onDuplicateToCustomize,
  onExportJson,
  onRequestDelete,
}) => {
  const serviceOptions = catalog?.labelValues?.service ?? [];
  const namespaceOptions = catalog?.labelValues?.namespace ?? [];

  return (
    <div className="space-y-3 rounded-xl border border-pg-border bg-pg-surface p-4">
      {/* Top Row: Breadcrumb + Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-pg-muted">
            <Link
              to="/console/dashboards"
              className="hover:text-pg-text transition-colors font-medium"
            >
              Dashboards
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-pg-subtle" />
            <span className="truncate text-pg-text font-medium">{dashboard.title}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-pg-text">{dashboard.title}</h1>
            {dashboard.isBuiltin && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                <Lock className="h-2.5 w-2.5" />
                Read-only Built-in
              </span>
            )}
            {editMode && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                Editing Layout{hasUnsavedChanges ? ' · Unsaved' : ''}
              </span>
            )}
            {dashboard.tags.map((tag) => (
              <span
                key={tag}
                className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-muted"
              >
                {tag}
              </span>
            ))}
          </div>

          {dashboard.description && (
            <p className="text-xs text-pg-muted">{dashboard.description}</p>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {dashboard.isBuiltin ? (
            <>
              <button
                type="button"
                onClick={onExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={onDuplicateToCustomize}
                disabled={duplicating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 transition"
              >
                <Copy className="h-3.5 w-3.5" />
                {duplicating ? 'Duplicating...' : 'Duplicate to Customize'}
              </button>
            </>
          ) : editMode ? (
            <>
              <button
                type="button"
                onClick={onAddPanel}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Panel
              </button>
              <button
                type="button"
                onClick={onSaveEdit}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 transition"
              >
                <Check className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button
                type="button"
                onClick={onCancelEdit}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text transition"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onEnterEditMode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Layout
              </button>
              <button
                type="button"
                onClick={onExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={onRequestDelete}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {/* Bottom Row: Variables, Range, Auto-Refresh, Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-pg-border pt-3">
        <div className="flex flex-wrap items-center gap-3">
          {dashboard.variables?.service && (
            <label className="flex items-center gap-1.5 text-xs">
              <span className="font-mono text-[11px] text-pg-muted">$service</span>
              <select
                value={variables.service}
                onChange={(e) =>
                  onVariablesChange({ ...variables, service: e.target.value })
                }
                className="rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
              >
                <option value="">All services</option>
                {serviceOptions.map((svc) => (
                  <option key={svc} value={svc}>
                    {svc}
                  </option>
                ))}
              </select>
            </label>
          )}

          {dashboard.variables?.namespace && (
            <label className="flex items-center gap-1.5 text-xs">
              <span className="font-mono text-[11px] text-pg-muted">$namespace</span>
              <select
                value={variables.namespace}
                onChange={(e) =>
                  onVariablesChange({ ...variables, namespace: e.target.value })
                }
                className="rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs text-pg-text focus:border-emerald-500/50 focus:outline-none"
              >
                <option value="">All namespaces</option>
                {namespaceOptions.map((ns) => (
                  <option key={ns} value={ns}>
                    {ns}
                  </option>
                ))}
              </select>
            </label>
          )}

          {!dashboard.variables?.service && !dashboard.variables?.namespace && (
            <span className="text-[11px] text-pg-subtle">
              {dashboard.panels.length} {dashboard.panels.length === 1 ? 'panel' : 'panels'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Range Pill Group */}
          <div className="inline-flex items-center rounded-lg border border-pg-border bg-pg-elevated p-0.5">
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onRangeChange(opt)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] transition ${
                    active
                      ? 'bg-pg-surface text-emerald-400 font-semibold shadow-sm'
                      : 'text-pg-muted hover:text-pg-text'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          {/* Auto-refresh */}
          <label className="flex items-center gap-1.5 text-xs">
            <span className="text-[11px] text-pg-subtle">Auto</span>
            <select
              value={refreshSec}
              onChange={(e) => onRefreshSecChange(Number(e.target.value))}
              aria-label="Auto-refresh interval"
              className="rounded-lg border border-pg-border bg-pg-elevated px-2 py-1 font-mono text-[11px] text-pg-text focus:border-emerald-500/50 focus:outline-none"
            >
              {REFRESH_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {/* Manual Refresh */}
          <button
            type="button"
            onClick={onRefreshNow}
            title="Refresh all panels"
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>
    </div>
  );
};
