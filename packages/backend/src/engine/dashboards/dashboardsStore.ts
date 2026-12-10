import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_DASHBOARDS } from './builtins.js';
import { isKnownMetric, VALID_AGGS, VALID_RANGES } from './tsdb.js';
import type {
  AggregationType,
  Dashboard,
  DashboardPanel,
  DashboardSummary,
  DashboardVariables,
  PanelHeight,
  PanelLogsQuery,
  PanelQuery,
  PanelThresholds,
  PanelTracesQuery,
  PanelType,
  PanelWidth,
  TimeRangeKey,
} from './types.js';

export const MAX_CUSTOM_DASHBOARDS = 50;
export const MAX_PANELS_PER_DASHBOARD = 40;
export const MAX_PANEL_TEXT_LEN = 4000;

export const VALID_PANEL_TYPES = new Set<PanelType>([
  'timeseries',
  'area',
  'bar',
  'stat',
  'gauge',
  'table',
  'logs',
  'traces',
  'text',
]);

export const VALID_PANEL_WIDTHS = new Set<PanelWidth>([3, 4, 6, 8, 12]);
export const VALID_PANEL_HEIGHTS = new Set<PanelHeight>([1, 2, 3]);

export class DashboardValidationError extends Error {
  public readonly statusCode = 400;
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'DashboardValidationError';
    this.field = field;
  }
}

export class DashboardNotFoundError extends Error {
  public readonly statusCode = 404;

  constructor(message: string) {
    super(message);
    this.name = 'DashboardNotFoundError';
  }
}

interface PersistedDashboardsFile {
  version: 1;
  savedAt: string;
  dashboards: Dashboard[];
}

const BUILTIN_MAP = new Map<string, Dashboard>(BUILTIN_DASHBOARDS.map((d) => [d.id, d]));

function getDashboardsFilePath(): string {
  const baseDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve('./data');
  return path.join(baseDir, 'dashboards.json');
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function validatePanelQuery(raw: unknown, panelIdx: number): PanelQuery {
  if (!isPlainObject(raw)) {
    throw new DashboardValidationError(
      `panels[${panelIdx}].query must be an object`,
      `panels[${panelIdx}].query`
    );
  }
  if (typeof raw.metric !== 'string' || !isKnownMetric(raw.metric)) {
    throw new DashboardValidationError(
      `panels[${panelIdx}].query.metric '${String(raw.metric)}' is not a valid metric`,
      `panels[${panelIdx}].query.metric`
    );
  }

  let filters: Record<string, string> | undefined;
  if (raw.filters !== undefined) {
    if (!isPlainObject(raw.filters)) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].query.filters must be an object of string values`,
        `panels[${panelIdx}].query.filters`
      );
    }
    filters = {};
    for (const [k, v] of Object.entries(raw.filters)) {
      if (typeof v !== 'string') {
        throw new DashboardValidationError(
          `panels[${panelIdx}].query.filters['${k}'] must be a string`,
          `panels[${panelIdx}].query.filters`
        );
      }
      if (k.trim() !== '') {
        filters[k.trim()] = v;
      }
    }
  }

  let groupBy: string[] | undefined;
  if (raw.groupBy !== undefined) {
    if (!Array.isArray(raw.groupBy) || raw.groupBy.some((g) => typeof g !== 'string')) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].query.groupBy must be an array of strings`,
        `panels[${panelIdx}].query.groupBy`
      );
    }
    groupBy = raw.groupBy.map((g) => g.trim()).filter((g) => g.length > 0);
  }

  let agg: AggregationType | undefined;
  if (raw.agg !== undefined) {
    if (typeof raw.agg !== 'string' || !VALID_AGGS.has(raw.agg as AggregationType)) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].query.agg must be one of: avg, sum, max, min`,
        `panels[${panelIdx}].query.agg`
      );
    }
    agg = raw.agg as AggregationType;
  }

  return {
    metric: raw.metric,
    ...(filters !== undefined ? { filters } : {}),
    ...(groupBy !== undefined ? { groupBy } : {}),
    ...(agg !== undefined ? { agg } : {}),
  };
}

function validateLogsQuery(raw: unknown, panelIdx: number): PanelLogsQuery {
  if (!isPlainObject(raw)) {
    throw new DashboardValidationError(
      `panels[${panelIdx}].logsQuery must be an object`,
      `panels[${panelIdx}].logsQuery`
    );
  }
  const out: PanelLogsQuery = {};
  if (raw.service !== undefined) {
    if (typeof raw.service !== 'string') {
      throw new DashboardValidationError(
        `panels[${panelIdx}].logsQuery.service must be a string`,
        `panels[${panelIdx}].logsQuery.service`
      );
    }
    out.service = raw.service;
  }
  if (raw.severity !== undefined) {
    if (typeof raw.severity !== 'string') {
      throw new DashboardValidationError(
        `panels[${panelIdx}].logsQuery.severity must be a string`,
        `panels[${panelIdx}].logsQuery.severity`
      );
    }
    out.severity = raw.severity;
  }
  if (raw.q !== undefined) {
    if (typeof raw.q !== 'string') {
      throw new DashboardValidationError(
        `panels[${panelIdx}].logsQuery.q must be a string`,
        `panels[${panelIdx}].logsQuery.q`
      );
    }
    out.q = raw.q;
  }
  if (raw.limit !== undefined) {
    if (typeof raw.limit !== 'number' || !Number.isInteger(raw.limit) || raw.limit < 1 || raw.limit > 500) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].logsQuery.limit must be an integer between 1 and 500`,
        `panels[${panelIdx}].logsQuery.limit`
      );
    }
    out.limit = raw.limit;
  }
  return out;
}

