import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SsrfError, validateMonitorUrl } from '../../collector/ssrfGuard.js';
import { DATA_DIR } from '../../store.js';
import type {
  AlertSilence,
  AlertSilenceMatch,
  ChannelTypeMetadata,
  CreateChannelInput,
  CreatePolicyInput,
  CreateSilenceInput,
  NotificationChannel,
  NotificationChannelMasked,
  NotificationChannelType,
  NotificationDelivery,
  NotificationPolicy,
  NotificationStats,
  PersistedNotificationsState,
  UpdateChannelInput,
  UpdatePolicyInput,
} from './types.js';

export const MAX_DELIVERIES = 500;
export const MASK_SENTINEL = '••••••••';

const ENV_VAR_PATTERN = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;
const SECRET_CONFIG_KEYS = new Set(['botToken', 'routingKey', 'apiKey', 'pass', 'secret']);
const SENSITIVE_QUERY_PARAMS = new Set([
  'key',
  'token',
  'secret',
  'sig',
  'signature',
  'auth',
  'password',
  'pass',
  'api_key',
  'apikey',
]);
const SENSITIVE_HEADER_PATTERN = /auth|token|secret|key|pass/i;

export class MissingEnvVarError extends Error {
  public readonly varName: string;

  constructor(varName: string) {
    super(`Missing env var: ${varName}`);
    this.name = 'MissingEnvVarError';
    this.varName = varName;
  }
}

export class NotificationValidationError extends Error {
  public readonly statusCode = 400;
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'NotificationValidationError';
    this.field = field;
  }
}

