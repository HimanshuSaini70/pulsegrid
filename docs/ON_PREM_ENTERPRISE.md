# Enterprise On-Premise & Air-Gapped Deployment Guide

PulseGrid supports 100% self-contained, air-gapped, and private-VPC deployments with zero outbound internet dependencies, enterprise SAML 2.0 / OIDC SSO, and an offline local Ollama AI SRE Copilot.

---

## 1. Deployment Options

### Option A: Single-Host / Private VPC via Docker Compose

Best for air-gapped Linux VMs, bare-metal servers, or isolated VPC enclaves.

```bash
# Bootstrap with persistent local storage (ClickHouse + Prometheus + Loki + Tempo)
# and 100% offline local Ollama AI Copilot:
./deploy/on-prem/setup-onprem.sh \
  --domain pulsegrid.internal.corp \
  --mode on-prem \
  --profile storage \
  --profile local-ai
```

What this configures:
- **Caddy v2** reverse proxy (`deploy/on-prem/Caddyfile`) with SSE-safe streaming (`flush_interval -1`) for `/mcp*`, `/api/stream`, pod logs, and `/api/ai/chat`.
- **PulseGrid Control Plane** with `PULSEGRID_DEPLOYMENT_MODE=on-prem`, `PULSEGRID_AUTH_REQUIRED=true`, and persistent volume `pulsegrid_data:/data`.
- **PulseGrid MCP Server** on the internal `pulsegrid_onprem` bridge network.
- **0600 Secrets File:** `deploy/on-prem/.env.onprem` created with `umask 077` and `chmod 600`.

> **Internal Corporate TLS:** In air-gapped networks without public Let's Encrypt access, mount your internal enterprise CA certificate and key into Caddy or terminate TLS at your corporate load balancer / F5 / Envoy front proxy.

---

### Option B: Enterprise Kubernetes via Helm (`values-onprem.yaml`)

Best for OpenShift, Rancher, EKS/GKE/AKS private clusters, or bare-metal Kubernetes.

```bash
helm upgrade --install pulsegrid ./infra/helm/pulsegrid \
  -n pulsegrid-onprem --create-namespace \
  -f infra/helm/pulsegrid/values-onprem.yaml \
  --set publicUrl=https://pulsegrid.internal.corp \
  --set ingress.hosts[0].host=pulsegrid.internal.corp \
  --set ingress.tls[0].hosts[0]=pulsegrid.internal.corp
```

`values-onprem.yaml` pre-configures:
- `deploymentMode: "on-prem"` and `PULSEGRID_AUTH_REQUIRED: "true"`
- Unified Ingress (`templates/ingress.yaml`) routing `/mcp` -> `mcp-server:4102` and `/` -> `control-plane:4101`
- PersistentVolumeClaim (`20Gi`) for Control Plane state
- Offline Ollama AI SRE Copilot in **Plan** mode (`ai.mode: "plan"`, `ai.allowWrite: false`), requiring human approval before any state mutation

---

## 2. Air-Gapped Private Container Registry Mirroring

Mirror the required container images from an internet-connected jump host into your internal registry (Harbor, JFrog Artifactory, AWS ECR Private, Azure ACR, or Nexus):

```bash
export INTERNAL_REGISTRY="registry.internal.corp/pulsegrid"

# Core images
for img in \
  "ghcr.io/himanshusaini70/pulsegrid-control-plane:1.0.0" \
  "ghcr.io/himanshusaini70/pulsegrid-mcp-server:1.0.0" \
  "otel/opentelemetry-collector-contrib:0.114.0" \
  "ollama/ollama:latest"; do
  name="$(basename "${img}")"
  docker pull "${img}"
  docker tag "${img}" "${INTERNAL_REGISTRY}/${name}"
  docker push "${INTERNAL_REGISTRY}/${name}"
done
```

### Using Mirrored Images in Docker Compose

Update `deploy/on-prem/.env.onprem`:

```dotenv
PULSEGRID_IMAGE_REGISTRY=registry.internal.corp/pulsegrid
PULSEGRID_IMAGE_TAG=1.0.0
```

### Using Mirrored Images in Helm

1. Create a pull secret:
   ```bash
   kubectl -n pulsegrid-onprem create secret docker-registry private-registry-creds \
     --docker-server=registry.internal.corp \
     --docker-username=<ROBOT_USER> \
     --docker-password=<ROBOT_TOKEN>
   ```
