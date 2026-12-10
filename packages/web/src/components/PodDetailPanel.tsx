import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  GitBranch,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Search,
  Tag,
  Target,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, appendAuthToken } from '../api/client';
import { useChartTheme } from '../theme/useChartTheme';
import type {
  AlertIncident,
  InfraResource,
  K8sPodDetail,
  K8sPodEvent,
  K8sPodLogLine,
  K8sPodMetricPoint,
  SloStatus,
  TraceRecord,
  TraceSummary,
} from '../types';
import { fmt, fmtTime, fmtUptime } from '../utils/format';
import { Badge } from './Badge';
import { CodeBlock } from './CodeBlock';
import { TraceWaterfall } from './TraceWaterfall';

interface PodDetailPanelProps {
  namespace: string;
  podName: string;
  podResource?: InfraResource | null;
  onClose: () => void;
}

type LogLevelFilter = 'ALL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
type BottomTab = 'events' | 'alerts' | 'labels';

const MAX_LOG_LINES = 2000;

function inferLevel(rawLine: string, explicit?: string): 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' {
  const up = (explicit || '').toUpperCase();
  if (up === 'ERROR' || up === 'FATAL' || up === 'ERR') return 'ERROR';
  if (up === 'WARN' || up === 'WARNING') return 'WARN';
  if (up === 'DEBUG' || up === 'TRACE') return 'DEBUG';
  if (up === 'INFO') return 'INFO';

  if (/\b(error|err|fatal|exception|panic|5\d\d)\b/i.test(rawLine)) return 'ERROR';
  if (/\b(warn|warning|retry|degraded|slow)\b/i.test(rawLine)) return 'WARN';
  if (/\b(debug|trace)\b/i.test(rawLine)) return 'DEBUG';
  return 'INFO';
}

function extractTraceId(message: string, explicit?: string): string | undefined {
  if (explicit && explicit.trim()) return explicit.trim();
  const m =
    message.match(/\btrace[_-]?id[=:"'\s]+([a-zA-Z0-9-]{8,64})/i) ||
    message.match(/\b(tr-[a-zA-Z0-9-]{6,48})\b/);
  return m?.[1];
}

function formatStructuredJsonMessage(obj: Record<string, unknown>, fallbackText: string): string {
  const rawMsg =
    typeof obj.msg === 'string' && obj.msg.trim()
      ? obj.msg.trim()
      : typeof obj.message === 'string' && obj.message.trim()
        ? obj.message.trim()
        : '';

  const method = obj.method !== undefined ? String(obj.method) : '';
  const path = obj.path !== undefined ? String(obj.path) : obj.url !== undefined ? String(obj.url) : '';
  const status = obj.status ?? obj.statusCode;
  const duration = obj.durationMs ?? obj.latencyMs;

  const ctxParts = [
    method,
    path,
    status !== undefined && status !== '' ? String(status) : '',
    duration !== undefined && duration !== '' ? `${duration}ms` : '',
  ].filter((part) => part.trim().length > 0);

  if (rawMsg) {
    if (ctxParts.length > 0 && (!path || !rawMsg.includes(path))) {
      return `${rawMsg} · ${ctxParts.join(' ')}`;
    }
    return rawMsg;
  }

  if (ctxParts.length > 0) {
    return ctxParts.join(' ');
  }

  if (fallbackText.trim()) {
    return fallbackText.trim();
  }

  return JSON.stringify(obj);
}

function parseRawLogText(rawText: string): {
  id?: string;
  timestamp: string;
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
  container?: string;
  message: string;
  traceId?: string;
} {
  const trimmed = rawText.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const msg = formatStructuredJsonMessage(parsed, trimmed);
      const ts = String(parsed.timestamp ?? parsed.ts ?? parsed.time ?? '');
      const lvl = inferLevel(msg, String(parsed.level ?? parsed.severity ?? ''));
      const tid = extractTraceId(msg, parsed.traceId ? String(parsed.traceId) : undefined);
      return {
        id: parsed.id ? String(parsed.id) : undefined,
        timestamp: ts,
        level: lvl,
        container: parsed.container ? String(parsed.container) : undefined,
        message: msg,
        traceId: tid,
      };
    } catch {
      // fall through to plain text
    }
  }
  const lvl = inferLevel(trimmed);
  const tid = extractTraceId(trimmed);
  return {
    timestamp: '',
    level: lvl,
    message: trimmed,
    traceId: tid,
  };
}

