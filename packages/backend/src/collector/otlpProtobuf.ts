import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import protobuf from 'protobufjs';
import { ingestAuthMiddleware, logIngestAuthPosture } from '../middleware/ingestAuth.js';
import { ingestOtlpLogs, ingestOtlpMetrics, ingestOtlpTraces } from './otlpIngest.js';

/**
 * OTLP/HTTP transport for PulseGrid.
 *
 * Accepts both OTLP/HTTP encodings defined by the OpenTelemetry protocol spec:
 *   - `application/x-protobuf` (default for most SDKs and the OpenTelemetry Collector)
 *   - `application/json`
 * with optional `Content-Encoding: gzip | deflate | br`.
 *
 * Protobuf payloads are decoded with the vendored opentelemetry-proto definitions
 * (packages/backend/proto) and converted into the canonical OTLP/JSON object shape
 * consumed by `ingestOtlpTraces/Logs/Metrics`: camelCase fields, hex trace/span IDs,
 * 64-bit integers as decimal strings and enums as numbers.
 */

export type OtlpSignal = 'traces' | 'logs' | 'metrics';

export const OTLP_SIGNALS: readonly OtlpSignal[] = ['traces', 'logs', 'metrics'];
export const OTLP_BODY_LIMIT = '10mb';
export const OTLP_PROTOBUF_CONTENT_TYPE = 'application/x-protobuf';
const PROTOBUF_MEDIA_TYPES = ['application/x-protobuf', 'application/protobuf'];
const JSON_MEDIA_TYPES = ['application/json'];

interface SignalProtoSpec {
  file: string;
  request: string;
  response: string;
}

const SIGNAL_PROTOS: Record<OtlpSignal, SignalProtoSpec> = {
  traces: {
    file: 'opentelemetry/proto/collector/trace/v1/trace_service.proto',
    request: 'opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest',
    response: 'opentelemetry.proto.collector.trace.v1.ExportTraceServiceResponse',
  },
  logs: {
    file: 'opentelemetry/proto/collector/logs/v1/logs_service.proto',
    request: 'opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest',
    response: 'opentelemetry.proto.collector.logs.v1.ExportLogsServiceResponse',
  },
  metrics: {
    file: 'opentelemetry/proto/collector/metrics/v1/metrics_service.proto',
    request: 'opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest',
    response: 'opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse',
  },
};

/** OTLP/JSON mapping: 64-bit ints as decimal strings, enums as numbers, bytes as base64 (IDs re-encoded as hex). */
const TO_OBJECT_OPTIONS: protobuf.IConversionOptions = {
  longs: String,
  enums: Number,
  bytes: String,
  defaults: false,
  arrays: false,
  objects: false,
  oneofs: false,
  json: true,
};

/** Fields that the OTLP/JSON spec encodes as lowercase hex instead of base64. */
const HEX_ID_FIELDS = new Set(['traceId', 'spanId', 'parentSpanId']);

export class OtlpDecodeError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'OtlpDecodeError';
  }
}

export class OtlpCodecUnavailableError extends Error {
  readonly statusCode = 415;

  constructor(message: string) {
    super(message);
    this.name = 'OtlpCodecUnavailableError';
  }
}

interface OtlpProtobufCodec {
  requestTypes: Record<OtlpSignal, protobuf.Type>;
  emptyResponses: Record<OtlpSignal, Buffer>;
}

let cachedCodec: OtlpProtobufCodec | null = null;
let cachedLoadError: Error | null = null;

export function resolveOtlpProtoDir(): string {
  const override = process.env.PULSEGRID_OTLP_PROTO_DIR?.trim();
  if (override) return path.resolve(override);
  // Works from both src/collector (tsx) and dist/collector (compiled): ../../proto → packages/backend/proto
  return fileURLToPath(new URL('../../proto/', import.meta.url));
}

/**
 * Loads and caches the OTLP protobuf definitions. Throws `OtlpCodecUnavailableError`
 * if the vendored .proto files are missing or invalid (the failure is cached so we
 * never re-read the filesystem on the hot path).
 */
