import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Copy,
  FileUp,
  LayoutDashboard,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  createDashboard,
  deleteDashboard,
  duplicateDashboard,
  getCatalog,
  getDashboard,
  importDashboard,
  listDashboards,
  updateDashboard,
} from '../components/dashboards/api';
import { DashboardGrid } from '../components/dashboards/DashboardGrid';
import {
  ConfirmDeleteModal,
  ImportDashboardModal,
  NewDashboardModal,
} from '../components/dashboards/DashboardModals';
import { DashboardToolbar } from '../components/dashboards/DashboardToolbar';
import { PanelEditorModal } from '../components/dashboards/PanelEditorModal';
import type { BrushSelectionRange } from '../components/charts/InteractiveTimeChart';
import { SpikeInspectorDrawer } from '../components/charts/SpikeInspectorDrawer';
import type {
  CreateDashboardPayload,
  Dashboard,
  DashboardCatalog,
  DashboardPanel,
  PanelHeight,
  PanelWidth,
  VariableValues,
} from '../components/dashboards/types';
import { generatePanelId } from '../components/dashboards/utils';
import { fmtTime } from '../utils/format';

type DashboardListItem = Dashboard & { panelCount?: number };

function getDashboardPanelCount(d: DashboardListItem): number {
  return typeof d.panelCount === 'number' ? d.panelCount : d.panels.length;
}

