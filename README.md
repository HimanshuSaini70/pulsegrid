# PulseGrid

[![CI](https://github.com/HimanshuSaini70/pulsegrid/actions/workflows/ci.yml/badge.svg)](https://github.com/HimanshuSaini70/pulsegrid/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

**PulseGrid** is an open-source, modular enterprise observability, SRE, uptime, alerting, and AI-agent MCP platform. It unifies OpenTelemetry ingestion, host and container telemetry, distributed tracing, structured log exploration, multi-window SLO burn-rate alerting, synthetic uptime probing, and an AI-native Model Context Protocol (MCP) server into a single plug-and-play stack.

---

## Architecture

```
                         ┌──────────────────────────────────────────┐
                         │       Applications / Hosts / K8s         │
                         │   OTLP gRPC (:4317) / OTLP HTTP (:4318)  │
                         └────────────────────┬─────────────────────┘
                                              │
                                              ▼
                       ┌──────────────────────────────────────────────┐
                       │      OpenTelemetry Collector Contrib         │
                       │  (Core Always-On: hostmetrics + OTLP router) │
                       └──┬──────────┬─────────────┬──────────────┬───┘
                          │          │             │              │
         ┌────────────────▼──┐  ┌────▼─────┐  ┌────▼─────┐  ┌─────▼──────────┐
         │ PulseGrid Backend │  │Prometheus│  │  Tempo   │  │      Loki      │
         │   (:4101 /v1/*)   │  │  (:9090) │  │ (:3200)  │  │    (:3100)     │
         └────────┬──────────┘  └────┬─────┘  └────┬─────┘  └─────┬──────────┘
                  │                  │             │              │
        ┌─────────┴─────────┐        └──────┬──────┴──────────────┘
        │                   │               ▼
        ▼                   ▼        ┌──────────────┐
┌───────────────┐   ┌──────────────┐ │   Grafana    │
│ PulseGrid Web │   │  MCP Server  │ │   (:3005)    │
│   UI (:4100)  │   │   (:4102)    │ └──────────────┘
└───────────────┘   └──────┬───────┘
                           │
                           ▼
             AI Agents (Antigravity, Claude, Cursor)
```

### Core Services & Ports

| Component | Default Port | Description |
| --- | --- | --- |
| **PulseGrid Web UI** | `4100` | React control plane, topology map, trace waterfall, logs, SLOs, and MCP studio |
| **PulseGrid Backend API** | `4101` | Control plane API, OTLP HTTP receiver (`/v1/*`), alert webhook receiver, and host collector |
| **PulseGrid MCP Server** | `4102` | Streamable HTTP (`/mcp`) & stdio MCP server for AI-assisted incident triage and RCA |
| **OTel Collector** | `4317` / `4318` | OpenTelemetry Collector Contrib (gRPC / HTTP) + internal metrics (`8888`, `8889`) |
| **Prometheus** | `9090` | Time-series metrics, RED/USE recording rules, and multi-window SLO burn-rate rules |
| **Node Exporter / cAdvisor** | `9100` / `8088` | Linux host & Docker container resource metrics |
| **Loki / Promtail** | `3100` | Log aggregation and host log tailing |
| **Tempo** | `3200` | Distributed trace storage with span metrics & service graphs |
| **Blackbox Exporter** | `9115` | Synthetic HTTP/HTTPS/TCP/ICMP endpoint probing |
| **Alertmanager** | `9093` | Alert routing and webhook delivery to PulseGrid (`/api/alerts/webhook`) |
| **Grafana** | `3005` | Pre-provisioned dashboards (`admin` / `pulsegrid`) with TraceQL and trace-to-log linking |
| **ClickHouse** | `8123` / `9000` | Optional high-cardinality columnar telemetry store |
| **Redis + Redis Exporter** | `6379` / `9121` | Optional Redis cache and exporter metrics |

---

## Quickstart

### 1. Local Development Mode

Requires **Node.js >= 20**. Install dependencies and start the backend (`4101`), MCP server (`4102`), and web UI (`4100`):

```bash
npm install
npm run dev
```

Open the PulseGrid Web UI at **http://localhost:4100**.

### 2. Production Build & Start

```bash
npm run build
npm run start
```

---

## Toggleable Docker Compose Infrastructure

PulseGrid uses **Docker Compose Profiles** in [`infra/docker-compose.yml`](infra/docker-compose.yml) so every observability module can be turned on or off independently. The core `otel-collector` service is always enabled.

| Profile | Services Included | Purpose |
| --- | --- | --- |
| *(core)* | `otel-collector` | Always-on OTLP gRPC/HTTP router & hostmetrics collector |
| `metrics` | `prometheus`, `node-exporter`, `cadvisor` | Metrics storage, RED/USE & SLO rules, host & container metrics |
| `logs` | `loki`, `promtail` | Log aggregation and `/var/log` collection |
| `tracing` | `tempo` | Distributed trace backend & service-graph metrics generator |
| `uptime` | `blackbox-exporter` | HTTP/TCP/ICMP synthetic probes |
| `alerts` | `alertmanager` | Alert routing to PulseGrid webhook |
| `grafana` | `grafana` | Pre-provisioned USE, APM RED, and SRE SLO Burn Rate dashboards |
| `clickhouse` | `clickhouse` | Columnar telemetry store |
| `redis` | `redis`, `redis-exporter` | Redis monitoring stack |

Start specific profiles directly:

```bash
docker compose -f infra/docker-compose.yml \
  --profile metrics \
  --profile logs \
  --profile tracing \
  --profile uptime \
  --profile alerts \
  up -d
```

Or generate the exact command for your currently enabled modules via the CLI:

```bash
$(node cli/pulsegrid.mjs compose-cmd)
```

### Pre-Provisioned Grafana Dashboards

When running with `--profile grafana`, access Grafana at **http://localhost:3005** (`admin` / `pulsegrid`):

- **PulseGrid — Infrastructure (USE Method)** (`infra/grafana/provisioning/dashboards/infrastructure-use.json`)
- **PulseGrid — APM (RED & Traces)** (`infra/grafana/provisioning/dashboards/apm-red-traces.json`)
- **PulseGrid — SRE & SLO Burn Rate** (`infra/grafana/provisioning/dashboards/sre-slo-burnrate.json`)

---

## Kubernetes Deployment (Helm)

Deploy PulseGrid to Kubernetes using the Helm chart in [`infra/helm/pulsegrid/`](infra/helm/pulsegrid/Chart.yaml):

```bash
helm upgrade --install pulsegrid ./infra/helm/pulsegrid \
  --namespace pulsegrid \
  --create-namespace \
  --set modules.metrics=true \
  --set modules.logs=true \
  --set modules.tracing=true \
  --set modules.slo=true \
  --set modules.mcp=true \
  --set modules.grafana=true
```

All module and integration flags are configurable in [`infra/helm/pulsegrid/values.yaml`](infra/helm/pulsegrid/values.yaml).

### Kubernetes: Any Cluster (kind, GKE, EKS, AKS)

PulseGrid deploys cleanly onto any Kubernetes distribution—local **kind** or managed **GKE**, **EKS**, and **AKS**—with an in-cluster **Control Plane** (`:4101`, serving both Web UI and API/OTLP HTTP + Kubernetes API collector), **MCP Server** (`:4102`), and **OTel Collector DaemonSet** (node hostmetrics, `kubeletstats`, `k8sattributes`, and container logs from `/var/log/pods`).

```
App Pods (:4318 HTTP / :4317 gRPC)
   │
   ▼
OTel Collector DaemonSet (pulsegrid-otel-collector)
   ├──► In-Cluster Control Plane (:4101 /v1/*) ──► Web UI + API + K8s Collector
   └──► Optional Upstream Gateway (otelCollector.gateway.endpoint)
```

#### Read-Only RBAC

The Helm chart provisions dedicated `ServiceAccount`s (`pulsegrid-control-plane` and `pulsegrid-otel-collector`) bound to a single **read-only `ClusterRole`** granting only `get`, `list`, and `watch` on `pods`, `nodes`, `nodes/proxy`, `nodes/stats`, `namespaces`, `services`, `events`, `deployments`, `replicasets`, `statefulsets`, `daemonsets`, and `jobs`.

#### One-Line Helm Install per Provider

```bash
# 1. kind (NodePort 30410/30412 + host gateway dual-export + pulsegrid-system logs)
helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-kind.yaml

# 2. Google Kubernetes Engine (GKE — standard-rwo PVC + gcp detector)
helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-gke.yaml --set clusterName=<your-gke-cluster>

# 3. Amazon EKS (gp3 PVC + eks/ec2 detectors)
helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-eks.yaml --set clusterName=<your-eks-cluster>

# 4. Azure AKS (managed-csi PVC + aks/azure detectors)
helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace -f infra/helm/pulsegrid/values-aks.yaml --set clusterName=<your-aks-cluster>
```

#### Accessing the Console & Ingress

- **Port-forward (works on all clusters):**
  ```bash
  kubectl -n pulsegrid-system port-forward svc/pulsegrid-control-plane 4101:4101
  # Open http://localhost:4101
  ```
- **kind NodePort:** Access Control Plane on node port `30410` and MCP Server on `30412`.
- **Cloud Ingress:** Enable `controlPlane.ingress` in `values-gke.yaml` (`gce`), `values-eks.yaml` (`alb`), or `values-aks.yaml` (`webapprouting.kubernetes.azure.com`).

#### Multi-Cluster Agent Mode

To stream telemetry from spoke clusters into a central PulseGrid Control Plane without deploying duplicate UIs/storage:

```bash
helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace \
  --set clusterName=spoke-eu-west-1 \
  --set controlPlane.enabled=false \
  --set mcpServer.enabled=false \
  --set otelCollector.gateway.endpoint=<central-otel-gateway>:4317
```

#### Instrumenting Application Pods

Point Kubernetes workloads to the in-cluster collector service:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://pulsegrid-otel-collector.pulsegrid-system.svc.cluster.local:4318
OTEL_SERVICE_NAME=<service>
```

See [`examples/shoplite`](examples/shoplite) for a complete Kubernetes / kind demo workload pre-configured with these environment variables.

> **GHCR Image Visibility:** Default images pull from `ghcr.io/himanshusaini70/pulsegrid-control-plane:latest` and `ghcr.io/himanshusaini70/pulsegrid-mcp-server:latest`. Ensure the GHCR packages are set to **Public** (or pass `--set imagePullSecrets[0].name=<secret>` if using private packages).

---

## Universal Agent Installer

Use [`infra/scripts/install-agent.sh`](infra/scripts/install-agent.sh) to bootstrap or preview collector/stack configurations for VMs, Docker, Kubernetes, Redis, or PostgreSQL:

```bash
# Preview VM OTel Collector agent config without executing
./infra/scripts/install-agent.sh --target vm --endpoint http://localhost:4101 --modules metrics,logs,tracing --dry-run

# Launch Docker Compose stack with selected modules
./infra/scripts/install-agent.sh --target docker --modules metrics,logs,tracing,uptime,alerts,grafana

# Deploy to Kubernetes via Helm
./infra/scripts/install-agent.sh --target k8s --modules metrics,logs,tracing,slo,mcp
```

---

## PulseGrid CLI (`cli/pulsegrid.mjs`)

The CLI works seamlessly both **online** (talking to the PulseGrid Backend API at `PULSEGRID_API_URL`, default `http://localhost:4101`) and **offline** (reading/updating `data/config.json`).

```bash
# Show status, active modules, backend reachability, and compose command
node cli/pulsegrid.mjs status

# List all 10 modules with [ON]/[OFF] state
node cli/pulsegrid.mjs list

# Enable or disable any module (metrics, logs, tracing, uptime, alerts, slo, mcp, ebpf, grafana, clickhouse)
node cli/pulsegrid.mjs enable grafana
node cli/pulsegrid.mjs disable clickhouse

# Print exact Docker Compose command for enabled modules
node cli/pulsegrid.mjs compose-cmd

# Print MCP client JSON configs (Antigravity, Claude Desktop, Cursor)
node cli/pulsegrid.mjs mcp-config

# Verify and summarize generated infrastructure configuration paths
node cli/pulsegrid.mjs generate-configs
```

You can also invoke it via `npm run cli -- <command>`.

---

## OTLP Ingestion (`:4101/v1/*` & Collector `:4317` / `:4318`)

PulseGrid accepts standard OpenTelemetry Protocol (OTLP) telemetry directly on the backend HTTP endpoints or via the OTel Collector:

- **Direct OTLP HTTP (Backend `:4101`)**:
  - `POST http://localhost:4101/v1/traces`
  - `POST http://localhost:4101/v1/metrics`
  - `POST http://localhost:4101/v1/logs`
- **Via OpenTelemetry Collector**:
  - `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317` (gRPC)
  - `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` (HTTP)

The OTel Collector fans out telemetry simultaneously to PulseGrid (`http://host.docker.internal:4101`), Prometheus (`:8889`), Tempo (`tempo:4317`), and Loki (`http://loki:3100/otlp`).

---

## Alerting & Multi-Channel Notifications

PulseGrid includes a stateful alerting engine and multi-provider notification dispatcher with zero external dependencies required:

- **Alert Rules & Hysteresis:** Create/edit custom rules with `pending -> firing -> acknowledged -> resolved` lifecycle, `forSec` fire delay and `resolveAfterSec` recovery hysteresis, live preview (`POST /api/alert-rules/preview`), incident timeline/notes/assignee, and MTTA/MTTR tracking (`GET /api/alerts/stats`).
- **Metric & Log-Based Conditions:** Monitor `errorRate`, `p95Ms`, `cpuPercent`, `memoryPercent`, `uptimeDown`, `burnRate`, `k8sPodCrashLoop`, `k8sNodeNotReady`, `logErrorCount`, `logPatternCount` (substring or regex), `rps`, and `k8sPodRestarts`.
- **9 Notification Providers:** Slack (Block Kit), Microsoft Teams (Adaptive Cards v1.4), Discord (Embeds), Google Chat (Cards v2), Telegram Bot API, PagerDuty Events API v2 (`trigger`/`acknowledge`/`resolve` with `dedup_key`), Opsgenie Alert API v2, Email SMTP (`nodemailer`), and HMAC-SHA256 signed Webhooks.
- **Routing, Silences & Delivery Reliability:** Match policies by severity/service/rule with configurable `notifyOn` events and `repeatIntervalMin` reminders; create time-bounded maintenance silences (`/api/silences`); benefit from retries with exponential backoff, per-channel rate limiting (20/min), secret masking, and `${env:VAR_NAME}` substitution.
- **Helm Secret Management:** Wire real webhook tokens securely without committing secrets using `notifications.existingSecret` or `notifications.secretEnv` plus `publicUrl` for alert deep-links.

## Structured Application & Container Logs

- **ShopLite Demo App Telemetry:** `shoplite-api` and `shoplite-orders` emit structured JSON stdout logs and OTLP logs (with automatic W3C `trace_id` / `span_id` correlation, access logs, business events, periodic DB/cache stats, and server-side stacktraces).
- **Synthetic Log Bursts:** Trigger realistic log bursts via the **ShopLite Traffic Lab** UI (`Generate log burst ×100 (mixed)`, `Error log burst ×50`), `POST /api/admin/generate-logs`, or `./examples/shoplite/traffic.sh --mode logs`.
- **Uninstrumented Container Logs:** The `otel-collector` Helm DaemonSet tails `/var/log/pods` via `filelog` (`containerLogs.includeNamespaces` + `containerLogs.excludePodGlobs` to avoid double-collecting OTLP-instrumented apps), bringing `shoplite-web` (nginx), `postgres`, `redis`, and control-plane pod logs directly into **Logs Explorer** with `CONTAINER` / `OTLP` source badges.

---

## AI-Agent MCP Integration

PulseGrid's MCP server (`packages/mcp-server`) exposes **22** observability, Kubernetes (`get_kubernetes_overview`), trace, log, SLO, alert, notification (`list_notification_channels`, `send_test_notification`, `create_silence`), and root-cause analysis (RCA) tools over both **Streamable HTTP** (`http://localhost:4102/mcp`) and **stdio**.

Run `node cli/pulsegrid.mjs mcp-config` to print ready-to-paste configurations for:

### Antigravity / Cursor (Streamable HTTP)

```json
{
  "mcpServers": {
    "pulsegrid": {
      "serverUrl": "http://localhost:4102/mcp"
    }
  }
}
```

### Claude Desktop (stdio)

```json
{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": ["/path/to/pulsegrid/packages/mcp-server/dist/index.js", "--stdio"],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}
```