export function loadOtlpProtobufCodec(): OtlpProtobufCodec {
  if (cachedCodec) return cachedCodec;
  if (cachedLoadError) throw cachedLoadError;

  const protoDir = resolveOtlpProtoDir();
  try {
    const root = new protobuf.Root();
    root.resolvePath = (_origin: string, target: string): string =>
      path.isAbsolute(target) ? target : path.join(protoDir, target);
    root.loadSync(
      OTLP_SIGNALS.map((signal) => SIGNAL_PROTOS[signal].file),
      { keepCase: false }
    );
    root.resolveAll();

    const requestTypes = {} as Record<OtlpSignal, protobuf.Type>;
    const emptyResponses = {} as Record<OtlpSignal, Buffer>;
    for (const signal of OTLP_SIGNALS) {
      const spec = SIGNAL_PROTOS[signal];
      requestTypes[signal] = root.lookupType(spec.request);
      const responseType = root.lookupType(spec.response);
      emptyResponses[signal] = Buffer.from(responseType.encode(responseType.create({})).finish());
    }

    cachedCodec = { requestTypes, emptyResponses };
    return cachedCodec;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    cachedLoadError = new OtlpCodecUnavailableError(
      `OTLP/protobuf support is unavailable on this server (failed to load proto definitions from ${protoDir}: ${reason}). ` +
        'Send OTLP/HTTP JSON (Content-Type: application/json) instead.'
    );
    throw cachedLoadError;
  }
}

/** Re-encodes base64 ID fields as lowercase hex, iteratively (no recursion depth risk). */
function normalizeIdFields(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item !== null && typeof item === 'object') stack.push(item);
      }
      continue;
    }
    if (node === null || typeof node !== 'object') continue;

    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const value = record[key];
      if (HEX_ID_FIELDS.has(key) && typeof value === 'string') {
        record[key] = Buffer.from(value, 'base64').toString('hex');
      } else if (value !== null && typeof value === 'object') {
        stack.push(value);
      }
    }
  }
}

function describeSignal(signal: OtlpSignal): string {
  return SIGNAL_PROTOS[signal].request.split('.').pop() ?? signal;
}

/**
 * Decodes an OTLP protobuf `Export*ServiceRequest` into the OTLP/JSON object shape.
 * Throws `OtlpDecodeError` for malformed payloads (never lets protobufjs errors escape).
 */
export function decodeOtlpProtobuf(signal: OtlpSignal, payload: Uint8Array): Record<string, unknown> {
  const type = loadOtlpProtobufCodec().requestTypes[signal];
  try {
    const message = type.decode(payload);
    const obj = type.toObject(message, TO_OBJECT_OPTIONS) as Record<string, unknown>;
    normalizeIdFields(obj);
    return obj;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new OtlpDecodeError(`Malformed OTLP protobuf ${describeSignal(signal)}: ${reason}`);
  }
}

/** Serialized empty `Export*ServiceResponse` (full success, no partial_success). */
export function encodeOtlpProtobufResponse(signal: OtlpSignal): Buffer {
  return loadOtlpProtobufCodec().emptyResponses[signal];
}

// ---------------------------------------------------------------------------
// HTTP transport
// ---------------------------------------------------------------------------

type OtlpFormat = 'protobuf' | 'json';
type IngestResult = { partialSuccess: Record<string, never>; ingested: number };

const INGESTERS: Record<OtlpSignal, (body: unknown) => IngestResult> = {
  traces: ingestOtlpTraces,
  logs: ingestOtlpLogs,
  metrics: ingestOtlpMetrics,
};

/**
 * True for paths owned by the OTLP transport. The global JSON body parser must skip
 * these so the transport can authenticate first and negotiate JSON vs protobuf itself.
 */
export function isOtlpHttpPath(pathname: string): boolean {
  return pathname === '/v1' || pathname.startsWith('/v1/');
}

export interface OtlpHttpRouteOptions {
  /** Invoked after a successful trace ingest (e.g. refresh service aggregation, run engines). */
  onTracesIngested?: () => void;
}

