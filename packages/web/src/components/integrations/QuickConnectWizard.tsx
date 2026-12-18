import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Box,
  CheckCircle2,
  Clock,
  Code2,
  Coffee,
  Cog,
  Container,
  Cpu,
  Database,
  FileCode2,
  Gem,
  Layers,
  Loader2,
  Server,
  Ship,
  Terminal,
  XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { CodeBlock } from '../CodeBlock';
import { pageButtonPrimary } from '../PageHeader';
import type { InfraType } from '../../types';

type TargetId =
  | 'nodejs'
  | 'python'
  | 'java'
  | 'go'
  | 'dotnet'
  | 'ruby'
  | 'php'
  | 'rust'
  | 'linux'
  | 'kubernetes'
  | 'docker'
  | 'postgresql'
  | 'redis';

type TargetGroup = 'Applications' | 'Infrastructure' | 'Databases';

/** How "Check connection" decides whether data has arrived for a target. */
type VerifyMode = 'service' | 'infra';

interface TargetOption {
  id: TargetId;
  name: string;
  subtitle: string;
  group: TargetGroup;
  /** Slug of the matching guide under `/docs/<slug>`. */
  docsSlug: string;
  icon: React.ComponentType<{ className?: string }>;
  verify: VerifyMode;
  /** Infra resource type(s) to look for when `verify === 'infra'` (or as a fallback for databases). */
  infraTypes?: InfraType[];
  /** Whether the generated snippet uses a service name. */
  usesServiceName: boolean;
  /** When true the name may be left empty (the agent then uses its own default). */
  serviceNameOptional?: boolean;
  /** How the ingest-key hint should be phrased for this snippet style. */
  authHint: 'env' | 'collector' | 'inline';
}

interface SnippetStep {
  title: string;
  language: string;
  code: string;
}

interface Snippet {
  steps: SnippetStep[];
  note: string;
}

const AUTH_HINTS: Record<TargetOption['authHint'], React.ReactNode> = {
  env: (
    <>
      If ingest authentication is enabled on this server, also set{' '}
      <code className="font-mono text-pg-text">OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer pgk_…"</code>.
    </>
  ),
  collector: (
    <>
      If ingest authentication is enabled on this server, add{' '}
      <code className="font-mono text-pg-text">headers: {'{'} Authorization: "Bearer pgk_…" {'}'}</code> under the{' '}
      <code className="font-mono text-pg-text">otlphttp</code> exporter.
    </>
  ),
  inline: (
    <>
      If ingest authentication is enabled on this server, append{' '}
      <code className="font-mono text-pg-text">--api-key pgk_…</code> to the command.
    </>
  ),
};

interface VerificationResult {
  status: 'idle' | 'checking' | 'connected' | 'waiting' | 'error';
  checkedAt?: string;
  /** Plain-language explanation of what was found. */
  message?: string;
  /** Names of resources/services that were seen, when relevant. */
  seen?: string[];
  error?: string;
}

