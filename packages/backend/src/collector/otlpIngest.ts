import crypto from 'node:crypto';
import { recordRequest } from '../engine/sloRecorder.js';
import { store } from '../store.js';
import { LogSeverity, SpanKind, SpanRecord, TraceRecord } from '../types.js';

export const MAX_SPANS_PER_TRACE = 500;
export const MAX_LOG_MESSAGE_CHARS = 8192;
export const MAX_ATTRS_PER_RECORD = 64;
const MAX_EPOCH_MS = 8.64e15;
const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

interface OtlpAnyValue {
  stringValue?: string;
  intValue?: string | number;
  doubleValue?: number;
  boolValue?: boolean;
  arrayValue?: { values?: OtlpAnyValue[] };
  kvlistValue?: { values?: OtlpKeyValue[] };
}

interface OtlpKeyValue {
  key: string;
  value?: OtlpAnyValue;
}

function decodeOtlpValue(val?: OtlpAnyValue): string | number | boolean {
  if (!val) return '';
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (val.intValue !== undefined) return Number(val.intValue);
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (typeof val.boolValue === 'boolean') return val.boolValue;
  if (val.arrayValue?.values) {
    return val.arrayValue.values.map((v) => String(decodeOtlpValue(v))).join(',');
  }
  return JSON.stringify(val);
}

export function attrsToRecord(attrs?: OtlpKeyValue[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!Array.isArray(attrs)) return out;
  let count = 0;
  for (const item of attrs) {
    if (count >= MAX_ATTRS_PER_RECORD) break;
    if (!item || typeof item.key !== 'string' || !item.key || FORBIDDEN_ATTR_KEYS.has(item.key)) {
      continue;
    }
    out[item.key] = decodeOtlpValue(item.value);
    count += 1;
  }
  return out;
}

function mergeCappedAttrs(
  base: Record<string, string | number | boolean>,
  extra: Record<string, string | number | boolean>
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(extra)) {
    if (count >= MAX_ATTRS_PER_RECORD) break;
    if (FORBIDDEN_ATTR_KEYS.has(k)) continue;
    out[k] = v;
    count += 1;
  }
  for (const [k, v] of Object.entries(base)) {
    if (count >= MAX_ATTRS_PER_RECORD) break;
    if (FORBIDDEN_ATTR_KEYS.has(k) || Object.prototype.hasOwnProperty.call(out, k)) continue;
    out[k] = v;
    count += 1;
  }
  return out;
}

