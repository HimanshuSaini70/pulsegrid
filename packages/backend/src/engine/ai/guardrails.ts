import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiActionProposal,
  AiActionRisk,
  AiActionScope,
  AiActionStatus,
  AiMode,
} from './types.js';

export interface ToolGuardrail {
  scope: AiActionScope;
  risk: AiActionRisk;
  label: string;
}

export const TOOL_GUARDRAILS: Readonly<Record<string, ToolGuardrail>> = Object.freeze({
  create_dashboard: {
    scope: 'dashboards:write',
    risk: 'low',
    label: 'Create Dashboard',
  },
  create_alert_rule: {
    scope: 'alerts:write',
    risk: 'medium',
    label: 'Create Alert Rule',
  },
  triage_alert: {
    scope: 'alerts:write',
    risk: 'medium',
    label: 'Triage Alert Incident',
  },
  create_silence: {
    scope: 'silences:write',
    risk: 'low',
    label: 'Create Maintenance Silence',
  },
  create_uptime_monitor: {
    scope: 'uptime:write',
    risk: 'low',
    label: 'Create Uptime Monitor',
  },
  trigger_uptime_check: {
    scope: 'uptime:write',
    risk: 'low',
    label: 'Run Uptime Probe',
  },
  create_slo: {
    scope: 'slos:write',
    risk: 'low',
    label: 'Create SLO',
  },
  toggle_feature_module: {
    scope: 'modules:write',
    risk: 'high',
    label: 'Toggle Feature Module',
  },
  send_test_notification: {
    scope: 'alerts:write',
    risk: 'low',
    label: 'Send Test Notification',
  },
});

export const HARD_DENYLIST: readonly string[] = Object.freeze([
  'inject_chaos_fault',
  'delete_dashboard',
  'delete_alert_rule',
  'delete_uptime_monitor',
  'delete_slo',
]);

const HARD_DENYLIST_SET = new Set<string>(HARD_DENYLIST);

export const PENDING_PROPOSAL_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_PENDING_PROPOSALS = 50;
export const MAX_AUDIT_ENTRIES = 200;
const MAX_RESULT_PREVIEW_CHARS = 500;

export function isToolDenylisted(toolName: string): boolean {
  return HARD_DENYLIST_SET.has(toolName);
}

export function getToolGuardrail(toolName: string): ToolGuardrail | undefined {
  return TOOL_GUARDRAILS[toolName];
}

export function isWriteToolAllowedByScope(
  toolName: string,
  enabledScopes: readonly AiActionScope[]
): boolean {
  if (isToolDenylisted(toolName)) return false;
  const rule = getToolGuardrail(toolName);
  if (!rule) return false;
  return enabledScopes.includes(rule.scope);
}

export function getAiAuditFilePath(): string {
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  return path.join(dataDir, 'ai-audit.json');
}

