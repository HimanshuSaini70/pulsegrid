import crypto from 'node:crypto';
import { store } from '../store.js';
import { LogSeverity, SpanKind, SpanRecord, TraceRecord } from '../types.js';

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

function attrsToRecord(attrs?: OtlpKeyValue[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!Array.isArray(attrs)) return out;
  for (const item of attrs) {
    if (item && item.key) {
      out[item.key] = decodeOtlpValue(item.value);
    }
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

function nanoToMs(nano?: string | number): number {
  if (nano === undefined || nano === null || nano === '') return Date.now();
  try {
    const n = typeof nano === 'string' ? BigInt(nano) : BigInt(Math.trunc(nano));
    return Number(n / 1_000_000n) + Number(n % 1_000_000n) / 1_000_000;
  } catch {
    const num = Number(nano);
    return Number.isFinite(num) ? num / 1_000_000 : Date.now();
  }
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
        const spanAttrs = { ...resAttrs, ...attrsToRecord(s.attributes) };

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

    const allItems = Array.from(spanMap.values());
    const minStartMs = Math.min(...allItems.map((b) => b.startMs));
    const maxEndMs = Math.max(...allItems.map((b) => b.endMs));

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

function mapLogSeverity(severityText?: string, severityNumber?: number): LogSeverity {
  const txt = (severityText || '').toUpperCase();
  if (txt.includes('ERR') || txt.includes('FATAL') || txt.includes('CRIT')) return 'ERROR';
  if (txt.includes('WARN')) return 'WARN';
  if (txt.includes('DEBUG') || txt.includes('TRACE')) return 'DEBUG';
  if (txt.includes('INFO')) return 'INFO';

  if (typeof severityNumber === 'number') {
    if (severityNumber >= 17) return 'ERROR';
    if (severityNumber >= 13) return 'WARN';
    if (severityNumber >= 9) return 'INFO';
    return 'DEBUG';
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
        const service = String(resAttrs['service.name'] || recAttrs['service.name'] || 'otlp-service');
        const host = String(resAttrs['host.name'] || recAttrs['host.name'] || 'otlp-host');
        const attrs = { ...resAttrs, ...recAttrs, 'service.name': service };
        const traceId = normalizeOptionalOtlpId(rec.traceId, 16);
        const spanId = normalizeOptionalOtlpId(rec.spanId, 8);

        store.addLog({
          id: `otlp-log-${tsMs}-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: new Date(tsMs).toISOString(),
          severity: mapLogSeverity(rec.severityText, rec.severityNumber),
          service,
          host,
          ...(traceId ? { traceId } : {}),
          ...(spanId ? { spanId } : {}),
          message: String(decodeOtlpValue(rec.body) || '(empty log record)'),
          source: 'otlp',
          attributes: attrs,
        });
        ingested += 1;
      }
    }
  }

  return { partialSuccess: {}, ingested };
}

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
