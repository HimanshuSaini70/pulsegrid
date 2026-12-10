'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { context, trace, isSpanContextValid } = require('@opentelemetry/api');
const { logs, SeverityNumber } = require('@opentelemetry/api-logs');

const requestContext = new AsyncLocalStorage();

const SEVERITY_MAP = {
  debug: { number: SeverityNumber.DEBUG, text: 'DEBUG', priority: 10 },
  info: { number: SeverityNumber.INFO, text: 'INFO', priority: 20 },
  warn: { number: SeverityNumber.WARN, text: 'WARN', priority: 30 },
  error: { number: SeverityNumber.ERROR, text: 'ERROR', priority: 40 },
};

const configuredLevel = String(process.env.LOG_LEVEL || 'info').trim().toLowerCase();
const minPriority = (SEVERITY_MAP[configuredLevel] || SEVERITY_MAP.info).priority;

const serviceName =
  process.env.OTEL_SERVICE_NAME ||
  (process.env.SERVICE_ROLE === 'orders' ? 'shoplite-orders' : 'shoplite-api');

function isLevelEnabled(level) {
  const normalized = String(level || 'info').toLowerCase();
  const severity = SEVERITY_MAP[normalized] || SEVERITY_MAP.info;
  return severity.priority >= minPriority;
}

function sanitizeAttrs(attrs) {
  if (!attrs || typeof attrs !== 'object') return {};
  const out = {};
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined) continue;
    if (val instanceof Error) {
      out[key] = val.message;
    } else if (typeof val === 'bigint') {
      out[key] = Number(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function runWithRequestContext(store, fn) {
  return requestContext.run(store, fn);
}

function getRequestContext() {
  return requestContext.getStore() || null;
}

/**
 * Emit a structured JSON log line to stdout and forward it via the
 * global OpenTelemetry LoggerProvider with the active span context.
 */
function log(level, msg, attrs = {}, options = {}) {
  const normalized = String(level || 'info').toLowerCase();
  const severity = SEVERITY_MAP[normalized] || SEVERITY_MAP.info;

  if (!options.force && severity.priority < minPriority) {
    return false;
  }

  const reqCtx = requestContext.getStore();
  const mergedAttrs =
    reqCtx && reqCtx.requestId && attrs && attrs.request_id === undefined
      ? { request_id: reqCtx.requestId, ...attrs }
      : attrs;
  const cleanAttrs = sanitizeAttrs(mergedAttrs);
  const activeCtx = context.active();
  const spanCtx = trace.getSpan(activeCtx)?.spanContext();
  const hasValidSpan =
    Boolean(spanCtx) &&
    (typeof isSpanContextValid === 'function'
      ? isSpanContextValid(spanCtx)
      : Boolean(
          spanCtx.traceId &&
            !/^0+$/.test(spanCtx.traceId) &&
            spanCtx.spanId &&
            !/^0+$/.test(spanCtx.spanId)
        ));

  const entry = {
    ts: new Date().toISOString(),
    level: severity.text,
    service: serviceName,
    msg: String(msg),
    ...cleanAttrs,
  };

  if (hasValidSpan) {
    entry.trace_id = spanCtx.traceId;
    entry.span_id = spanCtx.spanId;
  }

  process.stdout.write(`${JSON.stringify(entry)}\n`);

  try {
    logs.getLogger('shoplite').emit({
      severityNumber: severity.number,
      severityText: severity.text,
      body: String(msg),
      attributes: cleanAttrs,
      context: activeCtx,
    });
  } catch {
    // Never let telemetry emission break request handling.
  }

  return true;
}

module.exports = {
  log,
  isLevelEnabled,
  configuredLevel,
  runWithRequestContext,
  getRequestContext,
};
