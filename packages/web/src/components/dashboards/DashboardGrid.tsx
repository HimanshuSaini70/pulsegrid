import React from 'react';
import { Copy, LayoutGrid, Plus } from 'lucide-react';
import { PanelCard } from './PanelCard';
import type { BrushSelectionRange } from '../charts/InteractiveTimeChart';
import type { DashboardPanel, PanelHeight, PanelWidth, VariableValues } from './types';

interface DashboardGridProps {
  panels: DashboardPanel[];
  range: string;
  variables: VariableValues;
  refreshTick: number;
  editMode: boolean;
  isBuiltin: boolean;
  onMovePanel: (index: number, direction: -1 | 1) => void;
  onUpdatePanelSize: (index: number, patch: { w?: PanelWidth; h?: PanelHeight }) => void;
  onDuplicatePanel: (index: number) => void;
  onEditPanel: (index: number) => void;
  onDeletePanel: (index: number) => void;
  onAddPanel?: () => void;
  onDuplicateDashboard?: () => void;
  selectedRange?: { fromMs: number; toMs: number } | null;
  onSelectRange?: (range: BrushSelectionRange | null) => void;
}

export const DashboardGrid: React.FC<DashboardGridProps> = ({
  panels,
  range,
  variables,
  refreshTick,
  editMode,
  isBuiltin,
  onMovePanel,
  onUpdatePanelSize,
  onDuplicatePanel,
  onEditPanel,
  onDeletePanel,
  onAddPanel,
  onDuplicateDashboard,
  selectedRange,
  onSelectRange,
}) => {
  if (panels.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-pg-border bg-pg-surface py-16 px-6 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-pg-border bg-pg-elevated text-pg-muted">
          <LayoutGrid className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-pg-text">No panels configured yet</h3>
        <p className="mt-1 max-w-md text-xs text-pg-muted">
          {editMode
            ? 'Add metrics, logs, traces, or notes panels to build your custom observability view.'
            : isBuiltin
              ? 'This built-in dashboard currently has no panels.'
              : 'Enter Edit Layout mode to start adding panels to this dashboard.'}
        </p>
        <div className="mt-4">
          {editMode && onAddPanel ? (
            <button
              type="button"
              onClick={onAddPanel}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Panel
            </button>
          ) : isBuiltin && onDuplicateDashboard ? (
            <button
              type="button"
              onClick={onDuplicateDashboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-elevated px-3.5 py-2 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate to Customize
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-12 gap-4">
      {panels.map((panel, idx) => (
        <PanelCard
          key={panel.id}
          panel={panel}
          range={range}
          variables={variables}
          refreshTick={refreshTick}
          editMode={editMode}
          canMoveLeft={idx > 0}
          canMoveRight={idx < panels.length - 1}
          onMoveLeft={() => onMovePanel(idx, -1)}
          onMoveRight={() => onMovePanel(idx, 1)}
          onChangeWidth={(w) => onUpdatePanelSize(idx, { w })}
          onChangeHeight={(h) => onUpdatePanelSize(idx, { h })}
          onDuplicate={() => onDuplicatePanel(idx)}
          onEdit={() => onEditPanel(idx)}
          onDelete={() => onDeletePanel(idx)}
          selectedRange={selectedRange}
          onSelectRange={onSelectRange}
        />
      ))}
    </div>
  );
};
