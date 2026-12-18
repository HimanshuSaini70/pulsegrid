import type { Express, Request, Response } from 'express';
import { runSimulationTick, seedInitialWorkload } from '../collector/workloadSim.js';
import { checkExternalBackends, executePromqlQuery } from '../connectors/externalBackends.js';
import { generateConfigs } from '../engine/configGenerator.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { clearSimulatorEntries, refreshOtlpServices } from '../engine/serviceAggregator.js';
import { runEngines, VALID_CHAOS_TYPES } from '../services/overviewService.js';
import { store } from '../store.js';
import type { ChaosType } from '../types.js';

export function registerConfigRoutes(app: Express): void {
  // -------------------------------------------------------------------------
  // Modules & Generated Configs
  // -------------------------------------------------------------------------
  app.get('/api/modules', (_req: Request, res: Response) => {
    store.refreshModuleStatuses();
    res.json({ modules: store.modules });
  });

  app.post('/api/modules/:id/toggle', async (req: Request, res: Response) => {
    const { id } = req.params;
    const mod = store.modules.find((m) => m.id === id);
    if (!mod) {
      res.status(404).json({ error: `Unknown module: ${id}` });
      return;
    }
    const body = (req.body ?? {}) as { enabled?: unknown };
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled must be a boolean' });
      return;
    }
    const prevEnabled = mod.enabled;
    const prevStatus = mod.status;
    mod.enabled = typeof body.enabled === 'boolean' ? body.enabled : !mod.enabled;
    mod.status = store.computeModuleStatus(mod);
    try {
      await store.persistStrict();
    } catch (err) {
      mod.enabled = prevEnabled;
      mod.status = prevStatus;
      throw err;
    }

    res.json({
      module: mod,
      modules: store.modules,
      generated: generateConfigs(),
    });
  });

  app.get('/api/config/generated', (_req: Request, res: Response) => {
    res.json(generateConfigs());
  });

  // -------------------------------------------------------------------------
  // Integrations
  // -------------------------------------------------------------------------
  app.get('/api/integrations', (_req: Request, res: Response) => {
    res.json({ integrations: store.integrations });
  });

  app.post('/api/integrations/:id/toggle', async (req: Request, res: Response) => {
    const { id } = req.params;
    const integ = store.integrations.find((i) => i.id === id);
    if (!integ) {
      res.status(404).json({ error: `Unknown integration: ${id}` });
      return;
    }
    const body = (req.body ?? {}) as { enabled?: unknown };
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled must be a boolean' });
      return;
    }
    const prevEnabled = integ.enabled;
    const prevStatus = integ.status;
    integ.enabled = typeof body.enabled === 'boolean' ? body.enabled : !integ.enabled;
    integ.status = integ.enabled ? 'active' : 'disabled';
    try {
      await store.persistStrict();
    } catch (err) {
      integ.enabled = prevEnabled;
      integ.status = prevStatus;
      throw err;
    }

    res.json({
      integration: integ,
      integrations: store.integrations,
    });
  });

  app.get('/api/integrations/:id/snippet', (req: Request, res: Response) => {
    const { id } = req.params;
    const snippet = store.getIntegrationSnippet(String(id));
    if (!snippet) {
      res.status(404).json({ error: `Unknown integration: ${id}` });
      return;
    }
    res.json(snippet);
  });

  // -------------------------------------------------------------------------
  // RCA, Chaos Injection, Settings
  // -------------------------------------------------------------------------
  app.get('/api/rca', (_req: Request, res: Response) => {
    res.json({ report: evaluateRca() });
  });

  app.post('/api/chaos', (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const body = req.body as { type?: unknown; durationSec?: unknown };
    if (typeof body.type !== 'string' || !VALID_CHAOS_TYPES.has(body.type)) {
      res.status(400).json({ error: 'Invalid chaos type' });
      return;
    }

    let durationSec = 120;
    if (body.durationSec !== undefined) {
      if (typeof body.durationSec !== 'number' || !Number.isFinite(body.durationSec)) {
        res.status(400).json({ error: 'durationSec must be a finite number (10..3600)' });
        return;
      }
      durationSec = Math.min(3600, Math.max(10, Math.round(body.durationSec)));
    }

    const activeChaos = store.setChaos(body.type as ChaosType | 'clear', durationSec);
    runSimulationTick();
    runEngines();

    res.json({ activeChaos });
  });

  app.post('/api/settings/demo-workload', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const body = req.body as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'Boolean field enabled is required' });
      return;
    }
    const prevDemo = store.demoWorkloadEnabled;
    store.demoWorkloadEnabled = body.enabled;
    try {
      await store.persistStrict();
    } catch (err) {
      store.demoWorkloadEnabled = prevDemo;
      throw err;
    }
    if (!body.enabled) {
      store.setChaos('clear');
      clearSimulatorEntries();
      refreshOtlpServices({ recordMetricPoint: true });
    } else {
      seedInitialWorkload(10);
      refreshOtlpServices();
    }
    runEngines();
    res.json({ demoWorkloadEnabled: store.demoWorkloadEnabled });
  });

  // -------------------------------------------------------------------------
  // External Backends & PromQL Query
  // -------------------------------------------------------------------------
  app.get('/api/backends/status', async (_req: Request, res: Response) => {
    const backends = await checkExternalBackends();
    res.json({ backends });
  });

  app.post('/api/query/promql', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { query?: unknown };
    if (body.query !== undefined && typeof body.query !== 'string') {
      res.status(400).json({ error: 'query must be a string' });
      return;
    }
    const query = String(body.query || 'up').trim();
    const result = await executePromqlQuery(query);
    res.json(result);
  });
}