export const DashboardsPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Shared catalog
  const [catalog, setCatalog] = useState<DashboardCatalog | null>(null);

  // List view state
  const [dashboards, setDashboards] = useState<DashboardListItem[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  // Detail view state
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [draftDashboard, setDraftDashboard] = useState<Dashboard | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [duplicatingDetail, setDuplicatingDetail] = useState(false);

  // Query controls
  const [range, setRange] = useState<string>('1h');
  const [refreshSec, setRefreshSec] = useState<number>(30);
  const [variables, setVariables] = useState<VariableValues>({
    service: '',
    namespace: '',
  });
  const [refreshTick, setRefreshTick] = useState(0);

  // Panel editor & delete confirmation
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPanelIndex, setEditingPanelIndex] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selectedRange, setSelectedRange] = useState<BrushSelectionRange | null>(null);

  // Load catalog once
  useEffect(() => {
    let active = true;
    getCatalog()
      .then((cat) => {
        if (active) setCatalog(cat);
      })
      .catch(() => {
        // Non-fatal: panels still load, editor degrades gracefully
      });
    return () => {
      active = false;
    };
  }, []);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const list = await listDashboards();
      setDashboards(list);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to load dashboards');
    } finally {
      setListLoading(false);
    }
  }, []);

  const loadDetail = useCallback(
    async (dashId: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const d = await getDashboard(dashId);
        setDashboard(d);
        setRange(d.defaultRange || '1h');
        setRefreshSec(typeof d.refreshSec === 'number' ? d.refreshSec : 30);
        setVariables({ service: '', namespace: '' });

        const wantsEdit = searchParams.get('edit') === '1';
        if (wantsEdit && !d.isBuiltin) {
          setDraftDashboard(structuredClone(d));
          setEditMode(true);
          const nextParams = new URLSearchParams(searchParams);
          nextParams.delete('edit');
          setSearchParams(nextParams, { replace: true });
        } else {
          setDraftDashboard(null);
          setEditMode(false);
        }
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Failed to load dashboard');
        setDashboard(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [searchParams, setSearchParams]
  );

  useEffect(() => {
    if (!id) {
      setDashboard(null);
      setDraftDashboard(null);
      setEditMode(false);
      loadList();
    } else {
      loadDetail(id);
    }
  }, [id, loadList, loadDetail]);

  // Auto-refresh interval when viewing a dashboard
  useEffect(() => {
    if (!id || refreshSec <= 0) return;
    const timer = window.setInterval(() => {
      setRefreshTick((t) => t + 1);
    }, refreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [id, refreshSec]);

  const prebuiltDashboards = useMemo(
    () => dashboards.filter((d) => d.isBuiltin),
    [dashboards]
  );
  const customDashboards = useMemo(
    () => dashboards.filter((d) => !d.isBuiltin),
    [dashboards]
  );

  const activeDashboard = editMode && draftDashboard ? draftDashboard : dashboard;

  const hasUnsavedChanges = useMemo(() => {
    if (!editMode || !dashboard || !draftDashboard) return false;
    return JSON.stringify(dashboard) !== JSON.stringify(draftDashboard);
  }, [editMode, dashboard, draftDashboard]);

  // List actions
  const handleCreateDashboard = async (payload: CreateDashboardPayload) => {
    setModalBusy(true);
    setModalError(null);
    try {
      const created = await createDashboard(payload);
      setNewModalOpen(false);
      navigate(`/console/dashboards/${encodeURIComponent(created.id)}?edit=1`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create dashboard');
    } finally {
      setModalBusy(false);
    }
  };

  const handleImportDashboard = async (parsedJson: unknown) => {
    setModalBusy(true);
    setModalError(null);
    try {
      const imported = await importDashboard(parsedJson);
      setImportModalOpen(false);
      navigate(`/console/dashboards/${encodeURIComponent(imported.id)}`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to import dashboard');
    } finally {
      setModalBusy(false);
    }
  };

  const handleDuplicateFromList = async (source: Dashboard) => {
    setDuplicatingId(source.id);
    setListError(null);
    try {
      await duplicateDashboard(source.id);
      await loadList();
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to duplicate dashboard');
    } finally {
      setDuplicatingId(null);
    }
  };

  // Detail actions
  const handleDuplicateToCustomize = async () => {
    if (!dashboard) return;
    setDuplicatingDetail(true);
    setDetailError(null);
    try {
      const copy = await duplicateDashboard(dashboard.id);
      navigate(`/console/dashboards/${encodeURIComponent(copy.id)}?edit=1`);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Failed to duplicate dashboard');
    } finally {
      setDuplicatingDetail(false);
    }
  };

  const handleEnterEditMode = () => {
    if (!dashboard || dashboard.isBuiltin) return;
    setDraftDashboard(structuredClone(dashboard));
    setEditMode(true);
  };

  const handleCancelEdit = () => {
    setDraftDashboard(null);
    setEditMode(false);
  };

  const handleSaveEdit = async () => {
    if (!draftDashboard) return;
    setSaving(true);
    setDetailError(null);
    try {
      const updated = await updateDashboard(draftDashboard.id, {
        title: draftDashboard.title,
        description: draftDashboard.description,
        tags: draftDashboard.tags,
        variables: draftDashboard.variables,
        defaultRange: range,
        refreshSec,
        panels: draftDashboard.panels,
      });
      setDashboard(updated);
      setDraftDashboard(null);
      setEditMode(false);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Failed to save dashboard');
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = () => {
    const target = activeDashboard;
    if (!target) return;
    const blob = new Blob([JSON.stringify(target, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${target.id}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDashboard(deleteTarget.id);
      const deletedId = deleteTarget.id;
      setDeleteTarget(null);
      if (id && id === deletedId) {
        navigate('/console/dashboards');
      } else {
        await loadList();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete dashboard';
      if (id) setDetailError(msg);
      else setListError(msg);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  // Grid edit handlers
  const updateDraftPanels = (updater: (panels: DashboardPanel[]) => DashboardPanel[]) => {
    setDraftDashboard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        panels: updater(prev.panels),
      };
    });
  };

  const handleMovePanel = (index: number, direction: -1 | 1) => {
    updateDraftPanels((panels) => {
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= panels.length) return panels;
      const copy = [...panels];
      const [item] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleUpdatePanelSize = (
    index: number,
    patch: { w?: PanelWidth; h?: PanelHeight }
  ) => {
    updateDraftPanels((panels) =>
      panels.map((p, idx) => (idx === index ? { ...p, ...patch } : p))
    );
  };

  const handleDuplicatePanel = (index: number) => {
    updateDraftPanels((panels) => {
      const source = panels[index];
      if (!source) return panels;
      const clone: DashboardPanel = {
        ...structuredClone(source),
        id: generatePanelId(),
        title: `${source.title} (Copy)`,
      };
      const copy = [...panels];
      copy.splice(index + 1, 0, clone);
      return copy;
    });
  };

  const handleDeletePanel = (index: number) => {
    updateDraftPanels((panels) => panels.filter((_, idx) => idx !== index));
  };

  const handleOpenAddPanel = () => {
    setEditingPanelIndex(null);
    setEditorOpen(true);
  };

  const handleOpenEditPanel = (index: number) => {
    setEditingPanelIndex(index);
    setEditorOpen(true);
  };

  const handleSavePanelFromModal = (panel: DashboardPanel) => {
    updateDraftPanels((panels) => {
      if (editingPanelIndex === null) {
        return [...panels, panel];
      }
      return panels.map((p, idx) => (idx === editingPanelIndex ? panel : p));
    });
    setEditorOpen(false);
    setEditingPanelIndex(null);
  };

  // Detail View
  if (id) {
    if (detailLoading && !activeDashboard) {
      return (
        <div className="space-y-4">
          <div className="h-24 animate-pulse rounded-xl border border-pg-border bg-pg-surface" />
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-12 lg:col-span-6 h-72 animate-pulse rounded-xl border border-pg-border bg-pg-surface" />
            <div className="col-span-12 lg:col-span-6 h-72 animate-pulse rounded-xl border border-pg-border bg-pg-surface" />
          </div>
        </div>
      );
    }

    if (detailError && !activeDashboard) {
      return (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-3">
          <AlertTriangle className="mx-auto h-6 w-6 text-rose-400" />
          <div className="text-sm font-semibold text-pg-text">{detailError}</div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/console/dashboards')}
              className="rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover"
            >
              Back to Dashboards
            </button>
            <button
              type="button"
              onClick={() => loadDetail(id)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </div>
      );
    }

    if (!activeDashboard) return null;

    const editingInitialPanel =
      editingPanelIndex !== null ? activeDashboard.panels[editingPanelIndex] ?? null : null;

    return (
      <div className="space-y-4">
        {detailError && (
          <div className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            <span>{detailError}</span>
            <button
              type="button"
              onClick={() => setDetailError(null)}
              className="text-[11px] underline hover:text-pg-text"
            >
              Dismiss
            </button>
          </div>
        )}

        <DashboardToolbar
          dashboard={activeDashboard}
          catalog={catalog}
          range={range}
          onRangeChange={setRange}
          refreshSec={refreshSec}
          onRefreshSecChange={setRefreshSec}
          variables={variables}
          onVariablesChange={setVariables}
          onRefreshNow={() => setRefreshTick((t) => t + 1)}
          editMode={editMode}
          hasUnsavedChanges={hasUnsavedChanges}
          saving={saving}
          duplicating={duplicatingDetail}
          onEnterEditMode={handleEnterEditMode}
          onSaveEdit={handleSaveEdit}
          onCancelEdit={handleCancelEdit}
          onAddPanel={handleOpenAddPanel}
          onDuplicateToCustomize={handleDuplicateToCustomize}
          onExportJson={handleExportJson}
          onRequestDelete={() =>
            setDeleteTarget({ id: activeDashboard.id, title: activeDashboard.title })
          }
        />

        <DashboardGrid
          panels={activeDashboard.panels}
          range={range}
          variables={variables}
          refreshTick={refreshTick}
          editMode={editMode}
          isBuiltin={activeDashboard.isBuiltin}
          onMovePanel={handleMovePanel}
          onUpdatePanelSize={handleUpdatePanelSize}
          onDuplicatePanel={handleDuplicatePanel}
          onEditPanel={handleOpenEditPanel}
          onDeletePanel={handleDeletePanel}
          onAddPanel={handleOpenAddPanel}
          onDuplicateDashboard={handleDuplicateToCustomize}
          selectedRange={selectedRange}
          onSelectRange={setSelectedRange}
        />

        <SpikeInspectorDrawer
          range={selectedRange}
          service={variables.service || undefined}
          onClose={() => setSelectedRange(null)}
        />

        <PanelEditorModal
          open={editorOpen}
          initialPanel={editingInitialPanel}
          catalog={catalog}
          range={range}
          variables={variables}
          onClose={() => {
            setEditorOpen(false);
            setEditingPanelIndex(null);
          }}
          onSave={handleSavePanelFromModal}
        />

        <ConfirmDeleteModal
          open={Boolean(deleteTarget)}
          title={deleteTarget?.title ?? ''}
          busy={deleting}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
        />
      </div>
    );
  }

  // List View (/console/dashboards)
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-pg-text">Dashboards</h1>
          <p className="text-xs text-pg-muted">
            Prebuilt observability views and custom multi-panel metric, log, and trace boards
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadList}
            disabled={listLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-muted hover:text-pg-text transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${listLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setImportModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text hover:bg-pg-hover transition"
          >
            <FileUp className="h-3.5 w-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setNewModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition"
          >
            <Plus className="h-3.5 w-3.5" />
            New Dashboard
          </button>
        </div>
      </div>

      {listError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {listError}
        </div>
      )}

      {listLoading && dashboards.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-36 animate-pulse rounded-xl border border-pg-border bg-pg-surface"
            />
          ))}
        </div>
      ) : (
        <>
          {/* Prebuilt Dashboards */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-pg-text">Prebuilt Dashboards</h2>
                <span className="rounded-full border border-pg-border bg-pg-elevated px-2 py-0.5 font-mono text-[10px] text-pg-muted">
                  {prebuiltDashboards.length}
                </span>
              </div>
              <span className="text-[11px] text-pg-subtle">
                Built-in templates — duplicate any board to customize
              </span>
            </div>

            {prebuiltDashboards.length === 0 ? (
              <div className="rounded-xl border border-pg-border bg-pg-surface p-6 text-center text-xs text-pg-subtle">
                No prebuilt dashboards returned by the server.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {prebuiltDashboards.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-4 transition hover:border-cyan-500/40"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                            <LayoutDashboard className="h-3.5 w-3.5" />
                          </div>
                          <h3 className="truncate text-sm font-semibold text-pg-text">
                            {d.title}
                          </h3>
                        </div>
                        <span className="shrink-0 inline-flex items-center gap-1 rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 text-[10px] text-pg-muted">
                          <Lock className="h-2.5 w-2.5" />
                          Built-in
                        </span>
                      </div>

                      {d.description && (
                        <p className="line-clamp-2 text-xs text-pg-muted">{d.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const panelCount = getDashboardPanelCount(d);
                          return (
                            <span className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-text">
                              {panelCount} {panelCount === 1 ? 'panel' : 'panels'}
                            </span>
                          );
                        })()}
                        {d.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-end gap-2 border-t border-pg-border/60 pt-3">
                      <button
                        type="button"
                        onClick={() => handleDuplicateFromList(d)}
                        disabled={duplicatingId === d.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs font-medium text-pg-muted hover:text-pg-text disabled:opacity-50 transition"
                      >
                        <Copy className="h-3 w-3" />
                        {duplicatingId === d.id ? 'Copying...' : 'Duplicate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/console/dashboards/${encodeURIComponent(d.id)}`)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition"
                      >
                        Open
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* My Dashboards */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-pg-text">My Dashboards</h2>
              <span className="rounded-full border border-pg-border bg-pg-elevated px-2 py-0.5 font-mono text-[10px] text-pg-muted">
                {customDashboards.length}
              </span>
            </div>

            {customDashboards.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-pg-border bg-pg-surface py-12 px-6 text-center">
                <LayoutDashboard className="h-6 w-6 text-pg-subtle" />
                <h3 className="mt-2.5 text-sm font-semibold text-pg-text">
                  No custom dashboards yet
                </h3>
                <p className="mt-1 max-w-md text-xs text-pg-muted">
                  Create a blank dashboard, import a JSON definition, or duplicate any prebuilt
                  dashboard above.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setNewModalOpen(true);
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Dashboard
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {customDashboards.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-4 transition hover:border-emerald-500/40"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                            <LayoutDashboard className="h-3.5 w-3.5" />
                          </div>
                          <h3 className="truncate text-sm font-semibold text-pg-text">
                            {d.title}
                          </h3>
                        </div>
                        {d.updatedAt && (
                          <span className="shrink-0 font-mono text-[10px] text-pg-subtle">
                            {fmtTime(d.updatedAt)}
                          </span>
                        )}
                      </div>

                      {d.description && (
                        <p className="line-clamp-2 text-xs text-pg-muted">{d.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const panelCount = getDashboardPanelCount(d);
                          return (
                            <span className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-text">
                              {panelCount} {panelCount === 1 ? 'panel' : 'panels'}
                            </span>
                          );
                        })()}
                        {d.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-pg-border bg-pg-bg px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-pg-border/60 pt-3">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ id: d.id, title: d.title })}
                        title="Delete Dashboard"
                        aria-label={`Delete ${d.title}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDuplicateFromList(d)}
                          disabled={duplicatingId === d.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-elevated px-2.5 py-1 text-xs font-medium text-pg-muted hover:text-pg-text disabled:opacity-50 transition"
                        >
                          <Copy className="h-3 w-3" />
                          {duplicatingId === d.id ? 'Copying...' : 'Duplicate'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/console/dashboards/${encodeURIComponent(d.id)}`)
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition"
                        >
                          Open
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <NewDashboardModal
        open={newModalOpen}
        busy={modalBusy}
        error={modalError}
        onClose={() => setNewModalOpen(false)}
        onCreate={handleCreateDashboard}
      />

      <ImportDashboardModal
        open={importModalOpen}
        busy={modalBusy}
        error={modalError}
        onClose={() => setImportModalOpen(false)}
        onImport={handleImportDashboard}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title={deleteTarget?.title ?? ''}
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};

export default DashboardsPage;