function normalizeLogItem(
  item: K8sPodLogLine | string,
  fallbackContainer: string,
  idx: number
): K8sPodLogLine & { message: string; _level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'; _key: string } {
  if (typeof item === 'string') {
    const parsed = parseRawLogText(item);
    const ts = parsed.timestamp || new Date().toISOString();
    return {
      id: parsed.id || `line-${ts}-${idx}-${parsed.message.slice(0, 24)}`,
      timestamp: ts,
      level: parsed.level,
      container: parsed.container || fallbackContainer,
      message: parsed.message,
      traceId: parsed.traceId,
      raw: item,
      _level: parsed.level,
      _key: `${ts}-${parsed.message.slice(0, 64)}-${idx}`,
    };
  }

  let msg = '';
  let ts = item.timestamp || item.ts || '';
  let rawLevel = item.level || item.severity;
  let rawTraceId = item.traceId;
  let parsedContainer = item.container;
  let parsedId = item.id;

  if (item.json && typeof item.json === 'object') {
    const lineFallback =
      typeof item.line === 'string' ? item.line : typeof item.raw === 'string' ? item.raw : '';
    msg = formatStructuredJsonMessage(item.json, lineFallback);
    if (!ts) {
      ts = String(item.json.timestamp ?? item.json.ts ?? item.json.time ?? '');
    }
    if (!rawLevel) {
      rawLevel =
        typeof item.json.level === 'string'
          ? item.json.level
          : typeof item.json.severity === 'string'
            ? item.json.severity
            : undefined;
    }
    if (!rawTraceId && typeof item.json.traceId === 'string') {
      rawTraceId = item.json.traceId;
    }
    if (!parsedContainer && typeof item.json.container === 'string') {
      parsedContainer = item.json.container;
    }
    if (!parsedId && item.json.id !== undefined) {
      parsedId = String(item.json.id);
    }
  } else if (typeof item.line === 'string' && item.line.trim()) {
    const parsed = parseRawLogText(item.line);
    msg = item.message && item.message.trim() ? item.message : parsed.message;
    if (!ts) ts = parsed.timestamp;
    if (!rawLevel) rawLevel = parsed.level;
    if (!rawTraceId) rawTraceId = parsed.traceId;
    if (!parsedContainer) parsedContainer = parsed.container;
    if (!parsedId) parsedId = parsed.id;
  } else {
    msg = item.message || item.raw || '';
  }

  const finalTs = ts || new Date().toISOString();
  const lvl = inferLevel(msg, rawLevel);
  const tid = extractTraceId(msg, rawTraceId);
  return {
    ...item,
    id: parsedId || `${finalTs}-${idx}`,
    timestamp: finalTs,
    level: lvl,
    container: parsedContainer || fallbackContainer,
    message: msg,
    traceId: tid,
    _level: lvl,
    _key: parsedId || `${finalTs}-${msg.slice(0, 48)}-${idx}`,
  };
}

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, i) =>
    regex.test(part) ? (
      <mark key={i} className="rounded bg-amber-500/30 px-0.5 text-amber-200">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

const LEVEL_COLORS: Record<'ERROR' | 'WARN' | 'INFO' | 'DEBUG', string> = {
  ERROR: 'text-rose-400',
  WARN: 'text-amber-300',
  INFO: 'text-emerald-400',
  DEBUG: 'text-pg-subtle',
};

export const PodDetailPanel: React.FC<PodDetailPanelProps> = ({
  namespace,
  podName,
  podResource,
  onClose,
}) => {
  const navigate = useNavigate();
  const chartTheme = useChartTheme();

  const [detail, setDetail] = useState<K8sPodDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [historyBuffer, setHistoryBuffer] = useState<K8sPodMetricPoint[]>([]);

  // Traces state
  const [traces, setTraces] = useState<TraceSummary[]>([]);
  const [tracesLoading, setTracesLoading] = useState(true);
  const [selectedTrace, setSelectedTrace] = useState<TraceRecord | TraceSummary | null>(null);
  const [traceError, setTraceError] = useState<string | null>(null);

  // Live logs state
  const [selectedContainer, setSelectedContainer] = useState<string>('');
  const [logLines, setLogLines] = useState<
    Array<K8sPodLogLine & { message: string; _level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'; _key: string }>
  >([]);
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [logSearch, setLogSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('ALL');
  const [streamStatus, setStreamStatus] = useState<
    'connecting' | 'live' | 'reconnecting' | 'paused'
  >('connecting');
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  // Bottom tabs state
  const [bottomTab, setBottomTab] = useState<BottomTab>('events');
  const [events, setEvents] = useState<K8sPodEvent[]>([]);
  const [alerts, setAlerts] = useState<AlertIncident[]>([]);
  const [slos, setSlos] = useState<SloStatus[]>([]);

  // Reset state when pod changes
  useEffect(() => {
    setDetail(null);
    setDetailLoading(true);
    setHistoryBuffer([]);
    setTraces([]);
    setSelectedTrace(null);
    setTraceError(null);
    setSelectedContainer('');
    setLogLines([]);
    setEvents([]);
  }, [namespace, podName]);

  // Fetch pod detail + build sparkline history
  const fetchPodDetail = useCallback(async () => {
    try {
      const res = await api.getK8sPodDetail(namespace, podName);
      setDetail(res);
      if (Array.isArray(res.metricsHistory) && res.metricsHistory.length > 0) {
        setHistoryBuffer(res.metricsHistory);
      } else {
        const cpu = Number(res.cpuPercent ?? podResource?.cpuPercent ?? 0);
        const mem = Number(res.memoryPercent ?? podResource?.memoryPercent ?? 0);
        const now = Date.now();
        setHistoryBuffer((prev) => [
          ...prev.slice(-29),
          {
            ts: now,
            time: fmtTime(now),
            cpuPercent: cpu,
            memoryPercent: mem,
            cpuMillicores: res.cpuMillicores,
            memoryMi: res.memoryMi,
          },
        ]);
      }
      if (res.containers?.length && !selectedContainer) {
        setSelectedContainer(res.containers[0].name);
      }
    } catch {
      // Fallback to podResource telemetry when detail endpoint is unavailable
      if (podResource) {
        const now = Date.now();
        setHistoryBuffer((prev) => [
          ...prev.slice(-29),
          {
            ts: now,
            time: fmtTime(now),
            cpuPercent: podResource.cpuPercent,
            memoryPercent: podResource.memoryPercent,
          },
        ]);
      }
    } finally {
      setDetailLoading(false);
    }
  }, [namespace, podName, podResource, selectedContainer]);

  useEffect(() => {
    fetchPodDetail();
    const id = window.setInterval(fetchPodDetail, 10000);
    return () => window.clearInterval(id);
  }, [fetchPodDetail]);

  // Fetch pod events + related alerts/SLOs
  useEffect(() => {
    let active = true;
    const loadSecondary = async () => {
      const [evRes, alRes, sloRes] = await Promise.allSettled([
        api.getK8sPodEvents(namespace, podName),
        api.getAlerts(),
        api.getSlos(),
      ]);
      if (!active) return;
      if (evRes.status === 'fulfilled') setEvents(evRes.value);
      if (alRes.status === 'fulfilled') setAlerts(alRes.value.incidents ?? []);
      if (sloRes.status === 'fulfilled') setSlos(sloRes.value ?? []);
    };
    loadSecondary();
    const id = window.setInterval(loadSecondary, 15000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [namespace, podName]);

  // Fetch traces for this pod (auto-refreshes every 10s)
  const fetchPodTraces = useCallback(async () => {
    try {
      const list = await api.getTraces({ pod: podName, namespace, limit: 25 });
      setTraces(list);
    } catch {
      // ignore transient error
    } finally {
      setTracesLoading(false);
    }
  }, [namespace, podName]);

  useEffect(() => {
    setTracesLoading(true);
    fetchPodTraces();
    const id = window.setInterval(fetchPodTraces, 10000);
    return () => window.clearInterval(id);
  }, [fetchPodTraces]);

  const handleOpenTrace = async (traceId: string, fallback?: TraceSummary) => {
    setTraceError(null);
    try {
      const res = await api.getTraceById(traceId);
      setSelectedTrace(res.trace);
    } catch {
      if (fallback) {
        setSelectedTrace(fallback);
      } else {
        setTraceError(`Trace "${traceId}" not found in active span buffer.`);
      }
    }
  };

  // Initial backfill + Live EventSource logs stream
  useEffect(() => {
    let closed = false;
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const containerName = selectedContainer || detail?.containers?.[0]?.name || 'main';

    const appendLines = (
      incoming: Array<K8sPodLogLine & { message: string; _level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'; _key: string }>
    ) => {
      if (incoming.length === 0) return;
      setLogLines((prev) => {
        const seen = new Set(prev.slice(-200).map((l) => l._key));
        const fresh = incoming.filter((l) => !seen.has(l._key));
        if (fresh.length === 0) return prev;
        return [...prev, ...fresh].slice(-MAX_LOG_LINES);
      });
    };

    // Initial backfill
    api
      .getK8sPodLogs(namespace, podName, {
        container: selectedContainer || undefined,
        tailLines: 150,
      })
      .then((res) => {
        if (closed) return;
        const rawList = res.lines ?? res.logs ?? [];
        const normalized = rawList.map((item, i) => normalizeLogItem(item, containerName, i));
        appendLines(normalized);
      })
      .catch(() => {
        // stream may still succeed
      });

    const connectStream = () => {
      if (closed) return;
      setStreamStatus(pausedRef.current ? 'paused' : attempt > 0 ? 'reconnecting' : 'connecting');

      const base = `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(podName)}/logs/stream`;
      const params = new URLSearchParams();
      if (selectedContainer) params.set('container', selectedContainer);
      const qs = params.toString();
      const url = appendAuthToken(`${base}${qs ? `?${qs}` : ''}`);

      es = new EventSource(url);

      es.onopen = () => {
        attempt = 0;
        setStreamStatus(pausedRef.current ? 'paused' : 'live');
      };

      const handleFrame = (rawData: string) => {
        if (pausedRef.current || closed) return;
        try {
          const parsed = JSON.parse(rawData) as
            | Array<K8sPodLogLine | string>
            | { lines?: Array<K8sPodLogLine | string> }
            | K8sPodLogLine;
          const list: Array<K8sPodLogLine | string> = Array.isArray(parsed)
            ? parsed
            : 'lines' in parsed && Array.isArray(parsed.lines)
              ? parsed.lines
              : [parsed as K8sPodLogLine];
          const normalized = list.map((item, i) => normalizeLogItem(item, containerName, i));
          appendLines(normalized);
          setStreamStatus('live');
        } catch {
          const normalized = [normalizeLogItem(rawData, containerName, Date.now())];
          appendLines(normalized);
          setStreamStatus('live');
        }
      };

      es.onmessage = (event: MessageEvent) => handleFrame(event.data);
      es.addEventListener('log', (event: MessageEvent) => handleFrame(event.data));
      es.addEventListener('logs', (event: MessageEvent) => handleFrame(event.data));

      es.onerror = () => {
        es?.close();
        if (closed) return;
        attempt += 1;
        setStreamStatus('reconnecting');
        const delayMs = Math.min(15000, 1000 * Math.pow(2, Math.min(attempt - 1, 4)));
        reconnectTimer = window.setTimeout(connectStream, delayMs);
      };
    };

    connectStream();

    return () => {
      closed = true;
      es?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [namespace, podName, selectedContainer]);

  // Update stream badge when paused/resumed
  useEffect(() => {
    setStreamStatus((prev) => {
      if (paused) return 'paused';
      return prev === 'paused' ? 'live' : prev;
    });
  }, [paused]);

  // Auto-scroll when Follow is enabled
  useEffect(() => {
    if (!follow || paused || !logContainerRef.current) return;
    const el = logContainerRef.current;
    el.scrollTop = el.scrollHeight;
  }, [logLines, follow, paused, logSearch, levelFilter]);

  const filteredLogs = useMemo(() => {
    const qLower = logSearch.trim().toLowerCase();
    return logLines.filter((line) => {
      if (levelFilter !== 'ALL' && line._level !== levelFilter) return false;
      if (qLower && !line.message.toLowerCase().includes(qLower)) return false;
      return true;
    });
  }, [logLines, levelFilter, logSearch]);

  const handleDownloadLogs = () => {
    const text = filteredLogs
      .map(
        (l) =>
          `${l.timestamp || ''} [${l._level}]${l.container ? ` (${l.container})` : ''} ${l.message}`
      )
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${namespace}-${podName}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Resolved metadata with graceful fallback to InfraResource
  const m = podResource?.metrics ?? {};
  const labels = detail?.labels ?? podResource?.labels ?? {};
  const status = detail?.status ?? podResource?.status ?? 'healthy';
  const phase = detail?.phase ?? String(m.phase ?? 'Running');
  const nodeName = detail?.nodeName ?? labels.node ?? '—';
  const podIP = detail?.podIP ?? String(m.podIP ?? '—');
  const restarts = detail?.restarts ?? Number(m.restarts ?? 0);
  const qosClass = detail?.qosClass ?? String(m.qosClass ?? 'Burstable');
  const age = detail?.age ?? (podResource?.uptimeSec ? fmtUptime(podResource.uptimeSec) : '—');
  const ownerStr =
    detail?.ownerKind && detail?.ownerName
      ? `${detail.ownerKind}/${detail.ownerName}`
      : labels.deployment
        ? `Deployment/${labels.deployment}`
        : null;
  const serviceName =
    detail?.serviceName ??
    labels['app.kubernetes.io/name'] ??
    labels.app ??
    labels.service ??
    podName.replace(/-[a-z0-9]{5,10}-[a-z0-9]{5}$/, '');

  const relatedAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          a.service === serviceName ||
          a.labels?.pod === podName ||
          a.labels?.namespace === namespace
      ),
    [alerts, serviceName, podName, namespace]
  );

  const relatedSlos = useMemo(
    () => slos.filter((s) => s.service === serviceName || s.name.includes(serviceName)),
    [slos, serviceName]
  );

  const containers = detail?.containers ?? [];
  const conditions = detail?.conditions ?? [];

  const otelSnippet = `OTEL_EXPORTER_OTLP_ENDPOINT=http://pulsegrid-collector:4101
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_SERVICE_NAME=${serviceName}
OTEL_RESOURCE_ATTRIBUTES=k8s.pod.name=${podName},k8s.namespace.name=${namespace}`;

  return (
    <section
      data-testid="pod-detail-panel"
      className="rounded-xl border border-cyan-500/35 bg-pg-surface p-5 shadow-lg space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-pg-border pb-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Layers className="h-4 w-4 text-cyan-400" />
            <h2 className="font-mono text-base font-bold text-pg-text">{podName}</h2>
            <span className="rounded border border-pg-border-strong bg-pg-bg px-2 py-0.5 font-mono text-[11px] text-pg-muted">
              ns:{namespace}
            </span>
            <Badge status={status} pulse={status !== 'healthy'} />
            <Badge status={phase === 'Running' ? 'healthy' : 'warning'} label={phase} />
            {serviceName && (
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-cyan-300">
                service: {serviceName}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-pg-muted tabular-nums">
            <span>
              Node: <strong className="text-pg-text">{nodeName}</strong>
            </span>
            <span>
              Pod IP: <strong className="text-pg-text">{podIP}</strong>
            </span>
            <span>
              Age: <strong className="text-pg-text">{age}</strong>
            </span>
            <span>
              Restarts:{' '}
              <strong className={restarts > 0 ? 'text-amber-300' : 'text-pg-text'}>
                {restarts}
              </strong>
            </span>
            <span>
              QoS: <strong className="text-pg-text">{qosClass}</strong>
            </span>
            {ownerStr && (
              <span>
                Owner: <strong className="text-cyan-300">{ownerStr}</strong>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              navigate(
                `/console/traces?pod=${encodeURIComponent(podName)}&namespace=${encodeURIComponent(namespace)}`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20 cursor-pointer"
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>View in Traces</span>
            <ArrowUpRight className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() =>
              navigate(
                `/console/logs?pod=${encodeURIComponent(podName)}&namespace=${encodeURIComponent(namespace)}`
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>View in Logs</span>
            <ArrowUpRight className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Pod Detail Panel"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted transition hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Top Row: CPU/Memory Sparklines, Containers Table, Conditions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Sparklines */}
        <div className="lg:col-span-4 rounded-lg border border-pg-border bg-pg-bg p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-pg-text">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              <span>CPU &amp; Memory History</span>
            </span>
            {detailLoading && <RefreshCw className="h-3 w-3 animate-spin text-pg-subtle" />}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-pg-muted">
                <span>CPU</span>
                <span className="text-emerald-400 tabular-nums">
                  {fmt(
                    historyBuffer[historyBuffer.length - 1]?.cpuPercent ??
                      detail?.cpuPercent ??
                      podResource?.cpuPercent ??
                      0,
                    1
                  )}
                  %
                </span>
              </div>
              <div className="h-20 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historyBuffer}>
                    <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                    <XAxis dataKey="time" hide />
                    <YAxis domain={[0, 100]} hide />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        borderColor: chartTheme.tooltipBorder,
                        fontSize: '11px',
                        borderRadius: '6px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="cpuPercent"
                      name="CPU %"
                      stroke={chartTheme.series[0]}
                      fill={chartTheme.series[0]}
                      fillOpacity={0.2}
                      strokeWidth={1.75}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-pg-muted">
                <span>Memory</span>
                <span className="text-cyan-400 tabular-nums">
                  {fmt(
                    historyBuffer[historyBuffer.length - 1]?.memoryPercent ??
                      detail?.memoryPercent ??
                      podResource?.memoryPercent ??
                      0,
                    1
                  )}
                  %
                </span>
              </div>
              <div className="h-20 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={historyBuffer}>
                    <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                    <XAxis dataKey="time" hide />
                    <YAxis domain={[0, 100]} hide />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        borderColor: chartTheme.tooltipBorder,
                        fontSize: '11px',
                        borderRadius: '6px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="memoryPercent"
                      name="Memory %"
                      stroke={chartTheme.series[1]}
                      fill={chartTheme.series[1]}
                      fillOpacity={0.2}
                      strokeWidth={1.75}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>

        {/* Containers Table */}
        <div className="lg:col-span-5 rounded-lg border border-pg-border bg-pg-bg p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-pg-text">
              Containers ({containers.length})
            </span>
          </div>
          {containers.length === 0 ? (
            <div className="py-5 text-center font-mono text-[11px] text-pg-subtle">
              {m.image ? `Primary image: ${String(m.image)}` : 'No container spec reported yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-pg-border text-pg-subtle">
                    <th className="py-1.5 pr-2 font-medium">Container / Image</th>
                    <th className="py-1.5 px-2 font-medium">Ready</th>
                    <th className="py-1.5 px-2 font-medium">State</th>
                    <th className="py-1.5 pl-2 font-medium">Ports / Resources</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pg-border">
                  {containers.map((c) => (
                    <tr key={c.name}>
                      <td className="py-1.5 pr-2 max-w-[180px]">
                        <div className="font-semibold text-pg-text truncate">{c.name}</div>
                        <div className="text-[10px] text-pg-subtle truncate" title={c.image}>
                          {c.image}
                        </div>
                      </td>
                      <td className="py-1.5 px-2">
                        <Badge
                          status={c.ready ? 'healthy' : 'warning'}
                          label={c.ready ? 'YES' : 'NO'}
                        />
                        <div className="mt-0.5 text-[10px] text-pg-subtle">
                          rst:{c.restartCount ?? 0}
                        </div>
                      </td>
                      <td className="py-1.5 px-2">
                        <div className="text-pg-text">{c.state || 'Running'}</div>
                        {c.reason && (
                          <div className="text-[10px] text-amber-300">{c.reason}</div>
                        )}
                      </td>
                      <td className="py-1.5 pl-2 text-[10px] text-pg-muted">
                        <div>
                          {c.ports?.length
                            ? c.ports.map((p) => `${p.containerPort}/${p.protocol || 'TCP'}`).join(', ')
                            : '—'}
                        </div>
                        {(c.resources?.requests || c.resources?.limits) && (
                          <div className="text-pg-subtle">
                            req:{c.resources?.requests?.cpu || '—'}/{c.resources?.requests?.memory || '—'}{' '}
                            lim:{c.resources?.limits?.cpu || '—'}/{c.resources?.limits?.memory || '—'}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pod Conditions */}
        <div className="lg:col-span-3 rounded-lg border border-pg-border bg-pg-bg p-3.5">
          <div className="mb-2 text-xs font-semibold text-pg-text">
            Conditions ({conditions.length})
          </div>
          {conditions.length === 0 ? (
            <div className="py-5 text-center font-mono text-[11px] text-pg-subtle">
              No pod conditions recorded.
            </div>
          ) : (
            <div className="space-y-1.5">
              {conditions.map((cond) => {
                const ok = cond.status === 'True';
                return (
                  <div
                    key={cond.type}
                    className="flex items-start justify-between gap-2 rounded border border-pg-border bg-pg-surface px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      )}
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-pg-text truncate">
                          {cond.type}
                        </div>
                        {(cond.reason || cond.message) && (
                          <div className="truncate text-[10px] text-pg-subtle">
                            {cond.reason || cond.message}
                          </div>
                        )}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[10px] ${
                        ok ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {cond.status}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Main Row: Traces (left) & Live Logs (right) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Left: Pod Traces */}
        <div
          data-testid="pod-traces-section"
          className="flex flex-col rounded-lg border border-pg-border bg-pg-bg p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-cyan-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-pg-text">
                Distributed Traces ({traces.length})
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-pg-subtle">auto-refresh 10s</span>
              <button
                type="button"
                onClick={fetchPodTraces}
                className="rounded border border-pg-border-strong p-1 text-pg-muted hover:text-pg-text cursor-pointer"
                title="Refresh pod traces"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </div>
          </div>

          {traceError && (
            <div className="rounded border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-300">
              {traceError}
            </div>
          )}

          {tracesLoading && traces.length === 0 ? (
            <div className="py-10 text-center text-xs text-pg-subtle">
              Querying traces for {podName}...
            </div>
          ) : traces.length === 0 && !selectedTrace ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-pg-border bg-pg-surface p-3 text-xs text-pg-muted">
                No distributed traces matched pod{' '}
                <code className="font-mono text-cyan-300">{podName}</code> yet. Instrument this
                workload with OpenTelemetry OTLP environment variables:
              </div>
              <CodeBlock title="OTel Instrumentation Snippet" language="bash" code={otelSnippet} />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="max-h-56 overflow-y-auto rounded-lg border border-pg-border bg-pg-surface divide-y divide-pg-border">
                {traces.map((tr) => {
                  const active = selectedTrace?.traceId === tr.traceId;
                  return (
                    <button
                      key={tr.traceId}
                      type="button"
                      onClick={() => handleOpenTrace(tr.traceId, tr)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition cursor-pointer ${
                        active ? 'bg-cyan-500/10' : 'hover:bg-pg-hover'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge
                            status={tr.hasError ? 'error' : 'healthy'}
                            label={tr.hasError ? 'ERR' : 'OK'}
                          />
                          <span className="font-mono font-semibold text-pg-text truncate">
                            {tr.rootService} · {tr.rootOperation}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-pg-subtle truncate">
                          {tr.traceId} · {tr.spanCount} spans · {fmtTime(tr.startTimeMs)}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
                        {fmt(tr.durationMs, 1)} ms
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedTrace && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold text-cyan-300">
                      Inline Waterfall: {selectedTrace.traceId}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedTrace(null)}
                      className="text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
                    >
                      Hide Waterfall
                    </button>
                  </div>
                  <TraceWaterfall trace={selectedTrace} />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Live Pod Logs */}
        <div
          data-testid="pod-logs-stream"
          className="flex flex-col rounded-lg border border-pg-border bg-pg-bg p-4 space-y-3"
        >
          {/* Logs Header & Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-pg-text">
                Live Pod Logs
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-pg-border-strong bg-pg-surface px-2 py-0.5 font-mono text-[10px] text-pg-muted">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    streamStatus === 'live'
                      ? 'bg-emerald-400 animate-pulse'
                      : streamStatus === 'paused'
                        ? 'bg-amber-400'
                        : 'bg-cyan-400 animate-pulse'
                  }`}
                />
                <span className="uppercase">{streamStatus}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {containers.length > 0 && (
                <select
                  value={selectedContainer}
                  onChange={(e) => {
                    setLogLines([]);
                    setSelectedContainer(e.target.value);
                  }}
                  aria-label="Container selector"
                  className="rounded border border-pg-border-strong bg-pg-surface px-2 py-1 font-mono text-[11px] text-pg-text outline-none"
                >
                  {containers.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  paused
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                <span>{paused ? 'Resume' : 'Pause'}</span>
              </button>

              <button
                type="button"
                onClick={() => setFollow((f) => !f)}
                className={`rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  follow
                    ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-300'
                    : 'border-pg-border-strong bg-pg-surface text-pg-muted'
                }`}
              >
                Follow: {follow ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                onClick={() => setLogLines([])}
                title="Clear log buffer"
                className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-surface px-2 py-1 text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadLogs}
                title="Download .log"
                className="inline-flex items-center gap-1 rounded border border-pg-border-strong bg-pg-surface px-2 py-1 text-[11px] text-pg-muted hover:text-pg-text cursor-pointer"
              >
                <Download className="h-3 w-3" />
                <span>.log</span>
              </button>
            </div>
          </div>

          {/* Search + Level Filter Chips */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-pg-subtle" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search stream..."
                className="w-full rounded-lg border border-pg-border-strong bg-pg-surface py-1.5 pl-8 pr-3 font-mono text-[11px] text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
              />
            </div>

            <div className="flex items-center gap-1">
              {(['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'] as LogLevelFilter[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevelFilter(lvl)}
                  className={`rounded px-2 py-1 font-mono text-[10px] font-semibold transition cursor-pointer ${
                    levelFilter === lvl
                      ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                      : 'border border-pg-border bg-pg-surface text-pg-muted hover:text-pg-text'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {/* Log Output Viewport */}
          <div
            ref={logContainerRef}
            className="h-80 overflow-y-auto rounded-lg border border-pg-border bg-pg-surface p-2.5 font-mono text-[11px] leading-relaxed"
          >
            {filteredLogs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-pg-subtle">
                {logLines.length === 0
                  ? 'Waiting for container log lines...'
                  : 'No buffered lines match current search/level filter.'}
              </div>
            ) : (
              <div className="space-y-1">
                {filteredLogs.map((line, idx) => (
                  <div
                    key={`${line._key}-${idx}`}
                    data-testid="pod-log-line"
                    className="flex items-start gap-2 rounded px-1.5 py-0.5 hover:bg-pg-hover"
                  >
                    <span className="shrink-0 text-pg-subtle tabular-nums">
                      {line.timestamp ? fmtTime(line.timestamp) : ''}
                    </span>
                    <span className={`shrink-0 font-semibold ${LEVEL_COLORS[line._level]}`}>
                      {line._level}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-pg-text">
                      {highlightMatch(line.message, logSearch)}
                    </span>
                    {line.traceId && (
                      <button
                        type="button"
                        onClick={() => handleOpenTrace(line.traceId!)}
                        title="Open trace inline"
                        className="inline-flex shrink-0 items-center gap-0.5 rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        <span>{line.traceId.slice(0, 10)}</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between font-mono text-[10px] text-pg-subtle">
            <span>
              Showing {filteredLogs.length} / {logLines.length} lines (cap {MAX_LOG_LINES})
            </span>
            <span>Container: {selectedContainer || containers[0]?.name || 'default'}</span>
          </div>
        </div>
      </div>

      {/* Bottom Tabs: K8s Events, Related Alerts & SLOs, Labels */}
      <div className="rounded-lg border border-pg-border bg-pg-bg p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-pg-border pb-2.5">
          <button
            type="button"
            onClick={() => setBottomTab('events')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              bottomTab === 'events'
                ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-300'
                : 'text-pg-muted hover:text-pg-text'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>K8s Events ({events.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setBottomTab('alerts')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              bottomTab === 'alerts'
                ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-300'
                : 'text-pg-muted hover:text-pg-text'
            }`}
          >
            <Target className="h-3.5 w-3.5" />
            <span>
              Related Alerts &amp; SLOs ({relatedAlerts.length + relatedSlos.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setBottomTab('labels')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              bottomTab === 'labels'
                ? 'border border-cyan-500/35 bg-cyan-500/15 text-cyan-300'
                : 'text-pg-muted hover:text-pg-text'
            }`}
          >
            <Tag className="h-3.5 w-3.5" />
            <span>Labels ({Object.keys(labels).length})</span>
          </button>
        </div>

        {bottomTab === 'events' && (
          <div>
            {events.length === 0 ? (
              <div className="py-4 text-center text-xs text-pg-subtle">
                No recent Kubernetes events reported for this pod.
              </div>
            ) : (
              <div className="space-y-2">
                {events.map((ev, idx) => {
                  const isWarn = ev.type?.toLowerCase() === 'warning';
                  const ts = ev.lastTimestamp || ev.timestamp || ev.firstTimestamp;
                  return (
                    <div
                      key={ev.id || `${ev.reason}-${idx}`}
                      className={`flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        isWarn
                          ? 'border-amber-500/35 bg-amber-500/10'
                          : 'border-pg-border bg-pg-surface'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <Badge
                            status={isWarn ? 'warning' : 'healthy'}
                            label={ev.type || 'Normal'}
                          />
                          <span className="font-mono font-semibold text-pg-text">{ev.reason}</span>
                          {ev.count && ev.count > 1 && (
                            <span className="font-mono text-[10px] text-pg-subtle">
                              ×{ev.count}
                            </span>
                          )}
                        </div>
                        <p className="text-pg-muted">{ev.message}</p>
                      </div>
                      <div className="text-right font-mono text-[10px] text-pg-subtle">
                        {ts ? fmtTime(ts) : ''}
                        {ev.source ? <div>{ev.source}</div> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {bottomTab === 'alerts' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
                Related Alerts ({relatedAlerts.length})
              </div>
              {relatedAlerts.length === 0 ? (
                <div className="rounded border border-pg-border bg-pg-surface p-3 text-xs text-pg-subtle">
                  No active or recent alerts for {serviceName}.
                </div>
              ) : (
                relatedAlerts.map((al) => (
                  <div
                    key={al.id}
                    className="flex items-center justify-between gap-2 rounded border border-pg-border bg-pg-surface p-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge status={al.status} pulse={al.status === 'firing'} />
                        <span className="truncate font-semibold text-pg-text">{al.name}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-pg-muted">
                        {al.message}
                      </div>
                    </div>
                    <Badge status={al.severity} />
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
                Related SLOs ({relatedSlos.length})
              </div>
              {relatedSlos.length === 0 ? (
                <div className="rounded border border-pg-border bg-pg-surface p-3 text-xs text-pg-subtle">
                  No SLOs configured directly for {serviceName}.
                </div>
              ) : (
                relatedSlos.map((slo) => (
                  <div
                    key={slo.id}
                    className="flex items-center justify-between gap-2 rounded border border-pg-border bg-pg-surface p-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-pg-text">{slo.name}</div>
                      <div className="font-mono text-[10px] text-pg-muted">
                        SLI: {fmt(slo.currentSli, 2)}% / Target: {fmt(slo.targetPercent, 2)}%
                      </div>
                    </div>
                    <Badge
                      status={slo.compliant ? 'healthy' : 'critical'}
                      label={`${fmt(slo.errorBudgetRemainingPercent, 1)}% budget`}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {bottomTab === 'labels' && (
          <div>
            {Object.keys(labels).length === 0 ? (
              <div className="py-4 text-center text-xs text-pg-subtle">No labels attached.</div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 font-mono text-[11px]">
                {Object.entries(labels).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2 rounded border border-pg-border bg-pg-surface px-2.5 py-1.5"
                  >
                    <span className="text-pg-subtle truncate">{k}</span>
                    <span className="text-cyan-300 truncate">{v}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