function negotiateFormat(req: Request, res: Response, next: NextFunction): void {
  const matched = req.is([...PROTOBUF_MEDIA_TYPES, ...JSON_MEDIA_TYPES]);
  const emptyUntypedBody = !req.headers['content-type'] && req.headers['content-length']?.trim() === '0';
  if (matched === null || emptyUntypedBody) {
    // Request without a body: treat as an empty JSON export (no-op ingest).
    res.locals.otlpFormat = 'json' satisfies OtlpFormat;
    next();
    return;
  }
  if (matched === false) {
    res.status(415).json({
      error: `Unsupported Content-Type "${req.headers['content-type'] ?? ''}". OTLP/HTTP accepts application/x-protobuf or application/json.`,
    });
    return;
  }
  res.locals.otlpFormat = (PROTOBUF_MEDIA_TYPES.includes(matched) ? 'protobuf' : 'json') satisfies OtlpFormat;
  next();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function createSignalHandler(signal: OtlpSignal, options: OtlpHttpRouteOptions) {
  return (req: Request, res: Response): void => {
    const format = res.locals.otlpFormat as OtlpFormat;

    let payload: Record<string, unknown>;
    if (format === 'protobuf') {
      const raw: unknown = req.body;
      payload = decodeOtlpProtobuf(signal, Buffer.isBuffer(raw) ? raw : Buffer.alloc(0));
    } else {
      const body: unknown = req.body ?? {};
      if (!isPlainObject(body)) {
        res.status(400).json({ error: `Malformed OTLP JSON ${describeSignal(signal)}: expected a JSON object` });
        return;
      }
      payload = body;
    }

    const out = INGESTERS[signal](payload);

    if (signal === 'traces' && options.onTracesIngested) {
      try {
        options.onTracesIngested();
      } catch (err) {
        // Data is already ingested; never make exporters retry (and duplicate) because of a downstream engine error.
        console.error('[PulseGrid OTLP] Post-ingest trace hook failed:', err);
      }
    }

    if (format === 'protobuf') {
      res.status(200).setHeader('Content-Type', OTLP_PROTOBUF_CONTENT_TYPE);
      res.end(encodeOtlpProtobufResponse(signal));
      return;
    }
    res.status(200).json(out);
  };
}

interface HttpErrorLike {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
  message?: string;
}

function otlpErrorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof OtlpDecodeError || err instanceof OtlpCodecUnavailableError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  const httpErr = (err ?? {}) as HttpErrorLike;
  const status = httpErr.status ?? httpErr.statusCode;
  switch (httpErr.type) {
    case 'entity.too.large':
      res.status(413).json({ error: `OTLP payload exceeds the ${OTLP_BODY_LIMIT} limit (after decompression)` });
      return;
    case 'encoding.unsupported':
      res.status(415).json({
        error: `Unsupported Content-Encoding "${req.headers['content-encoding'] ?? ''}". Supported: gzip, deflate, br, identity.`,
      });
      return;
    case 'entity.parse.failed':
      res.status(400).json({ error: 'Malformed OTLP JSON payload' });
      return;
    default:
      break;
  }

  if (typeof status === 'number' && status >= 400 && status < 500) {
    const message = httpErr.expose && httpErr.message ? httpErr.message : 'Bad OTLP request';
    res.status(status).json({ error: message });
    return;
  }

  next(err);
}

/**
 * Registers `POST /v1/traces`, `/v1/logs` and `/v1/metrics` with optional ingest auth,
 * content negotiation (protobuf/JSON), transparent gzip/deflate/br decompression and
 * a 10 MB decompressed body limit.
 */
export function registerOtlpHttpRoutes(app: Express, options: OtlpHttpRouteOptions = {}): void {
  logIngestAuthPosture();
  try {
    loadOtlpProtobufCodec();
  } catch (err) {
    console.error(`[PulseGrid OTLP] ${err instanceof Error ? err.message : String(err)}`);
  }

  const jsonParser = express.json({ limit: OTLP_BODY_LIMIT, type: JSON_MEDIA_TYPES, inflate: true });
  const protobufParser = express.raw({ limit: OTLP_BODY_LIMIT, type: PROTOBUF_MEDIA_TYPES, inflate: true });

  for (const signal of OTLP_SIGNALS) {
    app.post(
      `/v1/${signal}`,
      ingestAuthMiddleware,
      negotiateFormat,
      jsonParser,
      protobufParser,
      createSignalHandler(signal, options)
    );
  }

  app.use('/v1', otlpErrorHandler);
}
