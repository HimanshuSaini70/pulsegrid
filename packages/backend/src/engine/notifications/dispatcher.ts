import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { assertAllowedIp, SsrfError, validateMonitorUrl } from '../../collector/ssrfGuard.js';
import { store } from '../../store.js';
import { buildDispatchRequest } from './formatters.js';
import {
  isSilenced,
  MissingEnvVarError,
  notificationStore,
} from './store.js';
import type {
  AlertLifecycleEvent,
  AlertLifecycleEventType,
  NotificationChannel,
  NotificationDelivery,
  NotificationIncident,
  NotificationPolicy,
} from './types.js';

const MAX_ATTEMPTS = 3;
const HTTP_TIMEOUT_MS = 5_000;
const RATE_LIMIT_MAX_PER_MIN = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEDUP_WINDOW_MS = 5_000;
const REPEAT_POLL_INTERVAL_MS = 30_000;

export class ChannelNotFoundError extends Error {
  public readonly statusCode = 404;

  constructor(channelId: string) {
    super(`Notification channel not found: ${channelId}`);
    this.name = 'ChannelNotFoundError';
  }
}

export type EmailSender = (
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    auth?: { user: string; pass: string };
  },
  mailOptions: nodemailer.SendMailOptions
) => Promise<{ messageId?: string }>;

const defaultEmailSender: EmailSender = async (smtp, mailOptions) => {
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.auth,
    connectionTimeout: HTTP_TIMEOUT_MS,
    greetingTimeout: HTTP_TIMEOUT_MS,
    socketTimeout: HTTP_TIMEOUT_MS,
  });
  return transporter.sendMail(mailOptions);
};

let emailSenderImpl: EmailSender = defaultEmailSender;
let activeEmitter: EventEmitter | null = null;
let lifecycleListener: ((event: AlertLifecycleEvent) => void) | null = null;
let repeatTimer: NodeJS.Timeout | null = null;

const channelSendTimestamps = new Map<string, number[]>();
const recentDedupKeys = new Map<string, number>();
const lastPolicyRepeatAt = new Map<string, number>();

export function setEmailSenderForTest(fn?: EmailSender): void {
  emailSenderImpl = fn ?? defaultEmailSender;
}

export function resetDispatcherStateForTest(): void {
  channelSendTimestamps.clear();
  recentDedupKeys.clear();
  lastPolicyRepeatAt.clear();
}

function resolveAlertEventsEmitter(): EventEmitter {
  if (activeEmitter) return activeEmitter;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('../alertEvents.js') as { alertEvents?: EventEmitter };
    if (mod && mod.alertEvents && typeof mod.alertEvents.on === 'function') {
      return mod.alertEvents;
    }
  } catch {
    // alertEvents.ts may not exist yet in isolated unit test runs
  }
  return new EventEmitter();
}

