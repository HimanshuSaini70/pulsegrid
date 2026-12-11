# Hosting PulseGrid: Custom Subdomain MVP & Scalable Multi-Tenant SaaS

This guide covers two production hosting paths for PulseGrid:

- **Option A — 10-Minute Custom Subdomain MVP Demo:** Single-VM deployment with automatic Let's Encrypt HTTPS, SSE-safe reverse proxy (Caddy v2), all 7 prebuilt dashboards, and seeded demo telemetry on a ~$12/mo VM (or Oracle Cloud Always Free ARM).
- **Option B — High-Availability Multi-Tenant SaaS (EKS / GKE / AKS):** Horizontally autoscaled Kubernetes deployment using the official PulseGrid Helm chart (`values-saas.yaml`), cert-manager TLS, HPA + PDB + KEDA, PostgreSQL 16 (RLS), and ClickHouse S3 tiering.

---

## Option A: Fastest 10-Minute Custom Subdomain MVP Demo

Ideal for live customer demos, team pilots, or launching a hosted MVP under your own subdomain (`demo.yourdomain.com`).

### Prerequisites

1. **A Linux VM** (2 vCPU / 4 GB RAM recommended; ~$12/mo on Hetzner Cloud, DigitalOcean Droplet, AWS Lightsail, or Oracle Cloud Always Free ARM) with Docker Engine and the Docker Compose v2 plugin installed.
2. **Firewall rules:** Open inbound TCP `80` (ACME HTTP-01 challenge) and TCP/UDP `443` (HTTPS & HTTP/3).
3. **DNS `A` Record:** Point your subdomain to your VM's public IPv4 address:

| Type | Name / Host | Value | TTL |
| --- | --- | --- | --- |
| `A` | `demo.yourdomain.com` | `<YOUR_VM_PUBLIC_IP>` | `300` (or Auto) |

### Step 1: Clone the Repository

```bash
git clone https://github.com/HimanshuSaini70/pulsegrid.git
cd pulsegrid
```

### Step 2: Bootstrap with One Command

Run [`deploy/on-prem/setup-onprem.sh`](../deploy/on-prem/setup-onprem.sh) to auto-generate a cryptographically strong `PULSEGRID_JWT_SECRET` and Owner password, write `deploy/on-prem/.env.onprem` with `chmod 600`, validate the Compose stack, and launch Caddy + Control Plane + MCP Server:

```bash
./deploy/on-prem/setup-onprem.sh \
  --domain demo.yourdomain.com \
  --mode saas \
  --demo true
```

To preview the generated configuration and validate Docker Compose without starting containers, add `--dry-run`:

```bash
./deploy/on-prem/setup-onprem.sh \
  --domain demo.yourdomain.com \
  --mode saas \
  --demo true \
  --dry-run
```

### Step 3: Verify HTTPS, Dashboards & Login

Within ~30 seconds of DNS propagation, Caddy automatically provisions a Let's Encrypt TLS certificate and routes traffic with SSE buffering disabled (`flush_interval -1`):

- **Console & API:** `https://demo.yourdomain.com`
- **AI-Agent MCP Endpoint (Streamable HTTP + SSE):** `https://demo.yourdomain.com/mcp`
- **Owner Login:** `admin@pulsegrid.io` with the password printed by `setup-onprem.sh` (or passed via `--admin-password`).
- **Prebuilt Dashboards:** All 7 built-in dashboards (Service Overview RED, Kubernetes Cluster, Kubernetes Workloads, Host Overview, Logs & Errors, Uptime & SLOs, Active Alerts) are immediately populated when `--demo true` is enabled.

### Optional Add-On Profiles

Add persistent telemetry storage (`ClickHouse`, `Prometheus`, `Loki`, `Tempo`) or an embedded local LLM (`Ollama`):

```bash
./deploy/on-prem/setup-onprem.sh \
  --domain demo.yourdomain.com \
  --mode saas \
  --demo true \
  --profile storage \
  --profile local-ai
```

---

## Option B: Highly Scalable Multi-Tenant SaaS on EKS / GKE / AKS

