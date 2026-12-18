import React from 'react';
import { C, Callout, CodeTabs, DocCode, DocLink, DocTable, Ext, H2, H3, P, Strong, UL } from '../components';
import type { DocPageDef } from '../types';
import { CLONE_AND_SETUP, COMPOSE, REPO_GIT, VERIFY_COMMANDS } from './shared';

/* -------------------------------------------------------------------------- */
/* Docker Compose                                                              */
/* -------------------------------------------------------------------------- */

const DockerCompose: React.FC = () => (
  <>
    <P>
      The self-hosted stack lives in <C>deploy/on-prem/docker-compose.onprem.yml</C>. It works the same on every
      Linux distribution that runs Docker Engine 24+ with the Compose v2 plugin (<C>docker compose</C>, not the
      legacy <C>docker-compose</C> 1.x). If Docker is not installed yet, follow the guide for your distro first —
      for example <DocLink to="ubuntu">Ubuntu</DocLink> or <DocLink to="rhel">RHEL / Rocky / Alma</DocLink>.
    </P>

    <H2>What gets started</H2>
    <DocTable
      head={['Service', 'Image', 'Purpose']}
      rows={[
        [<C>caddy</C>, <C>caddy:2-alpine</C>, 'Reverse proxy on ports 80/443 with automatic HTTPS. Routes /mcp to the MCP server and everything else to the control plane.'],
        [<C>pulsegrid-control-plane</C>, <C>ghcr.io/himanshusaini70/pulsegrid-control-plane</C>, 'Web console, REST API, and OTLP/HTTP receiver on port 4101 (internal network only). Data persists in the pulsegrid_data volume.'],
        [<C>pulsegrid-mcp-server</C>, <C>ghcr.io/himanshusaini70/pulsegrid-mcp-server</C>, 'Model Context Protocol server on port 4102 (internal), exposed as /mcp through Caddy.'],
      ]}
    />
    <P>Two optional Compose profiles add more services:</P>
    <UL>
      <li>
        <C>storage</C> — ClickHouse, Prometheus, Loki, and Tempo for long-term storage.
      </li>
      <li>
        <C>local-ai</C> — an Ollama server so the AI assistant runs fully offline.
      </li>
    </UL>

    <H2>Option A: the setup script (recommended)</H2>
    <DocCode code={CLONE_AND_SETUP} />
    <P>Script options:</P>
    <DocTable
      head={['Flag', 'Default', 'Meaning']}
      rows={[
        [<C>--domain &lt;host&gt;</C>, <C>localhost</C>, 'Public hostname. Anything other than localhost/127.0.0.1 makes PULSEGRID_PUBLIC_URL https://<host> and Caddy requests a Let\u2019s Encrypt certificate.'],
        [<C>--admin-password &lt;pass&gt;</C>, 'random', 'Password for the bootstrap owner admin@pulsegrid.io.'],
        [<C>--mode &lt;on-prem|saas&gt;</C>, <C>on-prem</C>, 'saas disables the local AI default unless the local-ai profile is enabled.'],
        [<C>--demo &lt;true|false&gt;</C>, <C>false</C>, 'Seed demo telemetry and prebuilt dashboards.'],
        [<C>--profile &lt;name&gt;</C>, 'none', 'Enable storage or local-ai. Repeat the flag for both.'],
        [<C>--dry-run</C>, 'off', 'Write .env.onprem and validate the Compose file without starting containers.'],
      ]}
    />

    <H2>Option B: plain docker compose</H2>
    <P>Prefer to manage the environment file yourself? Copy the example and fill in the secrets:</P>
    <DocCode
      code={`
git clone ${REPO_GIT}
cd pulsegrid
cp deploy/on-prem/.env.onprem.example deploy/on-prem/.env.onprem
chmod 600 deploy/on-prem/.env.onprem

# Generate values for PULSEGRID_JWT_SECRET and PULSEGRID_ADMIN_PASSWORD
openssl rand -hex 32
openssl rand -hex 12

\${EDITOR:-nano} deploy/on-prem/.env.onprem
${COMPOSE} up -d`}
    />
    <P>The values you must change:</P>
    <DocTable
      head={['Variable', 'Set it to']}
      rows={[
        [<C>PULSEGRID_DOMAIN</C>, 'Your hostname, e.g. pulsegrid.example.com (or localhost).'],
        [<C>PULSEGRID_PUBLIC_URL</C>, 'The URL users type, e.g. https://pulsegrid.example.com. Used for SSO callbacks and links in notifications.'],
        [<C>PULSEGRID_JWT_SECRET</C>, 'A random 32-byte hex string. Changing it signs everyone out.'],
        [<C>PULSEGRID_ADMIN_PASSWORD</C>, 'Owner password, applied on first start only (when no users exist yet).'],
        [<C>PULSEGRID_AI_PROVIDER</C>, <>ollama (requires the local-ai profile), openai, or none. See <DocLink to="ai-copilot">AI copilot</DocLink>.</>],
      ]}
    />
    <P>
      The full list is on the <DocLink to="configuration">configuration</DocLink> page.
    </P>

    <H2>Optional profiles</H2>
    <CodeTabs
      tabs={[
        {
          label: 'Local AI (Ollama)',
          code: `
./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com --profile local-ai

# Download the default model once (about 2.5 GB)
docker exec pulsegrid-ollama ollama pull qwen3:4b-instruct-2507-q4_K_M`,
        },
        {
          label: 'Long-term storage',
          code: `
./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com --profile storage`,
        },
        {
          label: 'Both, with plain compose',
          code: `
${COMPOSE} --profile storage --profile local-ai up -d`,
        },
      ]}
    />
    <Callout tone="warning" title="Size the host for the profiles you enable">
      <p>
        The core stack is capped at roughly 2 CPU / 1.8 GB. The storage profile adds up to 5 CPU / 5 GB of limits and
        local-ai up to 4 CPU / 6 GB. For both profiles plan on 8 vCPU / 16 GB.
      </p>
    </Callout>

    <H2>Verify</H2>
    <DocCode code={VERIFY_COMMANDS} />
    <P>
      A healthy control plane answers with JSON containing <C>"status":"ok"</C>.
    </P>

    <H2>Day-two commands</H2>
    <DocCode
      code={`
${COMPOSE} logs -f pulsegrid-control-plane   # follow logs
${COMPOSE} restart pulsegrid-control-plane   # restart after editing .env.onprem
${COMPOSE} pull && ${COMPOSE} up -d          # upgrade to the latest images
${COMPOSE} down                              # stop, keep data`}
    />
    <P>
      Backups and upgrades are covered in <DocLink to="backup-upgrade">Backup &amp; upgrade</DocLink>.
    </P>

    <H2>If the images cannot be pulled</H2>
    <P>
      The Compose file pulls <C>ghcr.io/himanshusaini70/*:latest</C>. If your network blocks GHCR, or you want to run
      your own build, build the images from the repository root with the same tags and start again:
    </P>
    <DocCode
      code={`
docker build -f deploy/docker/control-plane.Dockerfile -t ghcr.io/himanshusaini70/pulsegrid-control-plane:latest .
docker build -f deploy/docker/mcp-server.Dockerfile    -t ghcr.io/himanshusaini70/pulsegrid-mcp-server:latest .
${COMPOSE} up -d`}
    />
    <P>
      For air-gapped sites, push these images to your private registry and set <C>PULSEGRID_IMAGE_REGISTRY</C> and{' '}
      <C>PULSEGRID_IMAGE_TAG</C> in <C>.env.onprem</C>.
    </P>

    <H2>Running from source (development)</H2>
    <P>
      Contributors can run PulseGrid without Docker using Node.js 20 or newer. This starts the API on 4101, the MCP
      server on 4102, and the Vite dev UI on 4100:
    </P>
    <DocCode
      code={`
npm install
npm run dev
# open http://localhost:4100`}
    />
  </>
);

/* -------------------------------------------------------------------------- */
/* Kubernetes                                                                  */
/* -------------------------------------------------------------------------- */

const HELM = 'helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace';

const KubernetesPage: React.FC = () => (
  <>
    <P>
      The Helm chart in <C>infra/helm/pulsegrid</C> deploys the control plane (UI, API, OTLP receiver, and a read-only
      Kubernetes collector), the MCP server, and an OpenTelemetry Collector DaemonSet that gathers node metrics,
      kubelet stats, and pod logs. It works on any conformant cluster; the repository ships tuned values files for
      kind, GKE, EKS, and AKS.
    </P>

    <H2>Requirements</H2>
    <UL>
      <li>Kubernetes 1.26 or newer and <C>kubectl</C> access with cluster-admin (the chart creates a ClusterRole).</li>
      <li>
        Helm 3 (<Ext href="https://helm.sh/docs/intro/install/">install guide</Ext>).
      </li>
      <li>A default StorageClass for the control plane's 5 GiB volume (or set <C>controlPlane.persistence.enabled=false</C> for throwaway clusters).</li>
    </UL>

    <H2>Install</H2>
    <DocCode
      code={`
git clone ${REPO_GIT}
cd pulsegrid`}
    />
    <CodeTabs
      syncKey="k8s-provider"
      tabs={[
        { label: 'kind', code: `${HELM} \\\n  -f infra/helm/pulsegrid/values-kind.yaml` },
        { label: 'GKE', code: `${HELM} \\\n  -f infra/helm/pulsegrid/values-gke.yaml \\\n  --set clusterName=my-gke-cluster` },
        { label: 'EKS', code: `${HELM} \\\n  -f infra/helm/pulsegrid/values-eks.yaml \\\n  --set clusterName=my-eks-cluster` },
        { label: 'AKS', code: `${HELM} \\\n  -f infra/helm/pulsegrid/values-aks.yaml \\\n  --set clusterName=my-aks-cluster` },
        { label: 'Any cluster', code: `${HELM} \\\n  --set clusterName=my-cluster` },
      ]}
    />
    <DocTable
      head={['Values file', 'What it changes']}
      rows={[
        [<C>values-kind.yaml</C>, 'NodePorts 30410 (console/API) and 30412 (MCP), kubelet TLS verification relaxed for kind\u2019s self-signed certs.'],
        [<C>values-gke.yaml</C>, 'standard-rwo storage class, GCP resource detector, optional GCE ingress.'],
        [<C>values-eks.yaml</C>, 'gp3 storage class, EKS/EC2 resource detectors, optional ALB ingress.'],
        [<C>values-aks.yaml</C>, 'managed-csi storage class, AKS/Azure detectors, optional App Routing ingress.'],
        [<><C>values-onprem.yaml</C> / <C>values-saas.yaml</C></>, 'Ingress, HPA, and PodDisruptionBudget presets for self-hosted and hosted deployments.'],
      ]}
    />

    <H2>Open the console</H2>
    <DocCode
      code={`
kubectl -n pulsegrid-system get pods
kubectl -n pulsegrid-system port-forward svc/pulsegrid-control-plane 4101:4101
# open http://localhost:4101
curl -fsS http://localhost:4101/api/health`}
    />
    <P>
      On kind with <C>values-kind.yaml</C>, the console is also reachable on any node at port <C>30410</C>.
    </P>

    <H2>Expose it with an Ingress</H2>
    <P>
      The chart's top-level <C>ingress</C> routes <C>/mcp</C> to the MCP server and everything else to the control
      plane, with streaming-safe defaults for ingress-nginx. Set the hostname, enable it, and tell PulseGrid its
      public URL (used for SSO callbacks and links in notifications):
    </P>
    <DocCode
      lang="yaml"
      title="my-values.yaml"
      code={`
publicUrl: https://pulsegrid.example.com
ingress:
  enabled: true
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt   # your cert-manager issuer
  hosts:
    - host: pulsegrid.example.com
      paths:
        - path: /
          pathType: Prefix
  tls:
    - secretName: pulsegrid-tls
      hosts: [pulsegrid.example.com]
controlPlane:
  env:
    PULSEGRID_AUTH_REQUIRED: "true"`}
    />
    <DocCode code={`${HELM} \\\n  -f infra/helm/pulsegrid/values-gke.yaml -f my-values.yaml`} />
    <P>
      The cloud values files can instead enable a provider-native ingress for the control plane only (
      <C>controlPlane.ingress</C> with <C>gce</C>, <C>alb</C>, or <C>webapprouting.kubernetes.azure.com</C>); see the
      comments in each file.
    </P>
    <Callout tone="note" title="Check the chart before relying on keys">
      <p>
        The keys above match <C>infra/helm/pulsegrid/values.yaml</C> at the time of writing. Run{' '}
        <C>helm show values ./infra/helm/pulsegrid</C> to see every option for your checkout.
      </p>
    </Callout>

    <H2>Secrets</H2>
    <UL>
      <li>
        <C>auth.token</C> / <C>auth.existingSecret</C> — static API token shared by the control plane and MCP server (
        <C>PULSEGRID_API_TOKEN</C>).
      </li>
      <li>
        <C>ai.existingSecret</C> — Kubernetes Secret holding the AI provider key under <C>apiKey</C>.
      </li>
      <li>
        <C>notifications.existingSecret</C> / <C>notifications.secretEnv</C> — environment variables referenced by
        notification channels.
      </li>
    </UL>

    <H2>Send application telemetry</H2>
    <P>
      Apps in the cluster send OTLP to the collector DaemonSet, which forwards it to the control plane. Inside the
      cluster both gRPC and HTTP work, because the collector speaks both:
    </P>
    <DocCode
      lang="yaml"
      title="deployment.yaml (container env)"
      code={`
env:
  - name: OTEL_SERVICE_NAME
    value: checkout
  - name: OTEL_EXPORTER_OTLP_ENDPOINT
    value: http://pulsegrid-otel-collector.pulsegrid-system.svc.cluster.local:4318
  - name: OTEL_EXPORTER_OTLP_PROTOCOL
    value: http/protobuf`}
    />
    <P>
      More detail, including multi-cluster agent mode, is on the{' '}
      <DocLink to="kubernetes-agent">Kubernetes agent</DocLink> page.
    </P>

    <H2>Upgrade and uninstall</H2>
    <DocCode
      code={`
git pull
${HELM} -f infra/helm/pulsegrid/values-gke.yaml -f my-values.yaml   # same flags as install

helm uninstall pulsegrid -n pulsegrid-system
kubectl delete namespace pulsegrid-system      # also deletes the data PVC`}
    />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>ImagePullBackOff</Strong> — the GHCR packages must be public, or create a pull secret and pass{' '}
        <C>--set imagePullSecrets[0].name=ghcr-pull</C>.
      </li>
      <li>
        <Strong>Pending control plane pod</Strong> — no default StorageClass. Set{' '}
        <C>controlPlane.persistence.storageClass</C> or disable persistence.
      </li>
      <li>
        <Strong>No node metrics</Strong> — check the collector logs:{' '}
        <C>kubectl -n pulsegrid-system logs ds/pulsegrid-otel-collector</C>. On clusters with self-signed kubelet
        certificates set <C>otelCollector.kubelet.insecureSkipVerify=true</C>.
      </li>
    </UL>
  </>
);

/* -------------------------------------------------------------------------- */
/* Domain + automatic HTTPS                                                    */
/* -------------------------------------------------------------------------- */

const OnPremHttps: React.FC = () => (
  <>
    <P>
      For anything beyond a lab, run PulseGrid on its own hostname with a real certificate. The bundled Caddy proxy
      requests and renews Let's Encrypt certificates automatically — there is nothing to configure beyond DNS and
      the firewall.
    </P>

    <H2>1. Create a DNS record</H2>
    <DocTable
      head={['Type', 'Name', 'Value', 'TTL']}
      rows={[
        ['A', <C>pulsegrid</C>, 'Your server\u2019s public IPv4 address', '300'],
        ['AAAA (optional)', <C>pulsegrid</C>, 'Your server\u2019s public IPv6 address', '300'],
      ]}
    />
    <P>
      Check it resolves before continuing: <C>dig +short pulsegrid.example.com</C>.
    </P>

    <H2>2. Open ports 80 and 443</H2>
    <P>
      Let's Encrypt validates over port 80 (HTTP-01 challenge); HTTPS uses TCP 443 and UDP 443 for HTTP/3. Open them
      in your cloud security group and in the host firewall:
    </P>
    <CodeTabs
      syncKey="firewall"
      tabs={[
        { label: 'ufw', code: 'sudo ufw allow 80/tcp\nsudo ufw allow 443/tcp\nsudo ufw allow 443/udp' },
        {
          label: 'firewalld',
          code: 'sudo firewall-cmd --permanent --add-service=http --add-service=https\nsudo firewall-cmd --permanent --add-port=443/udp\nsudo firewall-cmd --reload',
        },
      ]}
    />

    <H2>3. Run the setup script with your domain</H2>
    <DocCode
      code={`
git clone ${REPO_GIT}
cd pulsegrid
./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com`}
    />
    <P>
      The script sets <C>PULSEGRID_DOMAIN</C> and <C>PULSEGRID_PUBLIC_URL=https://pulsegrid.example.com</C>, then
      starts the stack. Caddy obtains the certificate within a few seconds of the first start; watch it with{' '}
      <C>docker logs -f pulsegrid-caddy</C>.
    </P>

    <H2>How routing works</H2>
    <DocCode
      lang="text"
      code={`
https://pulsegrid.example.com/mcp*   ──▶  pulsegrid-mcp-server:4102   (Streamable HTTP, unbuffered)
https://pulsegrid.example.com/*      ──▶  pulsegrid-control-plane:4101 (UI, /api, /v1 OTLP, SSE)`}
    />
    <P>
      The Caddyfile is at <C>deploy/on-prem/Caddyfile</C>. It also sets <C>X-Content-Type-Options</C>,{' '}
      <C>X-Frame-Options</C>, and <C>Referrer-Policy</C> headers and disables response buffering so live streams
      work.
    </P>

    <H2>Internal hostnames and private CAs</H2>
    <P>
      Let's Encrypt can only issue certificates for publicly resolvable names. For an internal name such as{' '}
      <C>obs.corp.internal</C>, Caddy falls back to its own internal CA. Either distribute Caddy's root certificate
      to clients — it is stored in the <C>caddy_data</C> volume at <C>/data/caddy/pki/authorities/local/root.crt</C>{' '}
      — or terminate TLS on your existing load balancer and forward to Caddy on port 80.
    </P>
    <DocCode code={`docker cp pulsegrid-caddy:/data/caddy/pki/authorities/local/root.crt ./pulsegrid-root.crt`} />

    <H2>Troubleshooting</H2>
    <UL>
      <li>
        <Strong>Certificate not issued</Strong> — <C>docker logs pulsegrid-caddy</C> shows the ACME error. Usually
        DNS does not point at this host yet, or port 80 is blocked upstream.
      </li>
      <li>
        <Strong>Rate limited by Let's Encrypt</Strong> — repeated failures on the same name are throttled for an hour.
        Fix DNS/firewall first, then restart Caddy once.
      </li>
      <li>
        <Strong>Ports already in use</Strong> — another web server (nginx, Apache) holds 80/443. Stop it, or put
        PulseGrid behind it and proxy to the control plane.
      </li>
    </UL>
    <H3>Changing the domain later</H3>
    <P>
      Re-run the script with the new <C>--domain</C>. Note that it regenerates <C>.env.onprem</C>, including a new
      JWT secret and admin password; existing users and data in the volume are kept, but the bootstrap password only
      applies to a fresh install. To keep the current secrets, edit <C>PULSEGRID_DOMAIN</C> and{' '}
      <C>PULSEGRID_PUBLIC_URL</C> in <C>.env.onprem</C> by hand and run <C>{`${COMPOSE} up -d`}</C>.
    </P>
  </>
);

export const installServerPages: DocPageDef[] = [
  {
    slug: 'docker-compose',
    title: 'Docker Compose',
    group: 'install',
    description: 'Run the self-hosted stack with Docker Compose — the setup script or a hand-edited env file.',
    keywords: ['compose', 'docker', 'container', 'self-hosted', 'on-prem', 'env', 'profiles', 'ollama', 'storage', 'clickhouse', 'source', 'npm run dev', 'air-gapped', 'build image'],
    body: DockerCompose,
  },
  {
    slug: 'kubernetes',
    title: 'Kubernetes (Helm)',
    navTitle: 'Kubernetes',
    group: 'install',
    description: 'Install the Helm chart on kind, GKE, EKS, AKS, or any conformant cluster.',
    keywords: ['k8s', 'helm', 'chart', 'kind', 'gke', 'eks', 'aks', 'google', 'amazon', 'azure', 'ingress', 'cluster', 'openshift', 'k3s', 'microk8s'],
    body: KubernetesPage,
  },
  {
    slug: 'on-prem-https',
    title: 'Domain & automatic HTTPS',
    navTitle: 'Domain & HTTPS',
    group: 'install',
    description: 'Serve PulseGrid on your own domain with Caddy and automatic Let\u2019s Encrypt certificates.',
    keywords: ['tls', 'ssl', 'https', 'certificate', 'lets encrypt', 'caddy', 'dns', 'domain', 'reverse proxy', 'acme', 'nginx'],
    body: OnPremHttps,
  },
];
