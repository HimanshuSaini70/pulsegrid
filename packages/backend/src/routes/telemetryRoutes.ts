import type { Express, Request, Response } from 'express';
import { getK8sPodDetail, getK8sPodEvents } from '../collector/k8sCollector.js';
import { fetchK8sPodLogs, K8sLogsError, streamK8sPodLogs } from '../collector/k8sLogs.js';
import { extractLogPatterns } from '../engine/logPatterns.js';
import { buildLogVolume } from '../services/overviewService.js';
import { store } from '../store.js';

export function registerTelemetryRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // Kubernetes & Infrastructure, Metrics, Traces, Topology, Logs
  // -------------------------------------------------------------------------
  app.get('/api/k8s/summary', (_req: Request, res: Response) => {
    res.json(store.k8sSummary);
  });

  app.get('/api/k8s/pods/:namespace/:name', (req: Request, res: Response) => {
    const namespace = String(req.params.namespace);
    const name = String(req.params.name);
    const detail = getK8sPodDetail(namespace, name);
    if (!detail) {
      res.status(404).json({ error: 'Pod not found' });
      return;
    }
    res.json(detail);
  });

  app.get('/api/k8s/pods/:namespace/:name/events', async (req: Request, res: Response) => {
    const namespace = String(req.params.namespace);
    const name = String(req.params.name);
    try {
      const events = await getK8sPodEvents(namespace, name);
      res.json({ events });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/k8s/pods/:namespace/:name/logs', async (req: Request, res: Response) => {
    if (process.env.K8S_LOGS_ENABLED === 'false') {
      res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
      return;
    }
    const namespace = String(req.params.namespace);
    const name = String(req.params.name);
    const container = String(req.query.container || '').trim() || undefined;
    const tailLinesRaw = Number(req.query.tailLines ?? 200);
    const tailLines = Number.isFinite(tailLinesRaw) ? tailLinesRaw : 200;
    const sinceSecondsRaw =
      req.query.sinceSeconds !== undefined ? Number(req.query.sinceSeconds) : undefined;
    const sinceSeconds =
      sinceSecondsRaw !== undefined && Number.isFinite(sinceSecondsRaw) && sinceSecondsRaw > 0
        ? sinceSecondsRaw
        : undefined;

    try {
      const out = await fetchK8sPodLogs({
        namespace,
        name,
        container,
        tailLines,
        sinceSeconds,
      });
      res.json(out);
    } catch (err) {
      if (err instanceof K8sLogsError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/k8s/pods/:namespace/:name/logs/stream', (req: Request, res: Response) => {
    if (process.env.K8S_LOGS_ENABLED === 'false') {
      res.status(403).json({ error: 'K8s pod logs disabled by configuration' });
      return;
    }
    const namespace = String(req.params.namespace);
    const name = String(req.params.name);
    const container = String(req.query.container || '').trim() || undefined;
    const tailLinesRaw = Number(req.query.tailLines ?? 50);
    const tailLines = Number.isFinite(tailLinesRaw) ? tailLinesRaw : 50;

    streamK8sPodLogs(req, res, {
      namespace,
      name,
      container,
      tailLines,
    });
  });

  app.get('/api/changes', (req: Request, res: Response) => {
    const sinceRaw = Number(req.query.since || 0);
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
    const namespace = String(req.query.namespace || '').trim();

    let events = store.changeEvents;
    if (since > 0) {
      events = events.filter((ev) => ev.ts >= since);
    }
    if (namespace) {
      events = events.filter((ev) => ev.namespace === namespace);
    }
    res.json({ events });
  });

  app.get('/api/infra', (req: Request, res: Response) => {
    const typeParam = String(req.query.type || 'all').toLowerCase();
    const subtypeParam = String(req.query.subtype || '').trim().toLowerCase();
    const namespaceParam = String(req.query.namespace || '').trim();
    const allResources = Array.from(store.infraResources.values());

    const byType: Record<string, number> = {
      vm: 0,
      k8s: 0,
      docker: 0,
      redis: 0,
      database: 0,
      cloud: 0,
    };
    let healthy = 0;
    let warning = 0;
    let critical = 0;

    for (const r of allResources) {
      byType[r.type] = (byType[r.type] || 0) + 1;
      if (r.status === 'healthy') healthy += 1;
      else if (r.status === 'warning') warning += 1;
      else critical += 1;
    }

    let filtered =
      typeParam === 'all' ? allResources : allResources.filter((r) => r.type === typeParam);
    if (subtypeParam && subtypeParam !== 'all') {
      filtered = filtered.filter((r) => r.subtype.toLowerCase() === subtypeParam);
    }
    if (namespaceParam && namespaceParam !== 'all') {
      filtered = filtered.filter((r) => r.labels?.namespace === namespaceParam);
    }

    res.json({
      resources: filtered,
      summary: {
        total: allResources.length,
        healthy,
        warning,
        critical,
        byType,
      },
    });
  });

  app.get('/api/metrics', (req: Request, res: Response) => {
    const serviceFilter = String(req.query.service || '').trim();
    const limit = Math.min(180, Math.max(5, Number(req.query.limit || 60)));

    const baseSeries = store.metricSeries.slice(-limit);
    const selectedSvc = serviceFilter
      ? store.serviceStats.find((s) => s.name === serviceFilter)
      : undefined;
    const gw = store.demoWorkloadEnabled
      ? store.serviceStats.find((s) => s.name === 'api-gateway')
      : undefined;
    const aggregateRps = gw
      ? gw.rps
      : store.serviceStats.reduce((sum, s) => sum + s.rps, 0);

    const series = selectedSvc
      ? baseSeries.map((pt) => {
          const rpsRatio = aggregateRps > 0 ? selectedSvc.rps / aggregateRps : 1;
          const p95Ratio = pt.p95 > 0 ? selectedSvc.p95Ms / Math.max(1, pt.p95) : 1;
          return {
            ...pt,
            rps: Number((pt.rps * rpsRatio).toFixed(2)),
            p50: Number((selectedSvc.p50Ms * Math.min(1.3, Math.max(0.7, p95Ratio))).toFixed(1)),
            p95: Number((pt.p95 * Math.min(1.5, Math.max(0.25, p95Ratio))).toFixed(1)),
            p99: Number((selectedSvc.p99Ms * Math.min(1.3, Math.max(0.7, p95Ratio))).toFixed(1)),
            errorRate: Number(selectedSvc.errorRate.toFixed(2)),
          };
        })
      : baseSeries;

    const services = store.serviceStats.map((s) => ({
      name: s.name,
      rps: s.rps,
      errorRate: s.errorRate,
      p50Ms: s.p50Ms,
      p95Ms: s.p95Ms,
      p99Ms: s.p99Ms,
    }));

    const backendsCompact: Record<string, { url: string; reachable: boolean }> = {};
    for (const [k, v] of Object.entries(store.externalBackends)) {
      backendsCompact[k] = { url: v.url, reachable: v.reachable };
    }

    res.json({
      series,
      services,
      host: store.hostMetrics,
      externalBackends: backendsCompact,
    });
  });

  app.get('/api/traces', (req: Request, res: Response) => {
    const service = String(req.query.service || '').trim();
    const pod = String(req.query.pod || '').trim();
    const namespace = String(req.query.namespace || '').trim();
    const minDurationMs = Number(req.query.minDurationMs || 0);
    const errorsOnly = String(req.query.errorsOnly || '').toLowerCase() === 'true';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));

    let list = store.traces;
    if (service) {
      list = list.filter((t) => t.services.includes(service) || t.rootService === service);
    }
    if (pod) {
      list = list.filter((t) =>
        t.spans.some((sp) => String(sp.tags['k8s.pod.name'] ?? '') === pod)
      );
    }
    if (namespace) {
      list = list.filter((t) =>
        t.spans.some((sp) => String(sp.tags['k8s.namespace.name'] ?? '') === namespace)
      );
    }
    if (!Number.isNaN(minDurationMs) && minDurationMs > 0) {
      list = list.filter((t) => t.durationMs >= minDurationMs);
    }
    if (errorsOnly) {
      list = list.filter((t) => t.hasError);
    }

    const summaries = list.slice(0, limit).map(({ spans: _spans, ...summary }) => summary);
    res.json({ traces: summaries });
  });

  app.get('/api/traces/:traceId', (req: Request, res: Response) => {
    const { traceId } = req.params;
    const trace = store.traces.find((t) => t.traceId === traceId);
    if (!trace) {
      res.status(404).json({ error: `Trace not found: ${traceId}` });
      return;
    }
    const correlatedLogs = store.logs.filter((l) => l.traceId === traceId);
    res.json({ trace, correlatedLogs });
  });

  app.get('/api/topology', (_req: Request, res: Response) => {
    res.json(store.topology);
  });

  app.get('/api/logs/patterns', (req: Request, res: Response) => {
    const service = String(req.query.service || '').trim() || undefined;
    const severity = String(req.query.severity || '').trim() || undefined;
    const namespace = String(req.query.namespace || '').trim() || undefined;
    const limitRaw = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 50;

    const patterns = extractLogPatterns({ service, severity, namespace, limit });
    res.json({ patterns });
  });

  app.get('/api/logs', (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const severity = String(req.query.severity || '').trim().toUpperCase();
    const service = String(req.query.service || '').trim();
    const traceId = String(req.query.traceId || '').trim();
    const pod = String(req.query.pod || '').trim();
    const namespace = String(req.query.namespace || '').trim();
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));

    let filtered = store.logs;
    if (severity && severity !== 'ALL') {
      filtered = filtered.filter((l) => l.severity === severity);
    }
    if (service) {
      filtered = filtered.filter((l) => l.service === service);
    }
    if (traceId) {
      filtered = filtered.filter((l) => l.traceId === traceId);
    }
    if (pod) {
      filtered = filtered.filter((l) => String(l.attributes?.['k8s.pod.name'] ?? '') === pod);
    }
    if (namespace) {
      filtered = filtered.filter(
        (l) => String(l.attributes?.['k8s.namespace.name'] ?? '') === namespace
      );
    }
    if (q) {
      filtered = filtered.filter(
        (l) =>
          l.message.toLowerCase().includes(q) ||
          l.service.toLowerCase().includes(q) ||
          l.host.toLowerCase().includes(q) ||
          (l.traceId && l.traceId.toLowerCase().includes(q))
      );
    }

    res.json({
      logs: filtered.slice(0, limit),
      volume: buildLogVolume(filtered),
      total: filtered.length,
    });
  });
}
