import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { Express, NextFunction, Request, Response } from 'express';
import { isOtlpHttpPath, registerOtlpHttpRoutes } from './collector/otlpProtobuf.js';
import { SsrfError } from './collector/ssrfGuard.js';
import { registerDashboardRoutes } from './engine/dashboards/index.js';
import { registerNotificationRoutes } from './engine/notifications/index.js';
import { refreshOtlpServices } from './engine/serviceAggregator.js';
import { authMiddleware } from './middleware/auth.js';
import { registerAiRoutes } from './routes/aiRoutes.js';
import { registerAlertRoutes } from './routes/alertRoutes.js';
import { registerComplianceRoutes } from './routes/complianceRoutes.js';
import { registerConfigRoutes } from './routes/configRoutes.js';
import { registerCorrelateRoutes } from './routes/correlateRoutes.js';
import { registerIamRoutes } from './routes/iamRoutes.js';
import { registerMcpRoutes } from './routes/mcpRoutes.js';
import { registerSloRoutes } from './routes/sloRoutes.js';
import { registerSystemRoutes } from './routes/systemRoutes.js';
import { registerTelemetryRoutes } from './routes/telemetryRoutes.js';
import { registerUptimeRoutes } from './routes/uptimeRoutes.js';
import { runEngines } from './services/overviewService.js';
import { REPO_ROOT } from './store.js';

export function createApp(): Express {
  const app = express();

  const corsOrigins = process.env.PULSEGRID_CORS_ORIGINS
    ? process.env.PULSEGRID_CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
  app.use(cors({ origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true }));

  const jsonBodyParser = express.json({ limit: '10mb' });
  // OTLP ingest (/v1/*) authenticates first and negotiates JSON vs protobuf bodies itself (collector/otlpProtobuf.ts).
  app.use((req: Request, res: Response, next: NextFunction) =>
    isOtlpHttpPath(req.path) ? next() : jsonBodyParser(req, res, next)
  );
  app.use('/api', authMiddleware);

  // Core control-plane & telemetry routes
  registerSystemRoutes(app);
  registerConfigRoutes(app);
  registerTelemetryRoutes(app);

  // Domain feature routes
  registerUptimeRoutes(app);
  registerSloRoutes(app);
  registerAlertRoutes(app);
  registerNotificationRoutes(app);
  registerDashboardRoutes(app);
  registerAiRoutes(app);
  registerIamRoutes(app);
  registerComplianceRoutes(app);
  registerCorrelateRoutes(app);
  registerMcpRoutes(app);

  // Native OTLP/HTTP Ingest Endpoints (application/x-protobuf + application/json, gzip/deflate/br)
  registerOtlpHttpRoutes(app, {
    onTracesIngested: () => {
      refreshOtlpServices();
      runEngines();
    },
  });

  // JSON 404 for unmatched API / OTLP routes before SPA fallback
  app.use('/api/{*path}', (req: Request, res: Response) => {
    res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` });
  });
  app.use('/v1/{*path}', (req: Request, res: Response) => {
    res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` });
  });

  // Static SPA Fallback (packages/web/dist)
  const webDistDir = process.env.WEB_DIST_DIR
    ? path.resolve(process.env.WEB_DIST_DIR)
    : path.resolve(REPO_ROOT, 'packages/web/dist');
  const webIndexPath = path.join(webDistDir, 'index.html');
  if (fs.existsSync(webIndexPath)) {
    app.use(express.static(webDistDir));
    app.get('/{*path}', (_req: Request, res: Response) => {
      res.sendFile('index.html', { root: webDistDir });
    });
  }

  // Global 4-argument JSON error middleware (handles Express 5 async rejections cleanly)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }
    if (err instanceof SsrfError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error(`[PulseGrid Backend] Unhandled error on ${req.method} ${req.originalUrl}:`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return app;
}
