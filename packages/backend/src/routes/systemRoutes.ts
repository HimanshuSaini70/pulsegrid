import type { Express, Request, Response } from 'express';
import { getEditionEntitlements } from '../engine/edition.js';
import {
  getConfiguredApiToken,
  isAuthRequired,
  isRequestAuthenticated,
  resolveIamPrincipal,
} from '../middleware/auth.js';
import {
  activeSseClients,
  buildOverviewResponse,
  MAX_SSE_CLIENTS,
} from '../services/overviewService.js';
import { store } from '../store.js';

export function registerSystemRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // Health & Auth Check & Overview & SSE Stream
  // -------------------------------------------------------------------------
  app.get('/api/system/edition', (_req: Request, res: Response) => {
    res.json(getEditionEntitlements());
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round((Date.now() - store.startedAt) / 1000),
      timestamp: new Date().toISOString(),
      demoWorkloadEnabled: store.demoWorkloadEnabled,
      activeChaos: store.getActiveChaos(),
      enabledModules: store.getEnabledModuleIds(),
      host: {
        hostname: store.hostMetrics.hostname,
        cpuPercent: store.hostMetrics.cpuPercent,
        memoryPercent: store.hostMetrics.memoryPercent,
      },
    });
  });

  app.get('/api/auth/check', (req: Request, res: Response) => {
    const expected = getConfiguredApiToken();
    const authRequired = isAuthRequired();
    if (!authRequired) {
      res.json({ authRequired: false, authenticated: true });
      return;
    }
    const hasToken = expected ? isRequestAuthenticated(req, expected) : false;
    const hasIam = Boolean(resolveIamPrincipal(req));
    res.json({
      authRequired: true,
      authenticated: hasToken || hasIam,
    });
  });

  app.get('/api/overview', (_req: Request, res: Response) => {
    res.json(buildOverviewResponse());
  });

  app.get('/api/stream', (req: Request, res: Response) => {
    if (activeSseClients.size >= MAX_SSE_CLIENTS) {
      res.status(429).json({ error: 'Too many active telemetry streams' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    activeSseClients.add(res);
    let cleanedUp = false;
    let interval: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      activeSseClients.delete(res);
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };

    const sendPayload = () => {
      if (cleanedUp || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      if (res.writableNeedDrain) {
        return;
      }
      const payload = {
        timestamp: new Date().toISOString(),
        overview: buildOverviewResponse(),
        latestLogs: store.logs.slice(0, 15),
      };
      try {
        res.write(`event: telemetry\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        cleanup();
      }
    };

    sendPayload();
    interval = setInterval(sendPayload, 2500);

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  // -------------------------------------------------------------------------
  // Prometheus Text Exposition
  // -------------------------------------------------------------------------
  app.get('/metrics', (_req: Request, res: Response) => {
    const firing = store.incidents.filter((i) => i.status === 'firing').length;
    const lines = [
      '# HELP pulsegrid_up PulseGrid control plane health status',
      '# TYPE pulsegrid_up gauge',
      'pulsegrid_up 1',
      `pulsegrid_traces_buffered ${store.traces.length}`,
      `pulsegrid_logs_buffered ${store.logs.length}`,
      `pulsegrid_active_alerts ${firing}`,
      `pulsegrid_k8s_connected ${store.k8sSummary.connected ? 1 : 0}`,
      `pulsegrid_k8s_pods_total ${store.k8sSummary.cluster.podCount}`,
      `pulsegrid_k8s_pods_running ${store.k8sSummary.cluster.runningPods}`,
    ];
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(`${lines.join('\n')}\n`);
  });
}