export const CHANNEL_TYPE_METADATA: ChannelTypeMetadata[] = [
  {
    channelType: 'slack',
    label: 'Slack',
    description: 'Send rich Block Kit incident cards to a Slack Incoming Webhook.',
    fields: [
      {
        name: 'webhookUrl',
        label: 'Webhook URL',
        type: 'url',
        required: true,
        secret: true,
        placeholder: 'https://hooks.slack.com/services/WORKSPACE/CHANNEL/TOKEN',
        helpText: 'Incoming Webhook URL or ${env:SLACK_WEBHOOK_URL}.',
      },
      {
        name: 'channel',
        label: 'Channel Override',
        type: 'text',
        required: false,
        secret: false,
        placeholder: '#alerts-prod',
        helpText: 'Optional target channel override.',
      },
      {
        name: 'username',
        label: 'Bot Username',
        type: 'text',
        required: false,
        secret: false,
        placeholder: 'PulseGrid Alerts',
      },
      {
        name: 'iconEmoji',
        label: 'Icon Emoji',
        type: 'text',
        required: false,
        secret: false,
        placeholder: ':rotating_light:',
      },
    ],
  },
  {
    channelType: 'teams',
    label: 'Microsoft Teams',
    description: 'Deliver Adaptive Card v1.4 notifications to a Teams channel webhook.',
    fields: [
      {
        name: 'webhookUrl',
        label: 'Webhook URL',
        type: 'url',
        required: true,
        secret: true,
        placeholder: 'https://example.webhook.office.com/webhookb2/HOOK_ID',
        helpText: 'Teams Incoming Webhook / Workflow URL or ${env:TEAMS_WEBHOOK_URL}.',
      },
    ],
  },
  {
    channelType: 'discord',
    label: 'Discord',
    description: 'Post severity-colored Discord Embed alerts to a Discord Webhook.',
    fields: [
      {
        name: 'webhookUrl',
        label: 'Webhook URL',
        type: 'url',
        required: true,
        secret: true,
        placeholder: 'https://discord.com/api/webhooks/CHANNEL_ID/WEBHOOK_TOKEN',
        helpText: 'Discord channel webhook URL or ${env:DISCORD_WEBHOOK_URL}.',
      },
      {
        name: 'username',
        label: 'Bot Username',
        type: 'text',
        required: false,
        secret: false,
        placeholder: 'PulseGrid Alerts',
      },
    ],
  },
  {
    channelType: 'google_chat',
    label: 'Google Chat',
    description: 'Send Google Chat Cards v2 notifications via Space Incoming Webhook.',
    fields: [
      {
        name: 'webhookUrl',
        label: 'Webhook URL',
        type: 'url',
        required: true,
        secret: true,
        placeholder: 'https://chat.googleapis.com/v1/spaces/SPACE_ID/messages?key=KEY&token=TOKEN',
        helpText: 'Google Chat Space webhook URL or ${env:GCHAT_WEBHOOK_URL}.',
      },
    ],
  },
  {
    channelType: 'telegram',
    label: 'Telegram',
    description: 'Send formatted alert messages via Telegram Bot API sendMessage.',
    fields: [
      {
        name: 'botToken',
        label: 'Bot Token',
        type: 'password',
        required: true,
        secret: true,
        placeholder: '${env:TELEGRAM_BOT_TOKEN}',
        helpText: 'Telegram Bot API token from @BotFather or ${env:TELEGRAM_BOT_TOKEN}.',
      },
      {
        name: 'chatId',
        label: 'Chat ID',
        type: 'text',
        required: true,
        secret: false,
        placeholder: '-1001234567890',
        helpText: 'Target user, group, or channel chat ID.',
      },
      {
        name: 'parseMode',
        label: 'Parse Mode',
        type: 'select',
        required: false,
        secret: false,
        defaultValue: 'HTML',
        options: [
          { label: 'HTML', value: 'HTML' },
          { label: 'MarkdownV2', value: 'MarkdownV2' },
          { label: 'Markdown', value: 'Markdown' },
        ],
      },
      {
        name: 'apiBaseUrl',
        label: 'API Base URL',
        type: 'url',
        required: false,
        secret: false,
        placeholder: 'https://api.telegram.org',
        helpText: 'Optional custom Telegram Bot API base URL.',
      },
    ],
  },
  {
    channelType: 'pagerduty',
    label: 'PagerDuty',
    description: 'Trigger, acknowledge, and resolve incidents via PagerDuty Events API v2.',
    fields: [
      {
        name: 'routingKey',
        label: 'Integration / Routing Key',
        type: 'password',
        required: true,
        secret: true,
        placeholder: '${env:PAGERDUTY_ROUTING_KEY}',
        helpText: 'Events API v2 integration routing key.',
      },
      {
        name: 'eventsApiUrl',
        label: 'Events API URL',
        type: 'url',
        required: false,
        secret: false,
        placeholder: 'https://events.pagerduty.com/v2/enqueue',
        helpText: 'Optional custom Events API v2 endpoint URL.',
      },
      {
        name: 'dedupKeyPrefix',
        label: 'Dedup Key Prefix',
        type: 'text',
        required: false,
        secret: false,
        placeholder: 'pulsegrid',
        helpText: 'Prefix combined with incident ID for consistent trigger/ack/resolve.',
      },
    ],
  },
  {
    channelType: 'opsgenie',
    label: 'Opsgenie',
    description: 'Create, acknowledge, and close alerts via Opsgenie Alert API v2.',
    fields: [
      {
        name: 'apiKey',
        label: 'API Integration Key',
        type: 'password',
        required: true,
        secret: true,
        placeholder: '${env:OPSGENIE_API_KEY}',
        helpText: 'Opsgenie Alert API v2 integration key.',
      },
      {
        name: 'region',
        label: 'Region',
        type: 'select',
        required: false,
        secret: false,
        defaultValue: 'us',
        options: [
          { label: 'US (api.opsgenie.com)', value: 'us' },
          { label: 'EU (api.eu.opsgenie.com)', value: 'eu' },
        ],
      },
      {
        name: 'apiUrl',
        label: 'Custom API URL',
        type: 'url',
        required: false,
        secret: false,
        placeholder: 'https://api.opsgenie.com',
        helpText: 'Optional override for Opsgenie API base URL.',
      },
    ],
  },
  {
    channelType: 'email',
    label: 'Email (SMTP)',
    description: 'Send HTML + plain-text alert emails over SMTP via Nodemailer.',
    fields: [
      {
        name: 'host',
        label: 'SMTP Host',
        type: 'text',
        required: true,
        secret: false,
        placeholder: 'smtp.example.com',
      },
      {
        name: 'port',
        label: 'SMTP Port',
        type: 'number',
        required: true,
        secret: false,
        defaultValue: 587,
        placeholder: '587',
      },
      {
        name: 'secure',
        label: 'Use TLS (Port 465)',
        type: 'boolean',
        required: false,
        secret: false,
        defaultValue: false,
      },
      {
        name: 'user',
        label: 'SMTP Username',
        type: 'text',
        required: false,
        secret: false,
        placeholder: 'alerts@example.com',
      },
      {
        name: 'pass',
        label: 'SMTP Password',
        type: 'password',
        required: false,
        secret: true,
        placeholder: '${env:SMTP_PASSWORD}',
      },
      {
        name: 'from',
        label: 'From Address',
        type: 'text',
        required: true,
        secret: false,
        placeholder: 'PulseGrid Alerts <alerts@example.com>',
      },
      {
        name: 'to',
        label: 'Recipients',
        type: 'text',
        required: true,
        secret: false,
        placeholder: 'sre@example.com, oncall@example.com',
        helpText: 'Comma-separated email addresses or JSON array.',
      },
    ],
  },
  {
    channelType: 'webhook',
    label: 'Generic Webhook',
    description: 'Deliver signed JSON alert lifecycle payloads with optional HMAC-SHA256.',
    fields: [
      {
        name: 'url',
        label: 'Destination URL',
        type: 'url',
        required: true,
        secret: true,
        placeholder: 'https://hooks.example.com/pulsegrid',
        helpText: 'HTTP/HTTPS endpoint or ${env:WEBHOOK_URL}.',
      },
      {
        name: 'method',
        label: 'HTTP Method',
        type: 'select',
        required: false,
        secret: false,
        defaultValue: 'POST',
        options: [
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
        ],
      },
      {
        name: 'secret',
        label: 'HMAC-SHA256 Secret',
        type: 'password',
        required: false,
        secret: true,
        placeholder: '${env:WEBHOOK_HMAC_SECRET}',
        helpText: 'Signs body with X-PulseGrid-Signature: sha256=<hex>.',
      },
      {
        name: 'headers',
        label: 'Custom Headers (JSON)',
        type: 'text',
        required: false,
        secret: true,
        placeholder: '{"Authorization": "Bearer ${env:WEBHOOK_TOKEN}"}',
        helpText: 'Optional JSON object of additional HTTP headers.',
      },
    ],
  },
];

