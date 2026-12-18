import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import protobuf from 'protobufjs';
import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { ProtobufTraceSerializer } from '@opentelemetry/otlp-transformer';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsegrid-otlp-proto-test-'));
process.env.DATA_DIR = tmpDataDir;
delete process.env.PULSEGRID_INGEST_AUTH;
delete process.env.PULSEGRID_INGEST_TOKEN;
delete process.env.PULSEGRID_AUTH_REQUIRED;
delete process.env.PULSEGRID_API_TOKEN;

const otlpProtobuf = await import('../dist/collector/otlpProtobuf.js');
const ingestAuth = await import('../dist/middleware/ingestAuth.js');
const iam = await import('../dist/engine/iam/index.js');
const { store } = await import('../dist/store.js');
const sloRecorder = await import('../dist/engine/sloRecorder.js');

const PROTOBUF = 'application/x-protobuf';
const STATIC_TOKEN = 'static-ingest-secret-0123456789';

// Encoder root built from the same vendored opentelemetry-proto files the server loads.
const protoDir = otlpProtobuf.resolveOtlpProtoDir();
const encoderRoot = new protobuf.Root();
encoderRoot.resolvePath = (_origin, target) => (path.isAbsolute(target) ? target : path.join(protoDir, target));
encoderRoot.loadSync([
  'opentelemetry/proto/collector/trace/v1/trace_service.proto',
  'opentelemetry/proto/collector/logs/v1/logs_service.proto',
  'opentelemetry/proto/collector/metrics/v1/metrics_service.proto',
]);
encoderRoot.resolveAll();
const TraceRequest = encoderRoot.lookupType('opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest');
const TraceResponse = encoderRoot.lookupType('opentelemetry.proto.collector.trace.v1.ExportTraceServiceResponse');
const LogsRequest = encoderRoot.lookupType('opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest');
const LogsResponse = encoderRoot.lookupType('opentelemetry.proto.collector.logs.v1.ExportLogsServiceResponse');
const MetricsRequest = encoderRoot.lookupType('opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest');

function encode(type, obj) {
  const message = type.fromObject(obj);
  const err = type.verify(message);
  assert.equal(err, null, `fixture must be a valid ${type.name}: ${err}`);
  return Buffer.from(type.encode(message).finish());
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

function nowNanos(offsetMs = 0) {
  // Use a sub-millisecond component to prove 64-bit nanosecond precision survives decoding.
  return (BigInt(Date.now() + offsetMs) * 1_000_000n + 123_456n).toString();
}

function nanosToMs(nanos) {
  const n = BigInt(nanos);
  return Number(n / 1_000_000n) + Number(n % 1_000_000n) / 1_000_000;
}

let server;
let baseUrl;
let tracesHookCalls = 0;

async function post(signal, body, { headers = {} } = {}) {
  const res = await fetch(`${baseUrl}/v1/${signal}`, { method: 'POST', headers, body });
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf };
}