const TARGETS: TargetOption[] = [
  {
    id: 'nodejs',
    name: 'Node.js',
    subtitle: 'Express, Fastify, Nest',
    group: 'Applications',
    docsSlug: 'nodejs',
    icon: Terminal,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'python',
    name: 'Python',
    subtitle: 'FastAPI, Flask, Django',
    group: 'Applications',
    docsSlug: 'python',
    icon: Code2,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'java',
    name: 'Java',
    subtitle: 'Spring Boot, Quarkus',
    group: 'Applications',
    docsSlug: 'java',
    icon: Coffee,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'go',
    name: 'Go',
    subtitle: 'net/http, gRPC',
    group: 'Applications',
    docsSlug: 'go',
    icon: Cpu,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'dotnet',
    name: '.NET',
    subtitle: 'ASP.NET Core',
    group: 'Applications',
    docsSlug: 'dotnet',
    icon: Box,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'ruby',
    name: 'Ruby',
    subtitle: 'Rails, Sinatra',
    group: 'Applications',
    docsSlug: 'ruby',
    icon: Gem,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'php',
    name: 'PHP',
    subtitle: 'Laravel, Symfony, Slim',
    group: 'Applications',
    docsSlug: 'php',
    icon: FileCode2,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'rust',
    name: 'Rust',
    subtitle: 'Axum, Actix, Tokio',
    group: 'Applications',
    docsSlug: 'rust',
    icon: Cog,
    verify: 'service',
    usesServiceName: true,
    authHint: 'env',
  },
  {
    id: 'linux',
    name: 'Linux server',
    subtitle: 'CPU, memory, disk, logs',
    group: 'Infrastructure',
    docsSlug: 'linux-agent',
    icon: Server,
    verify: 'infra',
    infraTypes: ['vm'],
    usesServiceName: true,
    serviceNameOptional: true,
    authHint: 'inline',
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes',
    subtitle: 'Nodes, pods, container logs',
    group: 'Infrastructure',
    docsSlug: 'kubernetes',
    icon: Ship,
    verify: 'infra',
    infraTypes: ['k8s'],
    usesServiceName: false,
    authHint: 'collector',
  },
  {
    id: 'docker',
    name: 'Docker',
    subtitle: 'Container metrics and logs',
    group: 'Infrastructure',
    docsSlug: 'docker',
    icon: Container,
    verify: 'infra',
    infraTypes: ['docker'],
    usesServiceName: false,
    authHint: 'collector',
  },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    subtitle: 'Connections, locks, size',
    group: 'Databases',
    docsSlug: 'postgresql',
    icon: Database,
    verify: 'service',
    infraTypes: ['database'],
    usesServiceName: true,
    authHint: 'collector',
  },
  {
    id: 'redis',
    name: 'Redis',
    subtitle: 'Memory, hit ratio, clients',
    group: 'Databases',
    docsSlug: 'redis',
    icon: Layers,
    verify: 'service',
    infraTypes: ['redis'],
    usesServiceName: true,
    authHint: 'collector',
  },
];

const GROUPS: TargetGroup[] = ['Applications', 'Infrastructure', 'Databases'];

const DEFAULT_SERVICE_NAMES: Partial<Record<TargetId, string>> = {
  linux: '',
  postgresql: 'postgres',
  redis: 'redis',
};

const AGENT_INSTALL_URL =
  'https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh';

const COLLECTOR_IMAGE = 'otel/opentelemetry-collector-contrib:0.114.0';

/** Infra resources seen within this window count as "reporting now". */
const RECENT_WINDOW_MS = 5 * 60 * 1000;

function detectDefaultEndpoint(): string {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return 'http://localhost:4101';
  }
  return window.location.origin;
}

function sanitizeServiceName(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]/g, '-');
  return cleaned || 'my-service';
}

function normalizeEndpoint(value: string): string {
  return value.trim().replace(/\/+$/, '') || detectDefaultEndpoint();
}

/** Standard OpenTelemetry SDK environment variables shared by every language snippet. */
function otelEnv(svc: string, ep: string, extra: string[] = []): string {
  return [
    `export OTEL_SERVICE_NAME="${svc}"`,
    `export OTEL_EXPORTER_OTLP_ENDPOINT="${ep}"`,
    'export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"',
    ...extra,
  ].join('\n');
}

/** OTLP/HTTP exporter block for collector configs (the exporter appends /v1/<signal>). */
function collectorExporter(ep: string): string {
  return ['exporters:', '  otlphttp:', `    endpoint: ${ep}`].join('\n');
}