function validateTracesQuery(raw: unknown, panelIdx: number): PanelTracesQuery {
  if (!isPlainObject(raw)) {
    throw new DashboardValidationError(
      `panels[${panelIdx}].tracesQuery must be an object`,
      `panels[${panelIdx}].tracesQuery`
    );
  }
  const out: PanelTracesQuery = {};
  if (raw.service !== undefined) {
    if (typeof raw.service !== 'string') {
      throw new DashboardValidationError(
        `panels[${panelIdx}].tracesQuery.service must be a string`,
        `panels[${panelIdx}].tracesQuery.service`
      );
    }
    out.service = raw.service;
  }
  if (raw.minDurationMs !== undefined) {
    if (
      typeof raw.minDurationMs !== 'number' ||
      !Number.isFinite(raw.minDurationMs) ||
      raw.minDurationMs < 0
    ) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].tracesQuery.minDurationMs must be a non-negative finite number`,
        `panels[${panelIdx}].tracesQuery.minDurationMs`
      );
    }
    out.minDurationMs = raw.minDurationMs;
  }
  if (raw.errorsOnly !== undefined) {
    if (typeof raw.errorsOnly !== 'boolean') {
      throw new DashboardValidationError(
        `panels[${panelIdx}].tracesQuery.errorsOnly must be a boolean`,
        `panels[${panelIdx}].tracesQuery.errorsOnly`
      );
    }
    out.errorsOnly = raw.errorsOnly;
  }
  if (raw.limit !== undefined) {
    if (typeof raw.limit !== 'number' || !Number.isInteger(raw.limit) || raw.limit < 1 || raw.limit > 200) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].tracesQuery.limit must be an integer between 1 and 200`,
        `panels[${panelIdx}].tracesQuery.limit`
      );
    }
    out.limit = raw.limit;
  }
  return out;
}