export function setAlertEventsEmitterForTest(emitter: EventEmitter | null): void {
  if (activeEmitter && lifecycleListener) {
    activeEmitter.off('lifecycle', lifecycleListener);
  }
  activeEmitter = emitter;
  if (emitter && lifecycleListener) {
    emitter.on('lifecycle', lifecycleListener);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryBaseMs(): number {
  const raw = Number(process.env.PULSEGRID_NOTIFY_RETRY_BASE_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 250;
}

function getRateLimitMax(): number {
  const raw = Number(process.env.PULSEGRID_NOTIFY_RATE_LIMIT_PER_MIN);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : RATE_LIMIT_MAX_PER_MIN;
}

function isChannelRateLimited(channelId: string, nowMs = Date.now()): boolean {
  const limit = getRateLimitMax();
  const existing = channelSendTimestamps.get(channelId) ?? [];
  const valid = existing.filter((ts) => nowMs - ts < RATE_LIMIT_WINDOW_MS);
  if (valid.length >= limit) {
    channelSendTimestamps.set(channelId, valid);
    return true;
  }
  valid.push(nowMs);
  channelSendTimestamps.set(channelId, valid);
  return false;
}

function isDuplicateEvent(
  incidentId: string,
  eventType: AlertLifecycleEventType,
  channelId: string,
  nowMs = Date.now()
): boolean {
  for (const [k, ts] of recentDedupKeys.entries()) {
    if (nowMs - ts >= DEDUP_WINDOW_MS) {
      recentDedupKeys.delete(k);
    }
  }
  const key = `${incidentId}:${eventType}:${channelId}`;
  const prev = recentDedupKeys.get(key);
  if (prev !== undefined && nowMs - prev < DEDUP_WINDOW_MS) {
    return true;
  }
  recentDedupKeys.set(key, nowMs);
  return false;
}

export function doesPolicyMatch(
  policy: NotificationPolicy,
  incident: NotificationIncident,
  eventType: AlertLifecycleEventType
): boolean {
  if (!policy.enabled) return false;
  if (!policy.notifyOn.includes(eventType)) return false;

  const { severities, services, ruleIds, labelMatch } = policy.match ?? {};

  if (Array.isArray(severities) && severities.length > 0) {
    if (!severities.includes(incident.severity)) return false;
  }

  if (Array.isArray(services) && services.length > 0) {
    if (!services.includes('*') && !services.includes(incident.service)) return false;
  }

  if (Array.isArray(ruleIds) && ruleIds.length > 0) {
    if (!ruleIds.includes('*') && !ruleIds.includes(incident.ruleId)) return false;
  }

  if (labelMatch && Object.keys(labelMatch).length > 0) {
    const incLabels = incident.labels ?? {};
    for (const [k, v] of Object.entries(labelMatch)) {
      if (v !== '*' && incLabels[k] !== v) return false;
    }
  }

  return true;
}

function resolveChannelsForPolicy(policy: NotificationPolicy): NotificationChannel[] {
  const seen = new Set<string>();
  const resolved: NotificationChannel[] = [];

  for (const chId of policy.channelIds) {
    const ch = notificationStore.channels.find((c) => c.id === chId && c.enabled);
    if (ch && !seen.has(ch.id)) {
      seen.add(ch.id);
      resolved.push(ch);
    }
  }

  if (policy.includeDefaultChannels) {
    for (const ch of notificationStore.channels) {
      if (ch.enabled && ch.isDefault && !seen.has(ch.id)) {
        seen.add(ch.id);
        resolved.push(ch);
      }
    }
  }

  return resolved;
}

export function resolveMatchedTargets(
  incident: NotificationIncident,
  eventType: AlertLifecycleEventType
): Array<{ channel: NotificationChannel; policy: NotificationPolicy }> {
  notificationStore.ensureLoaded();

  const customPolicies = notificationStore.policies.filter(
    (p) => p.id !== 'policy-default' && doesPolicyMatch(p, incident, eventType)
  );

  let matchingPolicies: NotificationPolicy[] = customPolicies;

  if (matchingPolicies.length === 0) {
    const defaultPolicy = notificationStore.policies.find((p) => p.id === 'policy-default');
    if (defaultPolicy && doesPolicyMatch(defaultPolicy, incident, eventType)) {
      matchingPolicies = [defaultPolicy];
    } else if (notificationStore.policies.length === 0) {
      // Fallback when all policies were removed
      if (
        (eventType === 'firing' || eventType === 'resolved') &&
        (incident.severity === 'warning' || incident.severity === 'critical')
      ) {
        const syntheticPolicy: NotificationPolicy = {
          id: 'fallback-default',
          name: 'Fallback Default Policy',
          enabled: true,
          match: { severities: ['warning', 'critical'] },
          channelIds: [],
          includeDefaultChannels: true,
          notifyOn: ['firing', 'resolved'],
          repeatIntervalMin: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        matchingPolicies = [syntheticPolicy];
      }
    }
  }

  const seenChannels = new Set<string>();
  const targets: Array<{ channel: NotificationChannel; policy: NotificationPolicy }> = [];

  for (const policy of matchingPolicies) {
    for (const channel of resolveChannelsForPolicy(policy)) {
      if (!seenChannels.has(channel.id)) {
        seenChannels.add(channel.id);
        targets.push({ channel, policy });
      }
    }
  }

  return targets;
}

async function validateSmtpHost(host: string): Promise<void> {
  const cleanHost = host.replace(/^\[|\]$/g, '').trim();
  if (!cleanHost) {
    throw new SsrfError('SMTP host must not be empty');
  }
  const family = net.isIP(cleanHost);
  if (family === 4 || family === 6) {
    assertAllowedIp(cleanHost);
    return;
  }
  const records = await dns.lookup(cleanHost, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfError(`DNS resolution returned no addresses for SMTP host: ${cleanHost}`);
  }
  for (const rec of records) {
    assertAllowedIp(rec.address);
  }
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

export async function dispatchToChannel(
  channel: NotificationChannel,
  event: AlertLifecycleEvent,
  options?: { policyId?: string; isTest?: boolean; skipDedup?: boolean }
): Promise<NotificationDelivery> {
  const startedAt = Date.now();
  const isTest = Boolean(options?.isTest);
  const eventTypeLabel = isTest ? 'test' : event.type;

  if (!isTest && !options?.skipDedup) {
    if (isDuplicateEvent(event.incident.id, event.type, channel.id, startedAt)) {
      const delivery: NotificationDelivery = {
        id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        incidentId: event.incident.id,
        incidentName: event.incident.name,
        service: event.incident.service,
        severity: event.incident.severity,
        eventType: eventTypeLabel,
        channelId: channel.id,
        channelName: channel.name,
        channelType: channel.channelType,
        ...(options?.policyId ? { policyId: options.policyId } : {}),
        status: 'suppressed',
        reason: 'deduplicated',
        attempts: 0,
        durationMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      };
      notificationStore.appendDelivery(delivery);
      return delivery;
    }
  }

  if (isChannelRateLimited(channel.id, startedAt)) {
    const delivery: NotificationDelivery = {
      id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      incidentId: event.incident.id,
      incidentName: event.incident.name,
      service: event.incident.service,
      severity: event.incident.severity,
      eventType: eventTypeLabel,
      channelId: channel.id,
      channelName: channel.name,
      channelType: channel.channelType,
      ...(options?.policyId ? { policyId: options.policyId } : {}),
      status: 'rate_limited',
      reason: 'rate_limit_exceeded',
      attempts: 0,
      ...(isTest ? { isTest: true } : {}),
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
    notificationStore.appendDelivery(delivery);
    return delivery;
  }

  let attempts = 0;
  let lastStatusCode: number | undefined;
  let lastError: string | undefined;
  const retryBaseMs = getRetryBaseMs();

  try {
    const req = buildDispatchRequest(channel, event, isTest);

    if (req.kind === 'http') {
      await validateMonitorUrl(req.url);

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        attempts = attempt;
        try {
          const response = await fetch(req.url, {
            method: req.method,
            headers: req.headers,
            body: req.body,
            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
          });
          lastStatusCode = response.status;

          if (response.ok) {
            const delivery: NotificationDelivery = {
              id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
              incidentId: event.incident.id,
              incidentName: event.incident.name,
              service: event.incident.service,
              severity: event.incident.severity,
              eventType: eventTypeLabel,
              channelId: channel.id,
              channelName: channel.name,
              channelType: channel.channelType,
              ...(options?.policyId ? { policyId: options.policyId } : {}),
              status: 'sent',
              attempts,
              statusCode: response.status,
              ...(isTest ? { isTest: true } : {}),
              durationMs: Date.now() - startedAt,
              timestamp: new Date().toISOString(),
            };
            notificationStore.appendDelivery(delivery);
            return delivery;
          }

          const respBody = await response.text().catch(() => '');
          lastError = `HTTP ${response.status}${respBody ? `: ${respBody.slice(0, 200)}` : ''}`;
          if (!isRetryableHttpStatus(response.status) || attempt === MAX_ATTEMPTS) {
            break;
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt === MAX_ATTEMPTS) {
            break;
          }
        }

        if (retryBaseMs > 0) {
          await sleep(retryBaseMs * Math.pow(3, attempt - 1));
        }
      }
    } else {
      await validateSmtpHost(req.smtp.host);
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        attempts = attempt;
        try {
          await emailSenderImpl(req.smtp, req.mailOptions);
          const delivery: NotificationDelivery = {
            id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            incidentId: event.incident.id,
            incidentName: event.incident.name,
            service: event.incident.service,
            severity: event.incident.severity,
            eventType: eventTypeLabel,
            channelId: channel.id,
            channelName: channel.name,
            channelType: channel.channelType,
            ...(options?.policyId ? { policyId: options.policyId } : {}),
            status: 'sent',
            attempts,
            ...(isTest ? { isTest: true } : {}),
            durationMs: Date.now() - startedAt,
            timestamp: new Date().toISOString(),
          };
          notificationStore.appendDelivery(delivery);
          return delivery;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt === MAX_ATTEMPTS) {
            break;
          }
          if (retryBaseMs > 0) {
            await sleep(retryBaseMs * Math.pow(3, attempt - 1));
          }
        }
      }
    }
  } catch (err) {
    if (err instanceof MissingEnvVarError || err instanceof SsrfError) {
      lastError = err.message;
    } else {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  const failedDelivery: NotificationDelivery = {
    id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    incidentId: event.incident.id,
    incidentName: event.incident.name,
    service: event.incident.service,
    severity: event.incident.severity,
    eventType: eventTypeLabel,
    channelId: channel.id,
    channelName: channel.name,
    channelType: channel.channelType,
    ...(options?.policyId ? { policyId: options.policyId } : {}),
    status: 'failed',
    attempts,
    ...(lastStatusCode !== undefined ? { statusCode: lastStatusCode } : {}),
    error: lastError || 'Notification delivery failed',
    ...(isTest ? { isTest: true } : {}),
    durationMs: Date.now() - startedAt,
    timestamp: new Date().toISOString(),
  };
  notificationStore.appendDelivery(failedDelivery);
  return failedDelivery;
}

export async function handleAlertLifecycleEvent(
  event: AlertLifecycleEvent
): Promise<NotificationDelivery[]> {
  if (!event || !event.incident) return [];
  if ((event.incident.status as string) === 'pending') {
    return [];
  }

  notificationStore.ensureLoaded();
  const targets = resolveMatchedTargets(event.incident, event.type);

  if (isSilenced(event.incident)) {
    const suppressedDeliveries: NotificationDelivery[] = [];
    if (targets.length > 0) {
      for (const { channel, policy } of targets) {
        const delivery: NotificationDelivery = {
          id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          incidentId: event.incident.id,
          incidentName: event.incident.name,
          service: event.incident.service,
          severity: event.incident.severity,
          eventType: event.type,
          channelId: channel.id,
          channelName: channel.name,
          channelType: channel.channelType,
          policyId: policy.id,
          status: 'suppressed',
          reason: 'silenced',
          attempts: 0,
          timestamp: new Date().toISOString(),
        };
        notificationStore.appendDelivery(delivery);
        suppressedDeliveries.push(delivery);
      }
    } else {
      const delivery: NotificationDelivery = {
        id: `del-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        incidentId: event.incident.id,
        incidentName: event.incident.name,
        service: event.incident.service,
        severity: event.incident.severity,
        eventType: event.type,
        channelId: 'silence',
        channelName: 'Active Silence',
        channelType: 'webhook',
        status: 'suppressed',
        reason: 'silenced',
        attempts: 0,
        timestamp: new Date().toISOString(),
      };
      notificationStore.appendDelivery(delivery);
      suppressedDeliveries.push(delivery);
    }
    return suppressedDeliveries;
  }

  if (targets.length === 0) {
    return [];
  }

  const nowMs = Date.now();
  const deliveries = await Promise.all(
    targets.map(({ channel, policy }) => {
      if (event.type === 'firing') {
        lastPolicyRepeatAt.set(`${event.incident.id}:${policy.id}`, nowMs);
      } else if (event.type === 'resolved' || event.type === 'acknowledged') {
        lastPolicyRepeatAt.delete(`${event.incident.id}:${policy.id}`);
      }
      return dispatchToChannel(channel, event, { policyId: policy.id });
    })
  );

  return deliveries;
}

export async function runRepeatReminderTick(nowMs = Date.now()): Promise<NotificationDelivery[]> {
  notificationStore.ensureLoaded();
  const results: NotificationDelivery[] = [];

  for (const rawInc of store.incidents) {
    const incident = rawInc as NotificationIncident;
    if ((incident.status as string) !== 'firing') continue;
    if (isSilenced(incident)) continue;

    const repeatPolicies = notificationStore.policies.filter(
      (p) => p.repeatIntervalMin > 0 && doesPolicyMatch(p, incident, 'firing')
    );

    for (const policy of repeatPolicies) {
      const key = `${incident.id}:${policy.id}`;
      const lastSent = lastPolicyRepeatAt.get(key) ?? Date.parse(incident.firedAt);
      const intervalMs = policy.repeatIntervalMin * 60_000;
      if (!Number.isFinite(lastSent) || nowMs - lastSent < intervalMs) {
        continue;
      }

      lastPolicyRepeatAt.set(key, nowMs);
      const rule = store.alertRules.find((r) => r.id === incident.ruleId);
      const channels = resolveChannelsForPolicy(policy);
      for (const channel of channels) {
        const delivery = await dispatchToChannel(
          channel,
          {
            type: 'firing',
            incident,
            rule,
          },
          { policyId: policy.id, skipDedup: true }
        );
        results.push(delivery);
      }
    }
  }

  return results;
}

export async function sendTestNotification(channelId: string): Promise<NotificationDelivery> {
  notificationStore.ensureLoaded();
  const channel = notificationStore.channels.find((c) => c.id === channelId);
  if (!channel) {
    throw new ChannelNotFoundError(channelId);
  }

  const nowIso = new Date().toISOString();
  const syntheticEvent: AlertLifecycleEvent = {
    type: 'firing',
    incident: {
      id: `inc-test-${Date.now()}`,
      ruleId: 'rule-test-notification',
      name: 'PulseGrid Test Alert Notification',
      service: 'pulsegrid-control-plane',
      severity: 'warning',
      status: 'firing',
      message: `Synthetic test notification for channel "${channel.name}" (${channel.channelType}).`,
      value: 99.5,
      threshold: 95,
      firedAt: nowIso,
      labels: {
        env: 'test',
        channelId: channel.id,
      },
    },
    rule: {
      id: 'rule-test-notification',
      name: 'Test Notification Rule',
      service: 'pulsegrid-control-plane',
      metric: 'errorRate',
      condition: '>',
      threshold: 95,
      severity: 'warning',
      enabled: true,
      description: 'Synthetic rule for channel verification',
      windowSec: 60,
    },
  };

  return dispatchToChannel(channel, syntheticEvent, { isTest: true, skipDedup: true });
}

export function startNotificationDispatcher(): void {
  notificationStore.ensureLoaded();
  const emitter = resolveAlertEventsEmitter();
  activeEmitter = emitter;

  if (!lifecycleListener) {
    lifecycleListener = (event: AlertLifecycleEvent) => {
      void handleAlertLifecycleEvent(event);
    };
    emitter.on('lifecycle', lifecycleListener);
  }

  if (!repeatTimer) {
    repeatTimer = setInterval(() => {
      void runRepeatReminderTick();
    }, REPEAT_POLL_INTERVAL_MS);
    repeatTimer.unref();
  }
}

export function stopNotificationDispatcher(): void {
  if (activeEmitter && lifecycleListener) {
    activeEmitter.off('lifecycle', lifecycleListener);
  }
  lifecycleListener = null;
  activeEmitter = null;
  if (repeatTimer) {
    clearInterval(repeatTimer);
    repeatTimer = null;
  }
}
