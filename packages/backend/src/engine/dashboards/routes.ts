import type { Express, Request, Response } from 'express';
import {
  DashboardNotFoundError,
  dashboardsStore,
  DashboardValidationError,
} from './dashboardsStore.js';
import { getCatalog, queryTimeseries, TimeseriesQueryError } from './tsdb.js';
import type { AggregationType, TimeRangeKey } from './types.js';

function handleDashboardError(res: Response, err: unknown): void {
  if (
    err instanceof DashboardValidationError ||
    err instanceof TimeseriesQueryError
  ) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof DashboardNotFoundError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
}

export function registerDashboardRoutes(app: Express): void {
  app.get('/api/dashboards/catalog', (_req: Request, res: Response) => {
    try {
      res.json(getCatalog());
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.post('/api/dashboards/query', (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ error: 'Request body must be a JSON object' });
        return;
      }

      if (typeof body.metric !== 'string' || body.metric.trim() === '') {
        res.status(400).json({ error: 'metric must be a non-empty string' });
        return;
      }

      let filters: Record<string, string> | undefined;
      if (body.filters !== undefined) {
        if (
          typeof body.filters !== 'object' ||
          body.filters === null ||
          Array.isArray(body.filters)
        ) {
          res.status(400).json({ error: 'filters must be an object of string values' });
          return;
        }
        filters = {};
        for (const [k, v] of Object.entries(body.filters as Record<string, unknown>)) {
          if (typeof v !== 'string') {
            res.status(400).json({ error: `filters['${k}'] must be a string` });
            return;
          }
          filters[k] = v;
        }
      }

      let groupBy: string[] | undefined;
      if (body.groupBy !== undefined) {
        if (
          !Array.isArray(body.groupBy) ||
          body.groupBy.some((g) => typeof g !== 'string')
        ) {
          res.status(400).json({ error: 'groupBy must be an array of strings' });
          return;
        }
        groupBy = body.groupBy as string[];
      }

      if (body.stepSec !== undefined && typeof body.stepSec !== 'number') {
        res.status(400).json({ error: 'stepSec must be a number' });
        return;
      }

      const result = queryTimeseries({
        metric: body.metric.trim(),
        filters,
        groupBy,
        agg: body.agg as AggregationType | undefined,
        range: body.range as TimeRangeKey | undefined,
        stepSec: body.stepSec as number | undefined,
      });

      res.json(result);
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.get('/api/dashboards', (_req: Request, res: Response) => {
    try {
      res.json({ dashboards: dashboardsStore.listSummaries() });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.post('/api/dashboards/import', (req: Request, res: Response) => {
    try {
      const dashboard = dashboardsStore.importDashboard(req.body);
      res.status(201).json({ dashboard });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.get('/api/dashboards/:id', (req: Request, res: Response) => {
    try {
      const dashboard = dashboardsStore.getById(String(req.params.id));
      res.json({ dashboard });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.post('/api/dashboards', (req: Request, res: Response) => {
    try {
      const dashboard = dashboardsStore.create(req.body);
      res.status(201).json({ dashboard });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.put('/api/dashboards/:id', (req: Request, res: Response) => {
    try {
      const dashboard = dashboardsStore.update(String(req.params.id), req.body);
      res.json({ dashboard });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.delete('/api/dashboards/:id', (req: Request, res: Response) => {
    try {
      dashboardsStore.delete(String(req.params.id));
      res.json({ deleted: true });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });

  app.post('/api/dashboards/:id/duplicate', (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const title =
        body && typeof body === 'object' && !Array.isArray(body) ? body.title : undefined;
      const dashboard = dashboardsStore.duplicate(String(req.params.id), title);
      res.status(201).json({ dashboard });
    } catch (err) {
      handleDashboardError(res, err);
    }
  });
}
