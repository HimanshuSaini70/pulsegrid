import type { AlertCondition, AlertMetric, NotificationChannel } from '../../types';

export interface MetricMeta {
  value: AlertMetric;
  label: string;
  unit: string;
  defaultCondition: AlertCondition;
  defaultThreshold: number;
  hint: string;
  supportsPattern?: boolean;
}

export const ALERT_METRICS: MetricMeta[] = [
  {
    value: 'errorRate',
    label: 'HTTP / Span Error Rate',
    unit: '%',
    defaultCondition: '>',
    defaultThreshold: 5,
    hint: 'Percentage of failed requests or error spans in window',
  },
  {
    value: 'p95Ms',
    label: 'P95 Latency',
    unit: 'ms',
    defaultCondition: '>',
    defaultThreshold: 400,
    hint: '95th percentile request latency in milliseconds',
  },
  {
    value: 'rps',
    label: 'Request Throughput (RPS)',
    unit: 'req/s',
    defaultCondition: '<',
    defaultThreshold: 1,
    hint: 'Requests per second across target service',
  },
  {
    value: 'cpuPercent',
    label: 'CPU Utilization',
    unit: '%',
    defaultCondition: '>',
    defaultThreshold: 85,
    hint: 'Host or container CPU utilization percentage',
  },
  {
    value: 'memoryPercent',
    label: 'Memory Utilization',
    unit: '%',
    defaultCondition: '>',
    defaultThreshold: 88,
    hint: 'Host or container memory usage percentage',
  },
  {
    value: 'uptimeDown',
    label: 'Synthetic Uptime Down Count',
    unit: 'monitors',
    defaultCondition: '>=',
    defaultThreshold: 1,
    hint: 'Number of synthetic HTTP monitors currently DOWN',
  },
  {
    value: 'burnRate',
    label: 'SLO Burn Rate',
    unit: 'x',
    defaultCondition: '>',
    defaultThreshold: 6,
    hint: 'Multi-window error budget burn rate multiplier',
  },
  {
    value: 'k8sPodCrashLoop',
    label: 'K8s Pod CrashLoopBackOff',
    unit: 'pods',
    defaultCondition: '>=',
    defaultThreshold: 1,
    hint: 'Pods stuck in CrashLoopBackOff or OOMKilled state',
  },
  {
    value: 'k8sPodRestarts',
    label: 'K8s Pod Restarts',
    unit: 'restarts',
    defaultCondition: '>=',
    defaultThreshold: 3,
    hint: 'Container restarts detected on target pods',
  },
  {
    value: 'k8sNodeNotReady',
    label: 'K8s Node NotReady',
    unit: 'nodes',
    defaultCondition: '>=',
    defaultThreshold: 1,
    hint: 'Kubernetes cluster nodes reporting Ready=False',
  },
  {
    value: 'logErrorCount',
    label: 'Log Error Count',
    unit: 'logs',
    defaultCondition: '>=',
    defaultThreshold: 10,
    hint: 'Count of ERROR-level structured/container logs in window',
  },
  {
    value: 'logPatternCount',
    label: 'Log Pattern Match Count',
    unit: 'matches',
    defaultCondition: '>=',
    defaultThreshold: 3,
    hint: 'Count of logs matching regex or substring pattern in window',
    supportsPattern: true,
  },
];

export const ALERT_CONDITIONS: AlertCondition[] = ['>', '>=', '<', '<=', '=='];

export function getMetricMeta(metric: AlertMetric | string): MetricMeta {
  return (
    ALERT_METRICS.find((m) => m.value === metric) ?? {
      value: metric as AlertMetric,
      label: String(metric),
      unit: '',
      defaultCondition: '>',
      defaultThreshold: 1,
      hint: '',
    }
  );
}

export function formatDurationSec(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec) || sec < 0) return '—';
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return remS > 0 ? `${m}m ${remS}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
}

export function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatSilenceCountdown(endsAt: string): { label: string; expired: boolean } {
  const end = new Date(endsAt).getTime();
  if (Number.isNaN(end)) return { label: '—', expired: true };
  const diffSec = Math.floor((end - Date.now()) / 1000);
  if (diffSec <= 0) return { label: 'Expired', expired: true };
  return { label: `${formatDurationSec(diffSec)} left`, expired: false };
}

export function getProviderLabel(type: string): string {
  switch (type.toLowerCase()) {
    case 'slack':
      return 'Slack';
    case 'teams':
      return 'Microsoft Teams';
    case 'discord':
      return 'Discord';
    case 'google_chat':
    case 'googlechat':
      return 'Google Chat';
    case 'telegram':
      return 'Telegram';
    case 'pagerduty':
      return 'PagerDuty';
    case 'opsgenie':
      return 'Opsgenie';
    case 'email':
    case 'smtp':
      return 'Email (SMTP)';
    case 'webhook':
      return 'Signed Webhook';
    default:
      return type.toUpperCase();
  }
}

export function getProviderBadgeClasses(type: string): string {
  switch (type.toLowerCase()) {
    case 'slack':
      return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
    case 'teams':
      return 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300';
    case 'discord':
      return 'border-violet-500/35 bg-violet-500/10 text-violet-300';
    case 'google_chat':
    case 'googlechat':
      return 'border-teal-500/35 bg-teal-500/10 text-teal-300';
    case 'telegram':
      return 'border-sky-500/35 bg-sky-500/10 text-sky-300';
    case 'pagerduty':
      return 'border-rose-500/35 bg-rose-500/10 text-rose-300';
    case 'opsgenie':
      return 'border-blue-500/35 bg-blue-500/10 text-blue-300';
    case 'email':
    case 'smtp':
      return 'border-amber-500/35 bg-amber-500/10 text-amber-300';
    case 'webhook':
    default:
      return 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300';
  }
}

export function getChannelTargetPreview(channel: NotificationChannel): string {
  const cfg = channel.config ?? {};
  const candidates = [
    cfg.webhookUrl,
    cfg.url,
    cfg.channel,
    cfg.chatId,
    cfg.to,
    cfg.from,
    cfg.host,
    cfg.region,
    cfg.routingKey,
    cfg.apiKey,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return 'Configured';
}