export const VALID_CHANNEL_TYPES = new Set<NotificationChannelType>(
  CHANNEL_TYPE_METADATA.map((m) => m.channelType)
);

class NotificationStore {
  public channels: NotificationChannel[] = [];
  public policies: NotificationPolicy[] = [];
  public silences: AlertSilence[] = [];
  public deliveries: NotificationDelivery[] = [];
  private loadedForPath: string | null = null;

  public getFilePath(): string {
    const dir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DATA_DIR;
    return path.join(dir, 'notifications.json');
  }

  public ensureLoaded(): void {
    const filePath = this.getFilePath();
    if (this.loadedForPath === filePath) return;
    this.reload();
  }

  public reload(): void {
    const filePath = this.getFilePath();
    this.loadedForPath = filePath;
    if (!fs.existsSync(filePath)) {
      this.channels = [];
      this.policies = [createSeedDefaultPolicy()];
      this.silences = [];
      this.deliveries = [];
      return;
    }

    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedNotificationsState>;
      this.channels = Array.isArray(parsed.channels) ? parsed.channels : [];
      this.policies = Array.isArray(parsed.policies)
        ? parsed.policies
        : [createSeedDefaultPolicy()];
      this.silences = Array.isArray(parsed.silences) ? parsed.silences : [];
      this.deliveries = Array.isArray(parsed.deliveries)
        ? parsed.deliveries.slice(0, MAX_DELIVERIES)
        : [];
    } catch {
      this.channels = [];
      this.policies = [createSeedDefaultPolicy()];
      this.silences = [];
      this.deliveries = [];
    }
  }

  public persist(): void {
    const filePath = this.getFilePath();
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });

    const payload: PersistedNotificationsState = {
      version: 1,
      savedAt: new Date().toISOString(),
      channels: this.channels,
      policies: this.policies,
      silences: this.silences,
      deliveries: this.deliveries.slice(0, MAX_DELIVERIES),
    };

    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, filePath);
    fs.chmodSync(filePath, 0o600);
    this.loadedForPath = filePath;
  }

  public appendDelivery(delivery: NotificationDelivery): void {
    this.ensureLoaded();
    this.deliveries.unshift(delivery);
    if (this.deliveries.length > MAX_DELIVERIES) {
      this.deliveries.length = MAX_DELIVERIES;
    }
    this.persist();
  }
}

export const notificationStore = new NotificationStore();