For production SaaS workloads requiring zero-downtime upgrades, automatic horizontal scaling, and multi-tenant data isolation, deploy PulseGrid on Kubernetes with [`infra/helm/pulsegrid/values-saas.yaml`](../infra/helm/pulsegrid/values-saas.yaml).

### Architecture Highlights

- **Stateless Control Plane & MCP Replicas:** `controlPlane.persistence.enabled: false` enables safe multi-replica rolling updates behind NGINX Ingress.
- **Unified SSE-Safe Ingress (`templates/ingress.yaml`):** Routes `/mcp` to `pulsegrid-mcp-server:4102` and `/` to `pulsegrid-control-plane:4101` with `proxy-buffering: "off"` and `3600s` read/send timeouts for live SSE streams (`/api/stream`, pod logs, `/api/ai/chat`).
- **Automatic TLS via cert-manager:** Integrates with a `letsencrypt-prod` `ClusterIssuer`.
- **High Availability (`templates/hpa.yaml` & `templates/pdb.yaml`):** `autoscaling/v2` HPA scales both Control Plane and MCP Server between `2` and `10` replicas on CPU (70%) and Memory (80%), protected by a `policy/v1` `PodDisruptionBudget` (`minAvailable: 1`).

### Step 1: Install Prerequisites (NGINX Ingress + cert-manager)

```bash
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm repo add jetstack https://charts.jetstack.io
helm repo update

helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx \
  -n ingress-nginx --create-namespace

helm upgrade --install cert-manager jetstack/cert-manager \
  -n cert-manager --create-namespace \
  --set crds.enabled=true
```

Apply a `letsencrypt-prod` `ClusterIssuer` for automated ACME certificates.

### Step 2: Provision Production Secrets

Never commit secrets to Git or pass them in plain values files. Create a Kubernetes Secret (or sync via External Secrets Operator / AWS Secrets Manager / GCP Secret Manager / Azure Key Vault):

```bash
kubectl create namespace pulsegrid-saas

kubectl -n pulsegrid-saas create secret generic pulsegrid-saas-secrets \
  --from-literal=PULSEGRID_JWT_SECRET="$(openssl rand -hex 32)" \
  --from-literal=DATABASE_URL="postgresql://pulsegrid:<STRONG_PASS>@<RDS_OR_CLOUD_SQL_HOST>:5432/pulsegrid?sslmode=require" \
  --from-literal=CLICKHOUSE_URL="https://<CLICKHOUSE_HOST>:8443"
```

### Step 3: Deploy with `values-saas.yaml`

```bash
helm upgrade --install pulsegrid ./infra/helm/pulsegrid \
  -n pulsegrid-saas \
  -f infra/helm/pulsegrid/values-saas.yaml \
  --set publicUrl=https://app.yourdomain.com \
  --set ingress.hosts[0].host=app.yourdomain.com \
  --set ingress.tls[0].hosts[0]=app.yourdomain.com \
  --set notifications.existingSecret=pulsegrid-saas-secrets
```

### Step 4: Scaling Data & Ingestion Tiers

1. **PostgreSQL 16 with Row-Level Security (RLS):**
   - Store tenant organizations, RBAC roles, SSO providers, alert rules, SLO definitions, and audit logs in managed PostgreSQL 16 (RDS / Cloud SQL / Azure Flexible Server) with `org_id` RLS policies enforcing strict tenant isolation at the database layer.
2. **ClickHouse with S3 / GCS / Blob Tiering:**
   - Offload high-cardinality traces, structured logs, and time-series metrics to ClickHouse configured with hot NVMe disks (7–14 days) and automatic TTL cold tiering to S3 / GCS / Azure Blob Storage for cost-effective 90–365 day retention.
3. **KEDA Event-Driven Autoscaling (Optional):**
   - Supplement the built-in CPU/Memory HPA with [KEDA](https://keda.sh/) `ScaledObject`s driven by Prometheus OTLP ingestion rate (`otelcol_receiver_accepted_spans`) or Kafka/Redpanda ingestion queue lag to absorb sudden tenant traffic spikes without over-provisioning.
