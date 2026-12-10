'use strict';

const { context, trace } = require('@opentelemetry/api');
const { logs, SeverityNumber } = require('@opentelemetry/api-logs');

const SEVERITY_MAP = {
  debug: { number: SeverityNumber.DEBUG, text: 'DEBUG' },
  info: { number: SeverityNumber.INFO, text: 'INFO' },
  warn: { number: SeverityNumber.WARN, text: 'WARN' },
  error: { number: SeverityNumber.ERROR, text: 'ERROR' },
};

const serviceName =
  process.env.OTEL_SERVICE_NAME ||
  (process.env.SERVICE_ROLE === 'orders' ? 'shoplite-orders' : 'shoplite-api');

/**
 * Emit a structured JSON log line to stdout and forward it via the
 * global OpenTelemetry LoggerProvider with the active span context.
 */
function log(level, msg, attrs = {}) {
  const normalized = String(level || 'info').toLowerCase();
  const severity = SEVERITY_MAP[normalized] || SEVERITY_MAP.info;
  const activeCtx = context.active();
  const activeSpan = trace.getSpan(activeCtx);
  const spanCtx = activeSpan ? activeSpan.spanContext() : null;

  const entry = {
    ts: new Date().toISOString(),
    level: severity.text,
    service: serviceName,
    msg,
    ...attrs,
  };

  if (spanCtx && spanCtx.traceId && spanCtx.spanId) {
    entry.trace_id = spanCtx.traceId;
    entry.span_id = spanCtx.spanId;
  }

  process.stdout.write(`${JSON.stringify(entry)}\n`);

  try {
    logs.getLogger('shoplite').emit({
      severityNumber: severity.number,
      severityText: severity.text,
      body: msg,
      attributes: attrs,
      context: activeCtx,
    });
  } catch {
    // Never let telemetry emission break request handling.
  }
}

module.exports = { log };