function createSeedDefaultPolicy(): NotificationPolicy {
  const now = new Date().toISOString();
  return {
    id: 'policy-default',
    name: 'Default Warning & Critical Routing',
    enabled: true,
    match: { severities: ['warning', 'critical'] },
    channelIds: [],
    includeDefaultChannels: true,
    notifyOn: ['firing', 'resolved'],
    repeatIntervalMin: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function containsEnvReference(value: string): boolean {
  ENV_VAR_PATTERN.lastIndex = 0;
  return ENV_VAR_PATTERN.test(value);
}

export function resolveEnvString(value: string): string {
  return value.replace(ENV_VAR_PATTERN, (_full, varName: string) => {
    const envVal = process.env[varName];
    if (envVal === undefined || envVal === '') {
      throw new MissingEnvVarError(varName);
    }
    return envVal;
  });
}

export function resolveChannelConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(config)) {
    if (typeof val === 'string') {
      out[key] = resolveEnvString(val);
    } else if (
      key === 'headers' &&
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val)
    ) {
      const resolvedHeaders: Record<string, string> = {};
      for (const [hk, hv] of Object.entries(val as Record<string, unknown>)) {
        if (typeof hv === 'string') {
          resolvedHeaders[hk] = resolveEnvString(hv);
        }
      }
      out[key] = resolvedHeaders;
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function maskSecretValue(value: string): string {
  if (!value) return '';
  if (containsEnvReference(value)) {
    return value;
  }
  if (value.length <= 4) {
    return MASK_SENTINEL;
  }
  return `****${value.slice(-4)}`;
}

export function maskWebhookUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (/^\$\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(rawUrl.trim())) {
    return rawUrl;
  }

  // Preserve ${env:...} segments intact while masking raw token tails
  const envTokens: string[] = [];
  const placeholderUrl = rawUrl.replace(ENV_VAR_PATTERN, (match) => {
    const idx = envTokens.push(match) - 1;
    return `__ENV_TOKEN_${idx}__`;
  });

  const restoreEnv = (str: string): string =>
    str.replace(/__ENV_TOKEN_(\d+)__/g, (_m, idxStr: string) => envTokens[Number(idxStr)] ?? '');

  try {
    const parsed = new URL(placeholderUrl);

    for (const [paramKey, paramVal] of parsed.searchParams.entries()) {
      if (paramVal.includes('__ENV_TOKEN_')) continue;
      if (SENSITIVE_QUERY_PARAMS.has(paramKey.toLowerCase())) {
        parsed.searchParams.set(paramKey, maskSecretValue(paramVal));
      }
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length >= 2) {
      const last = segments[segments.length - 1];
      if (!last.includes('__ENV_TOKEN_') && last.length >= 6) {
        segments[segments.length - 1] = maskSecretValue(last);
        parsed.pathname = `/${segments.join('/')}`;
      }
    }

    return restoreEnv(decodeURIComponent(parsed.toString()));
  } catch {
    return containsEnvReference(rawUrl) ? rawUrl : maskSecretValue(rawUrl);
  }
}

function maskHeaders(headers: Record<string, unknown>): Record<string, string> {
  const masked: Record<string, string> = {};
  for (const [hk, hv] of Object.entries(headers)) {
    if (typeof hv !== 'string') continue;
    if (SENSITIVE_HEADER_PATTERN.test(hk)) {
      if (containsEnvReference(hv)) {
        masked[hk] = hv;
      } else {
        const bearerMatch = /^Bearer\s+(.+)$/i.exec(hv);
        if (bearerMatch) {
          masked[hk] = `Bearer ${maskSecretValue(bearerMatch[1])}`;
        } else {
          masked[hk] = maskSecretValue(hv);
        }
      }
    } else {
      masked[hk] = hv;
    }
  }
  return masked;
}

export function maskChannel(channel: NotificationChannel): NotificationChannelMasked {
  const maskedConfig: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(channel.config)) {
    if (SECRET_CONFIG_KEYS.has(key) && typeof val === 'string') {
      maskedConfig[key] = maskSecretValue(val);
    } else if ((key === 'webhookUrl' || key === 'url') && typeof val === 'string') {
      maskedConfig[key] = maskWebhookUrl(val);
    } else if (
      key === 'headers' &&
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val)
    ) {
      maskedConfig[key] = maskHeaders(val as Record<string, unknown>);
    } else {
      maskedConfig[key] = val;
    }
  }

  return {
    ...channel,
    config: maskedConfig,
  };
}

export function listChannelsMasked(): NotificationChannelMasked[] {
  notificationStore.ensureLoaded();
  return notificationStore.channels.map(maskChannel);
}

function isMaskedSentinelMatch(incoming: unknown, existingRaw: unknown, maskFn: (s: string) => string): boolean {
  if (incoming === undefined) return true;
  if (typeof incoming !== 'string' || typeof existingRaw !== 'string') return false;
  if (incoming === MASK_SENTINEL) return true;
  if (incoming === maskFn(existingRaw)) return true;
  return false;
}

export function mergeChannelConfig(
  existingConfig: Record<string, unknown>,
  incomingConfig: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existingConfig };

  for (const [key, incomingVal] of Object.entries(incomingConfig)) {
    if (SECRET_CONFIG_KEYS.has(key)) {
      if (isMaskedSentinelMatch(incomingVal, existingConfig[key], maskSecretValue)) {
        continue;
      }
      if (incomingVal === '' || incomingVal === null) {
        delete merged[key];
      } else {
        merged[key] = incomingVal;
      }
      continue;
    }

    if (key === 'webhookUrl' || key === 'url') {
      if (isMaskedSentinelMatch(incomingVal, existingConfig[key], maskWebhookUrl)) {
        continue;
      }
      merged[key] = incomingVal;
      continue;
    }

    if (key === 'headers') {
      if (incomingVal === undefined) continue;
      if (incomingVal === null || typeof incomingVal !== 'object' || Array.isArray(incomingVal)) {
        continue;
      }
      const existingHeaders =
        existingConfig.headers && typeof existingConfig.headers === 'object' && !Array.isArray(existingConfig.headers)
          ? (existingConfig.headers as Record<string, unknown>)
          : {};
      const maskedExisting = maskHeaders(existingHeaders);
      const nextHeaders: Record<string, string> = {};
      for (const [hk, hv] of Object.entries(incomingVal as Record<string, unknown>)) {
        if (typeof hv !== 'string') continue;
        if (
          typeof existingHeaders[hk] === 'string' &&
          (hv === MASK_SENTINEL || hv === maskedExisting[hk])
        ) {
          nextHeaders[hk] = existingHeaders[hk] as string;
        } else {
          nextHeaders[hk] = hv;
        }
      }
      merged.headers = nextHeaders;
      continue;
    }

    if (incomingVal !== undefined) {
      merged[key] = incomingVal;
    }
  }

  return merged;
}

