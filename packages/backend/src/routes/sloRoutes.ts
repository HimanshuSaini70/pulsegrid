import crypto from 'node:crypto';
import { Express, Request, Response } from 'express';
import { MAX_SLO_CONFIGS, store } from '../store.js';
import { evaluateAlerts } from '../engine/alertEngine.js';
import { evaluateSlos } from '../engine/sloEngine.js';
import {
  getSloServicesSummary,
  initSloRecorder,
  querySloHistory,
} from '../engine/sloRecorder.js';
import { ExtendedSloConfig, SloHistoryRange } from '../engine/sloTypes.js';

const ALLOWED_WINDOW_DAYS = new Set([7, 28, 30]);
const ALLOWED_HISTORY_RANGES = new Set<SloHistoryRange>(['1h', '24h', '7d', '30d']);

interface ValidationFailure {
  ok: false;
  error: string;
  field: string;
}

interface ValidationSuccess {
  ok: true;
  data: {
    name: string;
    service: string;
    type: 'availability' | 'latency';
    targetPercent: number;
    thresholdMs?: number;
    windowDays: number;
    description?: string;
  };
}

function validateSloPayload(
  raw: Record<string, unknown>,
  existing?: ExtendedSloConfig
): ValidationSuccess | ValidationFailure {
  const nameRaw = raw.name !== undefined ? raw.name : existing?.name;
  if (typeof nameRaw !== 'string' || nameRaw.trim() === '') {
    return {
      ok: false,
      error: 'name must be a non-empty string',
      field: 'name',
    };
  }

  const serviceRaw = raw.service !== undefined ? raw.service : existing?.service;
  if (typeof serviceRaw !== 'string' || serviceRaw.trim() === '') {
    return {
      ok: false,
      error: 'service must be a non-empty string',
      field: 'service',
    };
  }

  const typeRaw = raw.type !== undefined ? raw.type : existing?.type;
  if (typeRaw !== 'availability' && typeRaw !== 'latency') {
    return {
      ok: false,
      error: "type must be 'availability' or 'latency'",
      field: 'type',
    };
  }

  const targetRaw =
    raw.targetPercent !== undefined ? raw.targetPercent : existing?.targetPercent;
  if (
    typeof targetRaw !== 'number' ||
    !Number.isFinite(targetRaw) ||
    targetRaw <= 0 ||
    targetRaw >= 100
  ) {
    return {
      ok: false,
      error: 'targetPercent must be a number strictly between 0 and 100',
      field: 'targetPercent',
    };
  }

  const windowRaw =
    raw.windowDays !== undefined
      ? raw.windowDays
      : existing?.windowDays ?? 28;
  if (
    typeof windowRaw !== 'number' ||
    !Number.isInteger(windowRaw) ||
    !ALLOWED_WINDOW_DAYS.has(windowRaw)
  ) {
    return {
      ok: false,
      error: 'windowDays must be 7, 28, or 30',
      field: 'windowDays',
    };
  }

  let thresholdMs: number | undefined;
  if (typeRaw === 'latency') {
    const thresholdRaw =
      raw.thresholdMs !== undefined ? raw.thresholdMs : existing?.thresholdMs;
    if (
      typeof thresholdRaw !== 'number' ||
      !Number.isFinite(thresholdRaw) ||
      thresholdRaw <= 0
    ) {
      return {
        ok: false,
        error: 'thresholdMs must be a positive number for latency SLOs',
        field: 'thresholdMs',
      };
    }
    thresholdMs = thresholdRaw;
  }

  let description = existing?.description;
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') {
      return {
        ok: false,
        error: 'description must be a string',
        field: 'description',
      };
    }
    const trimmedDesc = raw.description.trim();
    description = trimmedDesc === '' ? undefined : trimmedDesc;
  }

  return {
    ok: true,
    data: {
      name: nameRaw.trim(),
      service: serviceRaw.trim(),
      type: typeRaw,
      targetPercent: targetRaw,
      ...(thresholdMs !== undefined ? { thresholdMs } : {}),
      windowDays: windowRaw,
      ...(description !== undefined ? { description } : {}),
    },
  };
}

export function registerSloRoutes(app: Express): void {
  initSloRecorder();

  app.get('/api/slos', (_req: Request, res: Response) => {
    res.json({ slos: evaluateSlos() });
  });

  app.get('/api/slos/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const slo = evaluateSlos().find((s) => s.id === id);
    if (!slo) {
      res.status(404).json({ error: `SLO not found: ${id}` });
      return;
    }
    res.json({ slo });
  });

  app.post('/api/slos', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    if (store.sloConfigs.length >= MAX_SLO_CONFIGS) {
      res.status(400).json({ error: `SLO limit reached (max ${MAX_SLO_CONFIGS})` });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const validated = validateSloPayload(body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, field: validated.field });
      return;
    }

    const newSlo: ExtendedSloConfig = {
      id: `slo-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      ...validated.data,
      createdAt: new Date().toISOString(),
    };

    const configs = store.sloConfigs as ExtendedSloConfig[];
    configs.push(newSlo);
    try {
      await store.persistStrict();
    } catch (err) {
      const idx = configs.findIndex((s) => s.id === newSlo.id);
      if (idx >= 0) configs.splice(idx, 1);
      throw err;
    }

    const all = evaluateSlos();
    evaluateAlerts();
    const created = all.find((s) => s.id === newSlo.id)!;
    res.status(201).json({ slo: created });
  });

  app.put('/api/slos/:id', async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    const id = String(req.params.id);
    const configs = store.sloConfigs as ExtendedSloConfig[];
    const idx = configs.findIndex((s) => s.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `SLO not found: ${id}` });
      return;
    }

    const existing = configs[idx];
    const body = req.body as Record<string, unknown>;
    const validated = validateSloPayload(body, existing);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error, field: validated.field });
      return;
    }

    const updatedConfig: ExtendedSloConfig = {
      id: existing.id,
      ...validated.data,
      ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
    };

    configs[idx] = updatedConfig;
    try {
      await store.persistStrict();
    } catch (err) {
      configs[idx] = existing;
      throw err;
    }

    const all = evaluateSlos();
    evaluateAlerts();
    const updated = all.find((s) => s.id === id)!;
    res.json({ slo: updated });
  });

  app.delete('/api/slos/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const idx = store.sloConfigs.findIndex((s) => s.id === id);
    if (idx < 0) {
      res.status(404).json({ error: `SLO not found: ${id}` });
      return;
    }

    const [removed] = store.sloConfigs.splice(idx, 1);
    try {
      await store.persistStrict();
    } catch (err) {
      store.sloConfigs.splice(idx, 0, removed);
      throw err;
    }

    evaluateSlos();
    evaluateAlerts();
    res.json({ deleted: true });
  });

  app.get('/api/slos/:id/history', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const slo = (store.sloConfigs as ExtendedSloConfig[]).find((s) => s.id === id);
    if (!slo) {
      res.status(404).json({ error: `SLO not found: ${id}` });
      return;
    }

    const rangeRaw = String(req.query.range ?? '1h').trim() as SloHistoryRange;
    if (!ALLOWED_HISTORY_RANGES.has(rangeRaw)) {
      res.status(400).json({
        error: 'range must be one of: 1h, 24h, 7d, 30d',
        field: 'range',
      });
      return;
    }

    res.json(querySloHistory(slo, rangeRaw));
  });

  app.get('/api/slo-services', (_req: Request, res: Response) => {
    res.json({ services: getSloServicesSummary() });
  });
}
