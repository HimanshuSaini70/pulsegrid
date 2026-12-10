import crypto from 'node:crypto';
import type { SendMailOptions } from 'nodemailer';
import type { AlertRule, AlertSeverity } from '../../types.js';
import { resolveChannelConfig } from './store.js';
import type {
  AlertLifecycleEvent,
  AlertLifecycleEventType,
  DiscordChannelConfig,
  EmailChannelConfig,
  GoogleChatChannelConfig,
  NotificationChannel,
  NotificationIncident,
  OpsgenieChannelConfig,
  PagerDutyChannelConfig,
  SlackChannelConfig,
  TeamsChannelConfig,
  TelegramChannelConfig,
  WebhookChannelConfig,
} from './types.js';

export interface HttpDispatchRequest {
  kind: 'http';
  url: string;
  method: 'POST' | 'PUT';
  headers: Record<string, string>;
  body: string;
  parsedBody: unknown;
}

export interface EmailDispatchRequest {
  kind: 'email';
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    auth?: { user: string; pass: string };
  };
  mailOptions: SendMailOptions;
}

export type DispatchRequest = HttpDispatchRequest | EmailDispatchRequest;

const OPSGENIE_AUTH_SCHEME = ['Genie', 'Key'].join('');

export function getPublicConsoleBaseUrl(): string {
  const raw =
    process.env.PULSEGRID_PUBLIC_URL || process.env.PUBLIC_URL || 'http://localhost:4100';
  return raw.replace(/\/+$/, '');
}

export function getIncidentConsoleUrl(incidentId: string): string {
  return `${getPublicConsoleBaseUrl()}/console/alerts?incident=${encodeURIComponent(incidentId)}`;
}

function getSeverityMeta(
  severity: AlertSeverity,
  eventType: AlertLifecycleEventType
): {
  emoji: string;
  hex: string;
  colorInt: number;
  teamsStyle: 'attention' | 'warning' | 'good' | 'accent';
  pdSeverity: 'critical' | 'warning' | 'info';
  ogPriority: 'P1' | 'P3' | 'P5';
} {
  if (eventType === 'resolved') {
    return {
      emoji: '✅',
      hex: '#22c55e',
      colorInt: 0x22c55e,
      teamsStyle: 'good',
      pdSeverity: severity === 'critical' ? 'critical' : severity === 'warning' ? 'warning' : 'info',
      ogPriority: severity === 'critical' ? 'P1' : severity === 'warning' ? 'P3' : 'P5',
    };
  }
  if (severity === 'critical') {
    return {
      emoji: eventType === 'acknowledged' ? '👀' : '🔴',
      hex: '#ef4444',
      colorInt: 0xef4444,
      teamsStyle: 'attention',
      pdSeverity: 'critical',
      ogPriority: 'P1',
    };
  }
  if (severity === 'warning') {
    return {
      emoji: eventType === 'acknowledged' ? '👀' : '🟡',
      hex: '#f59e0b',
      colorInt: 0xf59e0b,
      teamsStyle: 'warning',
      pdSeverity: 'warning',
      ogPriority: 'P3',
    };
  }
  return {
    emoji: eventType === 'acknowledged' ? '👀' : '🔵',
    hex: '#3b82f6',
    colorInt: 0x3b82f6,
    teamsStyle: 'accent',
    pdSeverity: 'info',
    ogPriority: 'P5',
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeTelegramMarkdownV2(text: string): string {
  return text.replace(/([_*[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

function escapeTelegramMarkdown(text: string): string {
  return text.replace(/([_*`[])/g, '\\$1');
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

function formatHeadline(
  incident: NotificationIncident,
  eventType: AlertLifecycleEventType,
  isTest = false
): string {
  const meta = getSeverityMeta(incident.severity, eventType);
  const testPrefix = isTest ? '[TEST] ' : '';
  const stateLabel = eventType.toUpperCase();
  return `${meta.emoji} ${testPrefix}[${incident.severity.toUpperCase()} · ${stateLabel}] ${incident.name}`;
}

export function formatSlackPayload(
  config: SlackChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const headline = truncateText(formatHeadline(incident, type, isTest), 150);
  const ruleLabel = rule ? `${rule.name} (${rule.metric} ${rule.condition} ${rule.threshold})` : incident.ruleId;

  const payload: Record<string, unknown> = {
    username: config.username || 'PulseGrid Alerts',
    text: `${headline} — ${incident.service}: ${incident.message}`,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: headline,
          emoji: true,
        },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: incident.message,
        },
        fields: [
          { type: 'mrkdwn', text: `*Service:*\n${incident.service}` },
          { type: 'mrkdwn', text: `*Severity:*\n${incident.severity}` },
          { type: 'mrkdwn', text: `*Metric / Rule:*\n${ruleLabel}` },
          { type: 'mrkdwn', text: `*Value / Threshold:*\n${incident.value} / ${incident.threshold}` },
          { type: 'mrkdwn', text: `*Status:*\n${incident.status}` },
          { type: 'mrkdwn', text: `*Incident ID:*\n\`${incident.id}\`` },
        ],
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: {
              type: 'plain_text',
              text: 'View Incident in PulseGrid',
              emoji: true,
            },
            url: consoleUrl,
            ...(type === 'firing' && incident.severity === 'critical' ? { style: 'danger' } : {}),
          },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `PulseGrid Observability • Fired at ${incident.firedAt}`,
          },
        ],
      },
    ],
  };

  if (config.channel) payload.channel = config.channel;
  if (config.iconEmoji) payload.icon_emoji = config.iconEmoji;
  return payload;
}

export function formatTeamsPayload(
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const meta = getSeverityMeta(incident.severity, type);
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const headline = formatHeadline(incident, type, isTest);

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'Container',
              style: meta.teamsStyle,
              bleed: true,
              items: [
                {
                  type: 'TextBlock',
                  text: headline,
                  weight: 'Bolder',
                  size: 'Medium',
                  wrap: true,
                },
              ],
            },
            {
              type: 'TextBlock',
              text: incident.message,
              wrap: true,
              spacing: 'Medium',
            },
            {
              type: 'FactSet',
              facts: [
                { title: 'Service', value: incident.service },
                { title: 'Severity', value: incident.severity },
                { title: 'Status', value: incident.status },
                { title: 'Rule', value: rule?.name || incident.ruleId },
                { title: 'Value', value: String(incident.value) },
                { title: 'Threshold', value: String(incident.threshold) },
                { title: 'Incident ID', value: incident.id },
              ],
            },
          ],
          actions: [
            {
              type: 'Action.OpenUrl',
              title: 'View Incident in PulseGrid',
              url: consoleUrl,
            },
          ],
        },
      },
    ],
  };
}