function getSaveTimeUrlToValidate(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!containsEnvReference(trimmed)) {
    return trimmed;
  }
  // If entire URL or scheme/host contains ${env:...}, validate at send time after interpolation
  const replaced = trimmed.replace(ENV_VAR_PATTERN, 'envplaceholder');
  try {
    const parsed = new URL(replaced);
    if (parsed.hostname.includes('envplaceholder')) {
      return null;
    }
    return replaced;
  } catch {
    // Starts with ${env:VAR} (no literal scheme yet) -> defer to send time
    if (/^\$\{env:[A-Za-z_][A-Za-z0-9_]*\}/.test(trimmed)) {
      return null;
    }
    return trimmed;
  }
}

export async function validateChannelConfig(
  channelType: NotificationChannelType,
  rawConfig: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!VALID_CHANNEL_TYPES.has(channelType)) {
    throw new NotificationValidationError(
      `Unsupported channelType: ${String(channelType)}`,
      'channelType'
    );
  }

  const config: Record<string, unknown> = { ...rawConfig };
  const meta = CHANNEL_TYPE_METADATA.find((m) => m.channelType === channelType)!;

  if (channelType === 'webhook' && typeof config.headers === 'string') {
    const trimmed = config.headers.trim();
    if (trimmed === '') {
      delete config.headers;
    } else {
      try {
        const parsedHeaders = JSON.parse(trimmed);
        if (!parsedHeaders || typeof parsedHeaders !== 'object' || Array.isArray(parsedHeaders)) {
          throw new Error('not object');
        }
        config.headers = parsedHeaders;
      } catch {
        throw new NotificationValidationError('headers must be a valid JSON object', 'headers');
      }
    }
  }

  if (channelType === 'email' && typeof config.port === 'string') {
    const parsedPort = Number(config.port);
    if (Number.isInteger(parsedPort)) {
      config.port = parsedPort;
    }
  }

  for (const field of meta.fields) {
    const val = config[field.name];
    if (field.required) {
      const missing =
        val === undefined ||
        val === null ||
        (typeof val === 'string' && val.trim() === '') ||
        (Array.isArray(val) && val.length === 0);
      if (missing) {
        throw new NotificationValidationError(`${field.label} is required`, field.name);
      }
    }
  }

  const urlFields = ['webhookUrl', 'url', 'eventsApiUrl', 'apiUrl', 'apiBaseUrl'];
  for (const fieldName of urlFields) {
    const raw = config[fieldName];
    if (raw === undefined || raw === null || raw === '') continue;
    if (typeof raw !== 'string') {
      throw new NotificationValidationError(`${fieldName} must be a string URL`, fieldName);
    }
    const candidate = getSaveTimeUrlToValidate(raw);
    if (candidate !== null) {
      try {
        await validateMonitorUrl(candidate);
      } catch (err) {
        if (err instanceof SsrfError) {
          throw err;
        }
        throw new NotificationValidationError(
          err instanceof Error ? err.message : `Invalid URL in ${fieldName}`,
          fieldName
        );
      }
    }
  }

  if (channelType === 'email') {
    const port = Number(config.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new NotificationValidationError('SMTP port must be an integer between 1 and 65535', 'port');
    }
    config.port = port;
    if (typeof config.to === 'string') {
      const trimmedTo = config.to.trim();
      if (trimmedTo.startsWith('[')) {
        try {
          const parsedTo = JSON.parse(trimmedTo);
          if (Array.isArray(parsedTo)) {
            config.to = parsedTo.map((item) => String(item).trim()).filter(Boolean);
          }
        } catch {
          // treat as comma-separated below
        }
      }
      if (typeof config.to === 'string') {
        const parts = config.to
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length === 0) {
          throw new NotificationValidationError('Recipients (to) must not be empty', 'to');
        }
        config.to = parts.length === 1 ? parts[0] : parts;
      }
    }
  }

  if (channelType === 'opsgenie' && config.region !== undefined && config.region !== '') {
    if (config.region !== 'us' && config.region !== 'eu') {
      throw new NotificationValidationError("Opsgenie region must be 'us' or 'eu'", 'region');
    }
  }

  if (channelType === 'webhook' && config.method !== undefined && config.method !== '') {
    const m = String(config.method).toUpperCase();
    if (m !== 'POST' && m !== 'PUT') {
      throw new NotificationValidationError("Webhook method must be 'POST' or 'PUT'", 'method');
    }
    config.method = m;
  }

  return config;
}