function decodeOtlpIdToHex(raw: string, expectedBytes: number): string {
  const trimmed = raw.trim();
  const isHex = /^[0-9a-fA-F]+$/.test(trimmed);
  if (isHex && (trimmed.length === expectedBytes * 2 || (trimmed.length !== 11 && trimmed.length !== 22 && trimmed.length % 2 === 0))) {
    return trimmed.toLowerCase();
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    try {
      const buf = Buffer.from(trimmed, 'base64');
      if (buf.length > 0) {
        return buf.toString('hex');
      }
    } catch {
      // Fallback below
    }
  }
  if (isHex) {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

function normalizeOtlpId(raw?: string, fallbackBytes = 8): string {
  if (!raw || typeof raw !== 'string' || raw.trim() === '') {
    return crypto.randomBytes(fallbackBytes).toString('hex');
  }
  return decodeOtlpIdToHex(raw, fallbackBytes);
}

function normalizeOptionalOtlpId(raw?: string, expectedBytes = 8): string | undefined {
  if (!raw || typeof raw !== 'string' || raw.trim() === '') {
    return undefined;
  }
  const hex = decodeOtlpIdToHex(raw, expectedBytes);
  if (!hex || /^0+$/.test(hex)) {
    return undefined;
  }
  return hex;
}

export function nanoToMs(nano?: string | number): number {
  if (nano === undefined || nano === null || nano === '') return Date.now();
  let ms: number;
  try {
    const n = typeof nano === 'string' ? BigInt(nano.trim()) : BigInt(Math.trunc(nano));
    ms = Number(n / 1_000_000n) + Number(n % 1_000_000n) / 1_000_000;
  } catch {
    const num = Number(nano);
    ms = Number.isFinite(num) ? num / 1_000_000 : Date.now();
  }
  if (!Number.isFinite(ms) || ms < 0 || ms > MAX_EPOCH_MS) {
    return Date.now();
  }
  return ms;
}

function safeIsoTimestamp(tsMs: number): string {
  const safe = Number.isFinite(tsMs) && tsMs >= 0 && tsMs <= MAX_EPOCH_MS ? tsMs : Date.now();
  return new Date(safe).toISOString();
}

function mapSpanKind(kind: unknown, tags: Record<string, string | number | boolean>): SpanKind {
  if (kind === 2 || kind === 'SPAN_KIND_SERVER') {
    return 'server';
  }
  if (kind === 3 || kind === 'SPAN_KIND_CLIENT') {
    const dbSystem = String(tags['db.system'] ?? '').toLowerCase();
    if (dbSystem === 'redis' || dbSystem === 'memcached') return 'cache';
    if (dbSystem) return 'db';
    return 'client';
  }
  if (
    kind === 4 ||
    kind === 'SPAN_KIND_PRODUCER' ||
    kind === 5 ||
    kind === 'SPAN_KIND_CONSUMER' ||
    kind === 1 ||
    kind === 'SPAN_KIND_INTERNAL'
  ) {
    return 'internal';
  }
  const dbSystem = String(tags['db.system'] ?? '').toLowerCase();
  if (dbSystem === 'redis' || dbSystem === 'memcached') return 'cache';
  if (dbSystem) return 'db';
  return 'internal';
}

export function ingestOtlpTraces(body: unknown): { partialSuccess: Record<string, never>; ingested: number } {
  const payload = (body ?? {}) as {
    resourceSpans?: Array<{
      resource?: { attributes?: OtlpKeyValue[] };
      scopeSpans?: Array<{
        spans?: Array<{
          traceId?: string;
          spanId?: string;
          parentSpanId?: string;
          name?: string;
          kind?: number | string;
          startTimeUnixNano?: string | number;
          endTimeUnixNano?: string | number;
          attributes?: OtlpKeyValue[];
          status?: { code?: number | string; message?: string };
        }>;
      }>;
    }>;
  };

  const resourceSpans = Array.isArray(payload.resourceSpans) ? payload.resourceSpans : [];
  const grouped = new Map<
    string,
    {
      spans: Array<{ span: SpanRecord; startMs: number; endMs: number }>;
    }
  >();

  let ingested = 0;
  const servicesWithServerSpans = new Set<string>();

  for (const rs of resourceSpans) {
    const resAttrs = attrsToRecord(rs.resource?.attributes);
    const serviceName = String(resAttrs['service.name'] || 'otlp-service');
    const scopeSpans = Array.isArray(rs.scopeSpans) ? rs.scopeSpans : [];

    for (const ss of scopeSpans) {
      const spans = Array.isArray(ss.spans) ? ss.spans : [];
      for (const s of spans) {
        const traceId = normalizeOtlpId(s.traceId, 16);
        const spanId = normalizeOtlpId(s.spanId, 8);
        const parentSpanId = normalizeOptionalOtlpId(s.parentSpanId, 8);
        const startMs = nanoToMs(s.startTimeUnixNano);
        const endMs = Math.max(startMs, nanoToMs(s.endTimeUnixNano ?? s.startTimeUnixNano));
        const durationMs = Math.max(1, Math.round(endMs - startMs));
        const spanAttrs = mergeCappedAttrs(resAttrs, attrsToRecord(s.attributes));

        const statusCode = s.status?.code;
        const isError =
          statusCode === 2 ||
          statusCode === 'STATUS_CODE_ERROR' ||
          Number(spanAttrs['http.status_code'] ?? 200) >= 500;

        const spanRecord: SpanRecord = {
          spanId,
          ...(parentSpanId ? { parentSpanId } : {}),
          traceId,
          service: serviceName,
          operation: s.name || 'unnamed-span',
          kind: mapSpanKind(s.kind, spanAttrs),
          startOffsetMs: 0,
          durationMs,
          status: isError ? 'error' : 'ok',
          tags: spanAttrs,
          ...(isError && s.status?.message ? { errorMessage: s.status.message } : {}),
        };

        if (!grouped.has(traceId)) {
          grouped.set(traceId, { spans: [] });
        }
        grouped.get(traceId)!.spans.push({ span: spanRecord, startMs, endMs });
        if (spanRecord.kind === 'server') {
          servicesWithServerSpans.add(spanRecord.service);
        }
        ingested += 1;
      }
    }
  }

  for (const [traceId, bundle] of grouped.entries()) {
    const existing = store.traces.find((t) => t.traceId === traceId);
    const spanMap = new Map<string, { span: SpanRecord; startMs: number; endMs: number }>();

    if (existing) {
      for (const sp of existing.spans) {
        const sMs = existing.startTimeMs + sp.startOffsetMs;
        spanMap.set(sp.spanId, {
          span: sp,
          startMs: sMs,
          endMs: sMs + sp.durationMs,
        });
      }
    }

    for (const item of bundle.spans) {
      spanMap.set(item.span.spanId, item);
    }

    const allItems = Array.from(spanMap.values())
      .sort((a, b) => a.startMs - b.startMs)
      .slice(0, MAX_SPANS_PER_TRACE);

    let minStartMs = Infinity;
    let maxEndMs = -Infinity;
    for (const item of allItems) {
      if (item.startMs < minStartMs) minStartMs = item.startMs;
      if (item.endMs > maxEndMs) maxEndMs = item.endMs;
    }
    if (!Number.isFinite(minStartMs)) minStartMs = Date.now();
    if (!Number.isFinite(maxEndMs) || maxEndMs < minStartMs) maxEndMs = minStartMs;

    const spans: SpanRecord[] = allItems
      .map((b) => ({
        ...b.span,
        startOffsetMs: Math.max(0, Math.round(b.startMs - minStartMs)),
      }))
      .sort((a, b) => a.startOffsetMs - b.startOffsetMs);

    const spanIdSet = new Set(spans.map((sp) => sp.spanId));
    const rootSpan =
      spans.find((sp) => !sp.parentSpanId) ??
      spans.find((sp) => !spanIdSet.has(sp.parentSpanId!)) ??
      spans[0];

    const startTimeMs = Math.round(minStartMs);
    const durationMs = Math.max(1, Math.round(maxEndMs - minStartMs));
    const spanCount = spans.length;
    const hasError = spans.some((sp) => sp.status === 'error');
    const services = Array.from(new Set(spans.map((sp) => sp.service)));

    const newSpanIds = new Set(bundle.spans.map((b) => b.span.spanId));
    for (const item of bundle.spans) {
      if (item.span.kind === 'server') {
        recordRequest(
          item.span.service,
          item.span.durationMs,
          item.span.status === 'error',
          item.startMs
        );
      }
    }
    if (!servicesWithServerSpans.has(rootSpan.service) && newSpanIds.has(rootSpan.spanId)) {
      const rootItem = bundle.spans.find((b) => b.span.spanId === rootSpan.spanId);
      if (rootItem) {
        recordRequest(
          rootSpan.service,
          rootSpan.durationMs,
          rootSpan.status === 'error',
          rootItem.startMs
        );
      }
    }

    if (existing) {
      existing.rootService = rootSpan.service;
      existing.rootOperation = rootSpan.operation;
      existing.startTimeMs = startTimeMs;
      existing.durationMs = durationMs;
      existing.spanCount = spanCount;
      existing.hasError = hasError;
      existing.source = 'otlp';
      existing.services = services;
      existing.spans = spans;
    } else {
      const traceRecord: TraceRecord = {
        traceId,
        rootService: rootSpan.service,
        rootOperation: rootSpan.operation,
        startTimeMs,
        durationMs,
        spanCount,
        hasError,
        source: 'otlp',
        services,
        spans,
      };
      store.addTrace(traceRecord);
    }
  }

  return { partialSuccess: {}, ingested };
}

export function deriveDeploymentFromPod(podName: unknown): string {
  if (typeof podName !== 'string') return '';
  const trimmed = podName.trim();
  if (!trimmed) return '';

  // Kubernetes Deployment pod: <deploy>-<rs-hash>-<pod-hash>
  const deployMatch = trimmed.match(/^(.+)-[a-z0-9]{5,10}-[a-z0-9]{4,6}$/i);
  if (deployMatch && deployMatch[1]) {
    return deployMatch[1];
  }

  // Kubernetes StatefulSet pod: <sts>-<ordinal>
  const stsMatch = trimmed.match(/^(.+)-(\d+)$/);
  if (stsMatch && stsMatch[1]) {
    return stsMatch[1];
  }

  // Kubernetes DaemonSet/Job pod: <name>-<5-char-alnum-with-digit>
  const dsMatch = trimmed.match(/^(.+)-(?=[a-z0-9]*\d)[a-z0-9]{5}$/i);
  if (dsMatch && dsMatch[1]) {
    return dsMatch[1];
  }

  return trimmed;
}

function classifySeverityToken(raw?: string): LogSeverity | null {
  if (!raw) return null;
  const txt = raw.trim().toUpperCase();
  if (!txt) return null;
  if (
    txt.includes('ERR') ||
    txt.includes('FATAL') ||
    txt.includes('CRIT') ||
    txt.includes('PANIC') ||
    txt.includes('EMERG') ||
    txt.includes('ALERT')
  ) {
    return 'ERROR';
  }
  if (txt.includes('WARN')) return 'WARN';
  if (txt.includes('DEBUG') || txt.includes('TRACE')) return 'DEBUG';
  if (txt.includes('INFO')) return 'INFO';
  return null;
}

function mapLogSeverity(
  severityText?: string,
  severityNumber?: number,
  parsedLevel?: string,
  messageText?: string
): LogSeverity {
  const fromSevText = classifySeverityToken(severityText);
  if (fromSevText && fromSevText !== 'INFO') return fromSevText;

  const fromParsed = classifySeverityToken(parsedLevel);
  if (fromParsed) return fromParsed;

  if (fromSevText) return fromSevText;

  if (typeof severityNumber === 'number' && severityNumber >= 1) {
    if (severityNumber >= 17) return 'ERROR';
    if (severityNumber >= 13) return 'WARN';
    if (severityNumber >= 9) return 'INFO';
    return 'DEBUG';
  }

  if (messageText) {
    if (
      /\[(?:error|crit|alert|emerg)\]|\b(?:FATAL|CRITICAL|PANIC|ERROR)\b|(?:^|\s)(?:ERROR|FATAL|PANIC):/i.test(
        messageText
      )
    ) {
      return 'ERROR';
    }
    if (/\[warn(?:ing)?\]|\b(?:WARN|WARNING)\b|(?:^|\s)WARN:/i.test(messageText)) {
      return 'WARN';
    }
    if (/\[(?:debug|trace)\]|\b(?:DEBUG|TRACE)\b/i.test(messageText)) {
      return 'DEBUG';
    }
  }

  return 'INFO';
}

export function ingestOtlpLogs(body: unknown): { partialSuccess: Record<string, never>; ingested: number } {
  const payload = (body ?? {}) as {
    resourceLogs?: Array<{
      resource?: { attributes?: OtlpKeyValue[] };
      scopeLogs?: Array<{
        logRecords?: Array<{
          timeUnixNano?: string | number;
          severityText?: string;
          severityNumber?: number;
          body?: OtlpAnyValue;
          attributes?: OtlpKeyValue[];
          traceId?: string;
          spanId?: string;
        }>;
      }>;
    }>;
  };

  const resourceLogs = Array.isArray(payload.resourceLogs) ? payload.resourceLogs : [];
  let ingested = 0;

  for (const rl of resourceLogs) {
    const resAttrs = attrsToRecord(rl.resource?.attributes);
    const scopeLogs = Array.isArray(rl.scopeLogs) ? rl.scopeLogs : [];

    for (const sl of scopeLogs) {
      const records = Array.isArray(sl.logRecords) ? sl.logRecords : [];
      for (const rec of records) {
        const tsMs = nanoToMs(rec.timeUnixNano);
        const recAttrs = attrsToRecord(rec.attributes);
        const service = String(
          resAttrs['service.name'] ||
            recAttrs['service.name'] ||
            resAttrs['k8s.deployment.name'] ||
            recAttrs['k8s.deployment.name'] ||
            resAttrs['k8s.statefulset.name'] ||
            recAttrs['k8s.statefulset.name'] ||
            resAttrs['k8s.daemonset.name'] ||
            recAttrs['k8s.daemonset.name'] ||
            resAttrs['k8s.container.name'] ||
            recAttrs['k8s.container.name'] ||
            deriveDeploymentFromPod(resAttrs['k8s.pod.name'] ?? recAttrs['k8s.pod.name']) ||
            'otlp-service'
        );
        const host = String(
          resAttrs['host.name'] ||
            recAttrs['host.name'] ||
            resAttrs['k8s.pod.name'] ||
            recAttrs['k8s.pod.name'] ||
            'otlp-host'
        );
        const source =
          resAttrs['log.file.path'] || recAttrs['log.file.path'] ? 'container' : 'otlp';

        const rawDecoded = decodeOtlpValue(rec.body);
        const rawText = String(rawDecoded || '');
        let rawMessage = rawText || '(empty log record)';
        let parsedLevel: string | undefined;
        let jsonTraceId: string | undefined;
        let jsonSpanId: string | undefined;

        const trimmedJson = rawText.trim();
        if (trimmedJson.startsWith('{') && trimmedJson.endsWith('}')) {
          try {
            const parsed = JSON.parse(trimmedJson) as Record<string, unknown>;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const lvl = parsed.level ?? parsed.severity ?? parsed.lvl;
              if (typeof lvl === 'string' && lvl.trim()) {
                parsedLevel = lvl.trim();
              }
              const msg = parsed.msg ?? parsed.message ?? parsed.log;
              if (typeof msg === 'string' && msg.trim()) {
                rawMessage = msg.trim();
              }
              const tid = parsed.trace_id ?? parsed.traceId;
              if (typeof tid === 'string' && tid.trim()) {
                jsonTraceId = normalizeOptionalOtlpId(tid, 16);
              }
              const sid = parsed.span_id ?? parsed.spanId;
              if (typeof sid === 'string' && sid.trim()) {
                jsonSpanId = normalizeOptionalOtlpId(sid, 8);
              }
            }
          } catch {
            // Not valid JSON; keep rawText
          }
        }

        const attrs = mergeCappedAttrs(resAttrs, { ...recAttrs, 'service.name': service });
        const traceId = normalizeOptionalOtlpId(rec.traceId, 16) ?? jsonTraceId;
        const spanId = normalizeOptionalOtlpId(rec.spanId, 8) ?? jsonSpanId;
        const message =
          rawMessage.length > MAX_LOG_MESSAGE_CHARS
            ? rawMessage.slice(0, MAX_LOG_MESSAGE_CHARS)
            : rawMessage;

        store.addLog({
          id: `otlp-log-${Math.trunc(tsMs)}-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: safeIsoTimestamp(tsMs),
          severity: mapLogSeverity(rec.severityText, rec.severityNumber, parsedLevel, rawMessage),
          service,
          host,
          ...(traceId ? { traceId } : {}),
          ...(spanId ? { spanId } : {}),
          message,
          source,
          attributes: attrs,
        });
        ingested += 1;
      }
    }
  }

  return { partialSuccess: {}, ingested };
}

/**
 * OTLP /v1/metrics ingestion validates and counts incoming metric data points.
 * Note: PulseGrid metric charts and service RED metrics are driven by Prometheus
 * PromQL queries, the Kubernetes Collector, and OTLP trace span aggregation.
 */
export function ingestOtlpMetrics(body: unknown): { partialSuccess: Record<string, never>; ingested: number } {
  const payload = (body ?? {}) as {
    resourceMetrics?: Array<{
      resource?: { attributes?: OtlpKeyValue[] };
      scopeMetrics?: Array<{
        metrics?: Array<{
          name?: string;
          gauge?: { dataPoints?: unknown[] };
          sum?: { dataPoints?: unknown[] };
          histogram?: { dataPoints?: unknown[] };
        }>;
      }>;
    }>;
  };

  const resourceMetrics = Array.isArray(payload.resourceMetrics) ? payload.resourceMetrics : [];
  let ingested = 0;
  const servicesWithServerSpans = new Set<string>();

  for (const rm of resourceMetrics) {
    const scopeMetrics = Array.isArray(rm.scopeMetrics) ? rm.scopeMetrics : [];
    for (const sm of scopeMetrics) {
      const metrics = Array.isArray(sm.metrics) ? sm.metrics : [];
      for (const m of metrics) {
        const dpCount =
          (m.gauge?.dataPoints?.length ?? 0) +
          (m.sum?.dataPoints?.length ?? 0) +
          (m.histogram?.dataPoints?.length ?? 0);
        ingested += Math.max(1, dpCount);
      }
    }
  }

  return { partialSuccess: {}, ingested };
}
