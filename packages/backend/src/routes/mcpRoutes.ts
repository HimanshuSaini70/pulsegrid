import type { Express, Request, Response } from 'express';
import { getK8sPodDetail } from '../collector/k8sCollector.js';
import { fetchK8sPodLogs, K8sLogsError } from '../collector/k8sLogs.js';
import { SsrfError, validateMonitorUrl } from '../collector/ssrfGuard.js';
import { probeMonitor } from '../collector/uptimeRunner.js';
import { runSimulationTick } from '../collector/workloadSim.js';
import { executePromqlQuery } from '../connectors/externalBackends.js';
import { alertEvents } from '../engine/alertEvents.js';
import { generateConfigs } from '../engine/configGenerator.js';
import {
  ChannelNotFoundError,
  createSilence,
  listChannelsMasked,
  NotificationValidationError,
  sendTestNotification,
} from '../engine/notifications/index.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { evaluateSlos } from '../engine/sloEngine.js';
import {
  buildOverviewResponse,
  runEngines,
  VALID_CHAOS_TYPES,
} from '../services/overviewService.js';
import { store } from '../store.js';
import type { ChaosType } from '../types.js';
import { maskMonitorHeaders } from './uptimeRoutes.js';

export const MCP_TOOL_CATALOG = [
  { name: 'get_cluster_overview', description: 'Get cluster KPIs, service health, active alerts, and RCA summary' },
  { name: 'query_service_metrics', description: 'Fetch RED metrics time-series and per-service p50/p95/p99 latency' },
  { name: 'run_promql_query', description: 'Execute a PromQL query against Prometheus or PulseGrid fallback' },
  { name: 'search_logs', description: 'Search structured logs by query, severity, service, or traceId' },
  { name: 'search_traces', description: 'List distributed traces filtered by service, duration, or errors' },
  { name: 'get_trace_by_id', description: 'Inspect full span waterfall and correlated logs for a traceId' },
  { name: 'get_service_topology', description: 'Get live microservice dependency graph nodes and edges' },
  { name: 'list_infra_resources', description: 'Inspect VMs, Kubernetes pods, Docker, Redis, Postgres, and Cloud nodes' },
  { name: 'get_kubernetes_overview', description: 'Get Kubernetes cluster summary, namespaces, and nodes/pods/deployments' },
  { name: 'get_pod_details', description: 'Inspect deep Kubernetes pod spec, containers, conditions, CPU/mem history, alerts, and SLOs' },
  { name: 'get_pod_logs', description: 'Fetch recent container logs from a Kubernetes pod with level and traceId parsing' },
  { name: 'get_change_events', description: 'List Kubernetes deployment rollouts, pod restarts, pod crashes, and node NotReady change events' },
  { name: 'get_uptime_status', description: 'Retrieve synthetic HTTP monitor statuses and run optional probe check' },
  { name: 'get_slo_burn_rates', description: 'Evaluate all SLOs, error budgets, and 5m/1h/6h burn rates' },
  { name: 'list_active_alerts', description: 'List firing, acknowledged, and resolved alerts plus alert rules' },
  { name: 'acknowledge_or_resolve_alert', description: 'Acknowledge or resolve an active alert incident by id' },
  { name: 'run_root_cause_analysis', description: 'Run automated multi-signal Root Cause Analysis across metrics/traces/logs/infra' },
  { name: 'inject_chaos_fault', description: 'Inject or clear a chaos engineering fault scenario' },
  { name: 'list_notification_channels', description: 'List configured notification channels with masked secrets' },
  { name: 'send_test_notification', description: 'Dispatch a test notification through a configured channel by id' },
  { name: 'create_silence', description: 'Create an alert silence window matching service, severity, ruleId, or labels' },
];

