import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BellRing,
  BookOpen,
  Bot,
  Database,
  Globe,
  Layers,
  LayoutGrid,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { CodeBlock } from '../components/CodeBlock';
import { ThemeToggle } from '../components/ThemeToggle';

interface DocSection {
  id: string;
  number: string;
  title: string;
  summary: string;
  keywords: string[];
  icon: React.ComponentType<{ className?: string }>;
  content: React.ReactNode;
}

const MCP_TOOLS_REFERENCE = [
  { name: 'get_system_overview', args: '{}', desc: 'Retrieve global KPIs, active chaos state, and service summary' },
  { name: 'query_metrics', args: '{ "service": "shoplite-api", "limit": 30 }', desc: 'Fetch time-series RED metrics or run PromQL queries' },
  { name: 'search_logs', args: '{ "severity": "ERROR", "limit": 50 }', desc: 'Query structured OTLP and container logs by text, severity, service, or traceId' },
  { name: 'search_traces', args: '{ "service": "shoplite-orders", "errorsOnly": true }', desc: 'Find distributed traces filtered by service, duration, or errors' },
  { name: 'get_trace_details', args: '{ "traceId": "tr-..." }', desc: 'Fetch full nested span waterfall and correlated logs for a traceId' },
  { name: 'get_service_topology', args: '{}', desc: 'Inspect upstream/downstream dependency edges and edge error rates' },
  { name: 'check_uptime_monitors', args: '{}', desc: 'Get synthetic blackbox monitor health, status codes, and latency' },
  { name: 'trigger_uptime_check', args: '{ "monitorId": "mon-api" }', desc: 'Trigger an immediate live HTTP probe for a synthetic target' },
  { name: 'get_slo_status', args: '{}', desc: 'Inspect SLO error budgets remaining and 5m/1h/6h burn rates' },
  { name: 'list_alerts', args: '{ "status": "firing" }', desc: 'Retrieve pending/firing/acked/resolved alert incidents and rule statuses' },
  { name: 'triage_alert', args: '{ "incidentId": "inc-...", "action": "ack" }', desc: 'Acknowledge or resolve an active alert incident with optional note' },
  { name: 'get_infrastructure_inventory', args: '{ "type": "all" }', desc: 'Inspect live host VM, Kubernetes pods, Docker, Redis, and PostgreSQL' },
  { name: 'run_root_cause_analysis', args: '{}', desc: 'Run causal RCA across topology, error bursts, and recent changes' },
  { name: 'toggle_feature_module', args: '{ "moduleId": "mcp", "enabled": true }', desc: 'Enable or disable plug-and-play observability modules dynamically' },
  { name: 'get_integration_snippet', args: '{ "integrationId": "kubernetes" }', desc: 'Generate install scripts and collector YAML for any integration' },
  { name: 'get_kubernetes_overview', args: '{ "namespace": "shoplite" }', desc: 'Retrieve live Kubernetes cluster summary, nodes, pods, and deployments' },
  { name: 'get_pod_details', args: '{ "namespace": "shoplite", "name": "shoplite-api-..." }', desc: 'Inspect container states, restarts, conditions, and resource history for a pod' },
  { name: 'get_pod_logs', args: '{ "namespace": "shoplite", "name": "shoplite-api-...", "tailLines": 100 }', desc: 'Fetch live container logs from a Kubernetes pod with traceId correlation' },
  { name: 'get_change_events', args: '{ "namespace": "shoplite", "sinceMinutes": 60 }', desc: 'Inspect recent deployments, rollouts, image diffs, and node transitions' },
  { name: 'list_notification_channels', args: '{}', desc: 'List configured notification channels (masked secrets) and delivery stats' },
  { name: 'send_test_notification', args: '{ "channelId": "ch-..." }', desc: 'Trigger a live test notification delivery to verify channel credentials' },
  { name: 'create_silence', args: '{ "name": "Deploy window", "service": "shoplite-api", "durationMinutes": 60 }', desc: 'Create a maintenance silence suppressing outbound alert notifications' },
  { name: 'list_dashboards', args: '{}', desc: 'List all built-in and custom PulseGrid observability dashboards and panel counts' },
  { name: 'query_timeseries', args: '{ "metric": "service.rps", "range": "1h", "agg": "avg" }', desc: 'Query 10s-resolution TSDB metrics with label filters, grouping, and aggregation' },
  { name: 'create_dashboard', args: '{ "name": "Checkout RED", "panels": [...] }', desc: 'Create a custom TSDB dashboard with line, area, bar, or stat panels (dashboards:write)' },
  { name: 'create_alert_rule', args: '{ "name": "High 5xx Rate", "service": "shoplite-api", "metric": "errorRate", "threshold": 5 }', desc: 'Create a new alert rule with hysteresis and severity routing (alerts:write)' },
  { name: 'create_uptime_monitor', args: '{ "name": "API Healthz", "url": "https://api.example.com/healthz", "intervalSec": 30 }', desc: 'Provision a synthetic HTTP uptime monitor with status/latency assertions (uptime:write)' },
  { name: 'create_slo', args: '{ "name": "API 99.9% Availability", "service": "shoplite-api", "targetPercent": 99.9 }', desc: 'Define an availability or latency SLO with multi-window burn-rate tracking (slos:write)' },
];