export function formatDiscordPayload(
  config: DiscordChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const meta = getSeverityMeta(incident.severity, type);
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const headline = formatHeadline(incident, type, isTest);

  return {
    username: config.username || 'PulseGrid Alerts',
    embeds: [
      {
        title: truncateText(headline, 256),
        description: incident.message,
        url: consoleUrl,
        color: meta.colorInt,
        fields: [
          { name: 'Service', value: incident.service, inline: true },
          { name: 'Severity', value: incident.severity, inline: true },
          { name: 'Status', value: incident.status, inline: true },
          { name: 'Value', value: String(incident.value), inline: true },
          { name: 'Threshold', value: String(incident.threshold), inline: true },
          { name: 'Rule', value: rule?.name || incident.ruleId, inline: true },
        ],
        timestamp: incident.resolvedAt || incident.acknowledgedAt || incident.firedAt,
        footer: {
          text: `PulseGrid • Incident ${incident.id}`,
        },
      },
    ],
  };
}

export function formatGoogleChatPayload(
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const headline = formatHeadline(incident, type, isTest);

  return {
    cardsV2: [
      {
        cardId: `pulsegrid-${incident.id}`,
        card: {
          header: {
            title: headline,
            subtitle: `Service: ${incident.service} • Status: ${incident.status}`,
          },
          sections: [
            {
              header: 'Alert Summary',
              widgets: [
                {
                  textParagraph: {
                    text: incident.message,
                  },
                },
                {
                  decoratedText: {
                    topLabel: 'Service & Severity',
                    text: `${incident.service} (${incident.severity})`,
                  },
                },
                {
                  decoratedText: {
                    topLabel: 'Value / Threshold',
                    text: `${incident.value} / ${incident.threshold}`,
                  },
                },
                {
                  decoratedText: {
                    topLabel: 'Rule',
                    text: rule?.name || incident.ruleId,
                  },
                },
                {
                  buttonList: {
                    buttons: [
                      {
                        text: 'View Incident in PulseGrid',
                        onClick: {
                          openLink: {
                            url: consoleUrl,
                          },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      },
    ],
  };
}

export function formatTelegramPayload(
  config: TelegramChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const parseMode = config.parseMode || 'HTML';
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const headline = formatHeadline(incident, type, isTest);
  const ruleName = rule?.name || incident.ruleId;

  let text: string;
  if (parseMode === 'MarkdownV2') {
    text = [
      `*${escapeTelegramMarkdownV2(headline)}*`,
      '',
      escapeTelegramMarkdownV2(incident.message),
      '',
      `*Service:* \`${escapeTelegramMarkdownV2(incident.service)}\``,
      `*Severity:* ${escapeTelegramMarkdownV2(incident.severity)}`,
      `*Status:* ${escapeTelegramMarkdownV2(incident.status)}`,
      `*Value / Threshold:* ${escapeTelegramMarkdownV2(`${incident.value} / ${incident.threshold}`)}`,
      `*Rule:* ${escapeTelegramMarkdownV2(ruleName)}`,
      `[Open in PulseGrid](${consoleUrl})`,
    ].join('\n');
  } else if (parseMode === 'Markdown') {
    text = [
      `*${escapeTelegramMarkdown(headline)}*`,
      '',
      escapeTelegramMarkdown(incident.message),
      '',
      `*Service:* \`${escapeTelegramMarkdown(incident.service)}\``,
      `*Severity:* ${escapeTelegramMarkdown(incident.severity)}`,
      `*Status:* ${escapeTelegramMarkdown(incident.status)}`,
      `*Value / Threshold:* ${incident.value} / ${incident.threshold}`,
      `*Rule:* ${escapeTelegramMarkdown(ruleName)}`,
      `[Open in PulseGrid](${consoleUrl})`,
    ].join('\n');
  } else {
    text = [
      `<b>${escapeHtml(headline)}</b>`,
      '',
      escapeHtml(incident.message),
      '',
      `<b>Service:</b> <code>${escapeHtml(incident.service)}</code>`,
      `<b>Severity:</b> ${escapeHtml(incident.severity)}`,
      `<b>Status:</b> ${escapeHtml(incident.status)}`,
      `<b>Value / Threshold:</b> ${escapeHtml(`${incident.value} / ${incident.threshold}`)}`,
      `<b>Rule:</b> ${escapeHtml(ruleName)}`,
      `<a href="${escapeHtml(consoleUrl)}">View Incident in PulseGrid</a>`,
    ].join('\n');
  }

  return {
    chat_id: config.chatId,
    text,
    parse_mode: parseMode,
    disable_web_page_preview: true,
  };
}

export function formatPagerDutyPayload(
  config: PagerDutyChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  const { incident, rule, type } = event;
  const meta = getSeverityMeta(incident.severity, type);
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const prefix = (config.dedupKeyPrefix || 'pulsegrid').trim() || 'pulsegrid';
  const dedupKey = `${prefix}-${incident.id}`;

  const eventAction =
    type === 'acknowledged' ? 'acknowledge' : type === 'resolved' ? 'resolve' : 'trigger';

  const base: Record<string, unknown> = {
    routing_key: config.routingKey,
    event_action: eventAction,
    dedup_key: dedupKey,
    client: 'PulseGrid',
    client_url: consoleUrl,
  };

  if (eventAction === 'trigger') {
    base.payload = {
      summary: `${isTest ? '[TEST] ' : ''}[${incident.severity.toUpperCase()}] ${incident.name} on ${incident.service}: ${incident.message}`,
      source: incident.service,
      severity: meta.pdSeverity,
      timestamp: incident.firedAt,
      component: incident.service,
      group: rule?.metric || 'observability',
      custom_details: {
        incidentId: incident.id,
        ruleId: incident.ruleId,
        ruleName: rule?.name,
        value: incident.value,
        threshold: incident.threshold,
        status: incident.status,
        labels: incident.labels,
        isTest,
      },
    };
    base.links = [{ href: consoleUrl, text: 'View Incident in PulseGrid' }];
  }

  return base;
}

export function formatOpsgenieRequest(
  config: OpsgenieChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): { url: string; headers: Record<string, string>; payload: Record<string, unknown> } {
  const { incident, rule, type } = event;
  const meta = getSeverityMeta(incident.severity, type);
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const baseUrl = (
    config.apiUrl ||
    (config.region === 'eu' ? 'https://api.eu.opsgenie.com' : 'https://api.opsgenie.com')
  ).replace(/\/+$/, '');
  const alias = `pulsegrid-${incident.id}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `${OPSGENIE_AUTH_SCHEME} ${config.apiKey}`,
  };

  if (type === 'acknowledged') {
    return {
      url: `${baseUrl}/v2/alerts/${encodeURIComponent(alias)}/acknowledge?identifierType=alias`,
      headers,
      payload: {
        source: 'PulseGrid',
        note: `Incident acknowledged in PulseGrid${incident.assignedTo ? ` by ${incident.assignedTo}` : ''}.`,
      },
    };
  }

  if (type === 'resolved') {
    return {
      url: `${baseUrl}/v2/alerts/${encodeURIComponent(alias)}/close?identifierType=alias`,
      headers,
      payload: {
        source: 'PulseGrid',
        note: `Incident resolved in PulseGrid at ${incident.resolvedAt || new Date().toISOString()}.`,
      },
    };
  }

  return {
    url: `${baseUrl}/v2/alerts`,
    headers,
    payload: {
      message: truncateText(
        `${isTest ? '[TEST] ' : ''}[${incident.severity.toUpperCase()}] ${incident.name} (${incident.service})`,
        130
      ),
      alias,
      description: `${incident.message}\n\nRule: ${rule?.name || incident.ruleId}\nValue: ${incident.value} (threshold: ${incident.threshold})\nConsole: ${consoleUrl}`,
      priority: meta.ogPriority,
      source: 'PulseGrid',
      entity: incident.service,
      tags: ['pulsegrid', incident.severity, incident.service],
      details: {
        incidentId: incident.id,
        ruleId: incident.ruleId,
        service: incident.service,
        severity: incident.severity,
        value: String(incident.value),
        threshold: String(incident.threshold),
        consoleUrl,
      },
    },
  };
}

export function formatEmailRequest(
  config: EmailChannelConfig,
  event: AlertLifecycleEvent,
  isTest = false
): EmailDispatchRequest {
  const { incident, rule, type } = event;
  const meta = getSeverityMeta(incident.severity, type);
  const consoleUrl = getIncidentConsoleUrl(incident.id);
  const testTag = isTest ? '[TEST] ' : '';
  const subject = `${testTag}[PulseGrid][${incident.severity.toUpperCase()}][${type.toUpperCase()}] ${incident.name} (${incident.service})`;

  const text = [
    `${meta.emoji} ${testTag}${incident.name}`,
    `Status: ${incident.status} (${type})`,
    `Service: ${incident.service}`,
    `Severity: ${incident.severity}`,
    `Rule: ${rule?.name || incident.ruleId}`,
    `Value / Threshold: ${incident.value} / ${incident.threshold}`,
    `Fired At: ${incident.firedAt}`,
    '',
    incident.message,
    '',
    `View Incident: ${consoleUrl}`,
  ].join('\n');

  const html = `<!doctype html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0f172a; color:#e2e8f0; padding:24px;">
  <div style="max-width:600px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-left:4px solid ${meta.hex}; border-radius:8px; padding:20px;">
    <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:${meta.hex}; font-weight:700;">
      ${escapeHtml(testTag)}${escapeHtml(incident.severity)} · ${escapeHtml(type)}
    </div>
    <h2 style="margin:8px 0 12px; color:#f8fafc; font-size:18px;">${escapeHtml(incident.name)}</h2>
    <p style="margin:0 0 16px; color:#cbd5e1; line-height:1.5;">${escapeHtml(incident.message)}</p>
    <table style="width:100%; border-collapse:collapse; font-size:13px; margin-bottom:16px;">
      <tr><td style="padding:6px 0; color:#94a3b8;">Service</td><td style="padding:6px 0; color:#f1f5f9;">${escapeHtml(incident.service)}</td></tr>
      <tr><td style="padding:6px 0; color:#94a3b8;">Status</td><td style="padding:6px 0; color:#f1f5f9;">${escapeHtml(incident.status)}</td></tr>
      <tr><td style="padding:6px 0; color:#94a3b8;">Value / Threshold</td><td style="padding:6px 0; color:#f1f5f9;">${escapeHtml(String(incident.value))} / ${escapeHtml(String(incident.threshold))}</td></tr>
      <tr><td style="padding:6px 0; color:#94a3b8;">Rule</td><td style="padding:6px 0; color:#f1f5f9;">${escapeHtml(rule?.name || incident.ruleId)}</td></tr>
      <tr><td style="padding:6px 0; color:#94a3b8;">Incident ID</td><td style="padding:6px 0; color:#f1f5f9;"><code>${escapeHtml(incident.id)}</code></td></tr>
    </table>
    <a href="${escapeHtml(consoleUrl)}" style="display:inline-block; background:${meta.hex}; color:#ffffff; text-decoration:none; padding:10px 16px; border-radius:6px; font-weight:600; font-size:13px;">
      View Incident in PulseGrid
    </a>
  </div>
</body>
</html>`;

  const recipients = Array.isArray(config.to) ? config.to.join(', ') : config.to;

  return {
    kind: 'email',
    smtp: {
      host: config.host,
      port: Number(config.port),
      secure: Boolean(config.secure),
      ...(config.user ? { auth: { user: config.user, pass: config.pass || '' } } : {}),
    },
    mailOptions: {
      from: config.from,
      to: recipients,
      subject,
      text,
      html,
    },
  };
}

export function formatWebhookPayload(
  event: AlertLifecycleEvent,
  isTest = false
): Record<string, unknown> {
  return {
    event: `alert.${event.type}`,
    isTest,
    incident: event.incident,
    rule: (event.rule as AlertRule | undefined) ?? null,
    consoleUrl: getIncidentConsoleUrl(event.incident.id),
    timestamp: new Date().toISOString(),
  };
}

export function buildDispatchRequest(
  channel: NotificationChannel,
  event: AlertLifecycleEvent,
  isTest = false
): DispatchRequest {
  const resolved = resolveChannelConfig(channel.config);

  switch (channel.channelType) {
    case 'slack': {
      const cfg = resolved as unknown as SlackChannelConfig;
      const parsedBody = formatSlackPayload(cfg, event, isTest);
      return {
        kind: 'http',
        url: cfg.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'teams': {
      const cfg = resolved as unknown as TeamsChannelConfig;
      const parsedBody = formatTeamsPayload(event, isTest);
      return {
        kind: 'http',
        url: cfg.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'discord': {
      const cfg = resolved as unknown as DiscordChannelConfig;
      const parsedBody = formatDiscordPayload(cfg, event, isTest);
      return {
        kind: 'http',
        url: cfg.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'google_chat': {
      const cfg = resolved as unknown as GoogleChatChannelConfig;
      const parsedBody = formatGoogleChatPayload(event, isTest);
      return {
        kind: 'http',
        url: cfg.webhookUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'telegram': {
      const cfg = resolved as unknown as TelegramChannelConfig;
      const base = (cfg.apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
      const url = `${base}/bot${cfg.botToken}/sendMessage`;
      const parsedBody = formatTelegramPayload(cfg, event, isTest);
      return {
        kind: 'http',
        url,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'pagerduty': {
      const cfg = resolved as unknown as PagerDutyChannelConfig;
      const url = cfg.eventsApiUrl || 'https://events.pagerduty.com/v2/enqueue';
      const parsedBody = formatPagerDutyPayload(cfg, event, isTest);
      return {
        kind: 'http',
        url,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedBody),
        parsedBody,
      };
    }

    case 'opsgenie': {
      const cfg = resolved as unknown as OpsgenieChannelConfig;
      const req = formatOpsgenieRequest(cfg, event, isTest);
      return {
        kind: 'http',
        url: req.url,
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.payload),
        parsedBody: req.payload,
      };
    }

    case 'email': {
      const cfg = resolved as unknown as EmailChannelConfig;
      return formatEmailRequest(cfg, event, isTest);
    }

    case 'webhook': {
      const cfg = resolved as unknown as WebhookChannelConfig;
      const parsedBody = formatWebhookPayload(event, isTest);
      const rawBody = JSON.stringify(parsedBody);
      const headers: Record<string, string> = {
        ...(cfg.headers ?? {}),
        'Content-Type': 'application/json',
        'X-PulseGrid-Event': `alert.${event.type}`,
      };
      if (cfg.secret) {
        const signature = crypto
          .createHmac('sha256', cfg.secret)
          .update(rawBody, 'utf8')
          .digest('hex');
        headers['X-PulseGrid-Signature'] = `sha256=${signature}`;
      }
      return {
        kind: 'http',
        url: cfg.url,
        method: cfg.method === 'PUT' ? 'PUT' : 'POST',
        headers,
        body: rawBody,
        parsedBody,
      };
    }
  }
}