2. Override image repositories via Helm:
   ```bash
   helm upgrade --install pulsegrid ./infra/helm/pulsegrid \
     -n pulsegrid-onprem \
     -f infra/helm/pulsegrid/values-onprem.yaml \
     --set imagePullSecrets[0].name=private-registry-creds \
     --set controlPlane.image.repository=registry.internal.corp/pulsegrid/pulsegrid-control-plane \
     --set mcpServer.image.repository=registry.internal.corp/pulsegrid/pulsegrid-mcp-server \
     --set otelCollector.image.repository=registry.internal.corp/pulsegrid/opentelemetry-collector-contrib
   ```

---

## 3. Enterprise SSO: SAML 2.0 (Okta / Entra ID / Keycloak) & OIDC

PulseGrid includes a built-in **SAML 2.0 Service Provider** (with XXE defense, deflated `AuthnRequest`, ACS callback verification, and group-to-role JIT provisioning) as well as **OAuth 2.0 / OIDC (Authorization Code + PKCE S256)**.

### Configuring SAML 2.0 via SP Metadata XML

1. Sign in as the bootstrap **Owner** (`admin@pulsegrid.io`) and open **Settings → Users & SSO (`/console/users`)**.
2. Click **Add Identity Provider → SAML 2.0** and copy the live **SP Metadata XML URL**:
   ```
   https://pulsegrid.internal.corp/api/auth/saml/<provider-id>/metadata.xml
   ```
3. Import the SP Metadata XML into your Identity Provider:
   - **Okta:** *Applications → Create App Integration → SAML 2.0* → set Single sign-on URL (ACS) and Audience URI (Entity ID) from the PulseGrid metadata XML; map `groups` attribute.
   - **Microsoft Entra ID (Azure AD):** *Enterprise Applications → New Application → Non-gallery → Single sign-on (SAML)* → **Upload metadata file** using the downloaded XML.
   - **Keycloak:** *Clients → Import client* using the PulseGrid SP Metadata XML.
4. Paste your IdP's **SSO Target URL**, **Entity ID**, and **X.509 Signing Certificate** into PulseGrid, configure **Group → Role mappings** (`sre-team` → `sre`, `platform-admins` → `admin`), and optionally enable **Enforce SSO** to disable password login for non-owner accounts.

### OAuth 2.0 / OIDC Environment Secret Management

Store client secrets and `PULSEGRID_JWT_SECRET` in Kubernetes Secrets (referenced via `notifications.existingSecret` or External Secrets Operator) or `deploy/on-prem/.env.onprem` (`chmod 600`). Never hardcode secrets in Helm `values*.yaml`.

---

## 4. 100% Offline Local Ollama AI SRE Copilot

PulseGrid's AI SRE Copilot works completely offline using **Ollama** — zero telemetry, logs, or prompts ever leave your private network.

### Pre-Loading Model Weights for Air-Gapped Networks

1. Pull the default quantized model (`qwen3:4b-instruct-2507-q4_K_M`) on an internet-connected staging machine running Ollama:
   ```bash
   ollama pull qwen3:4b-instruct-2507-q4_K_M
   ```
2. Archive and transfer `/usr/share/ollama/.ollama/models` (or the `ollama_data` Docker volume) to the air-gapped host and mount it into the `ollama` container at `/root/.ollama`.
3. Verify the model is loaded inside the container:
   ```bash
   docker exec pulsegrid-ollama ollama list
   ```
4. Confirm PulseGrid AI mode is set to `plan` (human-in-the-loop approval cards) or `readonly` for strict compliance environments. Every AI tool execution is recorded in the persistent `0600` **AI Action Audit Log** (`/api/ai/actions`).

---

## 5. Enterprise Security Checklist

- [ ] `PULSEGRID_AUTH_REQUIRED=true` enabled and bootstrap Owner password rotated immediately after first login.
- [ ] `PULSEGRID_JWT_SECRET` generated with >= 256 bits of entropy (`openssl rand -hex 32`) and stored in `chmod 600` env file or external secrets manager.
- [ ] Kubernetes containers run with `runAsNonRoot: true`, `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, and `capabilities.drop: ["ALL"]` (enabled by default in the Helm chart).
- [ ] Read-only Kubernetes `ClusterRole` verified (`get`, `list`, `watch` only — zero cluster write permissions).
- [ ] SAML 2.0 / OIDC SSO enforced with least-privilege Custom RBAC roles and Security Audit Log monitoring.
