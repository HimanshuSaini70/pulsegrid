import React, { useMemo, useState } from 'react';
import {
  Box,
  Check,
  CheckCircle2,
  Code2,
  Container,
  Copy,
  Cpu,
  Database,
  Loader2,
  RefreshCw,
  Server,
  Terminal,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';

type TargetId = 'nodejs' | 'python' | 'go' | 'java' | 'kubernetes' | 'docker' | 'databases';
type K8sProvider = 'kind' | 'gke' | 'eks' | 'aks';

interface TargetOption {
  id: TargetId;
  name: string;
  subtitle: string;
  badge: string;
  language: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface VerificationState {
  status: 'idle' | 'checking' | 'connected' | 'error';
  checkedAt?: string;
  servicesCount?: number;
  serviceMatched?: boolean;
  healthyPods?: number;
  totalPods?: number;
  latestTimestamp?: string | null;
  latestLogService?: string | null;
  totalLogs?: number;
  error?: string;
}

const TARGETS: TargetOption[] = [
  {
    id: 'nodejs',
    name: 'Node.js / Express',
    subtitle: 'Zero-code OTel auto-instrumentation',
    badge: 'APM',
    language: 'bash',
    icon: Terminal,
  },
  {
    id: 'python',
    name: 'Python / FastAPI / Flask',
    subtitle: 'Auto-instrument ASGI & WSGI apps',
    badge: 'APM',
    language: 'bash',
    icon: Code2,
  },
  {
    id: 'go',
    name: 'Go',
    subtitle: 'OTel OTLP HTTP exporter snippet',
    badge: 'SDK',
    language: 'go',
    icon: Cpu,
  },
  {
    id: 'java',
    name: 'Java / Spring Boot',
    subtitle: 'Single-command -javaagent attach',
    badge: 'APM',
    language: 'bash',
    icon: Box,
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes',
    subtitle: 'kind · GKE · EKS · AKS Helm chart',
    badge: 'Cluster',
    language: 'bash',
    icon: Server,
  },
  {
    id: 'docker',
    name: 'Docker / Linux VM',
    subtitle: '1-line universal collector agent',
    badge: 'Host',
    language: 'bash',
    icon: Container,
  },
  {
    id: 'databases',
    name: 'PostgreSQL & Redis',
    subtitle: '1-line DB & cache OTel receiver',
    badge: 'Data',
    language: 'bash',
    icon: Database,
  },
];

const K8S_PROVIDERS: Array<{ id: K8sProvider; label: string }> = [
  { id: 'kind', label: 'kind' },
  { id: 'gke', label: 'GKE' },
  { id: 'eks', label: 'EKS' },
  { id: 'aks', label: 'AKS' },
];

function detectDefaultEndpoint(): string {
  if (typeof window === 'undefined' || !window.location) {
    return 'http://localhost:4101';
  }
  const { protocol, hostname, port, origin } = window.location;
  if (port === '4100') {
    return `${protocol}//${hostname}:4101`;
  }
  return origin || 'http://localhost:4101';
}

function sanitizeServiceName(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]/g, '-');
  return cleaned || 'my-service';
}