function buildSnippet(target: TargetId, endpoint: string, serviceName: string): Snippet {
  const ep = normalizeEndpoint(endpoint);
  const svc = sanitizeServiceName(serviceName);

  switch (target) {
    case 'nodejs':
      return {
        steps: [
          {
            title: 'Install the OpenTelemetry auto-instrumentation',
            language: 'bash',
            code: 'npm install --save @opentelemetry/api @opentelemetry/auto-instrumentations-node',
          },
          {
            title: 'Start your app with tracing, metrics and logs enabled',
            language: 'bash',
            code: `${otelEnv(svc, ep, [
              'export OTEL_TRACES_EXPORTER="otlp"',
              'export OTEL_METRICS_EXPORTER="otlp"',
              'export OTEL_LOGS_EXPORTER="otlp"',
            ])}\nnode --require @opentelemetry/auto-instrumentations-node/register server.js`,
          },
        ],
        note: 'No code changes needed. HTTP, Express, database and Redis calls are traced automatically. Replace server.js with your entry file.',
      };
    case 'python':
      return {
        steps: [
          {
            title: 'Install the OpenTelemetry distro and detect your libraries',
            language: 'bash',
            code: 'pip install opentelemetry-distro opentelemetry-exporter-otlp\nopentelemetry-bootstrap -a install',
          },
          {
            title: 'Start your app through opentelemetry-instrument',
            language: 'bash',
            code: `${otelEnv(svc, ep, [
              'export OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED="true"',
            ])}\nopentelemetry-instrument uvicorn main:app --host 0.0.0.0`,
          },
        ],
        note: 'Works for FastAPI, Flask, Django, requests and SQLAlchemy. Swap the uvicorn command for how you normally start the app (e.g. gunicorn or python app.py).',
      };
    case 'java':
      return {
        steps: [
          {
            title: 'Download the OpenTelemetry Java agent',
            language: 'bash',
            code: 'curl -fsSL -o opentelemetry-javaagent.jar \\\n  https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar',
          },
          {
            title: 'Start your app with the agent attached',
            language: 'bash',
            code: `${otelEnv(svc, ep)}\njava -javaagent:./opentelemetry-javaagent.jar -jar app.jar`,
          },
        ],
        note: 'Instruments Spring Boot, Tomcat, JDBC, Kafka and more without code changes.',
      };
    case 'go':
      return {
        steps: [
          {
            title: 'Add the OpenTelemetry SDK and OTLP/HTTP exporter',
            language: 'bash',
            code: 'go get go.opentelemetry.io/otel \\\n  go.opentelemetry.io/otel/sdk \\\n  go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp',
          },
          {
            title: 'Register a tracer provider in main()',
            language: 'go',
            code: [
              '// The exporter and resource read OTEL_* environment variables automatically.',
              'exp, err := otlptracehttp.New(ctx)',
              'if err != nil {',
              '    log.Fatal(err)',
              '}',
              'tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(exp))',
              'defer tp.Shutdown(ctx)',
              'otel.SetTracerProvider(tp)',
            ].join('\n'),
          },
          {
            title: 'Run with your endpoint and service name',
            language: 'bash',
            code: `${otelEnv(svc, ep)}\ngo run .`,
          },
        ],
        note: 'Wrap handlers with otelhttp (go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp) to trace every request.',
      };
    case 'dotnet':
      return {
        steps: [
          {
            title: 'Install .NET automatic instrumentation',
            language: 'bash',
            code: 'curl -fsSL -O https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/latest/download/otel-dotnet-auto-install.sh\nsh ./otel-dotnet-auto-install.sh',
          },
          {
            title: 'Enable it for your app and start it',
            language: 'bash',
            code: `. $HOME/.otel-dotnet-auto/instrument.sh\n${otelEnv(svc, ep)}\ndotnet MyApp.dll`,
          },
        ],
        note: 'Traces ASP.NET Core, HttpClient, SQL clients and more. Replace MyApp.dll with your app.',
      };
    case 'ruby':
      return {
        steps: [
          {
            title: 'Add the OpenTelemetry gems',
            language: 'bash',
            code: 'bundle add opentelemetry-sdk opentelemetry-exporter-otlp opentelemetry-instrumentation-all',
          },
          {
            title: 'Create config/initializers/opentelemetry.rb',
            language: 'ruby',
            code: [
              "require 'opentelemetry/sdk'",
              "require 'opentelemetry/exporter/otlp'",
              "require 'opentelemetry/instrumentation/all'",
              '',
              'OpenTelemetry::SDK.configure do |c|',
              '  c.use_all',
              'end',
            ].join('\n'),
          },
          {
            title: 'Start your app',
            language: 'bash',
            code: `${otelEnv(svc, ep)}\nbundle exec rails server`,
          },
        ],
        note: 'For non-Rails apps, require the same initializer before your app boots.',
      };
    case 'php':
      return {
        steps: [
          {
            title: 'Install the extension and SDK',
            language: 'bash',
            code: 'pecl install opentelemetry\n# then add `extension=opentelemetry.so` to your php.ini\ncomposer require open-telemetry/sdk open-telemetry/exporter-otlp php-http/guzzle7-adapter',
          },
          {
            title: 'Enable auto-loading and restart PHP',
            language: 'bash',
            code: `export OTEL_PHP_AUTOLOAD_ENABLED="true"\nexport OTEL_TRACES_EXPORTER="otlp"\n${otelEnv(svc, ep)}\nphp -S 0.0.0.0:8080 -t public`,
          },
        ],
        note: 'Add a framework package for automatic spans, e.g. open-telemetry/opentelemetry-auto-laravel. With php-fpm, set these variables in the pool config instead.',
      };
    case 'rust':
      return {
        steps: [
          {
            title: 'Add the crates',
            language: 'bash',
            code: 'cargo add opentelemetry opentelemetry_sdk opentelemetry-otlp',
          },
          {
            title: 'Register a tracer provider at startup',
            language: 'rust',
            code: [
              '// Reads OTEL_EXPORTER_OTLP_ENDPOINT and OTEL_SERVICE_NAME from the environment.',
              'let exporter = opentelemetry_otlp::SpanExporter::builder()',
              '    .with_http()',
              '    .build()?;',
              'let provider = opentelemetry_sdk::trace::SdkTracerProvider::builder()',
              '    .with_batch_exporter(exporter)',
              '    .build();',
              'opentelemetry::global::set_tracer_provider(provider.clone());',
            ].join('\n'),
          },
          {
            title: 'Run with your endpoint and service name',
            language: 'bash',
            code: `${otelEnv(svc, ep)}\ncargo run --release`,
          },
        ],
        note: 'Uses the opentelemetry-otlp 0.28+ API. Pair with tracing-opentelemetry to export existing tracing spans.',
      };
    case 'linux': {
      const name = serviceName.trim() ? ` --service-name ${svc}` : '';
      return {
        steps: [
          {
            title: 'Run on the server you want to monitor',
            language: 'bash',
            code: `# Add --api-key pgk_... if ingest auth is enabled\ncurl -fsSL ${AGENT_INSTALL_URL} | sudo bash -s -- --endpoint ${ep}${name}`,
          },
        ],
        note: 'Installs the PulseGrid agent as a system service. It sends CPU, memory, disk, network and system logs. The name defaults to the server hostname.',
      };
    }
    case 'kubernetes':
      return {
        steps: [
          {
            title: 'Add the OpenTelemetry Helm repository',
            language: 'bash',
            code: 'helm repo add open-telemetry https://open-telemetry.github.io/opentelemetry-helm-charts\nhelm repo update',
          },
          {
            title: 'Install the collector as a DaemonSet',
            language: 'bash',
            code: [
              'helm upgrade --install pulsegrid-agent open-telemetry/opentelemetry-collector \\',
              '  --namespace pulsegrid --create-namespace \\',
              '  --set mode=daemonset \\',
              '  --set image.repository=otel/opentelemetry-collector-contrib \\',
              '  --set presets.kubernetesAttributes.enabled=true \\',
              '  --set presets.kubeletMetrics.enabled=true \\',
              '  --set presets.logsCollection.enabled=true \\',
              `  --set config.exporters.otlphttp.endpoint=${ep} \\`,
              "  --set 'config.service.pipelines.traces.exporters={otlphttp}' \\",
              "  --set 'config.service.pipelines.metrics.exporters={otlphttp}' \\",
              "  --set 'config.service.pipelines.logs.exporters={otlphttp}'",
            ].join('\n'),
          },
        ],
        note: 'Collects node and pod metrics plus container logs, and accepts OTLP from apps in the cluster on ports 4317/4318 of each node.',
      };
    case 'docker':
      return {
        steps: [
          {
            title: 'Write the collector config',
            language: 'bash',
            code: [
              "cat > pulsegrid-docker.yaml <<'EOF'",
              'receivers:',
              '  docker_stats:',
              '    endpoint: unix:///var/run/docker.sock',
              '    collection_interval: 30s',
              '  filelog:',
              '    include: [/var/lib/docker/containers/*/*-json.log]',
              '    include_file_path: true',
              '    operators:',
              '      - type: json_parser',
              '        timestamp:',
              '          parse_from: attributes.time',
              '          layout_type: gotime',
              "          layout: '2006-01-02T15:04:05.999999999Z07:00'",
              '      - type: move',
              '        from: attributes.log',
              '        to: body',
              'processors:',
              '  resourcedetection:',
              '    detectors: [env, system]',
              '  batch: {}',
              collectorExporter(ep),
              'service:',
              '  pipelines:',
              '    metrics:',
              '      receivers: [docker_stats]',
              '      processors: [resourcedetection, batch]',
              '      exporters: [otlphttp]',
              '    logs:',
              '      receivers: [filelog]',
              '      processors: [resourcedetection, batch]',
              '      exporters: [otlphttp]',
              'EOF',
            ].join('\n'),
          },
          {
            title: 'Start the collector container',
            language: 'bash',
            code: [
              'docker run -d --name pulsegrid-docker-agent --restart unless-stopped --user 0 \\',
              '  -v /var/run/docker.sock:/var/run/docker.sock:ro \\',
              '  -v /var/lib/docker/containers:/var/lib/docker/containers:ro \\',
              '  -v "$PWD/pulsegrid-docker.yaml:/etc/otelcol-contrib/config.yaml:ro" \\',
              `  ${COLLECTOR_IMAGE}`,
            ].join('\n'),
          },
        ],
        note: 'Sends CPU, memory and network stats plus stdout/stderr logs for every container on this host.',
      };
    case 'postgresql':
      return {
        steps: [
          {
            title: 'Write the collector config',
            language: 'bash',
            code: [
              "cat > pulsegrid-postgres.yaml <<'EOF'",
              'receivers:',
              '  postgresql:',
              '    endpoint: localhost:5432',
              '    username: ${env:POSTGRES_USER}',
              '    password: ${env:POSTGRES_PASSWORD}',
              '    databases: [postgres]',
              '    collection_interval: 30s',
              '    tls:',
              '      insecure: true',
              'processors:',
              '  resource:',
              '    attributes:',
              `      - { key: service.name, value: ${svc}, action: upsert }`,
              '  batch: {}',
              collectorExporter(ep),
              'service:',
              '  pipelines:',
              '    metrics:',
              '      receivers: [postgresql]',
              '      processors: [resource, batch]',
              '      exporters: [otlphttp]',
              'EOF',
            ].join('\n'),
          },
          {
            title: 'Start the collector next to your database',
            language: 'bash',
            code: [
              'docker run -d --name pulsegrid-postgres-agent --restart unless-stopped --network host \\',
              '  -e POSTGRES_USER=pulsegrid_monitor -e POSTGRES_PASSWORD=change-me \\',
              '  -v "$PWD/pulsegrid-postgres.yaml:/etc/otelcol-contrib/config.yaml:ro" \\',
              `  ${COLLECTOR_IMAGE}`,
            ].join('\n'),
          },
        ],
        note: 'Use a read-only user with the pg_monitor role. Enable TLS in the config if your database requires it.',
      };
    case 'redis':
      return {
        steps: [
          {
            title: 'Write the collector config',
            language: 'bash',
            code: [
              "cat > pulsegrid-redis.yaml <<'EOF'",
              'receivers:',
              '  redis:',
              '    endpoint: localhost:6379',
              '    password: ${env:REDIS_PASSWORD}',
              '    collection_interval: 30s',
              'processors:',
              '  resource:',
              '    attributes:',
              `      - { key: service.name, value: ${svc}, action: upsert }`,
              '  batch: {}',
              collectorExporter(ep),
              'service:',
              '  pipelines:',
              '    metrics:',
              '      receivers: [redis]',
              '      processors: [resource, batch]',
              '      exporters: [otlphttp]',
              'EOF',
            ].join('\n'),
          },
          {
            title: 'Start the collector next to Redis',
            language: 'bash',
            code: [
              'docker run -d --name pulsegrid-redis-agent --restart unless-stopped --network host \\',
              '  -e REDIS_PASSWORD= \\',
              '  -v "$PWD/pulsegrid-redis.yaml:/etc/otelcol-contrib/config.yaml:ro" \\',
              `  ${COLLECTOR_IMAGE}`,
            ].join('\n'),
          },
        ],
        note: 'Leave REDIS_PASSWORD empty if your Redis has no password.',
      };
  }
}