export const DocsPage: React.FC = () => {
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState('quickstart');

  const sections: DocSection[] = useMemo(
    () => [
      {
        id: 'quickstart',
        number: '01',
        title: 'Quickstart & Installation',
        summary: 'Local development, Docker Compose profiles, Kubernetes Helm, and universal Linux/macOS VM installation.',
        keywords: ['install', 'quickstart', 'docker', 'helm', 'kubernetes', 'vm', 'npm', 'dev'],
        icon: Terminal,
        content: (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  1-Command Quick Connect
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                  Want to instrument Node.js, Python, Go, Java, Kubernetes, Docker, or PostgreSQL &amp;
                  Redis without editing YAML? Open the interactive{' '}
                  <strong className="text-white">Quick Connect Wizard</strong> at{' '}
                  <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                    /console/integrations
                  </code>{' '}
                  for an auto-filled live endpoint and 1-click telemetry verification.
                </p>
              </div>
              <Link
                to="/console/integrations"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                <span>Open Quick Connect</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid runs seamlessly on a single developer laptop or across multi-region
              Kubernetes clusters. Choose the deployment mode that fits your environment.
            </p>
            <CodeBlock
              title="1. Local Monorepo Development"
              language="bash"
              code={`git clone https://github.com/pulsegrid-io/pulsegrid.git
cd pulsegrid
npm install
npm run dev
# Web Console: http://localhost:4100
# OTLP & API:  http://localhost:4101`}
            />
            <CodeBlock
              title="2. Docker Compose with Selective Profiles"
              language="bash"
              code={`# Core + Infrastructure + APM + Logs + AI MCP
docker compose --profile infra --profile apm --profile logs --profile mcp up -d

# Full Enterprise Stack (includes all 10 modules)
docker compose --profile all up -d`}
            />
            <CodeBlock
              title="3. Kubernetes Helm Chart"
              language="bash"
              code={`helm repo add pulsegrid https://charts.pulsegrid.io
helm repo update
helm install pulsegrid pulsegrid/pulsegrid-stack \\
  --namespace observability --create-namespace \\
  --set modules.apm.enabled=true \\
  --set modules.rca.enabled=true \\
  --set modules.mcp.enabled=true`}
            />
            <CodeBlock
              title="4. Universal VM Agent Bootstrap Script"
              language="bash"
              code={`curl -sSfL https://get.pulsegrid.io/agent.sh | sudo sh -s -- \\
  --endpoint http://localhost:4101 \\
  --modules infra,logs,docker`}
            />
          </div>
        ),
      },
      {
        id: 'architecture',
        number: '02',
        title: 'Architecture & Enterprise Scaling',
        summary: 'OTel Collector pipeline, LGTM vs ClickHouse columnar backends, tail sampling, and high availability.',
        keywords: ['architecture', 'otel', 'collector', 'lgtm', 'clickhouse', 'sampling', 'ha', 'scale'],
        icon: Layers,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid standardizes every signal on OpenTelemetry (OTLP HTTP/gRPC) before routing
              to unified correlation storage. Small teams can use embedded memory/LGTM storage,
              while enterprise deployments scale out horizontally with ClickHouse columnar shards.
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  LGTM Profile (Prometheus · Loki · Tempo · Grafana)
                </h4>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  Best for standard Kubernetes clusters up to 500 nodes. Zero proprietary schemas,
                  native PromQL/LogQL/TraceQL compatibility, and S3 object storage backend.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4">
                <h4 className="font-mono text-xs font-semibold text-cyan-400">
                  ClickHouse Columnar Profile (Hyper-Scale)
                </h4>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  Best for high-cardinality traces &amp; logs (&gt;100k spans/sec). Sub-second SQL
                  aggregations across billions of rows with 10x ZSTD compression.
                </p>
              </div>
            </div>
            <CodeBlock
              title="Tail-Based Sampling & PII Redaction (otel-collector-config.yaml)"
              language="yaml"
              code={`processors:
  batch:
    timeout: 2s
    send_batch_size: 4096
  attributes/redact:
    actions:
      - key: db.statement
        action: hash
      - key: http.request.header.authorization
        action: delete
  tail_sampling:
    decision_wait: 10s
    policies:
      - name: errors-policy
        type: status_code
        status_code: { status_codes: [ERROR] }
      - name: slow-traces
        type: latency
        latency: { threshold_ms: 250 }
      - name: baseline-sample
        type: probabilistic
        probabilistic: { sampling_percentage: 10 }`}
            />
          </div>
        ),
      },
      {
        id: 'toggles',
        number: '03',
        title: 'Plug-and-Play Feature Toggles',
        summary: 'Enable or disable any of the 10 modules via Console UI, CLI, Docker Compose profiles, or Helm values.',
        keywords: ['toggle', 'module', 'enable', 'disable', 'cli', 'profile', 'values.yaml'],
        icon: Sliders,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              Every PulseGrid subsystem is hot-toggleable. Disabling unused modules reduces memory
              footprint, simplifies navigation, and regenerates deployment manifests automatically.
            </p>
            <CodeBlock
              title="PulseGrid CLI & API Module Control"
              language="bash"
              code={`# Toggle via PulseGrid CLI
pulsegrid enable apm logs slo rca mcp
pulsegrid disable k8s databases

# Or toggle dynamically via Control Plane API
curl -X POST http://localhost:4101/api/modules/rca/toggle \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true}'

# Export live generated configs (Docker CLI, OTel YAML, Prometheus, Helm)
curl -s http://localhost:4101/api/config/generated | jq .`}
            />
            <CodeBlock
              title="Helm values.yaml Selective Module Flags"
              language="yaml"
              code={`modules:
  infra:      { enabled: true }
  k8s:        { enabled: true }
  apm:        { enabled: true }
  logs:       { enabled: true }
  uptime:     { enabled: true }
  slo:        { enabled: true }
  alerts:     { enabled: true }
  rca:        { enabled: true }
  databases:  { enabled: true }
  mcp:        { enabled: true }`}
            />
          </div>
        ),
      },
      {
        id: 'infra-integrations',
        number: '04',
        title: 'Infrastructure Integrations',
        summary: 'Monitor Linux/Windows VMs, Kubernetes clusters, Docker engines, and AWS/GCP/Azure cloud accounts.',
        keywords: ['linux', 'windows', 'vm', 'kubernetes', 'kind', 'gke', 'eks', 'aks', 'rbac', 'helm', 'ingress', 'docker', 'aws', 'gcp', 'azure', 'hostmetrics'],
        icon: Server,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid automatically discovers local host metrics and supports daemonset collectors
              for Kubernetes, Docker socket inspection, and cloud API scrapers.
            </p>
            <CodeBlock
              title="Linux / Windows HostMetrics Receiver"
              language="yaml"
              code={`receivers:
  hostmetrics:
    collection_interval: 10s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      filesystem: {}
      network: {}
      load: {}
      processes: {}`}
            />
            <CodeBlock
              title="Kubernetes & Cloud Provider Exporters"
              language="yaml"
              code={`receivers:
  k8s_cluster:
    collection_interval: 15s
    node_conditions_to_report: [Ready, MemoryPressure, DiskPressure]
  kubeletstats:
    endpoint: "https://\${env:K8S_NODE_NAME}:10250"
    auth_type: serviceAccount
  awscloudwatch:
    region: us-east-1
    metrics:
      named:
        - namespace: AWS/EC2
          metric_name: CPUUtilization`}
            />
            <div className="space-y-4 rounded-xl border border-white/[0.08] bg-pg-bg p-4">
              <h3 className="text-sm font-semibold text-white">
                Kubernetes: Any Cluster (kind, GKE, EKS, AKS)
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                Deploy the full PulseGrid stack (Control Plane, MCP Server, and OTel Collector DaemonSet) into{' '}
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                  pulsegrid-system
                </code>{' '}
                with{' '}
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-emerald-300">
                  k8sattributes
                </code>
                ,{' '}
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-emerald-300">
                  kubeletstats
                </code>
                , container log tailing, and read-only RBAC (<code className="text-zinc-300">get</code>,{' '}
                <code className="text-zinc-300">list</code>, <code className="text-zinc-300">watch</code> on
                nodes, pods, namespaces, services, events, deployments, replicasets, statefulsets, daemonsets, and jobs).
              </p>
              <div className="rounded-lg border border-white/[0.06] bg-pg-surface px-3 py-2 font-mono text-xs text-emerald-300">
                App Pods (:4318) -&gt; OTel Collector DaemonSet -&gt; In-Cluster Control Plane (:4101) [+ Optional Gateway (:4317)]
              </div>
              <CodeBlock
                title="One-Line Helm Install (kind, GKE, EKS, AKS)"
                language="bash"
                code={`# kind (NodePort 30410/30412 + host gateway dual-export)
helm upgrade --install pulsegrid infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-kind.yaml

# GKE (standard-rwo PVC + gcp detector)
helm upgrade --install pulsegrid infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-gke.yaml --set clusterName=<your-gke-cluster>

# EKS (gp3 PVC + eks/ec2 detectors)
helm upgrade --install pulsegrid infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-eks.yaml --set clusterName=<your-eks-cluster>

# AKS (managed-csi PVC + aks/azure detectors)
helm upgrade --install pulsegrid infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-aks.yaml --set clusterName=<your-aks-cluster>`}
              />
              <CodeBlock
                title="Port-Forward Access & Multi-Cluster Agent Mode"
                language="bash"
                code={`# Access Web Console + API via port-forward (or enable controlPlane.ingress in cloud values)
kubectl -n pulsegrid-system port-forward svc/pulsegrid-control-plane 4101:4101

# Multi-cluster spoke agent (forward to central PulseGrid gateway without local Control Plane)
helm upgrade --install pulsegrid infra/helm/pulsegrid -n pulsegrid-system --create-namespace \\
  --set clusterName=spoke-cluster \\
  --set controlPlane.enabled=false \\
  --set mcpServer.enabled=false \\
  --set otelCollector.gateway.endpoint=<central-gateway>:4317`}
              />
              <CodeBlock
                title="Application Pod Environment Variables"
                language="bash"
                code={`OTEL_EXPORTER_OTLP_ENDPOINT=http://pulsegrid-otel-collector.pulsegrid-system.svc.cluster.local:4318
OTEL_SERVICE_NAME=<service>`}
              />
              <p className="text-xs text-zinc-400">
                Ensure GHCR packages (<code className="text-cyan-300">ghcr.io/himanshusaini70/pulsegrid-control-plane</code>{' '}
                and <code className="text-cyan-300">pulsegrid-mcp-server</code>) are public, or pass{' '}
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-zinc-300">
                  --set imagePullSecrets[0].name=&lt;secret&gt;
                </code>
                . See{' '}
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                  examples/shoplite
                </code>{' '}
                for a pre-configured Kubernetes / kind demo workload.
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'databases-edge',
        number: '05',
        title: 'Databases, Cache & Edge',
        summary: 'Deep collectors for Redis, PostgreSQL, MySQL, MongoDB, Kafka, NGINX, and Envoy/Istio.',
        keywords: ['redis', 'postgres', 'postgresql', 'mysql', 'mongodb', 'kafka', 'nginx', 'envoy', 'istio'],
        icon: Database,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              Capture lock contention, replication lag, cache hit ratios, consumer group lag, and
              upstream 5xx rates using native OTel receivers.
            </p>
            <CodeBlock
              title="Redis, PostgreSQL, Kafka & NGINX Collector Snippets"
              language="yaml"
              code={`receivers:
  postgresql:
    endpoint: postgres-primary:5432
    username: pulsegrid_ro
    password: \${env:PG_PASSWORD}
    databases: [orders, payments]
    collection_interval: 10s
  redis:
    endpoint: redis-cache:6379
    collection_interval: 10s
  kafkametrics:
    brokers: ["kafka-01:9092", "kafka-02:9092"]
    scrapers: [brokers, topics, consumers]
  nginx:
    endpoint: http://nginx-ingress:8080/nginx_status
    collection_interval: 10s`}
            />
          </div>
        ),
      },
      {
        id: 'apm-sdks',
        number: '06',
        title: 'Application APM & OTel SDKs',
        summary: 'Instrument Node.js, Python, Go, Java, or zero-code eBPF Beyla sending OTLP to http://localhost:4101/v1/traces.',
        keywords: ['apm', 'sdk', 'nodejs', 'python', 'go', 'java', 'ebpf', 'beyla', 'otlp', 'traces'],
        icon: Activity,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid exposes a live OTLP HTTP receiver at{' '}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                http://localhost:4101/v1/traces
              </code>
              . Traces ingested via OTLP appear immediately in the Console Traces view with an{' '}
              <code className="text-cyan-300">OTLP</code> badge.
            </p>
            <CodeBlock
              title="Node.js / TypeScript OTel Auto-Instrumentation"
              language="bash"
              code={`npm install @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node \\
  @opentelemetry/exporter-trace-otlp-http

export OTEL_SERVICE_NAME="checkout-service"
export OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4101"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf"
node --require @opentelemetry/auto-instrumentations-node/register dist/server.js`}
            />
            <CodeBlock
              title="Python, Go, Java & eBPF Beyla Quick Config"
              language="bash"
              code={`# Python zero-code instrumentation
OTEL_SERVICE_NAME=payments-service \\
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:4101/v1/traces \\
opentelemetry-instrument uvicorn app:main

# Zero-code eBPF Beyla (Kernel-level HTTP/gRPC tracing for Go/Rust/C++/Node)
docker run --rm --pid=host --privileged \\
  -e BEYLA_OPEN_PORT=8080 \\
  -e OTEL_EXPORTER_OTLP_ENDPOINT=http://host.docker.internal:4101 \\
  grafana/beyla:latest`}
            />
          </div>
        ),
      },
      {
        id: 'sre-slos',
        number: '07',
        title: 'SRE, SLOs, Uptime & Alerting',
        summary: 'RED/USE methodology, multi-window burn-rate alerts, Alertmanager webhooks, and Blackbox synthetic checks.',
        keywords: ['sre', 'slo', 'red', 'use', 'burn rate', 'alertmanager', 'uptime', 'synthetic'],
        icon: ShieldAlert,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid implements Google SRE multi-window burn-rate alerting out of the box,
              pairing 5m/1h fast-burn pages with 6h/3d slow-burn tickets alongside real HTTP
              blackbox uptime monitors.
            </p>
            <CodeBlock
              title="Multi-Window Burn-Rate Policy & Alertmanager Webhook"
              language="yaml"
              code={`slo:
  name: checkout-availability-99-9
  service: checkout-service
  target_pct: 99.9
  window: 30d
  burn_rate_alerts:
    - severity: critical
      short_window: 5m
      long_window: 1h
      burn_rate_threshold: 14.4  # 2% monthly budget consumed in 1h
    - severity: warning
      short_window: 30m
      long_window: 6h
      burn_rate_threshold: 6.0

alertmanager:
  receivers:
    - name: pulsegrid-incidents
      webhook_configs:
        - url: "http://localhost:4101/api/alerts/webhook"`}
            />
          </div>
        ),
      },
      {
        id: 'alerting-notifications',
        number: '08',
        title: 'Alerting, Hysteresis & Multi-Channel Notifications',
        summary: 'Flap-free forSec/resolveAfterSec hysteresis, log pattern rules, 9 notification providers, ${env:VAR} secret templating & Helm secrets.',
        keywords: ['alerting', 'notifications', 'hysteresis', 'forSec', 'resolveAfterSec', 'logErrorCount', 'logPatternCount', 'slack', 'teams', 'discord', 'telegram', 'pagerduty', 'opsgenie', 'smtp', 'webhook', 'silence', 'existingSecret', 'secretEnv'],
        icon: BellRing,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid evaluates 12 real-time alert metrics — including HTTP error rates, P95
              latency, throughput, CPU/memory saturation, SLO burn rates, synthetic uptime,
              Kubernetes pod CrashLoopBackOff/restarts/node readiness, and log-based rules (
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                logErrorCount
              </code>{' '}
              and{' '}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                logPatternCount
              </code>
              ) — with full hysteresis state transitions (
              <code className="text-amber-300">pending</code> →{' '}
              <code className="text-rose-300">firing</code> →{' '}
              <code className="text-emerald-300">resolved</code>).
            </p>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-amber-400">
                  Hysteresis (forSec &amp; resolveAfterSec)
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  When a threshold breaches, the incident enters{' '}
                  <code className="text-amber-300">pending</code> and only promotes to{' '}
                  <code className="text-rose-300">firing</code> (and dispatches notifications)
                  after staying breached for <code className="text-cyan-300">forSec</code>{' '}
                  seconds. Recovery requires staying healthy for{' '}
                  <code className="text-cyan-300">resolveAfterSec</code> seconds, preventing
                  noisy alert flapping.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  9 Notification Providers &amp; Routing
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Built-in adapters for <strong>Slack</strong>, <strong>Microsoft Teams</strong>,{' '}
                  <strong>Discord</strong>, <strong>Google Chat</strong>, <strong>Telegram</strong>,{' '}
                  <strong>PagerDuty</strong>, <strong>Opsgenie</strong>, <strong>Email (SMTP)</strong>,
                  and <strong>Signed Webhooks</strong> (HMAC-SHA256). Route by severity, service,
                  or rule ID and suppress noise with maintenance-window silences.
                </p>
              </div>
            </div>

            <CodeBlock
              title="Secret Substitution (${env:VAR_NAME}) & Log Pattern Alert Rule"
              language="json"
              code={`{
  "rule": {
    "name": "ShopLite OOM / Connection Refused Logs",
    "service": "shoplite-api",
    "metric": "logPatternCount",
    "pattern": "ECONNREFUSED|OutOfMemoryError",
    "condition": ">=",
    "threshold": 3,
    "windowSec": 120,
    "forSec": 30,
    "resolveAfterSec": 90,
    "severity": "critical"
  },
  "channel": {
    "name": "SRE Slack Escalations",
    "type": "slack",
    "config": {
      "webhookUrl": "\${env:SLACK_WEBHOOK_URL}",
      "channel": "#sre-alerts"
    }
  }
}`}
            />

            <CodeBlock
              title="Helm values.yaml — notifications.existingSecret & secretEnv"
              language="yaml"
              code={`notifications:
  # Reference a pre-created Kubernetes Secret holding webhook URLs & API keys
  existingSecret: "pulsegrid-notification-secrets"
  # Or map non-sensitive / secret env keys into the Control Plane pod
  secretEnv:
    SLACK_WEBHOOK_URL:
      secretKeyRef:
        name: pulsegrid-notification-secrets
        key: SLACK_WEBHOOK_URL
    PAGERDUTY_ROUTING_KEY:
      secretKeyRef:
        name: pulsegrid-notification-secrets
        key: PAGERDUTY_ROUTING_KEY`}
            />
          </div>
        ),
      },
      {
        id: 'mcp-ai-agents',
        number: '09',
        title: 'MCP Server for AI Agents',
        summary: 'Copyable JSON configs for Antigravity, Claude Desktop, Cursor, and Windsurf + complete 28-tool reference.',
        keywords: ['mcp', 'ai', 'agent', 'antigravity', 'claude', 'cursor', 'windsurf', 'tools', 'notifications', 'silence', 'dashboards', 'timeseries', 'create_dashboard', 'create_alert_rule', 'create_uptime_monitor', 'create_slo'],
        icon: Bot,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid ships a dedicated Model Context Protocol (MCP) server exposing 28 live
              observability, dashboard, alerting &amp; action tools — including{' '}
              <code className="text-cyan-300">list_dashboards</code>,{' '}
              <code className="text-cyan-300">query_timeseries</code>,{' '}
              <code className="text-cyan-300">create_dashboard</code>,{' '}
              <code className="text-cyan-300">create_alert_rule</code>,{' '}
              <code className="text-cyan-300">create_uptime_monitor</code>, and{' '}
              <code className="text-cyan-300">create_slo</code> — so AI coding &amp; SRE
              agents can query metrics, inspect traces, read correlated logs, triage alerts,
              silence maintenance windows, provision observability resources, and execute causal
              RCA directly.
            </p>
            <CodeBlock
              title="Antigravity / Claude Desktop / Cursor / Windsurf MCP Config (mcp_config.json)"
              language="json"
              code={`{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": [
        "/home/himanshu/.gemini/antigravity/scratch/pulsegrid/packages/mcp-server/dist/index.js"
      ],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`}
            />
            <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-pg-bg">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-pg-surface text-zinc-400">
                    <th className="px-3.5 py-2.5 font-semibold">#</th>
                    <th className="px-3.5 py-2.5 font-semibold">Tool Name</th>
                    <th className="px-3.5 py-2.5 font-semibold">Sample Arguments</th>
                    <th className="px-3.5 py-2.5 font-semibold">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {MCP_TOOLS_REFERENCE.map((t, idx) => (
                    <tr key={t.name} className="hover:bg-white/[0.02]">
                      <td className="px-3.5 py-2 font-mono text-zinc-500">{idx + 1}</td>
                      <td className="px-3.5 py-2 font-mono font-medium text-emerald-300">
                        {t.name}
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[11px] text-cyan-300">{t.args}</td>
                      <td className="px-3.5 py-2 text-zinc-300">{t.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ),
      },
      {
        id: 'dashboards',
        number: '10',
        title: 'Custom & Prebuilt Dashboards',
        summary: 'Built-in Service Overview and Kubernetes Cluster dashboards, TSDB metric catalog queries, template variables, and JSON import/export.',
        keywords: ['dashboards', 'prebuilt', 'custom', 'tsdb', 'widgets', 'charts', 'variables', 'prometheus', 'grafana', 'export'],
        icon: LayoutGrid,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              PulseGrid includes a built-in 10s-resolution TSDB engine backing prebuilt{' '}
              <strong className="text-white">Service Overview</strong> and{' '}
              <strong className="text-white">Kubernetes Cluster</strong> dashboards alongside
              fully customizable user dashboards at{' '}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                /console/dashboards
              </code>
              .
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  Prebuilt System Dashboards
                </h4>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  Open <code className="text-cyan-300">builtin-service-overview</code> for RED
                  throughput, P95 latency, error rate, and top endpoints, or{' '}
                  <code className="text-cyan-300">builtin-k8s-cluster</code> for node CPU/memory,
                  pod restarts, and namespace capacity.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4">
                <h4 className="font-mono text-xs font-semibold text-cyan-400">
                  Interactive Variables &amp; Panel Builder
                </h4>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  Filter panels dynamically by <code className="text-emerald-300">$service</code>,{' '}
                  <code className="text-emerald-300">$namespace</code>, or time range (5m to 6h),
                  clone built-in dashboards, add line/area/bar/stat panels, and export/import
                  portable dashboard JSON.
                </p>
              </div>
            </div>
            <CodeBlock
              title="Query TSDB Metrics via REST API"
              language="bash"
              code={`curl -s -X POST http://localhost:4101/api/dashboards/query \\
  -H "Content-Type: application/json" \\
  -d '{"metric":"service.p95_ms","range":"1h","agg":"avg","groupBy":["service"]}' | jq .`}
            />
          </div>
        ),
      },
      {
        id: 'ai-sre-copilot',
        number: '11',
        title: 'AI SRE Copilot',
        summary: 'Natural-language incident investigation & scoped action automation with Read-Only, Plan (Approval-Gated), and Action modes + AI Action Audit Log.',
        keywords: ['ai', 'copilot', 'ollama', 'openai', 'gemini', 'qwen3', 'llm', 'readonly', 'plan', 'action', 'approval', 'scopes', 'audit', 'denylist', 'maxActionsPerTurn', 'mcp', 'ask ai'],
        icon: Sparkles,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              The PulseGrid AI SRE Copilot streams tool-augmented answers and controlled remediation
              actions in{' '}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                /console/ai
              </code>{' '}
              and via the floating <strong className="text-white">Ask AI</strong> drawer across
              every console page — including one-click investigation buttons on Kubernetes Pods and
              Alert Incidents.
            </p>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  1. Read-Only (Default)
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Zero mutations permitted. The copilot can only run read-only MCP queries (metrics,
                  logs, traces, pod status, alerts, RCA, dashboards).
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-amber-400">
                  2. Plan (Approval-Gated)
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Proposes structured write actions (e.g., create dashboard, alert rule, silence, or
                  SLO) as reviewable cards requiring explicit human <strong className="text-white">Approve</strong>{' '}
                  or <strong className="text-white">Reject</strong> before execution.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-cyan-400">
                  3. Action (Scoped Auto-Run)
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Automatically executes write tools strictly within enabled permission scopes up to{' '}
                  <code className="text-cyan-300">maxActionsPerTurn</code> per conversation turn.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-2">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  Granular Permission Scopes &amp; Turn Caps
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Enable only the write scopes your team trusts:{' '}
                  <code className="text-cyan-300">dashboards:write</code>,{' '}
                  <code className="text-cyan-300">alerts:write</code>,{' '}
                  <code className="text-cyan-300">silences:write</code>,{' '}
                  <code className="text-cyan-300">uptime:write</code>,{' '}
                  <code className="text-cyan-300">slos:write</code>, and{' '}
                  <code className="text-cyan-300">modules:write</code>. Combine with{' '}
                  <code className="text-amber-300">maxActionsPerTurn</code> (default{' '}
                  <code className="text-white">3</code>) to bound autonomous tool chains.
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.08] bg-pg-bg p-4 space-y-2">
                <h4 className="font-mono text-xs font-semibold text-rose-400">
                  Hard Denylist &amp; AI Action Audit Log
                </h4>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Destructive operations (deleting rules/dashboards/channels, rotating secrets,
                  modifying notification credentials, or shell execution) are enforced on a{' '}
                  <strong className="text-white">hard denylist</strong> and can never be invoked by
                  the LLM. Every proposed, approved, rejected, and auto-executed action is recorded
                  in the immutable <strong className="text-white">AI Action Audit Log</strong>{' '}
                  (<code className="text-cyan-300">GET /api/ai/audit</code>).
                </p>
              </div>
            </div>

            <CodeBlock
              title="Local Ollama Quickstart &amp; Scoped Mode Configuration"
              language="bash"
              code={`# 1. Pull the recommended compact tool-calling model
ollama pull qwen3:4b-instruct-2507-q4_K_M

# 2. Ensure Ollama is listening on http://localhost:11434
ollama serve

# 3. Configure provider, mode (readonly | plan | action), scopes & maxActionsPerTurn:
curl -X PUT http://localhost:4101/api/ai/settings \\
  -H "Content-Type: application/json" \\
  -d '{
    "provider": "ollama",
    "baseUrl": "http://localhost:11434",
    "model": "qwen3:4b-instruct-2507-q4_K_M",
    "mode": "plan",
    "allowedScopes": ["dashboards:write", "alerts:write", "silences:write", "uptime:write", "slos:write"],
    "maxActionsPerTurn": 3
  }'`}
            />
            <CodeBlock
              title="OpenAI / Gemini OpenAI-Compatible Endpoint Setup"
              language="json"
              code={`// OpenAI (Plan Mode — approval-gated actions)
{
  "provider": "openai",
  "baseUrl": "https://api.openai.com/v1",
  "model": "gpt-4o-mini",
  "apiKey": "sk-...",
  "mode": "plan",
  "allowedScopes": ["dashboards:write", "alerts:write", "silences:write"],
  "maxActionsPerTurn": 3
}

// Google Gemini (OpenAI-compatible endpoint)
{
  "provider": "openai",
  "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
  "model": "gemini-2.5-flash",
  "apiKey": "AIza...",
  "mode": "readonly"
}`}
            />
          </div>
        ),
      },
      {
        id: 'advanced-uptime',
        number: '12',
        title: 'Advanced Uptime Monitoring',
        summary: 'Configurable HTTP assertions, keyword checks, degraded latency thresholds, custom secret headers, TLS expiry alerts, and pause/resume.',
        keywords: ['uptime', 'synthetic', 'blackbox', 'http', 'keyword', 'timeout', 'tls', 'ssl', 'headers', 'pause'],
        icon: Globe,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-zinc-300">
              Synthetic monitors at{' '}
              <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-cyan-300">
                /console/uptime
              </code>{' '}
              support simple 4-field creation while hiding advanced assertions behind{' '}
              <strong className="text-white">Advanced Settings</strong>. Click any monitor card to
              open its latency sparkline, probe history, and edit/pause controls.
            </p>
            <CodeBlock
              title="Create or Update an Advanced Synthetic Monitor"
              language="json"
              code={`{
  "name": "Checkout Healthcheck",
  "url": "https://api.example.com/healthz",
  "method": "POST",
  "intervalSec": 30,
  "enabled": true,
  "timeoutMs": 5000,
  "expectedStatus": "200-299",
  "degradedThresholdMs": 1200,
  "keyword": "\\"status\\":\\"ok\\"",
  "keywordMode": "contains",
  "followRedirects": true,
  "sslExpiryWarnDays": 14,
  "headers": {
    "Authorization": "Bearer \${env:SYNTHETIC_API_TOKEN}"
  },
  "body": "{\\"probe\\":\\"pulsegrid\\"}",
  "tags": ["prod", "tier-1"]
}`}
            />
          </div>
        ),
      },
      {
        id: 'enterprise-iam',
        number: '13',
        title: 'Enterprise IAM, OAuth 2.0 / OIDC, SAML 2.0 SSO & Custom RBAC',
        summary: 'Native scrypt auth, Google/GitHub/Okta/Azure AD/Keycloak OAuth2 & OIDC, SAML 2.0 SP Metadata XML + ACS + group-to-role mapping, scoped pgk_ API keys, and PULSEGRID_AUTH_REQUIRED enforcement.',
        keywords: ['iam', 'auth', 'sso', 'oauth', 'oauth2', 'oidc', 'saml', 'saml2', 'rbac', 'roles', 'users', 'api key', 'pgk_', 'okta', 'azure', 'keycloak', 'scrypt', 'metadata', 'acs'],
        icon: ShieldCheck,
        content: (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-pg-muted">
              PulseGrid includes full enterprise identity and access management at{' '}
              <code className="rounded bg-pg-elevated px-1.5 py-0.5 font-mono text-cyan-300">
                /console/users
              </code>{' '}
              and{' '}
              <code className="rounded bg-pg-elevated px-1.5 py-0.5 font-mono text-cyan-300">
                /login
              </code>{' '}
              with zero per-seat surcharges. Manage local users, federated SSO providers, custom
              RBAC roles, scoped automation keys, and immutable authentication audit trails from a
              single control plane.
            </p>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-pg-border bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-emerald-400">
                  1. Native Scrypt Auth &amp; Enforcement
                </h4>
                <p className="text-xs leading-relaxed text-pg-muted">
                  Local accounts hash passwords with per-user salted <code className="text-cyan-300">scrypt</code>{' '}
                  and issue signed HttpOnly session cookies. By default, local development allows
                  frictionless access; enable strict authentication in production by setting{' '}
                  <code className="text-amber-300">PULSEGRID_AUTH_REQUIRED=true</code>.
                </p>
              </div>
              <div className="rounded-lg border border-pg-border bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-cyan-400">
                  2. OAuth 2.0 / OIDC Callback Setup
                </h4>
                <p className="text-xs leading-relaxed text-pg-muted">
                  Configure Google, GitHub, Okta, Azure AD (Microsoft Entra ID), or Keycloak in{' '}
                  <strong className="text-pg-text">Users &amp; SSO → SSO Providers</strong>. Register
                  the callback URL{' '}
                  <code className="text-cyan-300">
                    https://&lt;your-host&gt;/api/auth/oauth/:providerId/callback
                  </code>{' '}
                  in your IdP and map default or group-derived RBAC roles.
                </p>
              </div>
              <div className="rounded-lg border border-pg-border bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-violet-400">
                  3. SAML 2.0 SP Metadata XML, ACS &amp; Group Sync
                </h4>
                <p className="text-xs leading-relaxed text-pg-muted">
                  Download PulseGrid&apos;s ready-to-import SP Metadata XML from{' '}
                  <code className="text-cyan-300">GET /api/auth/saml/:providerId/metadata.xml</code>,
                  point your IdP Assertion Consumer Service (ACS) to{' '}
                  <code className="text-cyan-300">POST /api/auth/saml/:providerId/acs</code>, and
                  configure IdP group-to-role mappings (e.g., <code className="text-emerald-300">sre-admins → admin</code>).
                </p>
              </div>
              <div className="rounded-lg border border-pg-border bg-pg-bg p-4 space-y-1.5">
                <h4 className="font-mono text-xs font-semibold text-amber-400">
                  4. Custom RBAC &amp; Scoped pgk_ API Keys
                </h4>
                <p className="text-xs leading-relaxed text-pg-muted">
                  Ships with 5 built-in roles (<code className="text-pg-text">owner</code>,{' '}
                  <code className="text-pg-text">admin</code>, <code className="text-pg-text">sre</code>,{' '}
                  <code className="text-pg-text">developer</code>,{' '}
                  <code className="text-pg-text">viewer</code>) plus custom fine-grained permission
                  roles. Issue prefixed <code className="text-cyan-300">pgk_...</code> API keys with
                  explicit scopes and optional expiration for CI/CD, OTLP ingest, and MCP automation.
                </p>
              </div>
            </div>

            <CodeBlock
              title="Production Authentication Enforcement &amp; Scoped API Key Usage"
              language="bash"
              code={`# Enforce authentication on all API & console routes in production
export PULSEGRID_AUTH_REQUIRED=true
export PULSEGRID_SESSION_SECRET="$(openssl rand -hex 32)"
export PULSEGRID_PUBLIC_URL="https://observe.example.com"

# Authenticate automated CI/CD or MCP calls with a scoped pgk_ API key
curl -s https://observe.example.com/api/overview \\
  -H "Authorization: Bearer pgk_live_your_scoped_key_here" | jq .

# Download SAML 2.0 Service Provider Metadata XML for Okta / Azure AD / Keycloak
curl -s https://observe.example.com/api/auth/saml/okta-prod/metadata.xml`}
            />

            <CodeBlock
              title="Example SAML 2.0 Provider Payload with Group-to-Role Mapping"
              language="json"
              code={`{
  "name": "Okta Production SAML",
  "type": "saml2",
  "enabled": true,
  "entityId": "https://observe.example.com/api/auth/saml/okta-prod/metadata.xml",
  "ssoUrl": "https://your-org.okta.com/app/pulsegrid/sso/saml",
  "acsUrl": "https://observe.example.com/api/auth/saml/okta-prod/acs",
  "defaultRole": "viewer",
  "groupAttribute": "groups",
  "groupRoleMapping": {
    "platform-owners": "owner",
    "sre-oncall": "sre",
    "app-developers": "developer"
  }
}`}
            />
          </div>
        ),
      },
    ],
    []
  );

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.keywords.some((k) => k.includes(q))
    );
  }, [query, sections]);

  return (
    <div className="min-h-screen bg-pg-bg text-zinc-100">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-pg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            <Link to="/" className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                <Activity className="h-4 w-4" />
              </div>
              <span className="text-sm font-bold text-white">PulseGrid</span>
            </Link>
            <span className="text-zinc-600">/</span>
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
              <span>Enterprise Documentation</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeToggle compact />
            <Link
              to="/console/mcp"
              className="hidden rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-white/25 hover:text-white sm:inline-flex"
            >
              MCP Studio
            </Link>
            <Link
              to="/console"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <span>Launch Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 py-8 sm:px-6 lg:grid-cols-12">
        {/* Sticky Left TOC Sidebar */}
        <aside className="lg:col-span-3">
          <div className="sticky top-20 space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter ${sections.length} doc sections...`}
                className="w-full rounded-lg border border-white/10 bg-pg-surface py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/50"
              />
            </div>

            <nav className="space-y-1 rounded-xl border border-white/[0.08] bg-pg-surface p-2">
              <div className="px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Table of Contents ({filteredSections.length}/{sections.length})
              </div>
              {filteredSections.map((sec) => {
                const Icon = sec.icon;
                const isActive = activeId === sec.id;
                return (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    onClick={() => setActiveId(sec.id)}
                    className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition ${
                      isActive
                        ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/25'
                        : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate font-medium">
                      {sec.number}. {sec.title}
                    </span>
                  </a>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main Content */}
        <main className="space-y-10 lg:col-span-9">
          <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-6">
            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              PulseGrid Documentation &amp; Integration Reference
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              Complete production deployment blueprints, OpenTelemetry collector configurations,
              multi-window SLO definitions, and AI SRE MCP server setup.
            </p>
          </div>

          {filteredSections.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-12 text-center text-sm text-zinc-400">
              No documentation sections match <span className="font-mono text-white">"{query}"</span>.
            </div>
          ) : (
            filteredSections.map((sec) => {
              const Icon = sec.icon;
              return (
                <section
                  key={sec.id}
                  id={sec.id}
                  className="scroll-mt-20 rounded-xl border border-white/[0.08] bg-pg-surface p-6"
                >
                  <div className="mb-4 flex items-start gap-3 border-b border-white/[0.07] pb-4">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                        Section {sec.number}
                      </div>
                      <h2 className="text-xl font-bold text-white">{sec.title}</h2>
                      <p className="mt-1 text-xs text-zinc-400">{sec.summary}</p>
                    </div>
                  </div>
                  {sec.content}
                </section>
              );
            })
          )}
        </main>
      </div>
    </div>
  );
};