export function parseToolOutputJson(rawOutput: string): unknown {
  const trimmed = rawOutput.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export function buildResultPreview(rawOutput: string): string {
  const trimmed = rawOutput.trim();
  if (trimmed.length <= MAX_RESULT_PREVIEW_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_RESULT_PREVIEW_CHARS - 3)}...`;
}

export function extractResourceLink(tool: string, parsedOutput: unknown): string | undefined {
  const obj =
    parsedOutput && typeof parsedOutput === 'object' && !Array.isArray(parsedOutput)
      ? (parsedOutput as Record<string, unknown>)
      : null;

  switch (tool) {
    case 'create_dashboard': {
      const dash =
        obj?.dashboard && typeof obj.dashboard === 'object' && !Array.isArray(obj.dashboard)
          ? (obj.dashboard as Record<string, unknown>)
          : obj;
      const id = typeof dash?.id === 'string' && dash.id.trim() ? dash.id.trim() : undefined;
      return id ? `/console/dashboards/${encodeURIComponent(id)}` : '/console/dashboards';
    }
    case 'create_alert_rule':
      return '/console/alerts?tab=rules';
    case 'create_silence':
      return '/console/alerts?tab=silences';
    case 'create_uptime_monitor':
    case 'trigger_uptime_check':
      return '/console/uptime';
    case 'create_slo':
      return '/console/slo';
    case 'triage_alert': {
      const inc =
        obj?.incident && typeof obj.incident === 'object' && !Array.isArray(obj.incident)
          ? (obj.incident as Record<string, unknown>)
          : obj;
      const id = typeof inc?.id === 'string' && inc.id.trim() ? inc.id.trim() : undefined;
      return id ? `/console/alerts?incident=${encodeURIComponent(id)}` : '/console/alerts';
    }
    default:
      return undefined;
  }
}

export function summarizeActionProposal(tool: string, args: Record<string, unknown>): string {
  const guardrail = getToolGuardrail(tool);
  const label = guardrail?.label ?? tool;
  const str = (key: string): string | undefined => {
    const v = args[key];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  };

  switch (tool) {
    case 'create_dashboard': {
      const title = str('title');
      const panelCount = Array.isArray(args.panels) ? args.panels.length : 2;
      return title ? `${label} "${title}" (${panelCount} panels)` : label;
    }
    case 'create_alert_rule': {
      const name = str('name');
      const service = str('service');
      const metric = str('metric');
      return name
        ? `${label} "${name}"${service ? ` for ${service}` : ''}${metric ? ` (${metric})` : ''}`
        : label;
    }
    case 'triage_alert': {
      const incidentId = str('incidentId');
      const action = str('action');
      return incidentId
        ? `${label}: ${action || 'update'} incident ${incidentId}`
        : label;
    }
    case 'create_silence': {
      const name = str('name');
      const mins = typeof args.durationMinutes === 'number' ? `${args.durationMinutes}m` : '';
      return name ? `${label} "${name}"${mins ? ` (${mins})` : ''}` : label;
    }
    case 'create_uptime_monitor': {
      const name = str('name');
      const url = str('url');
      return name ? `${label} "${name}"${url ? ` (${url})` : ''}` : label;
    }
    case 'trigger_uptime_check': {
      const monitorId = str('monitorId');
      return monitorId ? `${label} for monitor ${monitorId}` : label;
    }
    case 'create_slo': {
      const name = str('name');
      const service = str('service');
      const target = typeof args.targetPercent === 'number' ? `${args.targetPercent}%` : '';
      return name
        ? `${label} "${name}"${service ? ` on ${service}` : ''}${target ? ` (${target})` : ''}`
        : label;
    }
    case 'toggle_feature_module': {
      const moduleId = str('moduleId');
      const enabled = typeof args.enabled === 'boolean' ? (args.enabled ? 'enable' : 'disable') : 'toggle';
      return moduleId ? `${label}: ${enabled} "${moduleId}"` : label;
    }
    case 'send_test_notification': {
      const channelId = str('channelId');
      return channelId ? `${label} to channel ${channelId}` : label;
    }
    default:
      return label;
  }
}

interface PersistedAuditFile {
  version: 1;
  updatedAt: string;
  entries: AiActionProposal[];
}

interface PendingEntry {
  proposal: AiActionProposal;
  expiresAt: number;
}

function readAuditEntriesFromDisk(): AiActionProposal[] {
  const filePath = getAiAuditFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedAuditFile>;
    if (parsed && Array.isArray(parsed.entries)) {
      return parsed.entries.slice(0, MAX_AUDIT_ENTRIES);
    }
    return [];
  } catch {
    return [];
  }
}

function writeAuditEntriesAtomic(entries: AiActionProposal[]): void {
  const filePath = getAiAuditFilePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const payload: PersistedAuditFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries: entries.slice(0, MAX_AUDIT_ENTRIES),
  };

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  const serialized = JSON.stringify(payload, null, 2);
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, serialized, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
  fs.chmodSync(filePath, 0o600);
}

export class AiActionStore {
  private readonly pending = new Map<string, PendingEntry>();

  private pruneExpiredPending(): void {
    const now = Date.now();
    for (const [id, entry] of this.pending.entries()) {
      if (entry.expiresAt <= now) {
        this.pending.delete(id);
      }
    }
    while (this.pending.size > MAX_PENDING_PROPOSALS) {
      const oldestKey = this.pending.keys().next().value;
      if (oldestKey === undefined) break;
      this.pending.delete(oldestKey);
    }
  }

  public upsertAuditEntry(entry: AiActionProposal): AiActionProposal {
    const entries = readAuditEntriesFromDisk();
    const existingIdx = entries.findIndex((e) => e.id === entry.id);
    if (existingIdx >= 0) {
      entries[existingIdx] = { ...entry };
    } else {
      entries.unshift({ ...entry });
    }
    const trimmed = entries.slice(0, MAX_AUDIT_ENTRIES);
    writeAuditEntriesAtomic(trimmed);
    return { ...entry };
  }

  public createProposal(params: {
    tool: string;
    args: Record<string, unknown>;
    mode: AiMode;
    status: AiActionStatus;
    error?: string;
    resultPreview?: string;
    resourceLink?: string;
  }): AiActionProposal {
    const guardrail = getToolGuardrail(params.tool);
    const nowIso = new Date().toISOString();
    const proposal: AiActionProposal = {
      id: `act_${crypto.randomBytes(6).toString('hex')}`,
      tool: params.tool,
      args: { ...params.args },
      scope: guardrail?.scope ?? 'modules:write',
      risk: guardrail?.risk ?? 'high',
      summary: summarizeActionProposal(params.tool, params.args),
      mode: params.mode,
      status: params.status,
      ...(params.resultPreview !== undefined ? { resultPreview: params.resultPreview } : {}),
      ...(params.resourceLink !== undefined ? { resourceLink: params.resourceLink } : {}),
      ...(params.error !== undefined ? { error: params.error } : {}),
      createdAt: nowIso,
      ...(params.status !== 'pending' ? { resolvedAt: nowIso } : {}),
    };

    if (params.status === 'pending') {
      this.pruneExpiredPending();
      this.pending.set(proposal.id, {
        proposal,
        expiresAt: Date.now() + PENDING_PROPOSAL_TTL_MS,
      });
      this.pruneExpiredPending();
    }

    this.upsertAuditEntry(proposal);
    return { ...proposal };
  }

  public getPending(id: string): AiActionProposal | undefined {
    this.pruneExpiredPending();
    const entry = this.pending.get(id);
    return entry ? { ...entry.proposal } : undefined;
  }

  public listPending(): AiActionProposal[] {
    this.pruneExpiredPending();
    return Array.from(this.pending.values())
      .map((entry) => ({ ...entry.proposal }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public listAudit(): AiActionProposal[] {
    return readAuditEntriesFromDisk();
  }

  public getPendingCount(): number {
    this.pruneExpiredPending();
    return this.pending.size;
  }

  public resolvePending(
    id: string,
    update: {
      status: 'executed' | 'rejected' | 'failed';
      resultPreview?: string;
      resourceLink?: string;
      error?: string;
    }
  ): AiActionProposal | null {
    this.pruneExpiredPending();
    const entry = this.pending.get(id);
    if (!entry) return null;

    this.pending.delete(id);
    const updated: AiActionProposal = {
      ...entry.proposal,
      status: update.status,
      ...(update.resultPreview !== undefined ? { resultPreview: update.resultPreview } : {}),
      ...(update.resourceLink !== undefined ? { resourceLink: update.resourceLink } : {}),
      ...(update.error !== undefined ? { error: update.error } : {}),
      resolvedAt: new Date().toISOString(),
    };
    this.upsertAuditEntry(updated);
    return updated;
  }

  public clearPendingMemory(): void {
    this.pending.clear();
  }
}

export const defaultActionStore = new AiActionStore();