export async function createChannel(input: CreateChannelInput): Promise<NotificationChannel> {
  notificationStore.ensureLoaded();
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new NotificationValidationError('Channel name must be a non-empty string', 'name');
  }
  const validatedConfig = await validateChannelConfig(input.channelType, input.config ?? {});
  const now = new Date().toISOString();
  const channel: NotificationChannel = {
    id: `ch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: input.name.trim(),
    channelType: input.channelType,
    enabled: input.enabled ?? true,
    isDefault: input.isDefault ?? true,
    config: validatedConfig,
    createdAt: now,
    updatedAt: now,
  };
  notificationStore.channels.push(channel);
  notificationStore.persist();
  return channel;
}

export async function updateChannel(
  channelId: string,
  input: UpdateChannelInput
): Promise<NotificationChannel | null> {
  notificationStore.ensureLoaded();
  const idx = notificationStore.channels.findIndex((c) => c.id === channelId);
  if (idx < 0) return null;

  const existing = notificationStore.channels[idx];
  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) {
    throw new NotificationValidationError('Channel name must be a non-empty string', 'name');
  }

  const mergedConfig =
    input.config && typeof input.config === 'object'
      ? mergeChannelConfig(existing.config, input.config)
      : { ...existing.config };

  const validatedConfig = await validateChannelConfig(existing.channelType, mergedConfig);
  const updated: NotificationChannel = {
    ...existing,
    name: nextName,
    enabled: input.enabled ?? existing.enabled,
    isDefault: input.isDefault ?? existing.isDefault,
    config: validatedConfig,
    updatedAt: new Date().toISOString(),
  };

  notificationStore.channels[idx] = updated;
  notificationStore.persist();
  return updated;
}

export function deleteChannel(channelId: string): boolean {
  notificationStore.ensureLoaded();
  const idx = notificationStore.channels.findIndex((c) => c.id === channelId);
  if (idx < 0) return false;
  notificationStore.channels.splice(idx, 1);
  // Remove channel references from policies
  for (const policy of notificationStore.policies) {
    policy.channelIds = policy.channelIds.filter((id) => id !== channelId);
  }
  notificationStore.persist();
  return true;
}

export function listPolicies(): NotificationPolicy[] {
  notificationStore.ensureLoaded();
  return notificationStore.policies;
}

export function createPolicy(input: CreatePolicyInput): NotificationPolicy {
  notificationStore.ensureLoaded();
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new NotificationValidationError('Policy name must be a non-empty string', 'name');
  }
  const now = new Date().toISOString();
  const notifyOn =
    Array.isArray(input.notifyOn) && input.notifyOn.length > 0
      ? input.notifyOn
      : (['firing', 'resolved'] as NotificationPolicy['notifyOn']);

  const policy: NotificationPolicy = {
    id: `pol-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: input.name.trim(),
    enabled: input.enabled ?? true,
    match: input.match ?? {},
    channelIds: Array.isArray(input.channelIds) ? [...input.channelIds] : [],
    includeDefaultChannels: input.includeDefaultChannels ?? false,
    notifyOn,
    repeatIntervalMin:
      typeof input.repeatIntervalMin === 'number' && input.repeatIntervalMin >= 0
        ? input.repeatIntervalMin
        : 0,
    createdAt: now,
    updatedAt: now,
  };

  notificationStore.policies.push(policy);
  notificationStore.persist();
  return policy;
}

export function updatePolicy(
  policyId: string,
  input: UpdatePolicyInput
): NotificationPolicy | null {
  notificationStore.ensureLoaded();
  const idx = notificationStore.policies.findIndex((p) => p.id === policyId);
  if (idx < 0) return null;

  const existing = notificationStore.policies[idx];
  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) {
    throw new NotificationValidationError('Policy name must be a non-empty string', 'name');
  }

  const updated: NotificationPolicy = {
    ...existing,
    name: nextName,
    enabled: input.enabled ?? existing.enabled,
    match: input.match !== undefined ? input.match : existing.match,
    channelIds: input.channelIds !== undefined ? [...input.channelIds] : existing.channelIds,
    includeDefaultChannels:
      input.includeDefaultChannels !== undefined
        ? input.includeDefaultChannels
        : existing.includeDefaultChannels,
    notifyOn:
      input.notifyOn !== undefined && input.notifyOn.length > 0
        ? input.notifyOn
        : existing.notifyOn,
    repeatIntervalMin:
      input.repeatIntervalMin !== undefined && input.repeatIntervalMin >= 0
        ? input.repeatIntervalMin
        : existing.repeatIntervalMin,
    updatedAt: new Date().toISOString(),
  };

  notificationStore.policies[idx] = updated;
  notificationStore.persist();
  return updated;
}

export function deletePolicy(policyId: string): boolean {
  notificationStore.ensureLoaded();
  const idx = notificationStore.policies.findIndex((p) => p.id === policyId);
  if (idx < 0) return false;
  notificationStore.policies.splice(idx, 1);
  notificationStore.persist();
  return true;
}