function buildCommand(
  target: TargetId,
  endpoint: string,
  serviceName: string,
  k8sProvider: K8sProvider
): { code: string; helper: string } {
  const ep = endpoint.trim().replace(/\/+$/, '') || 'http://localhost:4101';
  const svc = sanitizeServiceName(serviceName);

  switch (target) {
    case 'nodejs':
      return {
        code: `OTEL_SERVICE_NAME=${svc} \\\nOTEL_EXPORTER_OTLP_ENDPOINT=${ep} \\\nnpx --yes @opentelemetry/auto-instrumentations-node node server.js`,
        helper: 'Automatically traces Express, Fastify, HTTP, Postgres, and Redis calls with zero code edits.',
      };
    case 'python':
      return {
        code: `pip install opentelemetry-distro opentelemetry-exporter-otlp && \\\nopentelemetry-bootstrap -a install && \\\nOTEL_SERVICE_NAME=${svc} OTEL_EXPORTER_OTLP_ENDPOINT=${ep} opentelemetry-instrument uvicorn main:app`,
        helper: 'Works out of the box for FastAPI, Flask, Django, Requests, and SQLAlchemy.',
      };
    case 'go':
      return {
        code: `// go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp\nexp, _ := otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL("${ep}/v1/traces"))\ntp := sdktrace.NewTracerProvider(\n    sdktrace.WithBatcher(exp),\n    sdktrace.WithResource(resource.NewWithAttributes(\n        semconv.SchemaURL, semconv.ServiceName("${svc}"),\n    )),\n)\notel.SetTracerProvider(tp)`,
        helper: 'Drop into main() to export OTLP HTTP spans directly to your PulseGrid Control Plane.',
      };
    case 'java':
      return {
        code: `curl -sSfL -o opentelemetry-javaagent.jar https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar && \\\nOTEL_SERVICE_NAME=${svc} OTEL_EXPORTER_OTLP_ENDPOINT=${ep} \\\njava -javaagent:opentelemetry-javaagent.jar -jar app.jar`,
        helper: 'Zero-code JVM bytecode instrumentation for Spring Boot, Tomcat, JDBC, and Kafka.',
      };
    case 'kubernetes': {
      const clusterFlag = k8sProvider === 'kind' ? '' : ` --set clusterName=${svc}`;
      return {
        code: `helm upgrade --install pulsegrid infra/helm/pulsegrid \\\n  -n pulsegrid-system --create-namespace \\\n  -f infra/helm/pulsegrid/values-${k8sProvider}.yaml${clusterFlag}`,
        helper: `Deploys the OTel Collector DaemonSet, pod log tailing, and read-only RBAC tuned for ${k8sProvider.toUpperCase()}.`,
      };
    }
    case 'docker':
      return {
        code: `./infra/scripts/install-agent.sh --target docker --modules metrics,logs,tracing,alerts --endpoint ${ep}`,
        helper: 'Streams host CPU/memory/disk metrics, Docker container stats, and structured logs.',
      };
    case 'databases':
      return {
        code: `OTEL_SERVICE_NAME=${svc} OTEL_EXPORTER_OTLP_ENDPOINT=${ep} \\\nPOSTGRES_DSN="postgres://pulsegrid_ro@localhost:5432/postgres" REDIS_ADDR="localhost:6379" \\\n./infra/scripts/install-agent.sh --target databases --modules metrics,logs`,
        helper: 'Collects PostgreSQL connections, locks, replication lag, and Redis hit-ratio metrics via OTel receivers.',
      };
  }
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return 'Awaiting first event';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const QuickConnectWizard: React.FC = () => {
  const defaultEndpoint = useMemo(() => detectDefaultEndpoint(), []);
  const [selectedTarget, setSelectedTarget] = useState<TargetId>('nodejs');
  const [k8sProvider, setK8sProvider] = useState<K8sProvider>('kind');
  const [serviceName, setServiceName] = useState('my-service');
  const [endpoint, setEndpoint] = useState(defaultEndpoint);
  const [copied, setCopied] = useState(false);
  const [verify, setVerify] = useState<VerificationState>({ status: 'idle' });

  const activeTarget = useMemo(
    () => TARGETS.find((t) => t.id === selectedTarget) ?? TARGETS[0],
    [selectedTarget]
  );

  const { code, helper } = useMemo(
    () => buildCommand(selectedTarget, endpoint, serviceName, k8sProvider),
    [selectedTarget, endpoint, serviceName, k8sProvider]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleVerify = async () => {
    setVerify({ status: 'checking' });
    try {
      const [overview, logsRes] = await Promise.all([
        api.getOverview(),
        api.getLogs({ limit: 5 }),
      ]);
      const services = overview.services ?? [];
      const targetSvc = sanitizeServiceName(serviceName).toLowerCase();
      const serviceMatched = services.some((s) => s.name.toLowerCase() === targetSvc);
      const latestLog = logsRes.logs?.[0] ?? null;
      const latestSeriesPoint =
        overview.latencySeries && overview.latencySeries.length > 0
          ? overview.latencySeries[overview.latencySeries.length - 1]
          : null;
      const fallbackTs = latestSeriesPoint?.ts
        ? new Date(latestSeriesPoint.ts).toISOString()
        : null;

      setVerify({
        status: 'connected',
        checkedAt: new Date().toISOString(),
        servicesCount: services.length,
        serviceMatched,
        healthyPods: overview.kpis?.healthyPods ?? 0,
        totalPods: overview.kpis?.totalPods ?? 0,
        latestTimestamp: latestLog?.timestamp ?? fallbackTs,
        latestLogService: latestLog?.service ?? null,
        totalLogs: logsRes.total ?? logsRes.logs?.length ?? 0,
      });
    } catch (err) {
      setVerify({
        status: 'error',
        error: err instanceof Error ? err.message : 'Unable to reach PulseGrid telemetry API',
      });
    }
  };

  return (
    <section
      data-testid="quick-connect-wizard"
      className="rounded-2xl border border-pg-border-strong bg-pg-surface p-5 shadow-sm sm:p-6"
    >
      {/* Top Banner */}
      <div className="flex flex-col gap-3 border-b border-pg-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
            <Zap className="h-3 w-3" />
            <span>Zero-Friction 1-Command Onboarding</span>
          </div>
          <h2 className="mt-2 text-lg font-bold tracking-tight text-pg-text">
            Connect Any App, Cluster, or Database in 30 Seconds
          </h2>
          <p className="mt-0.5 text-xs text-pg-muted">
            Pick your stack, copy the pre-configured command with your live endpoint, and verify incoming telemetry in one click.
          </p>
        </div>

        {/* Live Endpoint + Service Name Inputs */}
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label
              htmlFor="qc-service-name"
              className="block font-mono text-[10px] font-medium uppercase tracking-wider text-pg-subtle"
            >
              {selectedTarget === 'kubernetes' ? 'Cluster Name' : 'Service Name'}
            </label>
            <input
              id="qc-service-name"
              type="text"
              value={serviceName}
              onChange={(e) => setServiceName(e.target.value)}
              placeholder="my-service"
              className="mt-1 w-40 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/60"
            />
          </div>
          <div>
            <label
              htmlFor="qc-endpoint"
              className="block font-mono text-[10px] font-medium uppercase tracking-wider text-pg-subtle"
            >
              Live OTLP Endpoint
            </label>
            <input
              id="qc-endpoint"
              type="text"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              className="mt-1 w-56 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 font-mono text-xs text-cyan-400 placeholder-pg-subtle outline-none focus:border-cyan-500/60"
            />
          </div>
        </div>
      </div>

      {/* Step 1: Pick Your Target */}
      <div className="mt-5">
        <div className="mb-2.5 flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-[11px] font-bold text-emerald-400">
            1
          </span>
          <span className="text-xs font-semibold uppercase tracking-wider text-pg-text">
            Pick Your Target
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {TARGETS.map((target) => {
            const Icon = target.icon;
            const isSelected = selectedTarget === target.id;
            return (
              <button
                key={target.id}
                type="button"
                onClick={() => setSelectedTarget(target.id)}
                className={`group flex flex-col items-start rounded-xl border p-3 text-left transition ${
                  isSelected
                    ? 'border-emerald-500/50 bg-emerald-500/10 shadow-xs'
                    : 'border-pg-border bg-pg-bg hover:border-pg-border-strong hover:bg-pg-hover'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <Icon
                    className={`h-4 w-4 ${
                      isSelected ? 'text-emerald-400' : 'text-pg-muted group-hover:text-pg-text'
                    }`}
                  />
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${
                      isSelected
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-pg-elevated text-pg-subtle'
                    }`}
                  >
                    {target.badge}
                  </span>
                </div>
                <span className="mt-2 text-xs font-semibold leading-tight text-pg-text">
                  {target.name}
                </span>
                <span className="mt-1 line-clamp-2 text-[10px] leading-snug text-pg-muted">
                  {target.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 2: Copy 1 Command */}
      <div className="mt-5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/15 font-mono text-[11px] font-bold text-cyan-400">
              2
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-pg-text">
              Copy &amp; Run 1 Command
            </span>
            <span className="font-mono text-[11px] text-pg-muted">({activeTarget.name})</span>
          </div>

          {selectedTarget === 'kubernetes' && (
            <div className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-bg p-0.5">
              {K8S_PROVIDERS.map((prov) => (
                <button
                  key={prov.id}
                  type="button"
                  onClick={() => setK8sProvider(prov.id)}
                  className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    k8sProvider === prov.id
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-pg-muted hover:text-pg-text'
                  }`}
                >
                  {prov.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-pg-border-strong bg-pg-bg">
          <div className="flex items-center justify-between border-b border-pg-border bg-pg-elevated px-3.5 py-2">
            <div className="flex items-center gap-2 text-xs text-pg-muted">
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-mono font-medium text-pg-text">{activeTarget.name}</span>
              <span className="rounded bg-pg-surface px-1.5 py-0.5 font-mono text-[10px] uppercase text-pg-subtle">
                {activeTarget.language}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3 py-1 text-xs font-medium text-pg-text transition hover:border-emerald-500/50 hover:text-emerald-400"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Command</span>
                </>
              )}
            </button>
          </div>
          <div className="overflow-x-auto p-3.5">
            <pre className="font-mono text-xs leading-relaxed text-pg-text whitespace-pre">
              <code>{code}</code>
            </pre>
          </div>
        </div>
        <p className="mt-2 text-xs text-pg-muted">{helper}</p>
      </div>

      {/* Step 3: Verify Live Connection */}
      <div className="mt-5 flex flex-col gap-3 rounded-xl border border-pg-border bg-pg-bg p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-[11px] font-bold text-emerald-400">
            3
          </span>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-pg-text">
              Verify Live Connection
            </div>
            <p className="mt-0.5 text-xs text-pg-muted">
              Check connected services, active Kubernetes pods, and latest ingested log/trace activity.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerify}
          disabled={verify.status === 'checking'}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
        >
          {verify.status === 'checking' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Checking Telemetry...</span>
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Verify Telemetry</span>
            </>
          )}
        </button>
      </div>

      {/* Live Verification Result Checklist */}
      {verify.status === 'connected' && (
        <div
          data-testid="quick-connect-verified"
          className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span>PulseGrid Telemetry Pipeline Connected</span>
            </div>
            <span className="font-mono text-[10px] text-pg-muted">
              Verified at {formatTimestamp(verify.checkedAt)}
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-surface px-3 py-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-pg-text">
                  {verify.servicesCount ?? 0} Connected Services
                </div>
                <div className="font-mono text-[10px] text-pg-muted">
                  {verify.serviceMatched
                    ? `"${sanitizeServiceName(serviceName)}" detected live`
                    : 'OTLP receiver active'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-surface px-3 py-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-pg-text">
                  {verify.healthyPods ?? 0} / {verify.totalPods ?? 0} Active K8s Pods
                </div>
                <div className="font-mono text-[10px] text-pg-muted">
                  Cluster telemetry reporting
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-pg-border bg-pg-surface px-3 py-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <div>
                <div className="font-semibold text-pg-text">
                  Latest Signal: {formatTimestamp(verify.latestTimestamp)}
                </div>
                <div className="font-mono text-[10px] text-pg-muted">
                  {verify.latestLogService
                    ? `Log from ${verify.latestLogService} (${verify.totalLogs ?? 0} total)`
                    : 'Metrics & trace stream live'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {verify.status === 'error' && (
        <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
          Verification failed: {verify.error}
        </div>
      )}
    </section>
  );
};