function validateThresholds(raw: unknown, panelIdx: number): PanelThresholds {
  if (!isPlainObject(raw)) {
    throw new DashboardValidationError(
      `panels[${panelIdx}].thresholds must be an object`,
      `panels[${panelIdx}].thresholds`
    );
  }
  const out: PanelThresholds = {};
  if (raw.warn !== undefined) {
    if (typeof raw.warn !== 'number' || !Number.isFinite(raw.warn)) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].thresholds.warn must be a finite number`,
        `panels[${panelIdx}].thresholds.warn`
      );
    }
    out.warn = raw.warn;
  }
  if (raw.crit !== undefined) {
    if (typeof raw.crit !== 'number' || !Number.isFinite(raw.crit)) {
      throw new DashboardValidationError(
        `panels[${panelIdx}].thresholds.crit must be a finite number`,
        `panels[${panelIdx}].thresholds.crit`
      );
    }
    out.crit = raw.crit;
  }
  return out;
}

function validatePanel(raw: unknown, idx: number): DashboardPanel {
  if (!isPlainObject(raw)) {
    throw new DashboardValidationError(`panels[${idx}] must be an object`, `panels[${idx}]`);
  }

  let id: string;
  if (raw.id !== undefined) {
    if (typeof raw.id !== 'string' || raw.id.trim() === '') {
      throw new DashboardValidationError(
        `panels[${idx}].id must be a non-empty string`,
        `panels[${idx}].id`
      );
    }
    id = raw.id.trim();
  } else {
    id = `panel-${idx + 1}-${crypto.randomBytes(3).toString('hex')}`;
  }

  if (typeof raw.title !== 'string' || raw.title.trim() === '') {
    throw new DashboardValidationError(
      `panels[${idx}].title must be a non-empty string`,
      `panels[${idx}].title`
    );
  }
  const title = raw.title.trim();
  if (title.length > 160) {
    throw new DashboardValidationError(
      `panels[${idx}].title must be at most 160 characters`,
      `panels[${idx}].title`
    );
  }

  if (typeof raw.type !== 'string' || !VALID_PANEL_TYPES.has(raw.type as PanelType)) {
    throw new DashboardValidationError(
      `panels[${idx}].type must be one of: ${Array.from(VALID_PANEL_TYPES).join(', ')}`,
      `panels[${idx}].type`
    );
  }
  const type = raw.type as PanelType;

  if (typeof raw.w !== 'number' || !VALID_PANEL_WIDTHS.has(raw.w as PanelWidth)) {
    throw new DashboardValidationError(
      `panels[${idx}].w must be one of: 3, 4, 6, 8, 12`,
      `panels[${idx}].w`
    );
  }
  const w = raw.w as PanelWidth;

  if (typeof raw.h !== 'number' || !VALID_PANEL_HEIGHTS.has(raw.h as PanelHeight)) {
    throw new DashboardValidationError(
      `panels[${idx}].h must be one of: 1, 2, 3`,
      `panels[${idx}].h`
    );
  }
  const h = raw.h as PanelHeight;

  const panel: DashboardPanel = { id, title, type, w, h };

  if (raw.query !== undefined) {
    panel.query = validatePanelQuery(raw.query, idx);
  }
  if (raw.logsQuery !== undefined) {
    panel.logsQuery = validateLogsQuery(raw.logsQuery, idx);
  }
  if (raw.tracesQuery !== undefined) {
    panel.tracesQuery = validateTracesQuery(raw.tracesQuery, idx);
  }
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== 'string' || raw.unit.length > 32) {
      throw new DashboardValidationError(
        `panels[${idx}].unit must be a string up to 32 characters`,
        `panels[${idx}].unit`
      );
    }
    panel.unit = raw.unit;
  }
  if (raw.decimals !== undefined) {
    if (
      typeof raw.decimals !== 'number' ||
      !Number.isInteger(raw.decimals) ||
      raw.decimals < 0 ||
      raw.decimals > 6
    ) {
      throw new DashboardValidationError(
        `panels[${idx}].decimals must be an integer between 0 and 6`,
        `panels[${idx}].decimals`
      );
    }
    panel.decimals = raw.decimals;
  }
  if (raw.thresholds !== undefined) {
    panel.thresholds = validateThresholds(raw.thresholds, idx);
  }
  if (raw.text !== undefined) {
    if (typeof raw.text !== 'string') {
      throw new DashboardValidationError(
        `panels[${idx}].text must be a string`,
        `panels[${idx}].text`
      );
    }
    if (raw.text.length > MAX_PANEL_TEXT_LEN) {
      throw new DashboardValidationError(
        `panels[${idx}].text exceeds maximum length of ${MAX_PANEL_TEXT_LEN} characters`,
        `panels[${idx}].text`
      );
    }
    panel.text = raw.text;
  }

  return panel;
}

function validateDashboardPayload(
  rawInput: unknown,
  existing?: Dashboard
): {
  title: string;
  description: string;
  tags: string[];
  variables: DashboardVariables;
  defaultRange: TimeRangeKey;
  refreshSec: number;
  panels: DashboardPanel[];
} {
  if (!isPlainObject(rawInput)) {
    throw new DashboardValidationError('Dashboard payload must be a JSON object');
  }

  const titleRaw = rawInput.title !== undefined ? rawInput.title : existing?.title;
  if (typeof titleRaw !== 'string' || titleRaw.trim() === '') {
    throw new DashboardValidationError('title must be a non-empty string', 'title');
  }
  const title = titleRaw.trim();
  if (title.length > 160) {
    throw new DashboardValidationError('title must be at most 160 characters', 'title');
  }

  const descRaw =
    rawInput.description !== undefined ? rawInput.description : existing?.description ?? '';
  if (typeof descRaw !== 'string') {
    throw new DashboardValidationError('description must be a string', 'description');
  }
  if (descRaw.length > 1000) {
    throw new DashboardValidationError(
      'description must be at most 1000 characters',
      'description'
    );
  }

  const tagsRaw = rawInput.tags !== undefined ? rawInput.tags : existing?.tags ?? [];
  if (!Array.isArray(tagsRaw) || tagsRaw.some((t) => typeof t !== 'string')) {
    throw new DashboardValidationError('tags must be an array of strings', 'tags');
  }
  if (tagsRaw.length > 20) {
    throw new DashboardValidationError('tags may contain at most 20 items', 'tags');
  }
  const tags = Array.from(
    new Set(
      tagsRaw
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && t.length <= 40)
    )
  );

  const varsRaw =
    rawInput.variables !== undefined ? rawInput.variables : existing?.variables ?? {};
  if (!isPlainObject(varsRaw)) {
    throw new DashboardValidationError('variables must be an object', 'variables');
  }
  const variables: DashboardVariables = {};
  if (varsRaw.service !== undefined) {
    if (typeof varsRaw.service !== 'boolean') {
      throw new DashboardValidationError(
        'variables.service must be a boolean',
        'variables.service'
      );
    }
    if (varsRaw.service) variables.service = true;
  }
  if (varsRaw.namespace !== undefined) {
    if (typeof varsRaw.namespace !== 'boolean') {
      throw new DashboardValidationError(
        'variables.namespace must be a boolean',
        'variables.namespace'
      );
    }
    if (varsRaw.namespace) variables.namespace = true;
  }

  const rangeRaw =
    rawInput.defaultRange !== undefined
      ? rawInput.defaultRange
      : existing?.defaultRange ?? '1h';
  if (typeof rangeRaw !== 'string' || !VALID_RANGES.has(rangeRaw as TimeRangeKey)) {
    throw new DashboardValidationError(
      'defaultRange must be one of: 5m, 15m, 1h, 3h, 6h',
      'defaultRange'
    );
  }
  const defaultRange = rangeRaw as TimeRangeKey;

  const refreshRaw =
    rawInput.refreshSec !== undefined ? rawInput.refreshSec : existing?.refreshSec ?? 10;
  if (
    typeof refreshRaw !== 'number' ||
    !Number.isInteger(refreshRaw) ||
    (refreshRaw !== 0 && (refreshRaw < 5 || refreshRaw > 3600))
  ) {
    throw new DashboardValidationError(
      'refreshSec must be 0 or an integer between 5 and 3600',
      'refreshSec'
    );
  }
  const refreshSec = refreshRaw;

  const panelsRaw =
    rawInput.panels !== undefined ? rawInput.panels : existing?.panels ?? [];
  if (!Array.isArray(panelsRaw)) {
    throw new DashboardValidationError('panels must be an array', 'panels');
  }
  if (panelsRaw.length > MAX_PANELS_PER_DASHBOARD) {
    throw new DashboardValidationError(
      `panels may contain at most ${MAX_PANELS_PER_DASHBOARD} panels`,
      'panels'
    );
  }

  const panels = panelsRaw.map((p, idx) => validatePanel(p, idx));
  const seenIds = new Set<string>();
  for (const p of panels) {
    if (seenIds.has(p.id)) {
      p.id = `${p.id}-${crypto.randomBytes(2).toString('hex')}`;
    }
    seenIds.add(p.id);
  }

  return {
    title,
    description: descRaw,
    tags,
    variables,
    defaultRange,
    refreshSec,
    panels,
  };
}

class DashboardsStore {
  private customDashboards: Dashboard[] = [];
  private loadedForPath: string | null = null;

  private ensureLoaded(): void {
    const filePath = getDashboardsFilePath();
    if (this.loadedForPath === filePath) return;

    this.customDashboards = [];
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedDashboardsFile>;
        if (Array.isArray(parsed.dashboards)) {
          const seen = new Set<string>();
          for (const d of parsed.dashboards) {
            if (!d || typeof d.id !== 'string' || !d.id.trim()) continue;
            if (BUILTIN_MAP.has(d.id) || seen.has(d.id)) continue;
            try {
              const validated = validateDashboardPayload(d);
              seen.add(d.id);
              this.customDashboards.push({
                id: d.id,
                ...validated,
                isBuiltin: false,
                createdAt:
                  typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
                updatedAt:
                  typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
              });
            } catch {
              // Skip invalid persisted entry rather than failing startup
            }
            if (this.customDashboards.length >= MAX_CUSTOM_DASHBOARDS) break;
          }
        }
      }
    } catch (err) {
      console.error(`[PulseGrid Dashboards] Failed to read ${filePath}:`, err);
    }
    this.loadedForPath = filePath;
  }

  private persistAtomic(): void {
    const filePath = getDashboardsFilePath();
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    const payload: PersistedDashboardsFile = {
      version: 1,
      savedAt: new Date().toISOString(),
      dashboards: this.customDashboards,
    };

    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
    let fd: number | null = null;
    try {
      fd = fs.openSync(tmpPath, 'w', 0o600);
      fs.writeFileSync(fd, JSON.stringify(payload, null, 2), 'utf-8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.chmodSync(tmpPath, 0o600);
      fs.renameSync(tmpPath, filePath);
      fs.chmodSync(filePath, 0o600);
      this.loadedForPath = filePath;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error
        }
      }
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup error
        }
      }
    }
  }

  public resetCacheForTest(): void {
    this.loadedForPath = null;
    this.customDashboards = [];
  }

  private toSummary(d: Dashboard): DashboardSummary {
    return {
      id: d.id,
      title: d.title,
      description: d.description,
      tags: [...d.tags],
      isBuiltin: d.isBuiltin,
      variables: { ...d.variables },
      defaultRange: d.defaultRange,
      refreshSec: d.refreshSec,
      panelCount: d.panels.length,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }

  public listSummaries(): DashboardSummary[] {
    this.ensureLoaded();
    const builtins = BUILTIN_DASHBOARDS.map((d) => this.toSummary(d));
    const customs = this.customDashboards.map((d) => this.toSummary(d));
    return [...builtins, ...customs];
  }

  public getById(id: string): Dashboard {
    this.ensureLoaded();
    const builtin = BUILTIN_MAP.get(id);
    if (builtin) return structuredClone(builtin);
    const custom = this.customDashboards.find((d) => d.id === id);
    if (!custom) {
      throw new DashboardNotFoundError(`Dashboard '${id}' not found`);
    }
    return structuredClone(custom);
  }

  public create(rawInput: unknown): Dashboard {
    this.ensureLoaded();
    if (this.customDashboards.length >= MAX_CUSTOM_DASHBOARDS) {
      throw new DashboardValidationError(
        `Maximum of ${MAX_CUSTOM_DASHBOARDS} custom dashboards reached`
      );
    }

    const validated = validateDashboardPayload(rawInput);
    const nowIso = new Date().toISOString();
    const id = `dash-${crypto.randomBytes(6).toString('hex')}`;
    const dashboard: Dashboard = {
      id,
      ...validated,
      isBuiltin: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.customDashboards.push(dashboard);
    this.persistAtomic();
    return structuredClone(dashboard);
  }

  public update(id: string, rawInput: unknown): Dashboard {
    this.ensureLoaded();
    if (BUILTIN_MAP.has(id)) {
      throw new DashboardValidationError(
        'Built-in dashboards are read-only; duplicate to customize'
      );
    }
    const idx = this.customDashboards.findIndex((d) => d.id === id);
    if (idx === -1) {
      throw new DashboardNotFoundError(`Dashboard '${id}' not found`);
    }

    const existing = this.customDashboards[idx];
    const validated = validateDashboardPayload(rawInput, existing);
    const updated: Dashboard = {
      id: existing.id,
      ...validated,
      isBuiltin: false,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    this.customDashboards[idx] = updated;
    this.persistAtomic();
    return structuredClone(updated);
  }

  public delete(id: string): void {
    this.ensureLoaded();
    if (BUILTIN_MAP.has(id)) {
      throw new DashboardValidationError('Built-in dashboards cannot be deleted');
    }
    const idx = this.customDashboards.findIndex((d) => d.id === id);
    if (idx === -1) {
      throw new DashboardNotFoundError(`Dashboard '${id}' not found`);
    }

    this.customDashboards.splice(idx, 1);
    this.persistAtomic();
  }

  public duplicate(id: string, titleOverride?: unknown): Dashboard {
    this.ensureLoaded();
    if (this.customDashboards.length >= MAX_CUSTOM_DASHBOARDS) {
      throw new DashboardValidationError(
        `Maximum of ${MAX_CUSTOM_DASHBOARDS} custom dashboards reached`
      );
    }

    const source = BUILTIN_MAP.get(id) ?? this.customDashboards.find((d) => d.id === id);
    if (!source) {
      throw new DashboardNotFoundError(`Dashboard '${id}' not found`);
    }

    let title = `${source.title} (Copy)`;
    if (titleOverride !== undefined) {
      if (typeof titleOverride !== 'string' || titleOverride.trim() === '') {
        throw new DashboardValidationError('title must be a non-empty string', 'title');
      }
      title = titleOverride.trim();
      if (title.length > 160) {
        throw new DashboardValidationError('title must be at most 160 characters', 'title');
      }
    } else if (title.length > 160) {
      title = title.slice(0, 160);
    }

    const nowIso = new Date().toISOString();
    const duplicated: Dashboard = {
      ...structuredClone(source),
      id: `dash-${crypto.randomBytes(6).toString('hex')}`,
      title,
      isBuiltin: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.customDashboards.push(duplicated);
    this.persistAtomic();
    return structuredClone(duplicated);
  }

  public importDashboard(rawInput: unknown): Dashboard {
    this.ensureLoaded();
    if (this.customDashboards.length >= MAX_CUSTOM_DASHBOARDS) {
      throw new DashboardValidationError(
        `Maximum of ${MAX_CUSTOM_DASHBOARDS} custom dashboards reached`
      );
    }

    let payload = rawInput;
    if (
      isPlainObject(rawInput) &&
      rawInput.title === undefined &&
      isPlainObject(rawInput.dashboard)
    ) {
      payload = rawInput.dashboard;
    }

    const validated = validateDashboardPayload(payload);
    const nowIso = new Date().toISOString();
    const imported: Dashboard = {
      id: `dash-${crypto.randomBytes(6).toString('hex')}`,
      ...validated,
      isBuiltin: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.customDashboards.push(imported);
    this.persistAtomic();
    return structuredClone(imported);
  }
}

export const dashboardsStore = new DashboardsStore();