export function listSilences(): AlertSilence[] {
  notificationStore.ensureLoaded();
  return notificationStore.silences;
}

function normalizeSilenceMatch(rawMatch?: AlertSilenceMatch): AlertSilenceMatch {
  const match: AlertSilenceMatch = {};
  if (rawMatch?.service && typeof rawMatch.service === 'string' && rawMatch.service.trim() !== '') {
    match.service = rawMatch.service.trim();
  }
  if (rawMatch?.severity) {
    match.severity = rawMatch.severity;
  }
  if (rawMatch?.ruleId && typeof rawMatch.ruleId === 'string' && rawMatch.ruleId.trim() !== '') {
    match.ruleId = rawMatch.ruleId.trim();
  }
  if (rawMatch?.labels && typeof rawMatch.labels === 'object' && !Array.isArray(rawMatch.labels)) {
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawMatch.labels)) {
      if (k.trim() !== '' && typeof v === 'string') {
        labels[k.trim()] = v;
      }
    }
    if (Object.keys(labels).length > 0) {
      match.labels = labels;
    }
  }
  return match;
}

export interface UpdateSilenceInput {
  name?: string;
  reason?: string;
  match?: AlertSilenceMatch;
  startsAt?: string;
  endsAt?: string;
  durationMinutes?: number;
}

