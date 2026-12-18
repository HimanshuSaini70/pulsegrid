import React from 'react';
import { C, Callout, CodeTabs, DocCode, H2, P, Strong, UL } from '../components';
import type { DocPageDef } from '../types';
import {
  CommonTroubleshooting,
  GrpcBridgeSection,
  OtelEnvExplainer,
  VerifyInPulseGridSection,
  otelEnvBlock,
} from './shared';

/* -------------------------------------------------------------------------- */
/* Node.js                                                                     */
/* -------------------------------------------------------------------------- */

const NodejsPage: React.FC = () => (
  <>
    <P>
      Zero-code auto-instrumentation for Node.js 18+ using the official OpenTelemetry Node SDK. Traces HTTP
      servers, <C>fetch</C>/<C>undici</C>, Express, Fastify, NestJS, PostgreSQL (<C>pg</C>), Redis, Prisma, and
      more without changing application code.
    </P>

    <H2>1. Install</H2>
    <CodeTabs
      syncKey="node-pm"
      tabs={[
        {
          label: 'npm',
          code: `npm install @opentelemetry/api @opentelemetry/auto-instrumentations-node`,
        },
        {
          label: 'pnpm',
          code: `pnpm add @opentelemetry/api @opentelemetry/auto-instrumentations-node`,
        },
        {
          label: 'yarn',
          code: `yarn add @opentelemetry/api @opentelemetry/auto-instrumentations-node`,
        },
      ]}
    />

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('orders-api')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <CodeTabs
      syncKey="node-module"
      tabs={[
        {
          label: 'CommonJS',
          code: `node --require @opentelemetry/auto-instrumentations-node/register dist/server.js`,
        },
        {
          label: 'ESM (Node 20+)',
          code: `node --import @opentelemetry/auto-instrumentations-node/register dist/server.mjs`,
        },
      ]}
    />
    <P>
      You can also set <C>NODE_OPTIONS="--require @opentelemetry/auto-instrumentations-node/register"</C> in your
      Dockerfile or systemd unit so every Node process is instrumented automatically.
    </P>

    <VerifyInPulseGridSection serviceName="orders-api" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Express / Fastify / Koa</Strong> — route templates (e.g. <C>GET /users/:id</C>) are captured
        automatically when the register hook loads before the framework is imported.
      </li>
      <li>
        <Strong>Next.js</Strong> — add an <C>instrumentation.ts</C> file using{' '}
        <C>@vercel/otel</C> or <C>@opentelemetry/sdk-node</C> with the same <C>OTEL_EXPORTER_OTLP_*</C> env vars.
      </li>
      <li>
        <Strong>Structured logs (Pino / Winston)</Strong> — auto-instrumentation injects <C>trace_id</C> and{' '}
        <C>span_id</C> into log records so PulseGrid links logs directly to traces.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>Enable SDK debug logs</Strong> — run with <C>OTEL_LOG_LEVEL=debug</C> to see every export request
        and HTTP status code.
      </li>
      <li>
        <Strong>Missing spans for ESM imports</Strong> — use <C>--import</C> instead of <C>--require</C> on Node
        20+ ESM projects so loader hooks wrap <C>import</C> statements.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* Python                                                                      */
/* -------------------------------------------------------------------------- */

const PythonPage: React.FC = () => (
  <>
    <P>
      Zero-code instrumentation for Python 3.9+ using <C>opentelemetry-distro</C> and{' '}
      <C>opentelemetry-instrument</C>. Automatically instruments FastAPI, Django, Flask, Starlette,{' '}
      <C>requests</C>, <C>httpx</C>, SQLAlchemy, <C>psycopg</C>, and Redis.
    </P>

    <H2>1. Install</H2>
    <CodeTabs
      syncKey="py-pm"
      tabs={[
        {
          label: 'pip',
          code: `
pip install opentelemetry-distro opentelemetry-exporter-otlp-proto-http
opentelemetry-bootstrap -a install`,
        },
        {
          label: 'uv',
          code: `
uv pip install opentelemetry-distro opentelemetry-exporter-otlp-proto-http
uv run opentelemetry-bootstrap -a install`,
        },
      ]}
    />
    <P>
      <C>opentelemetry-bootstrap -a install</C> scans your virtual environment and installs matching
      instrumentation packages for the libraries you use.
    </P>

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('payments-api')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <CodeTabs
      syncKey="py-server"
      tabs={[
        {
          label: 'FastAPI / Uvicorn',
          code: `opentelemetry-instrument uvicorn app.main:app --host 0.0.0.0 --port 8000`,
        },
        {
          label: 'Django / Gunicorn',
          code: `opentelemetry-instrument gunicorn myproject.wsgi:application --bind 0.0.0.0:8000`,
        },
        {
          label: 'Flask',
          code: `opentelemetry-instrument flask --app app run --host 0.0.0.0 --port 5000`,
        },
      ]}
    />

    <VerifyInPulseGridSection serviceName="payments-api" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Gunicorn multi-worker</Strong> — pass <C>--preload</C> only if you initialize OTel in the{' '}
        <C>post_fork</C> hook; otherwise run without <C>--preload</C> so each worker owns its own batch exporter
        thread.
      </li>
      <li>
        <Strong>Log correlation</Strong> — set <C>OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED=true</C> and{' '}
        <C>OTEL_LOGS_EXPORTER=otlp</C> to export Python <C>logging</C> records with <C>traceId</C>.
      </li>
      <li>
        <Strong>Celery workers</Strong> — wrap <C>celery -A app worker</C> with <C>opentelemetry-instrument</C> to
        propagate trace context across background tasks.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>No spans exported on short-lived scripts</Strong> — batch exporters flush every 5 s; ensure the
        process exits cleanly (not <C>os._exit</C>) so the shutdown hook flushes pending spans.
      </li>
      <li>
        <Strong>Debug exporter output</Strong> — temporarily set <C>OTEL_TRACES_EXPORTER=console,otlp</C> to print
        spans locally and confirm instrumentation is firing.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* Java                                                                        */
/* -------------------------------------------------------------------------- */

const JavaPage: React.FC = () => (
  <>
    <P>
      The OpenTelemetry Java agent (<C>opentelemetry-javaagent.jar</C>) attaches at JVM startup and instruments
      Spring Boot, Quarkus, Micronaut, Tomcat, Netty, JDBC, Hibernate, Kafka, and HTTP clients with zero code
      changes.
    </P>

    <H2>1. Install</H2>
    <DocCode
      code={`
curl -fsSL https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar \\
  -o opentelemetry-javaagent.jar`}
    />

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('billing-service')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode
      code={`
java -javaagent:./opentelemetry-javaagent.jar -jar target/billing-service.jar`}
    />
    <P>
      In a container, set <C>JAVA_TOOL_OPTIONS="-javaagent:/opt/opentelemetry-javaagent.jar"</C> so the agent
      attaches without changing your entrypoint.
    </P>

    <VerifyInPulseGridSection serviceName="billing-service" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Spring Boot 3</Strong> — works out of the box with the Java agent; you do not need to add
        Micrometer OTLP dependencies unless you prefer library-level instrumentation.
      </li>
      <li>
        <Strong>Logback / Log4j2</Strong> — the Java agent automatically exports structured logs over OTLP/HTTP
        and populates MDC keys <C>trace_id</C> and <C>span_id</C>.
      </li>
      <li>
        <Strong>JVM metrics</Strong> — heap, GC pauses, threads, and CPU metrics are exported to{' '}
        <C>/v1/metrics</C> automatically.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>Verbose agent diagnostics</Strong> — pass <C>-Dotel.javaagent.debug=true</C> to inspect loaded
        instrumentations and HTTP export responses.
      </li>
      <li>
        <Strong>Custom CA certificate</Strong> — import Caddy's root certificate into the JVM truststore via{' '}
        <C>keytool -importcert</C> if using a self-signed internal hostname.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* Go                                                                          */
/* -------------------------------------------------------------------------- */

const GO_INIT_CODE = `
package main

import (
	"context"
	"log"
	"net/http"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/trace"
)

func initTracer(ctx context.Context) (func(context.Context) error, error) {
	// Reads OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_EXPORTER_OTLP_HEADERS, and OTEL_SERVICE_NAME
	exp, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, err
	}
	tp := trace.NewTracerProvider(trace.WithBatcher(exp))
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{},
		propagation.Baggage{},
	))
	return tp.Shutdown, nil
}

func main() {
	ctx := context.Background()
	shutdown, err := initTracer(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer shutdown(ctx)

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	})
	log.Fatal(http.ListenAndServe(":8080", otelhttp.NewHandler(mux, "http.server")))
}
`;

const GoPage: React.FC = () => (
  <>
    <P>
      Instrument Go 1.22+ services with the official OpenTelemetry Go SDK and the{' '}
      <C>otlptracehttp</C> exporter. It reads all standard <C>OTEL_*</C> environment variables automatically.
    </P>

    <H2>1. Install</H2>
    <DocCode
      code={`
go get go.opentelemetry.io/otel \\
       go.opentelemetry.io/otel/sdk \\
       go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp \\
       go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp`}
    />

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('inventory-svc')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode lang="go" title="main.go" code={GO_INIT_CODE} />
    <DocCode code="go run ." />

    <VerifyInPulseGridSection serviceName="inventory-svc" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Gin / Echo / Chi / Fiber</Strong> — add the matching <C>otelgin</C>, <C>otelecho</C>, or{' '}
        <C>otelchi</C> middleware from <C>go.opentelemetry.io/contrib/instrumentation</C>.
      </li>
      <li>
        <Strong>Outbound HTTP &amp; SQL</Strong> — wrap <C>http.Client.Transport</C> with{' '}
        <C>otelhttp.NewTransport(http.DefaultTransport)</C> and use <C>otelsql</C> for <C>database/sql</C>.
      </li>
      <li>
        <Strong>Zero-code alternative</Strong> — Grafana Beyla can trace compiled Go binaries via eBPF and export
        OTLP/HTTP to PulseGrid without code changes.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>TLS mismatch on HTTP endpoints</Strong> — <C>otlptracehttp</C> uses HTTPS by default when the
        endpoint scheme is <C>https://</C> and plaintext when <C>http://</C>. Make sure{' '}
        <C>OTEL_EXPORTER_OTLP_ENDPOINT</C> includes the scheme.
      </li>
      <li>
        <Strong>Always pass <C>r.Context()</C></Strong> — child spans only link to the parent HTTP span when you
        thread <C>r.Context()</C> into database and outbound HTTP calls.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* .NET                                                                        */
/* -------------------------------------------------------------------------- */

const DOTNET_PROGRAM_CS = `
using OpenTelemetry.Exporter;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenTelemetry()
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddOtlpExporter(o => o.Protocol = OtlpExportProtocol.HttpProtobuf))
    .WithMetrics(m => m
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddRuntimeInstrumentation()
        .AddOtlpExporter(o => o.Protocol = OtlpExportProtocol.HttpProtobuf));

builder.Logging.AddOpenTelemetry(l => l
    .AddOtlpExporter(o => o.Protocol = OtlpExportProtocol.HttpProtobuf));

var app = builder.Build();
app.MapGet("/health", () => "ok");
app.Run();
`;

const DotnetPage: React.FC = () => (
  <>
    <P>
      Instrument ASP.NET Core and .NET 8+ worker services with the official <C>OpenTelemetry.Extensions.Hosting</C>{' '}
      packages and the <C>HttpProtobuf</C> OTLP exporter.
    </P>

    <H2>1. Install</H2>
    <DocCode
      code={`
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.Runtime`}
    />

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('catalog-api')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode lang="csharp" title="Program.cs" code={DOTNET_PROGRAM_CS} />
    <DocCode code="dotnet run" />

    <VerifyInPulseGridSection serviceName="catalog-api" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Entity Framework Core &amp; SQL</Strong> — add <C>OpenTelemetry.Instrumentation.SqlClient</C> or{' '}
        <C>Npgsql.OpenTelemetry</C> and chain <C>.AddSqlClientInstrumentation()</C> / <C>.AddNpgsql()</C>.
      </li>
      <li>
        <Strong>Zero-code auto-instrumentation</Strong> — the{' '}
        <C>opentelemetry-dotnet-instrumentation</C> profiler attaches via <C>CORECLR_ENABLE_PROFILING=1</C> using
        the exact same <C>OTEL_EXPORTER_OTLP_*</C> env vars.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>Default protocol is gRPC</Strong> — the .NET OTLP exporter defaults to gRPC if neither{' '}
        <C>OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf</C> nor <C>OtlpExportProtocol.HttpProtobuf</C> is set.
      </li>
      <li>
        <Strong>Self-diagnostics</Strong> — drop an <C>OTEL_DIAGNOSTICS.json</C> file next to the binary to trace
        exporter errors.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* Ruby                                                                        */
/* -------------------------------------------------------------------------- */

const RUBY_INITIALIZER = `
# config/initializers/opentelemetry.rb
require 'opentelemetry/sdk'
require 'opentelemetry/exporter/otlp'
require 'opentelemetry/instrumentation/all'

OpenTelemetry::SDK.configure do |c|
  # Reads OTEL_SERVICE_NAME, OTEL_EXPORTER_OTLP_ENDPOINT, and OTEL_EXPORTER_OTLP_HEADERS
  c.use_all
end
`;

const RubyPage: React.FC = () => (
  <>
    <P>
      Instrument Ruby 3.1+ and Rails applications with <C>opentelemetry-sdk</C>,{' '}
      <C>opentelemetry-exporter-otlp</C> (which uses OTLP/HTTP protobuf by default), and{' '}
      <C>opentelemetry-instrumentation-all</C>.
    </P>

    <H2>1. Install</H2>
    <DocCode
      code={`
bundle add opentelemetry-sdk opentelemetry-exporter-otlp opentelemetry-instrumentation-all`}
    />

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('storefront-rails')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode lang="ruby" title="config/initializers/opentelemetry.rb" code={RUBY_INITIALIZER} />
    <DocCode code="bundle exec rails server" />

    <VerifyInPulseGridSection serviceName="storefront-rails" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Puma / Unicorn pre-forking</Strong> — call <C>OpenTelemetry::SDK.configure</C> in{' '}
        <C>on_worker_boot</C> (or let Rails initialize per worker) so the batch span processor background thread is
        alive after <C>fork</C>.
      </li>
      <li>
        <Strong>Sidekiq &amp; ActiveJob</Strong> — included in <C>opentelemetry-instrumentation-all</C>; trace
        context propagates automatically from web requests into enqueued jobs.
      </li>
      <li>
        <Strong>Sinatra / Rack</Strong> — add the same <C>OpenTelemetry::SDK.configure</C> block at the top of{' '}
        <C>config.ru</C>.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>Verbose logs</Strong> — run with <C>OTEL_LOG_LEVEL=debug</C> to verify HTTP status codes returned
        by PulseGrid.
      </li>
      <li>
        <Strong>Missing spans in forked workers</Strong> — if Puma uses <C>preload_app!</C>, move SDK setup into{' '}
        <C>on_worker_boot</C>.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* PHP                                                                         */
/* -------------------------------------------------------------------------- */

const PhpPage: React.FC = () => (
  <>
    <P>
      Instrument PHP 8.1+ (Laravel, Symfony, WordPress, Slim, PSR-15) with the official OpenTelemetry PHP PECL
      extension and Composer auto-instrumentation packages.
    </P>

    <H2>1. Install</H2>
    <DocCode
      code={`
# 1. Install the native auto-instrumentation C extension
pecl install opentelemetry
# Add "extension=opentelemetry.so" to your php.ini

# 2. Install the SDK, OTLP/HTTP exporter, and framework auto-instrumentation
composer require \\
  open-telemetry/sdk \\
  open-telemetry/exporter-otlp \\
  open-telemetry/opentelemetry-auto-laravel   # or opentelemetry-auto-symfony / opentelemetry-auto-psr18`}
    />

    <H2>2. Configure</H2>
    <DocCode
      code={`
export OTEL_PHP_AUTOLOAD_ENABLED=true
${otelEnvBlock('checkout-php').trim()}`}
    />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode
      code={`
# Verify the extension is loaded
php -m | grep opentelemetry

# Start your app (or restart php-fpm after adding the env vars to your pool config)
php artisan serve --host=0.0.0.0 --port=8000`}
    />

    <VerifyInPulseGridSection serviceName="checkout-php" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>PHP-FPM</Strong> — set <C>clear_env = no</C> in your pool config (or declare each{' '}
        <C>env[OTEL_*]</C> line explicitly) so FPM workers inherit the OTLP environment variables.
      </li>
      <li>
        <Strong>Laravel / Symfony</Strong> — the Composer auto packages hook HTTP kernels, Eloquent/Doctrine PDO
        queries, and outbound HTTP clients automatically when <C>OTEL_PHP_AUTOLOAD_ENABLED=true</C>.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>No spans under PHP-FPM</Strong> — confirm <C>php-fpm</C> loads the same <C>php.ini</C> as CLI and
        that <C>OTEL_PHP_AUTOLOAD_ENABLED=true</C> is visible in <C>getenv()</C>.
      </li>
      <li>
        <Strong>HTTP transport</Strong> — ensure a PSR-18 client (such as <C>guzzlehttp/guzzle</C> or{' '}
        <C>php-http/guzzle7-adapter</C>) is installed for <C>open-telemetry/exporter-otlp</C>.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

/* -------------------------------------------------------------------------- */
/* Rust                                                                        */
/* -------------------------------------------------------------------------- */

const RUST_CARGO = `
[dependencies]
tokio = { version = "1", features = ["full"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
tracing-opentelemetry = "0.28"
opentelemetry = "0.27"
opentelemetry_sdk = { version = "0.27", features = ["rt-tokio"] }
opentelemetry-otlp = { version = "0.27", features = ["http-proto", "reqwest-client"] }
`;

const RUST_MAIN = `
use opentelemetry::global;
use opentelemetry_otlp::{Protocol, WithExportConfig};
use opentelemetry_sdk::trace::TracerProvider;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

fn init_tracer() -> TracerProvider {
    let exporter = opentelemetry_otlp::SpanExporter::builder()
        .with_http()
        .with_protocol(Protocol::HttpBinary)
        .build()
        .expect("failed to build OTLP/HTTP span exporter");

    let provider = TracerProvider::builder()
        .with_batch_exporter(exporter, opentelemetry_sdk::runtime::Tokio)
        .build();

    global::set_tracer_provider(provider.clone());
    provider
}

#[tokio::main]
async fn main() {
    let provider = init_tracer();
    let tracer = global::tracer("pricing-engine");

    tracing_subscriber::registry()
        .with(tracing_opentelemetry::layer().with_tracer(tracer))
        .init();

    tracing::info_span!("GET /price", sku = "SKU-42").in_scope(|| {
        tracing::info!("computed price");
    });

    let _ = provider.shutdown();
}
`;

const RustPage: React.FC = () => (
  <>
    <P>
      Bridge Rust's <C>tracing</C> ecosystem to PulseGrid using <C>tracing-opentelemetry</C> and{' '}
      <C>opentelemetry-otlp</C> with the <C>http-proto</C> feature.
    </P>

    <H2>1. Install</H2>
    <DocCode lang="toml" title="Cargo.toml" code={RUST_CARGO} />
    <Callout tone="note" title="Match crate versions">
      <p>
        Keep <C>opentelemetry</C>, <C>opentelemetry_sdk</C>, and <C>opentelemetry-otlp</C> on the same minor
        version (0.27.x above) and pick the matching <C>tracing-opentelemetry</C> version.
      </p>
    </Callout>

    <H2>2. Configure</H2>
    <DocCode code={otelEnvBlock('pricing-engine')} />
    <OtelEnvExplainer />

    <H2>3. Run</H2>
    <DocCode lang="rust" title="src/main.rs" code={RUST_MAIN} />
    <DocCode code="cargo run" />

    <VerifyInPulseGridSection serviceName="pricing-engine" />

    <H2>Framework notes</H2>
    <UL>
      <li>
        <Strong>Axum / Tower</Strong> — add <C>tower_http::trace::TraceLayer::new_for_http()</C> to emit a span
        per HTTP request and propagate W3C <C>traceparent</C> headers with <C>opentelemetry-http</C>.
      </li>
      <li>
        <Strong>Actix-web</Strong> — use <C>tracing_actix_web::TracingLogger</C> middleware with the same{' '}
        <C>tracing_opentelemetry</C> layer.
      </li>
      <li>
        <Strong>Graceful shutdown</Strong> — always call <C>provider.shutdown()</C> before exiting so buffered
        spans flush to PulseGrid.
      </li>
    </UL>

    <GrpcBridgeSection />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>TLS roots in minimal containers</Strong> — if you build with <C>reqwest-rustls</C> in a distroless
        or Alpine image, enable <C>reqwest-rustls-webpki-roots</C> or install <C>ca-certificates</C>.
      </li>
      <li>
        <Strong>Batch exporter requires Tokio runtime</Strong> — initialize the tracer inside{' '}
        <C>#[tokio::main]</C> so <C>rt-tokio</C> can spawn the background export task.
      </li>
    </UL>
    <CommonTroubleshooting />
  </>
);

export const languagePages: DocPageDef[] = [
  {
    slug: 'nodejs',
    title: 'Node.js & TypeScript',
    navTitle: 'Node.js',
    group: 'instrument',
    description: 'Zero-code OpenTelemetry instrumentation for Node.js, Express, Fastify, NestJS, and Next.js.',
    keywords: ['node', 'nodejs', 'javascript', 'typescript', 'express', 'fastify', 'nestjs', 'nextjs', 'npm', 'pnpm', 'yarn'],
    body: NodejsPage,
  },
  {
    slug: 'python',
    title: 'Python',
    group: 'instrument',
    description: 'Zero-code instrumentation for FastAPI, Django, Flask, Gunicorn, Uvicorn, and Celery.',
    keywords: ['python', 'fastapi', 'django', 'flask', 'uvicorn', 'gunicorn', 'celery', 'pip', 'uv', 'sqlalchemy'],
    body: PythonPage,
  },
  {
    slug: 'java',
    title: 'Java',
    group: 'instrument',
    description: 'Attach the OpenTelemetry Java agent to Spring Boot, Quarkus, Micronaut, or any JVM app.',
    keywords: ['java', 'jvm', 'spring', 'spring boot', 'quarkus', 'micronaut', 'kotlin', 'javaagent', 'tomcat', 'maven', 'gradle'],
    body: JavaPage,
  },
  {
    slug: 'go',
    title: 'Go',
    group: 'instrument',
    description: 'Instrument Go HTTP services, Gin, Echo, and SQL clients with otlptracehttp.',
    keywords: ['go', 'golang', 'net/http', 'gin', 'echo', 'chi', 'fiber', 'otlptracehttp', 'beyla'],
    body: GoPage,
  },
  {
    slug: 'dotnet',
    title: '.NET',
    group: 'instrument',
    description: 'OpenTelemetry tracing, metrics, and logs for ASP.NET Core and .NET 8+ services.',
    keywords: ['dotnet', '.net', 'csharp', 'c#', 'aspnet', 'asp.net core', 'nuget', 'ef core', 'entity framework'],
    body: DotnetPage,
  },
  {
    slug: 'ruby',
    title: 'Ruby',
    group: 'instrument',
    description: 'Instrument Ruby on Rails, Sinatra, Puma, and Sidekiq with opentelemetry-exporter-otlp.',
    keywords: ['ruby', 'rails', 'sinatra', 'puma', 'sidekiq', 'rack', 'bundler', 'gem'],
    body: RubyPage,
  },
  {
    slug: 'php',
    title: 'PHP',
    group: 'instrument',
    description: 'Auto-instrument Laravel, Symfony, and PHP-FPM apps with the OpenTelemetry PHP extension.',
    keywords: ['php', 'laravel', 'symfony', 'php-fpm', 'composer', 'pecl', 'wordpress'],
    body: PhpPage,
  },
  {
    slug: 'rust',
    title: 'Rust',
    group: 'instrument',
    description: 'Export Rust tracing spans from Axum, Actix-web, and Tokio services over OTLP/HTTP.',
    keywords: ['rust', 'cargo', 'tokio', 'axum', 'actix', 'tracing', 'tracing-opentelemetry', 'tower'],
    body: RustPage,
  },
];
