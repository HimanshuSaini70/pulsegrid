'use strict';

const os = require('os');
const { NodeSDK } = require('@opentelemetry/sdk-node');
const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { OTLPMetricExporter } = require('@opentelemetry/exporter-metrics-otlp-http');
const { OTLPLogExporter } = require('@opentelemetry/exporter-logs-otlp-http');
const { PeriodicExportingMetricReader } = require('@opentelemetry/sdk-metrics');
const { LoggerProvider, BatchLogRecordProcessor } = require('@opentelemetry/sdk-logs');
const { logs } = require('@opentelemetry/api-logs');
const { Resource } = require('@opentelemetry/resources');
const {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} = require('@opentelemetry/semantic-conventions');

const otlpEndpoint = (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://localhost:4318').replace(/\/+$/, '');
const role = process.env.SERVICE_ROLE === 'orders' ? 'orders' : 'api';
const serviceName = process.env.OTEL_SERVICE_NAME || `shoplite-${role}`;

const resource = new Resource({
  [ATTR_SERVICE_NAME]: serviceName,
  [ATTR_SERVICE_VERSION]: '1.0.0',
  'deployment.environment': 'kind',
  'k8s.namespace.name': process.env.K8S_NAMESPACE_NAME || 'shoplite',
  'k8s.pod.name': process.env.K8S_POD_NAME || os.hostname(),
});

const logExporter = new OTLPLogExporter({
  url: `${otlpEndpoint}/v1/logs`,
});

const loggerProvider = new LoggerProvider({ resource });
loggerProvider.addLogRecordProcessor(
  new BatchLogRecordProcessor(logExporter, {
    scheduledDelayMillis: 1000,
    maxQueueSize: 512,
    maxExportBatchSize: 128,
  })
);
logs.setGlobalLoggerProvider(loggerProvider);

const traceExporter = new OTLPTraceExporter({
  url: `${otlpEndpoint}/v1/traces`,
});

const metricReader = new PeriodicExportingMetricReader({
  exporter: new OTLPMetricExporter({
    url: `${otlpEndpoint}/v1/metrics`,
  }),
  exportIntervalMillis: 10000,
});

const sdk = new NodeSDK({
  resource,
  traceExporter,
  metricReader,
  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-dns': { enabled: false },
      '@opentelemetry/instrumentation-net': { enabled: false },
    }),
  ],
});

sdk.start();

let shutdownPromise = null;
function shutdownTelemetry() {
  if (!shutdownPromise) {
    shutdownPromise = Promise.allSettled([
      sdk.shutdown(),
      loggerProvider.shutdown(),
    ]);
  }
  return shutdownPromise;
}

global.__shopliteShutdownTelemetry = shutdownTelemetry;

module.exports = { sdk, loggerProvider, shutdownTelemetry };