export function createSilence(input: CreateSilenceInput): AlertSilence {
  notificationStore.ensureLoaded();
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new NotificationValidationError('Silence name must be a non-empty string', 'name');
  }

  const nowMs = Date.now();
  const startsAtMs = input.startsAt ? Date.parse(input.startsAt) : nowMs;
  if (!Number.isFinite(startsAtMs)) {
    throw new NotificationValidationError('startsAt must be a valid ISO timestamp', 'startsAt');
  }

  let endsAtMs: number;
  if (input.endsAt) {
    endsAtMs = Date.parse(input.endsAt);
  } else if (typeof input.durationMinutes === 'number' && input.durationMinutes > 0) {
    endsAtMs = startsAtMs + input.durationMinutes * 60_000;
  } else {
    throw new NotificationValidationError(
      'Either endsAt or positive durationMinutes is required',
      'endsAt'
    );
  }

  if (!Number.isFinite(endsAtMs) || endsAtMs <= startsAtMs) {
    throw new NotificationValidationError('endsAt must be after startsAt', 'endsAt');
  }

  const match = normalizeSilenceMatch(input.match);

  const silence: AlertSilence = {
    id: `sil-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: input.name.trim(),
    ...(input.reason ? { reason: input.reason.trim() } : {}),
    ...(input.createdBy ? { createdBy: input.createdBy.trim() } : {}),
    match,
    startsAt: new Date(startsAtMs).toISOString(),
    endsAt: new Date(endsAtMs).toISOString(),
    createdAt: new Date(nowMs).toISOString(),
  };

  notificationStore.silences.unshift(silence);
  notificationStore.persist();
  return silence;
}

export function updateSilence(silenceId: string, input: UpdateSilenceInput): AlertSilence | null {
  notificationStore.ensureLoaded();
  const idx = notificationStore.silences.findIndex((s) => s.id === silenceId);
  if (idx < 0) return null;

  const existing = notificationStore.silences[idx];

  let name = existing.name;
  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || input.name.trim() === '') {
      throw new NotificationValidationError('Silence name must be a non-empty string', 'name');
    }
    name = input.name.trim();
  }

  let reason = existing.reason;
  if (input.reason !== undefined) {
    if (typeof input.reason !== 'string') {
      throw new NotificationValidationError('Silence reason must be a string', 'reason');
    }
    const trimmedReason = input.reason.trim();
    reason = trimmedReason === '' ? undefined : trimmedReason;
  }

  const startsAtMs =
    input.startsAt !== undefined ? Date.parse(input.startsAt) : Date.parse(existing.startsAt);
  if (!Number.isFinite(startsAtMs)) {
    throw new NotificationValidationError('startsAt must be a valid ISO timestamp', 'startsAt');
  }

  let endsAtMs: number;
  if (input.endsAt !== undefined) {
    endsAtMs = Date.parse(input.endsAt);
    if (!Number.isFinite(endsAtMs)) {
      throw new NotificationValidationError('endsAt must be a valid ISO timestamp', 'endsAt');
    }
  } else if (typeof input.durationMinutes === 'number' && Number.isFinite(input.durationMinutes) && input.durationMinutes > 0) {
    endsAtMs = startsAtMs + input.durationMinutes * 60_000;
  } else if (input.durationMinutes !== undefined) {
    throw new NotificationValidationError('durationMinutes must be a positive number', 'durationMinutes');
  } else {
    endsAtMs = Date.parse(existing.endsAt);
  }

  if (!Number.isFinite(endsAtMs) || endsAtMs <= startsAtMs) {
    throw new NotificationValidationError('endsAt must be after startsAt', 'endsAt');
  }

  const match = input.match !== undefined ? normalizeSilenceMatch(input.match) : existing.match;

  const updated: AlertSilence = {
    id: existing.id,
    name,
    ...(reason !== undefined ? { reason } : {}),
    ...(existing.createdBy !== undefined ? { createdBy: existing.createdBy } : {}),
    match,
    startsAt: new Date(startsAtMs).toISOString(),
    endsAt: new Date(endsAtMs).toISOString(),
    createdAt: existing.createdAt,
  };

  notificationStore.silences[idx] = updated;
  notificationStore.persist();
  return updated;
}

export function deleteSilence(silenceId: string): boolean {
  notificationStore.ensureLoaded();
  const idx = notificationStore.silences.findIndex((s) => s.id === silenceId);
  if (idx < 0) return false;
  notificationStore.silences.splice(idx, 1);
  notificationStore.persist();
  return true;
}

export function isSilenceActive(silence: AlertSilence, nowMs = Date.now()): boolean {
  const start = Date.parse(silence.startsAt);
  const end = Date.parse(silence.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && start <= nowMs && nowMs <= end;
}

export function doesSilenceMatchIncident(
  silence: AlertSilence,
  incident: {
    service: string;
    severity: string;
    ruleId: string;
    labels?: Record<string, string>;
  }
): boolean {
  const { service, severity, ruleId, labels } = silence.match;
  if (service && service !== '*' && service !== incident.service) {
    return false;
  }
  if (severity && severity !== '*' && severity !== incident.severity) {
    return false;
  }
  if (ruleId && ruleId !== '*' && ruleId !== incident.ruleId) {
    return false;
  }
  if (labels && Object.keys(labels).length > 0) {
    const incLabels = incident.labels ?? {};
    for (const [k, v] of Object.entries(labels)) {
      if (v !== '*' && incLabels[k] !== v) {
        return false;
      }
    }
  }
  return true;
}

export function isSilenced(incident: {
  service: string;
  severity: string;
  ruleId: string;
  labels?: Record<string, string>;
}): boolean {
  notificationStore.ensureLoaded();
  const nowMs = Date.now();
  return notificationStore.silences.some(
    (silence) => isSilenceActive(silence, nowMs) && doesSilenceMatchIncident(silence, incident)
  );
}

export function getDeliveriesForIncident(incidentId: string): NotificationDelivery[] {
  notificationStore.ensureLoaded();
  return notificationStore.deliveries.filter((d) => d.incidentId === incidentId);
}

export function queryDeliveries(filters?: {
  channelId?: string;
  incidentId?: string;
  status?: string;
  limit?: number;
}): NotificationDelivery[] {
  notificationStore.ensureLoaded();
  let items = notificationStore.deliveries;
  if (filters?.channelId) {
    items = items.filter((d) => d.channelId === filters.channelId);
  }
  if (filters?.incidentId) {
    items = items.filter((d) => d.incidentId === filters.incidentId);
  }
  if (filters?.status) {
    items = items.filter((d) => d.status === filters.status);
  }
  const limit =
    typeof filters?.limit === 'number' && Number.isFinite(filters.limit) && filters.limit > 0
      ? Math.min(Math.floor(filters.limit), MAX_DELIVERIES)
      : 100;
  return items.slice(0, limit);
}

export function getNotificationStats(): NotificationStats {
  notificationStore.ensureLoaded();
  const byChannelType: NotificationStats['byChannelType'] = {};
  let sent = 0;
  let failed = 0;
  let suppressed = 0;
  let rateLimited = 0;

  for (const d of notificationStore.deliveries) {
    if (!byChannelType[d.channelType]) {
      byChannelType[d.channelType] = { sent: 0, failed: 0, suppressed: 0, rateLimited: 0 };
    }
    if (d.status === 'sent') {
      sent += 1;
      byChannelType[d.channelType].sent += 1;
    } else if (d.status === 'failed') {
      failed += 1;
      byChannelType[d.channelType].failed += 1;
    } else if (d.status === 'suppressed') {
      suppressed += 1;
      byChannelType[d.channelType].suppressed += 1;
    } else if (d.status === 'rate_limited') {
      rateLimited += 1;
      byChannelType[d.channelType].rateLimited += 1;
    }
  }

  const nowMs = Date.now();
  return {
    totalDeliveries: notificationStore.deliveries.length,
    sent,
    failed,
    suppressed,
    rateLimited,
    byChannelType,
    activeSilences: notificationStore.silences.filter((s) => isSilenceActive(s, nowMs)).length,
    enabledChannels: notificationStore.channels.filter((c) => c.enabled).length,
    totalChannels: notificationStore.channels.length,
    totalPolicies: notificationStore.policies.length,
  };
}
