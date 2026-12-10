import type { Express, Request, Response } from 'express';
import { SsrfError } from '../../collector/ssrfGuard.js';
import { ChannelNotFoundError, sendTestNotification } from './dispatcher.js';
import {
  CHANNEL_TYPE_METADATA,
  createChannel,
  createPolicy,
  createSilence,
  deleteChannel,
  deletePolicy,
  deleteSilence,
  getNotificationStats,
  listChannelsMasked,
  listPolicies,
  listSilences,
  maskChannel,
  NotificationValidationError,
  queryDeliveries,
  updateChannel,
  updatePolicy,
  updateSilence,
  type UpdateSilenceInput,
} from './store.js';
import type {
  CreateChannelInput,
  CreatePolicyInput,
  CreateSilenceInput,
  NotificationChannelType,
  UpdateChannelInput,
  UpdatePolicyInput,
} from './types.js';

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof NotificationValidationError) {
    res.status(400).json({ error: err.message, ...(err.field ? { field: err.field } : {}) });
    return;
  }
  if (err instanceof SsrfError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof ChannelNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

export function registerNotificationRoutes(app: Express): void {
  app.get('/api/notifications/channel-types', (_req: Request, res: Response) => {
    res.json({ channelTypes: CHANNEL_TYPE_METADATA });
  });

  app.get('/api/notifications/channels', (_req: Request, res: Response) => {
    res.json({ channels: listChannelsMasked() });
  });

  app.post('/api/notifications/channels', async (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const body = req.body;
      const input: CreateChannelInput = {
        name: typeof body.name === 'string' ? body.name : '',
        channelType: (body.channelType ?? body.type) as NotificationChannelType,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
        config: isPlainObject(body.config) ? body.config : {},
      };
      const channel = await createChannel(input);
      res.status(201).json({ channel: maskChannel(channel) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.put('/api/notifications/channels/:id', async (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const id = String(req.params.id);
      const body = req.body;
      const input: UpdateChannelInput = {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(typeof body.isDefault === 'boolean' ? { isDefault: body.isDefault } : {}),
        ...(isPlainObject(body.config) ? { config: body.config } : {}),
      };
      const updated = await updateChannel(id, input);
      if (!updated) {
        res.status(404).json({ error: `Notification channel not found: ${id}` });
        return;
      }
      res.json({ channel: maskChannel(updated) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/notifications/channels/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!deleteChannel(id)) {
      res.status(404).json({ error: `Notification channel not found: ${id}` });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/notifications/channels/:id/test', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const delivery = await sendTestNotification(id);
      res.json({ ok: delivery.status === 'sent', delivery });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/notifications/policies', (_req: Request, res: Response) => {
    res.json({ policies: listPolicies() });
  });

  app.post('/api/notifications/policies', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const body = req.body;
      const input: CreatePolicyInput = {
        name: typeof body.name === 'string' ? body.name : '',
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        match: isPlainObject(body.match) ? (body.match as CreatePolicyInput['match']) : undefined,
        channelIds: Array.isArray(body.channelIds)
          ? body.channelIds.map((item) => String(item))
          : undefined,
        includeDefaultChannels:
          typeof body.includeDefaultChannels === 'boolean'
            ? body.includeDefaultChannels
            : undefined,
        notifyOn: Array.isArray(body.notifyOn)
          ? (body.notifyOn.map((item) => String(item)) as CreatePolicyInput['notifyOn'])
          : undefined,
        repeatIntervalMin:
          typeof body.repeatIntervalMin === 'number' ? body.repeatIntervalMin : undefined,
      };
      const policy = createPolicy(input);
      res.status(201).json({ policy });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.put('/api/notifications/policies/:id', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const id = String(req.params.id);
      const body = req.body;
      const input: UpdatePolicyInput = {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(isPlainObject(body.match) ? { match: body.match as UpdatePolicyInput['match'] } : {}),
        ...(Array.isArray(body.channelIds)
          ? { channelIds: body.channelIds.map((item) => String(item)) }
          : {}),
        ...(typeof body.includeDefaultChannels === 'boolean'
          ? { includeDefaultChannels: body.includeDefaultChannels }
          : {}),
        ...(Array.isArray(body.notifyOn)
          ? { notifyOn: body.notifyOn.map((item) => String(item)) as UpdatePolicyInput['notifyOn'] }
          : {}),
        ...(typeof body.repeatIntervalMin === 'number'
          ? { repeatIntervalMin: body.repeatIntervalMin }
          : {}),
      };
      const updated = updatePolicy(id, input);
      if (!updated) {
        res.status(404).json({ error: `Notification policy not found: ${id}` });
        return;
      }
      res.json({ policy: updated });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/notifications/policies/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!deletePolicy(id)) {
      res.status(404).json({ error: `Notification policy not found: ${id}` });
      return;
    }
    res.json({ deleted: true });
  });

  app.get('/api/silences', (_req: Request, res: Response) => {
    res.json({ silences: listSilences() });
  });

  app.post('/api/silences', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const body = req.body;
      const input: CreateSilenceInput = {
        name: typeof body.name === 'string' ? body.name : '',
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        createdBy: typeof body.createdBy === 'string' ? body.createdBy : undefined,
        match: isPlainObject(body.match) ? (body.match as CreateSilenceInput['match']) : undefined,
        startsAt: typeof body.startsAt === 'string' ? body.startsAt : undefined,
        endsAt: typeof body.endsAt === 'string' ? body.endsAt : undefined,
        durationMinutes:
          typeof body.durationMinutes === 'number' ? body.durationMinutes : undefined,
      };
      const silence = createSilence(input);
      res.status(201).json({ silence });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.put('/api/silences/:id', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object' });
      return;
    }
    try {
      const id = String(req.params.id);
      const body = req.body;
      if (body.match !== undefined && !isPlainObject(body.match)) {
        throw new NotificationValidationError('match must be an object', 'match');
      }
      const input: UpdateSilenceInput = {
        ...(body.name !== undefined ? { name: typeof body.name === 'string' ? body.name : '' } : {}),
        ...(body.reason !== undefined
          ? {
              reason:
                body.reason === null
                  ? ''
                  : typeof body.reason === 'string'
                    ? body.reason
                    : (body.reason as unknown as string),
            }
          : {}),
        ...(isPlainObject(body.match) ? { match: body.match as UpdateSilenceInput['match'] } : {}),
        ...(body.startsAt !== undefined
          ? { startsAt: typeof body.startsAt === 'string' ? body.startsAt : '' }
          : {}),
        ...(body.endsAt !== undefined
          ? { endsAt: typeof body.endsAt === 'string' ? body.endsAt : '' }
          : {}),
        ...(body.durationMinutes !== undefined
          ? {
              durationMinutes:
                typeof body.durationMinutes === 'number' ? body.durationMinutes : Number.NaN,
            }
          : {}),
      };
      const silence = updateSilence(id, input);
      if (!silence) {
        res.status(404).json({ error: `Silence not found: ${id}` });
        return;
      }
      res.json({ silence });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete('/api/silences/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!deleteSilence(id)) {
      res.status(404).json({ error: `Silence not found: ${id}` });
      return;
    }
    res.json({ deleted: true });
  });

  app.get('/api/notifications/deliveries', (req: Request, res: Response) => {
    const channelId = typeof req.query.channelId === 'string' ? req.query.channelId.trim() : undefined;
    const incidentId =
      typeof req.query.incidentId === 'string' ? req.query.incidentId.trim() : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const deliveries = queryDeliveries({
      channelId: channelId || undefined,
      incidentId: incidentId || undefined,
      status: status || undefined,
      limit: limitRaw,
    });
    res.json({ deliveries, total: deliveries.length });
  });

  app.get('/api/notifications/stats', (_req: Request, res: Response) => {
    res.json(getNotificationStats());
  });
}