before(async () => {
  // Mirror the index.ts wiring: global JSON parser skips /v1, OTLP transport owns it.
  const app = express();
  const jsonBodyParser = express.json({ limit: '10mb' });
  app.use((req, res, next) => (otlpProtobuf.isOtlpHttpPath(req.path) ? next() : jsonBodyParser(req, res, next)));
  otlpProtobuf.registerOtlpHttpRoutes(app, {
    onTracesIngested: () => {
      tracesHookCalls += 1;
    },
  });
  app.use('/v1/{*path}', (req, res) => res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` }));
  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: 'Internal server error', detail: String(err) });
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  sloRecorder.stopSloRecorder();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

beforeEach(() => {
  delete process.env.PULSEGRID_INGEST_AUTH;
  delete process.env.PULSEGRID_INGEST_TOKEN;
  ingestAuth.resetIngestAuthCache();
});

describe('OTLP protobuf decoding → OTLP/JSON shape', () => {
  it('produces hex IDs, decimal-string int64s, numeric enums and full AnyValue shapes', () => {
    const traceId = randomHex(16);
    const spanId = randomHex(8);
    const parentSpanId = randomHex(8);
    const buf = encode(TraceRequest, {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'decode-svc' } }] },
          scopeSpans: [
            {
              scope: { name: 'unit', version: '1.2.3' },
              spans: [
                {
                  traceId: Buffer.from(traceId, 'hex'),
                  spanId: Buffer.from(spanId, 'hex'),
                  parentSpanId: Buffer.from(parentSpanId, 'hex'),
                  name: 'decode-op',
                  kind: 3,
                  startTimeUnixNano: '1766000000123456789',
                  endTimeUnixNano: '1766000000223456789',
                  attributes: [
                    { key: 'big', value: { intValue: '9007199254740993' } },
                    { key: 'neg', value: { intValue: '-42' } },
                    { key: 'zero', value: { intValue: 0 } },
                    { key: 'ratio', value: { doubleValue: 0.25 } },
                    { key: 'flag', value: { boolValue: false } },
                    { key: 'blob', value: { bytesValue: Buffer.from([1, 2, 3, 255]) } },
                    { key: 'list', value: { arrayValue: { values: [{ stringValue: 'a' }, { intValue: 7 }] } } },
                    { key: 'map', value: { kvlistValue: { values: [{ key: 'k', value: { stringValue: 'v' } }] } } },
                  ],
                  links: [{ traceId: Buffer.from(traceId, 'hex'), spanId: Buffer.from(parentSpanId, 'hex') }],
                  status: { code: 2, message: 'boom' },
                },
              ],
            },
          ],
        },
      ],
    });

    const obj = otlpProtobuf.decodeOtlpProtobuf('traces', buf);
    const span = obj.resourceSpans[0].scopeSpans[0].spans[0];
    assert.equal(span.traceId, traceId);
    assert.equal(span.spanId, spanId);
    assert.equal(span.parentSpanId, parentSpanId);
    assert.equal(span.links[0].traceId, traceId);
    assert.equal(span.links[0].spanId, parentSpanId);
    assert.equal(span.kind, 3);
    assert.equal(span.startTimeUnixNano, '1766000000123456789');
    assert.equal(span.endTimeUnixNano, '1766000000223456789');
    assert.deepEqual(span.status, { code: 2, message: 'boom' });
    assert.deepEqual(obj.resourceSpans[0].scopeSpans[0].scope, { name: 'unit', version: '1.2.3' });

    const attrs = Object.fromEntries(span.attributes.map((a) => [a.key, a.value]));
    assert.deepEqual(attrs.big, { intValue: '9007199254740993' });
    assert.deepEqual(attrs.neg, { intValue: '-42' });
    assert.deepEqual(attrs.zero, { intValue: '0' });
    assert.deepEqual(attrs.ratio, { doubleValue: 0.25 });
    assert.deepEqual(attrs.flag, { boolValue: false });
    assert.deepEqual(attrs.blob, { bytesValue: Buffer.from([1, 2, 3, 255]).toString('base64') });
    assert.deepEqual(attrs.list, { arrayValue: { values: [{ stringValue: 'a' }, { intValue: '7' }] } });
    assert.deepEqual(attrs.map, { kvlistValue: { values: [{ key: 'k', value: { stringValue: 'v' } }] } });
  });

  it('throws a 400-class OtlpDecodeError on malformed input instead of leaking protobufjs errors', () => {
    const malformed = [
      Buffer.from([0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f]), // length-delimited field with impossible length
      Buffer.from([0x0f]), // invalid wire type 7
      Buffer.from('this is definitely not protobuf {"resourceSpans":[]}'),
    ];
    for (const buf of malformed) {
      assert.throws(
        () => otlpProtobuf.decodeOtlpProtobuf('traces', buf),
        (err) => err instanceof otlpProtobuf.OtlpDecodeError && err.statusCode === 400 && /Malformed OTLP protobuf/.test(err.message)
      );
    }
  });

  it('only claims /v1 paths for the OTLP transport', () => {
    assert.equal(otlpProtobuf.isOtlpHttpPath('/v1/traces'), true);
    assert.equal(otlpProtobuf.isOtlpHttpPath('/v1/logs/'), true);
    assert.equal(otlpProtobuf.isOtlpHttpPath('/api/traces'), false);
    assert.equal(otlpProtobuf.isOtlpHttpPath('/v10/traces'), false);
  });
});

describe('POST /v1/traces with real OpenTelemetry SDK protobuf encoder', () => {
  function recordSdkSpans(serviceName) {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({
      resource: resourceFromAttributes({ 'service.name': serviceName, 'deployment.environment': 'test' }),
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    });
    const tracer = provider.getTracer('pulsegrid-otlp-test', '1.0.0');
    const startMs = Date.now() - 2_000;

    const root = tracer.startSpan('GET /checkout', {
      kind: SpanKind.SERVER,
      startTime: startMs,
      attributes: { 'http.method': 'GET', 'http.status_code': 200, 'http.route': '/checkout' },
    });
    const child = tracer.startSpan(
      'SELECT orders',
      { kind: SpanKind.CLIENT, startTime: startMs + 5, attributes: { 'db.system': 'postgresql', 'db.rows': 3 } },
      trace.setSpan(context.active(), root)
    );
    child.setStatus({ code: SpanStatusCode.ERROR, message: 'deadlock detected' });
    child.end(startMs + 45);
    root.end(startMs + 120);

    const spans = exporter.getFinishedSpans();
    assert.equal(spans.length, 2);
    const body = ProtobufTraceSerializer.serializeRequest(spans);
    assert.ok(body && body.length > 0);
    return { body: Buffer.from(body), root, child, startMs };
  }

  function assertIngestedTrace({ root, child, startMs }, serviceName) {
    const traceId = root.spanContext().traceId;
    assert.match(traceId, /^[0-9a-f]{32}$/);
    const stored = store.traces.find((t) => t.traceId === traceId);
    assert.ok(stored, 'trace must be stored under its hex trace ID');
    assert.equal(stored.source, 'otlp');
    assert.equal(stored.rootService, serviceName);
    assert.equal(stored.rootOperation, 'GET /checkout');
    assert.equal(stored.spanCount, 2);
    assert.equal(stored.startTimeMs, startMs);
    assert.equal(stored.durationMs, 120);
    assert.equal(stored.hasError, true);

    const rootSpan = stored.spans.find((s) => s.spanId === root.spanContext().spanId);
    const childSpan = stored.spans.find((s) => s.spanId === child.spanContext().spanId);
    assert.ok(rootSpan && childSpan, 'span IDs must be preserved as hex');
    assert.equal(rootSpan.parentSpanId, undefined);
    assert.equal(rootSpan.kind, 'server');
    assert.equal(rootSpan.service, serviceName);
    assert.equal(rootSpan.tags['http.status_code'], 200);
    assert.equal(rootSpan.tags['deployment.environment'], 'test');
    assert.equal(childSpan.parentSpanId, root.spanContext().spanId);
    assert.equal(childSpan.kind, 'db');
    assert.equal(childSpan.status, 'error');
    assert.equal(childSpan.errorMessage, 'deadlock detected');
    assert.equal(childSpan.startOffsetMs, 5);
    assert.equal(childSpan.durationMs, 40);
    assert.equal(childSpan.tags['db.rows'], 3);
  }

  it('ingests an uncompressed protobuf export and replies with an empty protobuf response', async () => {
    const hookBefore = tracesHookCalls;
    const fixture = recordSdkSpans('sdk-proto-svc');
    const { res, buf } = await post('traces', fixture.body, { headers: { 'Content-Type': PROTOBUF } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), PROTOBUF);
    assert.equal(buf.length, 0, 'full success is an empty ExportTraceServiceResponse');
    assert.deepEqual(TraceResponse.toObject(TraceResponse.decode(buf)), {});
    assert.equal(tracesHookCalls, hookBefore + 1, 'post-ingest hook (service refresh + engines) must run');
    assertIngestedTrace(fixture, 'sdk-proto-svc');
  });

  it('ingests a gzip-compressed protobuf export (OpenTelemetry Collector default)', async () => {
    const fixture = recordSdkSpans('sdk-proto-gzip-svc');
    const { res, buf } = await post('traces', zlib.gzipSync(fixture.body), {
      headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'gzip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), PROTOBUF);
    assert.equal(buf.length, 0);
    assertIngestedTrace(fixture, 'sdk-proto-gzip-svc');
  });

  it('accepts the application/protobuf alias and deflate encoding', async () => {
    const fixture = recordSdkSpans('sdk-proto-deflate-svc');
    const { res } = await post('traces', zlib.deflateSync(fixture.body), {
      headers: { 'Content-Type': 'application/protobuf', 'Content-Encoding': 'deflate' },
    });
    assert.equal(res.status, 200);
    assertIngestedTrace(fixture, 'sdk-proto-deflate-svc');
  });
});

describe('POST /v1/logs and /v1/metrics (protobuf)', () => {
  it('ingests protobuf logs with hex trace correlation, severity and nanosecond timestamps', async () => {
    const traceId = randomHex(16);
    const spanId = randomHex(8);
    const timeUnixNano = nowNanos(-500);
    const body = encode(LogsRequest, {
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'proto-log-svc' } },
              { key: 'host.name', value: { stringValue: 'node-7' } },
            ],
          },
          scopeLogs: [
            {
              logRecords: [
                {
                  timeUnixNano,
                  severityNumber: 17,
                  severityText: 'ERROR',
                  body: { stringValue: 'payment declined for order 991' },
                  traceId: Buffer.from(traceId, 'hex'),
                  spanId: Buffer.from(spanId, 'hex'),
                  attributes: [
                    { key: 'order.id', value: { intValue: '991' } },
                    { key: 'retryable', value: { boolValue: true } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const { res, buf } = await post('logs', zlib.gzipSync(body), {
      headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'gzip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), PROTOBUF);
    assert.deepEqual(LogsResponse.toObject(LogsResponse.decode(buf)), {});

    const log = store.logs.find((l) => l.traceId === traceId);
    assert.ok(log, 'log must be stored with hex trace ID');
    assert.equal(log.spanId, spanId);
    assert.equal(log.service, 'proto-log-svc');
    assert.equal(log.host, 'node-7');
    assert.equal(log.severity, 'ERROR');
    assert.equal(log.source, 'otlp');
    assert.equal(log.message, 'payment declined for order 991');
    assert.equal(log.timestamp, new Date(nanosToMs(timeUnixNano)).toISOString());
    assert.equal(log.attributes['order.id'], 991);
    assert.equal(log.attributes.retryable, true);
  });

  it('ingests protobuf metrics and counts every data point', async () => {
    const t = nowNanos();
    const exemplarTraceId = randomHex(16);
    const body = encode(MetricsRequest, {
      resourceMetrics: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'proto-metric-svc' } }] },
          scopeMetrics: [
            {
              metrics: [
                {
                  name: 'queue.depth',
                  gauge: { dataPoints: [{ timeUnixNano: t, asInt: '12' }, { timeUnixNano: t, asDouble: 3.5 }] },
                },
                {
                  name: 'http.requests',
                  sum: {
                    aggregationTemporality: 2,
                    isMonotonic: true,
                    dataPoints: [
                      {
                        timeUnixNano: t,
                        asInt: '9007199254740993',
                        exemplars: [{ timeUnixNano: t, asDouble: 1, traceId: Buffer.from(exemplarTraceId, 'hex') }],
                      },
                    ],
                  },
                },
                {
                  name: 'http.duration',
                  histogram: {
                    aggregationTemporality: 2,
                    dataPoints: [{ timeUnixNano: t, count: '4', sum: 10.5, bucketCounts: ['1', '3'], explicitBounds: [5] }],
                  },
                },
              ],
            },
          ],
        },
      ],
    });

    const decoded = otlpProtobuf.decodeOtlpProtobuf('metrics', body);
    const sumPoint = decoded.resourceMetrics[0].scopeMetrics[0].metrics[1].sum.dataPoints[0];
    assert.equal(sumPoint.asInt, '9007199254740993');
    assert.equal(sumPoint.timeUnixNano, t);
    assert.equal(sumPoint.exemplars[0].traceId, exemplarTraceId);
    assert.equal(decoded.resourceMetrics[0].scopeMetrics[0].metrics[1].sum.aggregationTemporality, 2);

    const { res, buf } = await post('metrics', body, { headers: { 'Content-Type': PROTOBUF } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), PROTOBUF);
    assert.equal(buf.length, 0);
  });
});

describe('OTLP/HTTP JSON path and error handling', () => {
  it('keeps JSON ingest working (plain and gzip) with JSON responses', async () => {
    const traceId = randomHex(16);
    const payload = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'json-svc' } }] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: randomHex(8),
                  name: 'POST /json',
                  kind: 2,
                  startTimeUnixNano: nowNanos(-100),
                  endTimeUnixNano: nowNanos(-50),
                },
              ],
            },
          ],
        },
      ],
    };

    const plain = await post('traces', JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    assert.equal(plain.res.status, 200);
    assert.match(plain.res.headers.get('content-type'), /application\/json/);
    assert.deepEqual(JSON.parse(plain.buf.toString()), { partialSuccess: {}, ingested: 1 });
    assert.ok(store.traces.find((t) => t.traceId === traceId && t.rootService === 'json-svc'));

    const logTraceId = randomHex(16);
    const gz = await post(
      'logs',
      zlib.gzipSync(
        JSON.stringify({
          resourceLogs: [
            {
              resource: { attributes: [{ key: 'service.name', value: { stringValue: 'json-gzip-svc' } }] },
              scopeLogs: [{ logRecords: [{ timeUnixNano: nowNanos(), body: { stringValue: 'gz hello' }, traceId: logTraceId }] }],
            },
          ],
        })
      ),
      { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip' } }
    );
    assert.equal(gz.res.status, 200);
    assert.deepEqual(JSON.parse(gz.buf.toString()), { partialSuccess: {}, ingested: 1 });
    assert.ok(store.logs.find((l) => l.traceId === logTraceId && l.service === 'json-gzip-svc'));
  });

  it('treats a body-less POST as an empty export', async () => {
    const { res, buf } = await post('metrics', undefined);
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(buf.toString()), { partialSuccess: {}, ingested: 0 });
  });

  it('rejects malformed payloads with clear 4xx errors and never 500s', async () => {
    const cases = [
      {
        name: 'malformed protobuf',
        signal: 'traces',
        body: Buffer.from([0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f]),
        headers: { 'Content-Type': PROTOBUF },
        status: 400,
        error: /Malformed OTLP protobuf ExportTraceServiceRequest/,
      },
      {
        name: 'malformed protobuf logs (gzip)',
        signal: 'logs',
        body: zlib.gzipSync(Buffer.from([0x0f, 0x01, 0x02])),
        headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'gzip' },
        status: 400,
        error: /Malformed OTLP protobuf ExportLogsServiceRequest/,
      },
      {
        name: 'corrupt gzip stream',
        signal: 'traces',
        body: Buffer.from('definitely-not-gzip'),
        headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'gzip' },
        status: 400,
        error: /./,
      },
      {
        name: 'malformed JSON',
        signal: 'traces',
        body: '{"resourceSpans": [',
        headers: { 'Content-Type': 'application/json' },
        status: 400,
        error: /Malformed OTLP JSON payload/,
      },
      {
        name: 'JSON array instead of object',
        signal: 'logs',
        body: '[]',
        headers: { 'Content-Type': 'application/json' },
        status: 400,
        error: /expected a JSON object/,
      },
      {
        name: 'unsupported content type',
        signal: 'traces',
        body: 'resourceSpans=1',
        headers: { 'Content-Type': 'text/plain' },
        status: 415,
        error: /application\/x-protobuf or application\/json/,
      },
      {
        name: 'unsupported content encoding',
        signal: 'traces',
        body: Buffer.from([0x00]),
        headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'snappy' },
        status: 415,
        error: /Unsupported Content-Encoding "snappy"/,
      },
    ];

    for (const c of cases) {
      const { res, buf } = await post(c.signal, c.body, { headers: c.headers });
      assert.equal(res.status, c.status, `${c.name}: expected ${c.status}, got ${res.status} ${buf.toString()}`);
      const json = JSON.parse(buf.toString());
      assert.match(json.error, c.error, `${c.name}: unexpected error message "${json.error}"`);
    }
  });

  it('enforces the 10 MB limit on the decompressed size (gzip bomb protection)', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(11 * 1024 * 1024, 0));
    assert.ok(bomb.length < 100 * 1024, 'compressed fixture should be tiny');
    const { res, buf } = await post('traces', bomb, { headers: { 'Content-Type': PROTOBUF, 'Content-Encoding': 'gzip' } });
    assert.equal(res.status, 413);
    assert.match(JSON.parse(buf.toString()).error, /exceeds the 10mb limit/);
  });
});

describe('Optional ingest authentication (PULSEGRID_INGEST_AUTH)', () => {
  function minimalTraceBody(serviceName) {
    return encode(TraceRequest, {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: serviceName } }] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId: crypto.randomBytes(16),
                  spanId: crypto.randomBytes(8),
                  name: 'auth-op',
                  kind: 2,
                  startTimeUnixNano: nowNanos(-10),
                  endTimeUnixNano: nowNanos(),
                },
              ],
            },
          ],
        },
      ],
    });
  }

  const protoHeaders = (extra = {}) => ({ 'Content-Type': PROTOBUF, ...extra });

  it('is open by default (unset)', async () => {
    const { res } = await post('traces', minimalTraceBody('auth-off-svc'), { headers: protoHeaders() });
    assert.equal(res.status, 200);
  });

  it('requires a token when enabled and accepts the static token via Bearer or x-pulsegrid-key', async () => {
    process.env.PULSEGRID_INGEST_AUTH = 'true';
    process.env.PULSEGRID_INGEST_TOKEN = STATIC_TOKEN;

    for (const headers of [
      protoHeaders(),
      protoHeaders({ Authorization: 'Bearer wrong-token' }),
      protoHeaders({ 'x-pulsegrid-key': `${STATIC_TOKEN}x` }),
      protoHeaders({ Authorization: 'Basic Zm9vOmJhcg==' }),
    ]) {
      const { res, buf } = await post('traces', minimalTraceBody('auth-denied-svc'), { headers });
      assert.equal(res.status, 401);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.deepEqual(JSON.parse(buf.toString()), { error: 'Ingest authentication required' });
    }

    const jsonDenied = await post('logs', '{}', { headers: { 'Content-Type': 'application/json' } });
    assert.equal(jsonDenied.res.status, 401);
    assert.deepEqual(JSON.parse(jsonDenied.buf.toString()), { error: 'Ingest authentication required' });

    const bearer = await post('traces', minimalTraceBody('auth-bearer-svc'), {
      headers: protoHeaders({ Authorization: `Bearer ${STATIC_TOKEN}` }),
    });
    assert.equal(bearer.res.status, 200);

    const keyHeader = await post('logs', '{}', {
      headers: { 'Content-Type': 'application/json', 'x-pulsegrid-key': STATIC_TOKEN },
    });
    assert.equal(keyHeader.res.status, 200);
  });

  it('accepts valid scoped pgk_ API keys and rejects expired ones', async () => {
    process.env.PULSEGRID_INGEST_AUTH = 'true';
    const actor = { actorEmail: 'admin@pulsegrid.io' };
    const { key: validKey } = iam.createApiKey({ name: 'otel-collector', roleId: 'viewer' }, actor);
    const { key: expiredKey } = iam.createApiKey(
      { name: 'expired-collector', roleId: 'viewer', expiresAt: new Date(Date.now() - 60_000).toISOString() },
      actor
    );
    assert.match(validKey, /^pgk_/);

    const viaBearer = await post('traces', minimalTraceBody('auth-key-svc'), {
      headers: protoHeaders({ Authorization: `Bearer ${validKey}` }),
    });
    assert.equal(viaBearer.res.status, 200);

    const viaHeader = await post('metrics', zlib.gzipSync(encode(MetricsRequest, {})), {
      headers: protoHeaders({ 'x-pulsegrid-key': validKey, 'Content-Encoding': 'gzip' }),
    });
    assert.equal(viaHeader.res.status, 200);

    const expired = await post('traces', minimalTraceBody('auth-expired-svc'), {
      headers: protoHeaders({ Authorization: `Bearer ${expiredKey}` }),
    });
    assert.equal(expired.res.status, 401);

    const forged = await post('traces', minimalTraceBody('auth-forged-svc'), {
      headers: protoHeaders({ Authorization: `Bearer pgk_${'0'.repeat(40)}` }),
    });
    assert.equal(forged.res.status, 401);
  });

  it('rejects before reading the body (oversized unauthenticated payloads are not parsed)', async () => {
    process.env.PULSEGRID_INGEST_AUTH = 'true';
    process.env.PULSEGRID_INGEST_TOKEN = STATIC_TOKEN;
    const { res } = await post('traces', Buffer.alloc(11 * 1024 * 1024, 1), { headers: protoHeaders() });
    assert.equal(res.status, 401);
  });
});
