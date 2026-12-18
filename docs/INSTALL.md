# Installing PulseGrid

Full interactive documentation (with distro tabs, copyable snippets, and search) is served directly by your PulseGrid instance at **`/docs`**.

---

## 1. Install the PulseGrid Server

### Docker Compose (recommended on any Linux host)

Requires Docker Engine 24+ with the Compose v2 plugin (`docker compose`), 2 vCPU, 4 GB RAM, and ports `80`/`443` free.

```bash
git clone https://github.com/HimanshuSaini70/pulsegrid.git
cd pulsegrid

# Public server with a DNS A record pointing at it (automatic Let's Encrypt HTTPS):
./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com

# Or local/lab install (self-signed HTTPS on https://localhost):
./deploy/on-prem/setup-onprem.sh
```

Distro-specific Docker & firewall guides live in the web docs:
- `/docs/ubuntu` · `/docs/debian` · `/docs/rhel` · `/docs/fedora` · `/docs/amazon-linux` · `/docs/suse` · `/docs/arch` · `/docs/alpine`
- `/docs/docker-compose` · `/docs/on-prem-https`

### Kubernetes (Helm)

```bash
git clone https://github.com/HimanshuSaini70/pulsegrid.git
cd pulsegrid

# Choose the values file for your cluster (kind, gke, eks, aks):
helm upgrade --install pulsegrid ./infra/helm/pulsegrid \
  -n pulsegrid-system --create-namespace \
  -f infra/helm/pulsegrid/values-gke.yaml \
  --set clusterName=my-cluster
```

See `/docs/kubernetes` and `/docs/kubernetes-agent` for Ingress, secrets, and multi-cluster spoke mode.

---

## 2. Send Data from a Linux Server (1-Command Agent)

Installs the upstream OpenTelemetry Collector Contrib (`otelcol-contrib`) for host metrics, syslog, and local OTLP forwarding:

```bash
curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \
  | sudo bash -s -- \
      --endpoint https://<your-pulsegrid-host> \
      [--api-key pgk_xxx] \
      [--service-name my-host]
```

Uninstall cleanly:

```bash
curl -fsSL https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh \
  | sudo bash -s -- --uninstall
```

More data sources: `/docs/linux-agent` · `/docs/kubernetes-agent` · `/docs/docker` · `/docs/postgresql` · `/docs/redis`

---

## 3. Instrument Your Application (OTLP/HTTP)

PulseGrid receives OpenTelemetry traces, metrics, and logs over HTTP (`/v1/traces`, `/v1/metrics`, `/v1/logs` — protobuf, JSON, and gzip). Point any official OpenTelemetry SDK at your PulseGrid origin:

```bash
export OTEL_SERVICE_NAME=my-service
export OTEL_EXPORTER_OTLP_ENDPOINT=https://<your-pulsegrid-host>
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Optional when PULSEGRID_INGEST_AUTH=true:
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20pgk_your_api_key"
```

Dedicated language guides in `/docs`:
- **Node.js / TypeScript**: `/docs/nodejs`
- **Python**: `/docs/python`
- **Java**: `/docs/java`
- **Go**: `/docs/go`
- **.NET**: `/docs/dotnet`
- **Ruby**: `/docs/ruby`
- **PHP**: `/docs/php`
- **Rust**: `/docs/rust`

---

## 4. Operations, AI & Reference

- **Use PulseGrid**: `/docs/dashboards` · `/docs/alerts-notifications` · `/docs/slos` · `/docs/uptime` · `/docs/investigate-spikes` · `/docs/ai-copilot` · `/docs/mcp`
- **Administration**: `/docs/users-roles` · `/docs/sso` · `/docs/api-keys` · `/docs/configuration` · `/docs/backup-upgrade`
- **Reference**: `/docs/ports-endpoints` · `/docs/troubleshooting` · `/docs/faq`