function formatClock(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function isRecent(iso: string | undefined, now: number): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  return Number.isFinite(ts) && now - ts <= RECENT_WINDOW_MS;
}

const StepHeading: React.FC<{ n: number; title: string; children?: React.ReactNode }> = ({
  n,
  title,
  children,
}) => (
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
    <div className="flex items-center gap-2.5">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-pg-accent/10 font-mono text-xs font-semibold text-pg-accent">
        {n}
      </span>
      <h2 className="text-sm font-semibold text-pg-text">{title}</h2>
    </div>
    {children}
  </div>
);

export const QuickConnectWizard: React.FC = () => {
  const defaultEndpoint = useMemo(() => detectDefaultEndpoint(), []);
  const [selectedTarget, setSelectedTarget] = useState<TargetId>('nodejs');
  const [serviceName, setServiceName] = useState('my-service');
  const [serviceNameEdited, setServiceNameEdited] = useState(false);
  const [endpoint, setEndpoint] = useState(defaultEndpoint);
  const [verify, setVerify] = useState<VerificationResult>({ status: 'idle' });

  const activeTarget = useMemo(
    () => TARGETS.find((t) => t.id === selectedTarget) ?? TARGETS[0],
    [selectedTarget]
  );

  const snippet = useMemo(
    () => buildSnippet(selectedTarget, endpoint, serviceName),
    [selectedTarget, endpoint, serviceName]
  );

  const selectTarget = (id: TargetId) => {
    setSelectedTarget(id);
    setVerify({ status: 'idle' });
    // Suggest a sensible default name per target unless the user already typed their own.
    if (!serviceNameEdited) {
      setServiceName(DEFAULT_SERVICE_NAMES[id] ?? 'my-service');
    }
  };

  const verifyServiceTarget = async (target: TargetOption, svc: string): Promise<VerificationResult> => {
    const svcLower = svc.toLowerCase();
    const [overviewRes, tracesRes, logsRes, infraRes] = await Promise.allSettled([
      api.getOverview(),
      api.getTraces({ service: svc, limit: 5 }),
      api.getLogs({ service: svc, limit: 5 }),
      target.infraTypes?.length ? api.getInfra(target.infraTypes[0]) : Promise.resolve(null),
    ]);
    if (overviewRes.status === 'rejected') throw overviewRes.reason;

    const services = overviewRes.value.services ?? [];
    const inServices = services.some((s) => s.name.toLowerCase() === svcLower);
    const traceCount =
      tracesRes.status === 'fulfilled'
        ? tracesRes.value.filter((t) => t.services.some((s) => s.toLowerCase() === svcLower) || t.rootService.toLowerCase() === svcLower).length
        : 0;
    const logCount =
      logsRes.status === 'fulfilled'
        ? (logsRes.value.logs ?? []).filter((l) => l.service.toLowerCase() === svcLower).length
        : 0;
    const infraMatch =
      infraRes.status === 'fulfilled' && infraRes.value
        ? infraRes.value.resources.some(
            (r) =>
              r.name.toLowerCase().includes(svcLower) ||
              Object.values(r.labels ?? {}).some((v) => String(v).toLowerCase() === svcLower)
          )
        : false;

    const checkedAt = new Date().toISOString();
    if (inServices || traceCount > 0 || logCount > 0 || infraMatch) {
      const parts: string[] = [];
      if (traceCount > 0) parts.push(`${traceCount} recent trace${traceCount === 1 ? '' : 's'}`);
      if (logCount > 0) parts.push(`${logCount} recent log${logCount === 1 ? '' : 's'}`);
      if (parts.length === 0) parts.push('metrics');
      return {
        status: 'connected',
        checkedAt,
        message: `Receiving data from "${svc}" (${parts.join(', ')}).`,
      };
    }
    return {
      status: 'waiting',
      checkedAt,
      message: `No data from "${svc}" yet. Make sure it is running and has handled at least one request, then check again. New services usually appear within a minute.`,
      seen: services.map((s) => s.name).slice(0, 8),
    };
  };

  const verifyInfraTarget = async (target: TargetOption): Promise<VerificationResult> => {
    const type = target.infraTypes?.[0] ?? 'vm';
    const infra = await api.getInfra(type);
    const now = Date.now();
    const recent = infra.resources
      .filter((r) => isRecent(r.lastSeen, now))
      .sort((a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime());
    const checkedAt = new Date().toISOString();
    if (recent.length > 0) {
      return {
        status: 'connected',
        checkedAt,
        message: `${recent.length} ${target.name.toLowerCase()} resource${recent.length === 1 ? '' : 's'} reported in the last 5 minutes. Check that yours is in the list.`,
        seen: recent.map((r) => r.name).slice(0, 8),
      };
    }
    return {
      status: 'waiting',
      checkedAt,
      message: `Nothing has reported from ${target.name} yet. Give the agent a minute after it starts, then check again.`,
    };
  };

  const handleVerify = async () => {
    setVerify({ status: 'checking' });
    try {
      const result =
        activeTarget.verify === 'infra'
          ? await verifyInfraTarget(activeTarget)
          : await verifyServiceTarget(activeTarget, sanitizeServiceName(serviceName));
      setVerify(result);
    } catch (err) {
      setVerify({
        status: 'error',
        error: err instanceof Error ? err.message : 'Unable to reach the PulseGrid API',
      });
    }
  };

  return (
    <div data-testid="quick-connect-wizard" className="space-y-4">
      {/* Step 1 */}
      <section className="rounded-xl border border-pg-border bg-pg-surface p-5">
        <StepHeading n={1} title="Choose what to connect" />
        <div className="space-y-4">
          {GROUPS.map((group) => (
            <div key={group}>
              <h3 className="mb-2 text-xs font-medium text-pg-muted">{group}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {TARGETS.filter((t) => t.group === group).map((target) => {
                  const Icon = target.icon;
                  const isSelected = selectedTarget === target.id;
                  return (
                    <div
                      key={target.id}
                      className={`group relative flex items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                        isSelected
                          ? 'border-pg-accent/40 bg-pg-accent/10'
                          : 'border-pg-border bg-pg-bg hover:border-pg-border-strong hover:bg-pg-hover'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectTarget(target.id)}
                        aria-pressed={isSelected}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-pg-accent cursor-pointer"
                      >
                        <Icon
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            isSelected ? 'text-pg-accent' : 'text-pg-muted group-hover:text-pg-text'
                          }`}
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-tight text-pg-text">
                            {target.name}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-pg-subtle">
                            {target.subtitle}
                          </span>
                        </span>
                      </button>
                      <Link
                        to={`/docs/${target.docsSlug}`}
                        title={`${target.name} setup guide`}
                        aria-label={`${target.name} setup guide`}
                        className="relative z-10 -mr-1 -mt-1 rounded p-1 text-pg-subtle hover:bg-pg-hover hover:text-pg-text"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Step 2 */}
      <section className="rounded-xl border border-pg-border bg-pg-surface p-5">
        <StepHeading n={2} title={`Copy the command for ${activeTarget.name}`}>
          <Link
            to={`/docs/${activeTarget.docsSlug}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-pg-accent hover:text-pg-accent-hover"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Full setup guide</span>
          </Link>
        </StepHeading>

        <div className="mb-4 flex flex-wrap gap-3">
          {activeTarget.usesServiceName && (
            <label className="block">
              <span className="block text-xs font-medium text-pg-muted">
                {activeTarget.serviceNameOptional ? 'Server name (optional)' : 'Service name'}
              </span>
              <input
                id="qc-service-name"
                type="text"
                value={serviceName}
                onChange={(e) => {
                  setServiceName(e.target.value);
                  setServiceNameEdited(true);
                }}
                placeholder={activeTarget.serviceNameOptional ? 'defaults to hostname' : 'my-service'}
                className="mt-1 w-48 rounded-md border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-sm text-pg-text placeholder:text-pg-subtle outline-none focus:border-pg-accent/60"
              />
            </label>
          )}
          <label className="block min-w-0 flex-1 sm:max-w-sm">
            <span className="block text-xs font-medium text-pg-muted">PulseGrid endpoint</span>
            <input
              id="qc-endpoint"
              type="text"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              className="mt-1 w-full rounded-md border border-pg-border bg-pg-bg px-2.5 py-1.5 font-mono text-sm text-pg-text placeholder:text-pg-subtle outline-none focus:border-pg-accent/60"
            />
          </label>
        </div>

        <div className="space-y-3">
          {snippet.steps.map((step, idx) => (
            <div key={`${selectedTarget}-${idx}`}>
              {snippet.steps.length > 1 && (
                <p className="mb-1.5 text-xs text-pg-muted">
                  <span className="font-mono text-pg-subtle">{idx + 1}.</span> {step.title}
                </p>
              )}
              <CodeBlock
                code={step.code}
                language={step.language}
                title={snippet.steps.length > 1 ? undefined : step.title}
              />
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-pg-muted">{snippet.note}</p>
        <p className="mt-1 text-xs leading-relaxed text-pg-subtle">
          {AUTH_HINTS[activeTarget.authHint]} You can create a key under{' '}
          <Link to="/console/users" className="text-pg-accent hover:text-pg-accent-hover">
            Access &amp; SSO
          </Link>
          .
        </p>
      </section>

      {/* Step 3 */}
      <section className="rounded-xl border border-pg-border bg-pg-surface p-5">
        <StepHeading n={3} title="Check connection" />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-pg-muted">
            {activeTarget.verify === 'infra'
              ? `Once the agent is running, check that ${activeTarget.name} data is arriving.`
              : `Once your app is running and has served a request, check that "${sanitizeServiceName(serviceName)}" shows up.`}
          </p>
          <button
            type="button"
            onClick={handleVerify}
            disabled={verify.status === 'checking'}
            className={`${pageButtonPrimary} shrink-0 justify-center cursor-pointer`}
          >
            {verify.status === 'checking' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <span>{verify.status === 'checking' ? 'Checking…' : 'Check connection'}</span>
          </button>
        </div>

        {(verify.status === 'connected' || verify.status === 'waiting') && (
          <div
            data-testid={verify.status === 'connected' ? 'quick-connect-verified' : 'quick-connect-waiting'}
            role="status"
            className={`mt-4 rounded-lg border px-4 py-3 text-sm ${
              verify.status === 'connected'
                ? 'border-emerald-500/30 bg-emerald-500/10'
                : 'border-amber-500/30 bg-amber-500/10'
            }`}
          >
            <div className="flex items-start gap-2">
              {verify.status === 'connected' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium text-pg-text">
                  {verify.status === 'connected' ? 'Connected' : 'Waiting for data'}
                  <span className="ml-2 font-mono text-[11px] font-normal text-pg-subtle">
                    {formatClock(verify.checkedAt)}
                  </span>
                </p>
                <p className="mt-0.5 text-pg-muted">{verify.message}</p>
                {verify.seen && verify.seen.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-pg-subtle">
                      {verify.status === 'connected' ? 'Reporting:' : 'Services seen so far:'}
                    </span>
                    {verify.seen.map((name) => (
                      <span
                        key={name}
                        className="rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[11px] text-pg-text"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                )}
                {verify.status === 'connected' && (
                  <div className="mt-2 flex flex-wrap gap-3 text-xs font-medium">
                    {activeTarget.verify === 'infra' ? (
                      <Link to="/console/infra" className="text-pg-accent hover:text-pg-accent-hover">
                        Open Infrastructure →
                      </Link>
                    ) : (
                      <>
                        <Link
                          to={`/console/traces?service=${encodeURIComponent(sanitizeServiceName(serviceName))}`}
                          className="text-pg-accent hover:text-pg-accent-hover"
                        >
                          View traces →
                        </Link>
                        <Link
                          to={`/console/logs?service=${encodeURIComponent(sanitizeServiceName(serviceName))}`}
                          className="text-pg-accent hover:text-pg-accent-hover"
                        >
                          View logs →
                        </Link>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {verify.status === 'error' && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400"
          >
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Couldn't check the connection: {verify.error}</span>
          </div>
        )}
      </section>
    </div>
  );
};