export function registerMcpRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // MCP Tool Execution Bridge (21 Observability & Control Tools)
  // -------------------------------------------------------------------------
  app.get('/api/mcp/tools', (_req: Request, res: Response) => {
    res.json({ tools: MCP_TOOL_CATALOG });
  });

  app.post('/api/mcp/execute', async (req: Request, res: Response) => {
    const start = performance.now();
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const body = req.body as { tool?: unknown; args?: unknown };
    if (typeof body.tool !== 'string' || body.tool.trim().length === 0) {
      res.status(400).json({ error: 'tool must be a non-empty string' });
      return;
    }
    if (
      body.args !== undefined &&
      (typeof body.args !== 'object' || body.args === null || Array.isArray(body.args))
    ) {
      res.status(400).json({ error: 'args must be a JSON object when provided' });
      return;
    }
    const tool = body.tool.trim();
    const args = (body.args ?? {}) as Record<string, unknown>;

    let result: unknown;
    const normalized = tool.toLowerCase().replace(/^pulsegrid_/, '');

    switch (normalized) {
      case 'get_cluster_overview':
      case 'get_overview':
      case 'overview': {
        result = buildOverviewResponse();
        break;
      }
      case 'query_service_metrics':
      case 'get_metrics':
      case 'query_metrics': {
        const svc = String(args.service || '');
        const rawLimit = args.limit === undefined ? 30 : Number(args.limit);
        const limit = Number.isFinite(rawLimit)
          ? Math.min(120, Math.max(5, Math.round(rawLimit)))
          : 30;
        result = {
          series: store.metricSeries.slice(-limit),
          services: svc
            ? store.serviceStats.filter((s) => s.name === svc)
            : store.serviceStats,
          host: store.hostMetrics,
        };
        break;
      }
      case 'run_promql_query':
      case 'query_promql':
      case 'promql_query': {
        if (args.query !== undefined && typeof args.query !== 'string') {
          res.status(400).json({ error: 'args.query must be a string' });
          return;
        }
        const query = String(args.query || 'up');
        result = await executePromqlQuery(query);
        break;
      }
      case 'search_logs':
      case 'query_logs':
      case 'get_logs': {
        const q = String(args.q || args.query || '').toLowerCase();
        const severity = String(args.severity || '').toUpperCase();
        const service = String(args.service || '');
        const traceId = String(args.traceId || '');
        const rawLimit = args.limit === undefined ? 30 : Number(args.limit);
        const limit = Number.isFinite(rawLimit)
          ? Math.min(200, Math.max(1, Math.round(rawLimit)))
          : 30;
        let logs = store.logs;
        if (severity && severity !== 'ALL') logs = logs.filter((l) => l.severity === severity);
        if (service) logs = logs.filter((l) => l.service === service);
        if (traceId) logs = logs.filter((l) => l.traceId === traceId);
        if (q) {
          logs = logs.filter(
            (l) => l.message.toLowerCase().includes(q) || l.service.toLowerCase().includes(q)
          );
        }
        result = { total: logs.length, logs: logs.slice(0, limit) };
        break;
      }
      case 'search_traces':
      case 'get_traces':
      case 'list_traces': {
        const service = String(args.service || '');
        const rawMinDuration = args.minDurationMs === undefined ? 0 : Number(args.minDurationMs);
        const minDurationMs =
          Number.isFinite(rawMinDuration) && rawMinDuration > 0 ? rawMinDuration : 0;
        const errorsOnly = Boolean(args.errorsOnly);
        const rawLimit = args.limit === undefined ? 20 : Number(args.limit);
        const limit = Number.isFinite(rawLimit)
          ? Math.min(100, Math.max(1, Math.round(rawLimit)))
          : 20;
        let traces = store.traces;
        if (service) traces = traces.filter((t) => t.services.includes(service));
        if (minDurationMs > 0) traces = traces.filter((t) => t.durationMs >= minDurationMs);
        if (errorsOnly) traces = traces.filter((t) => t.hasError);
        result = {
          traces: traces.slice(0, limit).map(({ spans: _s, ...summary }) => summary),
        };
        break;
      }
      case 'get_trace_by_id':
      case 'get_trace':
      case 'get_trace_detail':
      case 'inspect_trace': {
        const traceId = String(args.traceId || '');
        const trace =
          (traceId ? store.traces.find((t) => t.traceId === traceId) : store.traces[0]) ?? null;
        result = trace
          ? {
              trace,
              correlatedLogs: store.logs.filter((l) => l.traceId === trace.traceId),
            }
          : { error: `Trace not found: ${traceId}` };
        break;
      }
      case 'get_service_topology':
      case 'get_topology':
      case 'topology': {
        result = store.topology;
        break;
      }
      case 'list_infra_resources':
      case 'get_infra':
      case 'get_infrastructure': {
        const type = String(args.type || 'all').toLowerCase();
        const subtype = String(args.subtype || '').trim().toLowerCase();
        const namespace = String(args.namespace || '').trim();
        let resources = Array.from(store.infraResources.values());
        if (type !== 'all') resources = resources.filter((r) => r.type === type);
        if (subtype && subtype !== 'all') {
          resources = resources.filter((r) => r.subtype.toLowerCase() === subtype);
        }
        if (namespace && namespace !== 'all') {
          resources = resources.filter((r) => r.labels?.namespace === namespace);
        }
        result = {
          resources,
          host: store.hostMetrics,
        };
        break;
      }
      case 'get_kubernetes_overview':
      case 'get_k8s_overview':
      case 'k8s_overview': {
        const subtype = String(args.subtype || '').trim().toLowerCase();
        const namespace = String(args.namespace || '').trim();
        let resources = Array.from(store.infraResources.values()).filter((r) => r.type === 'k8s');
        if (subtype && subtype !== 'all') {
          resources = resources.filter((r) => r.subtype.toLowerCase() === subtype);
        }
        if (namespace && namespace !== 'all') {
          resources = resources.filter((r) => r.labels?.namespace === namespace);
        }
        result = {
          summary: store.k8sSummary,
          resources,
        };
        break;
      }
      case 'get_pod_details':
      case 'pod_details': {
        const namespace = String(args.namespace || '').trim();
        const name = String(args.name || '').trim();
        if (!namespace || !name) {
          res.status(400).json({ error: 'namespace and name are required' });
          return;
        }
        const detail = getK8sPodDetail(namespace, name);
        if (!detail) {
          res.status(404).json({ error: 'Pod not found' });
          return;
        }
        result = detail;
        break;
      }
      case 'get_pod_logs':
      case 'pod_logs': {
        if (process.env.K8S_LOGS_ENABLED === 'false') {
          res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
          return;
        }
        const namespace = String(args.namespace || '').trim();
        const name = String(args.name || '').trim();
        if (!namespace || !name) {
          res.status(400).json({ error: 'namespace and name are required' });
          return;
        }
        const container = args.container ? String(args.container).trim() : undefined;
        const tailRaw = Number(args.tailLines ?? 200);
        const tailLines = Math.min(500, Math.max(1, Number.isFinite(tailRaw) ? tailRaw : 200));
        try {
          result = await fetchK8sPodLogs({ namespace, name, container, tailLines });
        } catch (err) {
          if (err instanceof K8sLogsError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
          }
          throw err;
        }
        break;
      }
      case 'get_change_events':
      case 'change_events': {
        const sinceMinutesRaw = Number(args.sinceMinutes ?? 0);
        const since =
          Number.isFinite(sinceMinutesRaw) && sinceMinutesRaw > 0
            ? Date.now() - sinceMinutesRaw * 60_000
            : 0;
        const namespace = String(args.namespace || '').trim();
        let events = store.changeEvents;
        if (since > 0) events = events.filter((ev) => ev.ts >= since);
        if (namespace) events = events.filter((ev) => ev.namespace === namespace);
        result = { events };
        break;
      }
      case 'get_uptime_status':
      case 'get_uptime':
      case 'list_uptime_monitors':
      case 'check_uptime': {
        const monId = String(args.monitorId || args.id || '');
        if (monId) {
          const target = store.uptimeMonitors.find((m) => m.id === monId);
          if (target) {
            try {
              await validateMonitorUrl(target.url);
            } catch (err) {
              if (err instanceof SsrfError) {
                res.status(400).json({ error: err.message });
                return;
              }
              res.status(400).json({ error: 'Invalid monitor URL' });
              return;
            }
            await probeMonitor(target);
            result = { monitor: maskMonitorHeaders(target) };
            break;
          }
        }
        result = { monitors: store.uptimeMonitors.map(maskMonitorHeaders) };
        break;
      }
      case 'get_slo_burn_rates':
      case 'get_slos':
      case 'list_slos':
      case 'get_slo_status': {
        result = { slos: evaluateSlos() };
        break;
      }
      case 'list_active_alerts':
      case 'get_alerts':
      case 'list_alerts': {
        result = {
          incidents: store.incidents,
          rules: store.alertRules,
        };
        break;
      }
      case 'acknowledge_or_resolve_alert':
      case 'ack_alert':
      case 'resolve_alert':
      case 'manage_alert': {
        const id = String(args.id || args.incidentId || '');
        const action =
          normalized === 'resolve_alert'
            ? 'resolve'
            : normalized === 'ack_alert'
              ? 'ack'
              : String(args.action || 'ack').toLowerCase();
        if (action !== 'ack' && action !== 'resolve') {
          res.status(400).json({ error: "action must be 'ack' or 'resolve'" });
          return;
        }
        const inc = id
          ? store.incidents.find((i) => i.id === id)
          : store.incidents.find((i) => i.status === 'firing');
        if (!inc) {
          result = { updated: false, message: 'No matching alert incident found' };
        } else {
          const nowIso = new Date().toISOString();
          const previousStatus = inc.status;
          if (!Array.isArray(inc.timeline)) inc.timeline = [];
          const rule = store.alertRules.find((r) => r.id === inc.ruleId);
          if (action === 'resolve') {
            inc.status = 'resolved';
            inc.resolvedAt = inc.resolvedAt || nowIso;
            inc.healthySince = undefined;
            if (previousStatus !== 'resolved') {
              inc.timeline.push({
                at: nowIso,
                type: 'resolved',
                actor: 'mcp',
                detail: 'Resolved via MCP tool',
              });
              alertEvents.emit('lifecycle', {
                type: 'resolved',
                incident: inc,
                rule,
                previousStatus,
              });
            }
          } else if (previousStatus !== 'resolved') {
            inc.status = 'acknowledged';
            inc.acknowledgedAt = inc.acknowledgedAt || nowIso;
            inc.acknowledgedBy = inc.acknowledgedBy || 'mcp';
            if (previousStatus !== 'acknowledged') {
              inc.timeline.push({
                at: nowIso,
                type: 'acknowledged',
                actor: 'mcp',
                detail: 'Acknowledged via MCP tool',
              });
              alertEvents.emit('lifecycle', {
                type: 'acknowledged',
                incident: inc,
                rule,
                previousStatus,
              });
            }
          }
          void store.persistAlertsState();
          result = { updated: true, incident: inc };
        }
        break;
      }
      case 'run_root_cause_analysis':
      case 'get_rca':
      case 'run_rca':
      case 'analyze_incident':
      case 'analyze_root_cause': {
        result = { report: evaluateRca() };
        break;
      }
      case 'inject_chaos_fault':
      case 'inject_chaos':
      case 'trigger_chaos':
      case 'chaos': {
        const rawType = args.type === undefined ? 'latency_spike' : args.type;
        if (typeof rawType !== 'string' || !VALID_CHAOS_TYPES.has(rawType)) {
          res.status(400).json({ error: 'Invalid chaos type' });
          return;
        }
        let durationSec = 120;
        if (args.durationSec !== undefined) {
          if (typeof args.durationSec !== 'number' || !Number.isFinite(args.durationSec)) {
            res.status(400).json({ error: 'durationSec must be a finite number (10..3600)' });
            return;
          }
          durationSec = Math.min(3600, Math.max(10, Math.round(args.durationSec)));
        }
        const activeChaos = store.setChaos(rawType as ChaosType | 'clear', durationSec);
        runSimulationTick();
        runEngines();
        result = { activeChaos, rca: store.rcaReport };
        break;
      }
      case 'list_modules':
      case 'get_modules': {
        store.refreshModuleStatuses();
        result = { modules: store.modules };
        break;
      }
      case 'toggle_module': {
        const modId = String(args.id || args.moduleId || '');
        const mod = store.modules.find((m) => m.id === modId);
        if (!mod) {
          result = { error: `Unknown module: ${modId}` };
        } else {
          if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
            res.status(400).json({ error: 'enabled must be a boolean' });
            return;
          }
          const prevEnabled = mod.enabled;
          const prevStatus = mod.status;
          mod.enabled = typeof args.enabled === 'boolean' ? args.enabled : !mod.enabled;
          mod.status = store.computeModuleStatus(mod);
          try {
            await store.persistStrict();
          } catch (err) {
            mod.enabled = prevEnabled;
            mod.status = prevStatus;
            throw err;
          }
          result = { module: mod, generated: generateConfigs() };
        }
        break;
      }
      case 'get_generated_configs': {
        result = generateConfigs();
        break;
      }
      case 'list_integrations': {
        result = { integrations: store.integrations };
        break;
      }
      case 'list_notification_channels': {
        result = { channels: listChannelsMasked() };
        break;
      }
      case 'send_test_notification': {
        const channelId = String(args.channelId || args.id || '').trim();
        if (!channelId) {
          res.status(400).json({ error: 'channelId is required' });
          return;
        }
        try {
          const delivery = await sendTestNotification(channelId);
          result = { ok: delivery.status === 'sent', delivery };
        } catch (err) {
          if (err instanceof ChannelNotFoundError) {
            res.status(404).json({ error: err.message });
            return;
          }
          throw err;
        }
        break;
      }
      case 'create_silence': {
        try {
          const silence = createSilence({
            name: typeof args.name === 'string' ? args.name : '',
            reason: typeof args.reason === 'string' ? args.reason : undefined,
            createdBy: typeof args.createdBy === 'string' ? args.createdBy : 'mcp',
            match:
              args.match && typeof args.match === 'object' && !Array.isArray(args.match)
                ? (args.match as Record<string, unknown>)
                : undefined,
            startsAt: typeof args.startsAt === 'string' ? args.startsAt : undefined,
            endsAt: typeof args.endsAt === 'string' ? args.endsAt : undefined,
            durationMinutes: typeof args.durationMinutes === 'number' ? args.durationMinutes : 30,
          });
          result = { silence };
        } catch (err) {
          if (err instanceof NotificationValidationError) {
            res
              .status(400)
              .json({ error: err.message, ...(err.field ? { field: err.field } : {}) });
            return;
          }
          throw err;
        }
        break;
      }
      default: {
        res.status(404).json({
          error: `Unknown MCP tool: ${tool}`,
          availableTools: MCP_TOOL_CATALOG.map((t) => t.name),
        });
        return;
      }
    }

    res.json({
      tool,
      args,
      result,
      durationMs: Math.max(1, Math.round(performance.now() - start)),
      timestamp: new Date().toISOString(),
    });
  });
}
