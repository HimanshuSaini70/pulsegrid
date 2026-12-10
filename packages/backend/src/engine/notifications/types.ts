import type { AlertIncident, AlertRule, AlertSeverity } from '../../types.js';

export type NotificationChannelType =
  | 'slack'
  | 'teams'
  | 'discord'
  | 'google_chat'
  | 'telegram'
  | 'pagerduty'
  | 'opsgenie'
  | 'email'
  | 'webhook';

export type AlertLifecycleEventType = 'firing' | 'acknowledged' | 'resolved';

export type NotificationIncident = AlertIncident & {
  assignedTo?: string;
  silenced?: boolean;
  notificationCount?: number;
};

export interface AlertLifecycleEvent {
  type: AlertLifecycleEventType;
  incident: NotificationIncident;
  rule?: AlertRule;
  previousStatus?: string;
}

export interface SlackChannelConfig {
  webhookUrl: string;
  channel?: string;
  username?: string;
  iconEmoji?: string;
}

export interface TeamsChannelConfig {
  webhookUrl: string;
}

export interface DiscordChannelConfig {
  webhookUrl: string;
  username?: string;
}

export interface GoogleChatChannelConfig {
  webhookUrl: string;
}

export interface TelegramChannelConfig {
  botToken: string;
  chatId: string;
  parseMode?: 'HTML' | 'Markdown' | 'MarkdownV2';
  apiBaseUrl?: string;
}

export interface PagerDutyChannelConfig {
  routingKey: string;
  eventsApiUrl?: string;
  dedupKeyPrefix?: string;
}

export interface OpsgenieChannelConfig {
  apiKey: string;
  region?: 'us' | 'eu';
  apiUrl?: string;
}

export interface EmailChannelConfig {
  host: string;
  port: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from: string;
  to: string | string[];
}

export interface WebhookChannelConfig {
  url: string;
  secret?: string;
  headers?: Record<string, string>;
  method?: 'POST' | 'PUT';
}

export type ChannelConfig =
  | SlackChannelConfig
  | TeamsChannelConfig
  | DiscordChannelConfig
  | GoogleChatChannelConfig
  | TelegramChannelConfig
  | PagerDutyChannelConfig
  | OpsgenieChannelConfig
  | EmailChannelConfig
  | WebhookChannelConfig;

export interface NotificationChannel {
  id: string;
  name: string;
  channelType: NotificationChannelType;
  enabled: boolean;
  isDefault: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type NotificationChannelMasked = NotificationChannel;

export interface CreateChannelInput {
  name: string;
  channelType: NotificationChannelType;
  enabled?: boolean;
  isDefault?: boolean;
  config: Record<string, unknown>;
}

export interface UpdateChannelInput {
  name?: string;
  enabled?: boolean;
  isDefault?: boolean;
  config?: Record<string, unknown>;
}

export interface NotificationPolicyMatch {
  severities?: AlertSeverity[];
  services?: string[];
  ruleIds?: string[];
  labelMatch?: Record<string, string>;
}

export interface NotificationPolicy {
  id: string;
  name: string;
  enabled: boolean;
  match: NotificationPolicyMatch;
  channelIds: string[];
  includeDefaultChannels?: boolean;
  notifyOn: AlertLifecycleEventType[];
  repeatIntervalMin: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePolicyInput {
  name: string;
  enabled?: boolean;
  match?: NotificationPolicyMatch;
  channelIds?: string[];
  includeDefaultChannels?: boolean;
  notifyOn?: AlertLifecycleEventType[];
  repeatIntervalMin?: number;
}

export interface UpdatePolicyInput {
  name?: string;
  enabled?: boolean;
  match?: NotificationPolicyMatch;
  channelIds?: string[];
  includeDefaultChannels?: boolean;
  notifyOn?: AlertLifecycleEventType[];
  repeatIntervalMin?: number;
}

export interface AlertSilenceMatch {
  service?: string;
  severity?: AlertSeverity | '*';
  ruleId?: string;
  labels?: Record<string, string>;
}

export interface AlertSilence {
  id: string;
  name: string;
  reason?: string;
  createdBy?: string;
  match: AlertSilenceMatch;
  startsAt: string;
  endsAt: string;
  createdAt: string;
}

export interface CreateSilenceInput {
  name: string;
  reason?: string;
  createdBy?: string;
  match?: AlertSilenceMatch;
  startsAt?: string;
  endsAt?: string;
  durationMinutes?: number;
}

export type NotificationDeliveryStatus = 'sent' | 'failed' | 'suppressed' | 'rate_limited';

export interface NotificationDelivery {
  id: string;
  incidentId: string;
  incidentName?: string;
  service?: string;
  severity?: AlertSeverity;
  eventType: AlertLifecycleEventType | 'test';
  channelId: string;
  channelName: string;
  channelType: NotificationChannelType;
  policyId?: string;
  status: NotificationDeliveryStatus;
  reason?: string;
  attempts: number;
  statusCode?: number;
  error?: string;
  durationMs?: number;
  isTest?: boolean;
  timestamp: string;
}

export interface ChannelFieldSchema {
  name: string;
  label: string;
  type: 'text' | 'password' | 'url' | 'number' | 'select' | 'boolean';
  required: boolean;
  secret: boolean;
  placeholder?: string;
  helpText?: string;
  options?: Array<{ label: string; value: string }>;
  defaultValue?: string | number | boolean;
}

export interface ChannelTypeMetadata {
  channelType: NotificationChannelType;
  label: string;
  description: string;
  fields: ChannelFieldSchema[];
}

export interface NotificationStats {
  totalDeliveries: number;
  sent: number;
  failed: number;
  suppressed: number;
  rateLimited: number;
  byChannelType: Record<string, { sent: number; failed: number; suppressed: number; rateLimited: number }>;
  activeSilences: number;
  enabledChannels: number;
  totalChannels: number;
  totalPolicies: number;
}

export interface PersistedNotificationsState {
  version: 1;
  savedAt: string;
  channels: NotificationChannel[];
  policies: NotificationPolicy[];
  silences: AlertSilence[];
  deliveries: NotificationDelivery[];
}
