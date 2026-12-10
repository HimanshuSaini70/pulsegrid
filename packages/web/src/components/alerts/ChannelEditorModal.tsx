import React, { useEffect, useMemo, useState } from 'react';
import { BellRing, KeyRound, X } from 'lucide-react';
import { api } from '../../api/client';
import type {
  NotificationChannel,
  NotificationChannelField,
  NotificationChannelTypeMeta,
} from '../../types';
import { getProviderLabel } from './alertUtils';

interface ChannelEditorModalProps {
  channelTypes: NotificationChannelTypeMeta[];
  initialChannel?: NotificationChannel | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const FALLBACK_TYPES: NotificationChannelTypeMeta[] = [
  {
    type: 'slack',
    label: 'Slack',
    description: 'Send Block Kit incident cards to a Slack Incoming Webhook.',
    fields: [
      { name: 'webhookUrl', label: 'Webhook URL', type: 'password', required: true, secret: true, placeholder: '${env:SLACK_WEBHOOK_URL}' },
      { name: 'channel', label: 'Override Channel', type: 'text', required: false, placeholder: '#sre-alerts' },
    ],
  },
  {
    type: 'teams',
    label: 'Microsoft Teams',
    description: 'Post adaptive incident cards to Microsoft Teams.',
    fields: [
      { name: 'webhookUrl', label: 'Incoming Webhook URL', type: 'password', required: true, secret: true, placeholder: '${env:TEAMS_WEBHOOK_URL}' },
    ],
  },
  {
    type: 'discord',
    label: 'Discord',
    description: 'Send rich embeds to a Discord channel webhook.',
    fields: [
      { name: 'webhookUrl', label: 'Webhook URL', type: 'password', required: true, secret: true, placeholder: '${env:DISCORD_WEBHOOK_URL}' },
    ],
  },
  {
    type: 'google_chat',
    label: 'Google Chat',
    description: 'Post structured cards to a Google Chat Space webhook.',
    fields: [
      { name: 'webhookUrl', label: 'Space Webhook URL', type: 'password', required: true, secret: true, placeholder: '${env:GCHAT_WEBHOOK_URL}' },
    ],
  },
  {
    type: 'telegram',
    label: 'Telegram',
    description: 'Send formatted alerts via Telegram Bot API.',
    fields: [
      { name: 'botToken', label: 'Bot Token', type: 'password', required: true, secret: true, placeholder: '${env:TELEGRAM_BOT_TOKEN}' },
      { name: 'chatId', label: 'Chat / Group ID', type: 'text', required: true, placeholder: '-1001234567890' },
    ],
  },
  {
    type: 'pagerduty',
    label: 'PagerDuty',
    description: 'Trigger and auto-resolve PagerDuty Events API v2 incidents.',
    fields: [
      { name: 'routingKey', label: 'Integration Routing Key', type: 'password', required: true, secret: true, placeholder: '${env:PAGERDUTY_ROUTING_KEY}' },
    ],
  },
  {
    type: 'opsgenie',
    label: 'Opsgenie',
    description: 'Create and close Opsgenie Alerts API v2 alerts.',
    fields: [
      { name: 'apiKey', label: 'API Key', type: 'password', required: true, secret: true, placeholder: '${env:OPSGENIE_API_KEY}' },
      { name: 'region', label: 'Region', type: 'select', required: false, options: ['us', 'eu'] },
    ],
  },
  {
    type: 'email',
    label: 'Email (SMTP)',
    description: 'Deliver incident emails over SMTP/TLS.',
    fields: [
      { name: 'host', label: 'SMTP Host', type: 'text', required: true, placeholder: 'smtp.sendgrid.net' },
      { name: 'port', label: 'SMTP Port', type: 'number', required: false, placeholder: '587' },
      { name: 'user', label: 'SMTP Username', type: 'text', required: false, placeholder: 'apikey' },
      { name: 'pass', label: 'SMTP Password', type: 'password', required: false, secret: true, placeholder: '${env:SMTP_PASSWORD}' },
      { name: 'from', label: 'From Address', type: 'text', required: true, placeholder: 'alerts@pulsegrid.io' },
      { name: 'to', label: 'To Recipients', type: 'text', required: true, placeholder: 'oncall@example.com' },
    ],
  },
  {
    type: 'webhook',
    label: 'Signed Webhook',
    description: 'Send HMAC-SHA256 signed JSON payloads to any HTTP endpoint.',
    fields: [
      { name: 'url', label: 'Target URL', type: 'text', required: true, placeholder: 'https://hooks.example.com/pulsegrid' },
      { name: 'secret', label: 'HMAC Signing Secret', type: 'password', required: false, secret: true, placeholder: '${env:WEBHOOK_SIGNING_SECRET}' },
    ],
  },
];

function isMaskedValue(val: unknown): boolean {
  return typeof val === 'string' && /^(\*{3,}|•{3,}|redacted)$/i.test(val.trim());
}

export const ChannelEditorModal: React.FC<ChannelEditorModalProps> = ({
  channelTypes,
  initialChannel,
  onClose,
  onSaved,
}) => {
  const isEdit = !!initialChannel;
  const availableTypes = channelTypes.length > 0 ? channelTypes : FALLBACK_TYPES;

  const [type, setType] = useState<string>(
    initialChannel?.type || availableTypes[0]?.type || 'slack'
  );
  const [name, setName] = useState(initialChannel?.name ?? '');
  const [enabled, setEnabled] = useState(initialChannel?.enabled ?? true);
  const [isDefault, setIsDefault] = useState(initialChannel?.isDefault ?? false);
  const [config, setConfig] = useState<Record<string, unknown>>(
    initialChannel?.config ? { ...initialChannel.config } : {}
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const currentTypeMeta = useMemo(
    () =>
      availableTypes.find((t) => t.type === type) ??
      availableTypes[0] ??
      FALLBACK_TYPES[0],
    [availableTypes, type]
  );

  const handleTypeSelect = (nextType: string) => {
    if (isEdit) return;
    setType(nextType);
    setConfig({});
    setError(null);
  };

  const setFieldValue = (fieldName: string, value: unknown) => {
    setConfig((prev) => ({ ...prev, [fieldName]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Channel name is required.');
      return;
    }

    const cleanedConfig: Record<string, unknown> = {};
    for (const field of currentTypeMeta.fields) {
      const raw = config[field.name];
      if (field.type === 'boolean') {
        cleanedConfig[field.name] = Boolean(raw);
        continue;
      }
      if (field.type === 'number') {
        if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
          cleanedConfig[field.name] = Number(raw);
        }
        continue;
      }
      const strVal = typeof raw === 'string' ? raw.trim() : raw !== undefined && raw !== null ? String(raw) : '';
      // If editing a secret field that still has a masked placeholder, omit or pass only if changed
      if (isEdit && field.secret && (!strVal || isMaskedValue(strVal))) {
        continue;
      }
      if (field.required && !strVal && !(isEdit && field.secret)) {
        setError(`${field.label} is required.`);
        return;
      }
      if (strVal !== '') {
        cleanedConfig[field.name] = strVal;
      }
    }

    setSaving(true);
    setError(null);
    try {
      if (isEdit && initialChannel) {
        await api.updateNotificationChannel(initialChannel.id, {
          name: name.trim(),
          enabled,
          isDefault,
          config: cleanedConfig,
        });
      } else {
        await api.createNotificationChannel({
          name: name.trim(),
          type: currentTypeMeta.type,
          enabled,
          isDefault,
          config: cleanedConfig,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save notification channel');
    } finally {
      setSaving(false);
    }
  };

  const renderField = (field: NotificationChannelField) => {
    const val = config[field.name];
    const strVal = val === undefined || val === null ? '' : String(val);

    if (field.type === 'boolean') {
      return (
        <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={Boolean(val)}
            onChange={(e) => setFieldValue(field.name, e.target.checked)}
            className="h-4 w-4 rounded accent-emerald-500"
          />
          <span>{field.helpText || field.label}</span>
        </label>
      );
    }

    if (field.type === 'select' && Array.isArray(field.options)) {
      return (
        <select
          value={strVal}
          onChange={(e) => setFieldValue(field.name, e.target.value)}
          required={field.required}
          className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text outline-none focus:border-cyan-500/50"
        >
          <option value="">Select {field.label}...</option>
          {field.options.map((opt) => {
            const optVal = typeof opt === 'string' ? opt : opt.value;
            const optLabel = typeof opt === 'string' ? opt : opt.label;
            return (
              <option key={optVal} value={optVal}>
                {optLabel}
              </option>
            );
          })}
        </select>
      );
    }

    if (field.type === 'textarea') {
      return (
        <textarea
          rows={3}
          value={strVal}
          onChange={(e) => setFieldValue(field.name, e.target.value)}
          placeholder={field.placeholder}
          required={field.required && !(isEdit && field.secret)}
          className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
        />
      );
    }

    const inputType =
      field.type === 'number'
        ? 'number'
        : field.secret || field.type === 'password'
          ? 'text'
          : 'text';
    // Use text when ${env:...} substitution is typed so users can verify variable names cleanly, or password when raw
    const isEnvTemplate = strVal.startsWith('${env:');

    return (
      <input
        type={
          field.type === 'number'
            ? 'number'
            : (field.secret || field.type === 'password') && !isEnvTemplate
              ? 'password'
              : inputType
        }
        value={isEdit && field.secret && isMaskedValue(strVal) ? '' : strVal}
        onChange={(e) => setFieldValue(field.name, e.target.value)}
        placeholder={
          isEdit && field.secret
            ? 'Leave blank to keep existing secret, or enter ${env:VAR_NAME}'
            : field.placeholder || (field.secret ? '${env:MY_SECRET}' : '')
        }
        required={field.required && !(isEdit && field.secret)}
        autoComplete="off"
        className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
      />
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Edit Notification Channel' : 'Add Notification Channel'}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-pg-text">
              {isEdit
                ? `Edit Channel: ${initialChannel?.name}`
                : 'Add Notification Channel'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Channel Modal"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Secret Templating Notice */}
          <div className="flex items-start gap-2.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
            <div className="space-y-0.5">
              <div className="font-semibold text-cyan-300">
                Secret Substitution Supported ({'${env:VAR_NAME}'})
              </div>
              <p className="text-[11px] text-pg-muted">
                Prefer referencing environment variables or Kubernetes Secrets (e.g.{' '}
                <code className="font-mono text-cyan-300">{'${env:SLACK_WEBHOOK_URL}'}</code>)
                instead of pasting raw credentials. Stored secrets are always masked on read.
              </p>
            </div>
          </div>

          {/* Provider Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-pg-text">Provider</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {availableTypes.map((meta) => {
                const selected = meta.type === currentTypeMeta.type;
                return (
                  <button
                    key={meta.type}
                    type="button"
                    disabled={isEdit && !selected}
                    onClick={() => handleTypeSelect(meta.type)}
                    className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                      selected
                        ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300 font-semibold'
                        : isEdit
                          ? 'border-pg-border bg-pg-bg text-pg-subtle opacity-50 cursor-not-allowed'
                          : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text cursor-pointer'
                    }`}
                  >
                    {meta.label || getProviderLabel(meta.type)}
                  </button>
                );
              })}
            </div>
            {currentTypeMeta.description && (
              <p className="text-[11px] text-pg-subtle">{currentTypeMeta.description}</p>
            )}
          </div>

          {/* Channel Name */}
          <div>
            <label className="mb-1 block text-xs font-medium text-pg-text">Channel Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`e.g. ${currentTypeMeta.label || currentTypeMeta.type} #sre-oncall`}
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
              required
            />
          </div>

          {/* Dynamic Provider Fields */}
          <div className="space-y-3 rounded-xl border border-pg-border bg-pg-bg p-4">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-pg-subtle">
              {currentTypeMeta.label} Configuration
            </div>
            {currentTypeMeta.fields.map((field) => (
              <div key={field.name} className="space-y-1">
                {field.type !== 'boolean' && (
                  <label className="flex items-center gap-1.5 text-xs font-medium text-pg-text">
                    <span>{field.label}</span>
                    {field.required && <span className="text-rose-400">*</span>}
                    {field.secret && (
                      <span className="rounded bg-pg-surface px-1.5 py-0.5 font-mono text-[9px] uppercase text-pg-subtle">
                        secret
                      </span>
                    )}
                  </label>
                )}
                {renderField(field)}
                {field.helpText && field.type !== 'boolean' && (
                  <p className="text-[11px] text-pg-subtle">{field.helpText}</p>
                )}
              </div>
            ))}
          </div>

          {/* Flags */}
          <div className="flex flex-wrap gap-5 pt-1">
            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              <span>Channel enabled</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-pg-text cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 rounded accent-cyan-500"
              />
              <span>Default fallback channel (receive unmatched alerts)</span>
            </label>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-pg-border pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-3.5 py-2 text-xs font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : isEdit ? 'Save Channel' : 'Add Channel'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
