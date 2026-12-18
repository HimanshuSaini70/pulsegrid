import React from 'react';
import {
  C,
  Callout,
  DocCode,
  DocLink,
  DocTable,
  Faq,
  H2,
  H3,
  P,
  Strong,
  UL,
} from '../components';
import type { DocPageDef } from '../types';
import { COMPOSE } from './shared';

/* -------------------------------------------------------------------------- */
/* Users & Roles                                                               */
/* -------------------------------------------------------------------------- */

const UsersRolesDoc: React.FC = () => (
  <>
    <P>
      When <C>PULSEGRID_AUTH_REQUIRED=true</C> (enabled by default in the on-prem Compose stack), PulseGrid
      bootstraps an owner account (<C>admin@pulsegrid.io</C>) using <C>PULSEGRID_ADMIN_PASSWORD</C> on first
      start. Manage users and roles under <C>/console/settings</C>.
    </P>

    <H2>Roles</H2>
    <DocTable
      head={['Role', 'Capabilities']}
      rows={[
        [<Strong>Owner</Strong>, 'Full access including user management, SSO configuration, API keys, and AI safety settings.'],
        [<Strong>Admin</Strong>, 'Manage alert rules, notification channels, dashboards, SLOs, uptime monitors, and API keys.'],
        [<Strong>Editor</Strong>, 'Create and edit dashboards, alert rules, silences, SLOs, and uptime monitors.'],
        [<Strong>Viewer</Strong>, 'Read-only access to dashboards, traces, logs, infrastructure, alerts, and Read-only AI queries.'],
      ]}
    />

    <H2>Password rotation &amp; sessions</H2>
    <P>
      Sessions are signed with <C>PULSEGRID_JWT_SECRET</C>. Rotating <C>PULSEGRID_JWT_SECRET</C> and restarting
      the control plane immediately invalidates all active browser sessions.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* SSO (OAuth/OIDC & SAML 2.0)                                                 */
/* -------------------------------------------------------------------------- */

const SsoDoc: React.FC = () => (
  <>
    <P>
      PulseGrid supports enterprise Single Sign-On via <Strong>OAuth 2.0 / OpenID Connect (OIDC)</Strong> and{' '}
      <Strong>SAML 2.0</Strong>. Configure providers in <C>/console/settings</C> → <Strong>SSO</Strong>. Make sure{' '}
      <C>PULSEGRID_PUBLIC_URL</C> is set to your external HTTPS URL first so callback URLs match.
    </P>

    <H2>OAuth 2.0 / OIDC</H2>
    <P>
      Works with Okta, Google Workspace, Microsoft Entra ID, Keycloak, Auth0, and GitHub. Register the callback
      URL in your Identity Provider:
    </P>
    <DocCode lang="text" code={`https://<your-pulsegrid-host>/api/auth/oidc/callback`} />
    <UL>
      <li>Provide <Strong>Issuer URL</Strong> (or Authorization / Token / UserInfo URLs), <Strong>Client ID</Strong>, and <Strong>Client Secret</Strong>.</li>
      <li>Default scopes: <C>openid email profile</C>.</li>
      <li>Optional default role mapping for newly provisioned users (<C>viewer</C>, <C>editor</C>, or <C>admin</C>).</li>
    </UL>

    <H2>SAML 2.0 &amp; SP Metadata XML</H2>
    <P>
      PulseGrid publishes a live Service Provider (SP) Metadata XML document that you can import directly into
      Okta, Microsoft Entra ID, JumpCloud, or OneLogin:
    </P>
    <DocTable
      head={['SAML field', 'Value']}
      rows={[
        ['SP Metadata XML URL', <C>https://&lt;your-pulsegrid-host&gt;/api/auth/saml/metadata</C>],
        ['ACS (Assertion Consumer Service) URL', <C>https://&lt;your-pulsegrid-host&gt;/api/auth/saml/callback</C>],
        ['SP Entity ID', <C>https://&lt;your-pulsegrid-host&gt;</C>],
        ['NameID Format', <C>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</C>],
      ]}
    />
    <P>
      In PulseGrid Settings → SSO → SAML 2.0, paste your IdP's <Strong>SSO URL</Strong>,{' '}
      <Strong>Entity ID</Strong>, and <Strong>X.509 signing certificate</Strong> (PEM), then test login from an
      incognito window before disabling password sign-in.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* API Keys                                                                    */
/* -------------------------------------------------------------------------- */

const ApiKeysDoc: React.FC = () => (
  <>
    <P>
      API keys (<C>pgk_...</C>) authenticate OTLP telemetry ingestion (when <C>PULSEGRID_INGEST_AUTH=true</C>),
      automation scripts, and remote <DocLink to="mcp">MCP clients</DocLink>. Create and revoke keys under{' '}
      <C>/console/settings</C> → <Strong>API Keys</Strong>.
    </P>

    <H2>Using an API key</H2>
    <DocCode
      code={`
# REST API & MCP
curl -fsS https://pulsegrid.example.com/api/overview \\
  -H "Authorization: Bearer pgk_your_api_key"

# OpenTelemetry SDKs (note %20 URL encoding for the space)
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20pgk_your_api_key"`}
    />
    <Callout tone="warning" title="Copy keys once">
      <p>
        PulseGrid only stores a cryptographic hash of each key. Copy the full <C>pgk_...</C> token when it is
        created — if lost, revoke it and generate a replacement.
      </p>
    </Callout>
  </>
);

/* -------------------------------------------------------------------------- */
/* Configuration                                                               */
/* -------------------------------------------------------------------------- */

const ConfigurationDoc: React.FC = () => (
  <>
    <P>
      All PulseGrid server settings are controlled via environment variables in{' '}
      <C>deploy/on-prem/.env.onprem</C> (Docker Compose) or <C>controlPlane.env</C> (Helm).
    </P>

    <H2>Core &amp; security</H2>
    <DocTable
      head={['Variable', 'Default', 'Description']}
      rows={[
        [<C>PULSEGRID_PUBLIC_URL</C>, <C>http://localhost:4101</C>, 'External URL used in SSO callbacks, SAML metadata, and alert notification links.'],
        [<C>PULSEGRID_DOMAIN</C>, <C>localhost</C>, 'Hostname served by Caddy in Docker Compose (enables automatic Let\u2019s Encrypt when public).'],
        [<C>PULSEGRID_AUTH_REQUIRED</C>, <><C>false</C> (true on-prem)</>, 'Require login for the web console and REST API.'],
        [<C>PULSEGRID_JWT_SECRET</C>, 'random', '32-byte hex secret signing session JWTs. Keep stable across restarts.'],
        [<C>PULSEGRID_ADMIN_PASSWORD</C>, 'random', 'Bootstrap password for admin@pulsegrid.io (applied only on first start when no users exist).'],
        [<C>PULSEGRID_INGEST_AUTH</C>, <C>false</C>, 'When true, /v1/traces, /v1/metrics, and /v1/logs require Authorization: Bearer <pgk_key or token>.'],
        [<C>PULSEGRID_INGEST_TOKEN</C>, 'unset', 'Optional static fallback ingest bearer token (in addition to UI-created pgk_ API keys).'],
        [<C>PULSEGRID_API_TOKEN</C>, 'unset', 'Shared static token used between the MCP server and control plane.'],
      ]}
    />

    <H2 id="ai">AI Copilot</H2>
    <DocTable
      head={['Variable', 'Default', 'Description']}
      rows={[
        [<C>PULSEGRID_AI_PROVIDER</C>, <C>ollama</C>, 'AI backend: ollama, openai (also supports Gemini OpenAI-compatible endpoint), or none.'],
        [<C>PULSEGRID_AI_BASE_URL</C>, <C>http://ollama:11434</C>, 'Base URL of the Ollama server or OpenAI-compatible API.'],
        [<C>PULSEGRID_AI_MODEL</C>, <C>qwen3:4b-instruct-2507-q4_K_M</C>, 'Model identifier sent to the provider.'],
        [<C>PULSEGRID_AI_API_KEY</C>, 'unset', 'API key for OpenAI / Gemini / compatible cloud providers.'],
        [<C>PULSEGRID_AI_MODE</C>, <C>readonly</C>, 'Initial copilot safety mode: readonly, plan, or action.'],
      ]}
    />
  </>
);

/* -------------------------------------------------------------------------- */
/* Backup & Upgrade                                                            */
/* -------------------------------------------------------------------------- */

const BackupUpgradeDoc: React.FC = () => (
  <>
    <P>
      PulseGrid stores users, dashboards, alert rules, notification channels, API keys, and recent telemetry state
      in the <C>pulsegrid_data</C> Docker volume (or the control plane PVC in Kubernetes).
    </P>

    <H2>Backup (Docker Compose)</H2>
    <DocCode
      code={`
# Snapshot the pulsegrid_data volume and .env.onprem
mkdir -p backups
docker run --rm \\
  -v pulsegrid_pulsegrid_data:/data:ro \\
  -v "$PWD/backups:/backup" \\
  alpine tar -czf "/backup/pulsegrid-data-$(date +%Y%m%d).tar.gz" -C /data .

cp deploy/on-prem/.env.onprem "backups/env.onprem.$(date +%Y%m%d)"`}
    />

    <H2>Restore</H2>
    <DocCode
      code={`
${COMPOSE} stop pulsegrid-control-plane
docker run --rm \\
  -v pulsegrid_pulsegrid_data:/data \\
  -v "$PWD/backups:/backup:ro" \\
  alpine sh -c "rm -rf /data/* && tar -xzf /backup/pulsegrid-data-YYYYMMDD.tar.gz -C /data"
${COMPOSE} start pulsegrid-control-plane`}
    />

    <H2>Upgrade</H2>
    <H3>Docker Compose</H3>
    <DocCode
      code={`
cd pulsegrid
git pull
${COMPOSE} pull
${COMPOSE} up -d
${COMPOSE} ps`}
    />
    <H3>Kubernetes (Helm)</H3>
    <DocCode
      code={`
cd pulsegrid
git pull
helm upgrade pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system -f my-values.yaml
kubectl -n pulsegrid-system rollout status deploy/pulsegrid-control-plane`}
    />
  </>
);

/* -------------------------------------------------------------------------- */
/* Ports & Endpoints                                                           */
/* -------------------------------------------------------------------------- */

const PortsEndpointsDoc: React.FC = () => (
  <>
    <P>
      Reference of every network port and HTTP route exposed by PulseGrid and its optional collectors.
    </P>

    <H2>Ports</H2>
    <DocTable
      head={['Port', 'Service', 'Exposure', 'Purpose']}
      rows={[
        [<C>80 / tcp</C>, 'Caddy', 'Public', 'HTTP → HTTPS redirect and Let\u2019s Encrypt ACME HTTP-01 challenge.'],
        [<C>443 / tcp + udp</C>, 'Caddy', 'Public', 'HTTPS web console, REST API, OTLP/HTTP ingest, and /mcp (HTTP/2 & HTTP/3).'],
        [<C>4101 / tcp</C>, 'Control plane', 'Internal', 'UI, REST API, and OTLP/HTTP receiver (/v1/traces, /v1/metrics, /v1/logs).'],
        [<C>4102 / tcp</C>, 'MCP server', 'Internal', 'Streamable HTTP MCP server, proxied at /mcp by Caddy / Ingress.'],
        [<C>4317 / tcp</C>, 'OTel Collector', 'Local / Cluster', 'OTLP/gRPC receiver on host agent or Kubernetes DaemonSet.'],
        [<C>4318 / tcp</C>, 'OTel Collector', 'Local / Cluster', 'OTLP/HTTP receiver on host agent or Kubernetes DaemonSet.'],
      ]}
    />

    <H2>HTTP endpoints</H2>
    <DocTable
      head={['Path', 'Method', 'Purpose']}
      rows={[
        [<C>/api/health</C>, 'GET', 'Liveness and readiness check (returns {"status":"ok"}).'],
        [<C>/v1/traces</C>, 'POST', 'OTLP/HTTP trace ingestion (application/x-protobuf or application/json, optional gzip).'],
        [<C>/v1/metrics</C>, 'POST', 'OTLP/HTTP metrics ingestion (protobuf or JSON, optional gzip).'],
        [<C>/v1/logs</C>, 'POST', 'OTLP/HTTP logs ingestion (protobuf or JSON, optional gzip).'],
        [<C>/mcp</C>, 'POST / GET', 'Model Context Protocol Streamable HTTP endpoint for AI agents.'],
        [<C>/api/auth/saml/metadata</C>, 'GET', 'SAML 2.0 Service Provider Metadata XML.'],
        [<C>/console/*</C>, 'GET', 'Web console SPA.'],
      ]}
    />
  </>
);

/* -------------------------------------------------------------------------- */
/* Troubleshooting                                                             */
/* -------------------------------------------------------------------------- */

const TroubleshootingDoc: React.FC = () => (
  <>
    <H2>No data showing up</H2>
    <P>
      Work through these checks in order — 95% of ingestion issues are caught in the first two steps:
    </P>
    <UL>
      <li>
        <Strong>Verify the server is reachable</Strong> — run <C>curl -fsS https://pulsegrid.example.com/api/health</C>{' '}
        from the machine sending telemetry.
      </li>
      <li>
        <Strong>Send a manual test span</Strong> — run the <C>curl</C> command from{' '}
        <DocLink to="quickstart">Quickstart</DocLink> to confirm <C>/v1/traces</C> returns{' '}
        <C>{'{"partialSuccess":{},"ingested":1}'}</C>.
      </li>
      <li>
        <Strong>Check protocol &amp; path</Strong> — PulseGrid receives OTLP over HTTP, not gRPC on :4317. Set{' '}
        <C>OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf</C> and point <C>OTEL_EXPORTER_OTLP_ENDPOINT</C> at the bare
        origin (no <C>/v1/traces</C> suffix).
      </li>
      <li>
        <Strong>Check ingest auth (401)</Strong> — if <C>PULSEGRID_INGEST_AUTH=true</C>, verify your{' '}
        <C>pgk_...</C> key is active in Settings → API Keys and URL-encoded as{' '}
        <C>Authorization=Bearer%20pgk_...</C>.
      </li>
    </UL>

    <H2>Caddy &amp; HTTPS issues</H2>
    <UL>
      <li>
        <Strong>Certificate not issued</Strong> — run <C>docker logs pulsegrid-caddy</C>. Confirm DNS points to
        the server and port 80 is reachable from the public internet.
      </li>
      <li>
        <Strong>Self-signed TLS rejected by SDKs</Strong> — either use a real domain with Let's Encrypt or trust
        Caddy's internal root CA (<DocLink to="on-prem-https">Domain &amp; automatic HTTPS</DocLink>).
      </li>
    </UL>

    <H2>Linux agent &amp; Kubernetes issues</H2>
    <UL>
      <li>
        <Strong>Linux agent not exporting</Strong> — inspect <C>sudo journalctl -u otelcol-contrib -n 100 --no-pager</C>.
      </li>
      <li>
        <Strong>Kubernetes kubelet TLS errors</Strong> — on kind or clusters with self-signed kubelet certs, set{' '}
        <C>otelCollector.kubelet.insecureSkipVerify=true</C>.
      </li>
    </UL>

    <H2>AI Copilot timeouts</H2>
    <P>
      If using the <C>local-ai</C> Ollama profile, verify the model has been pulled (<C>docker exec pulsegrid-ollama ollama list</C>)
      and that the host has at least 6 GB RAM free for the model container.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* FAQ                                                                         */
/* -------------------------------------------------------------------------- */

const FaqDoc: React.FC = () => (
  <>
    <Faq q="Does PulseGrid support OTLP over gRPC (port 4317)?">
      <P>
        The PulseGrid control plane receives OTLP over HTTP (protobuf, JSON, and gzip) on <C>/v1/traces</C>,{' '}
        <C>/v1/metrics</C>, and <C>/v1/logs</C>. If an application or vendor agent can only emit OTLP/gRPC on
        port 4317, send it through the <DocLink to="linux-agent">Linux agent</DocLink>, the{' '}
        <DocLink to="kubernetes-agent">Kubernetes DaemonSet</DocLink>, or the 10-line OTel Collector bridge shown
        on every language page.
      </P>
    </Faq>
    <Faq q="Do I need an external database to run PulseGrid?">
      <P>
        No. The core Docker Compose stack (Caddy + Control Plane + MCP Server) runs on a single 2 vCPU / 4 GB VM
        with zero external dependencies. When you need long-term retention at high volume, enable the optional{' '}
        <C>storage</C> profile (ClickHouse, Prometheus, Loki, Tempo).
      </P>
    </Faq>
    <Faq q="Does my telemetry leave my network when I use the AI Copilot?">
      <P>
        Not if you use the <C>local-ai</C> Ollama profile — inference runs completely inside your own Docker host
        or cluster. You can also point PulseGrid at Gemini or any OpenAI-compatible endpoint, or disable AI
        entirely with <C>PULSEGRID_AI_PROVIDER=none</C>.
      </P>
    </Faq>
    <Faq q="Can I run PulseGrid in an air-gapped environment?">
      <P>
        Yes. Build or mirror the two PulseGrid images into your private registry, set{' '}
        <C>PULSEGRID_IMAGE_REGISTRY</C> and <C>PULSEGRID_IMAGE_TAG</C>, and use your internal CA or load balancer
        for TLS. See <DocLink to="docker-compose">Docker Compose</DocLink>.
      </P>
    </Faq>
    <Faq q="Is there a proprietary agent I have to install on production servers?">
      <P>
        No. PulseGrid uses standard OpenTelemetry SDKs for apps and the upstream{' '}
        <C>otelcol-contrib</C> collector for Linux hosts, Docker, Kubernetes, PostgreSQL, and Redis.
      </P>
    </Faq>
  </>
);

export const adminPages: DocPageDef[] = [
  {
    slug: 'users-roles',
    title: 'Users & roles',
    group: 'admin',
    description: 'Manage accounts, Owner/Admin/Editor/Viewer RBAC permissions, and session rotation.',
    keywords: ['users', 'roles', 'rbac', 'owner', 'admin', 'editor', 'viewer', 'password', 'jwt'],
    body: UsersRolesDoc,
  },
  {
    slug: 'sso',
    title: 'Single Sign-On (SSO)',
    navTitle: 'SSO',
    group: 'admin',
    description: 'Configure OAuth 2.0 / OIDC or SAML 2.0 with live SP Metadata XML.',
    keywords: ['sso', 'oauth', 'oidc', 'saml', 'saml 2.0', 'sp metadata', 'okta', 'entra', 'azure ad', 'google workspace', 'keycloak'],
    body: SsoDoc,
  },
  {
    slug: 'api-keys',
    title: 'API keys',
    group: 'admin',
    description: 'Create, scope, rotate, and revoke pgk_ bearer keys for OTLP ingest, REST API, and MCP.',
    keywords: ['api key', 'pgk', 'token', 'bearer', 'ingest auth', 'authentication', 'revoke'],
    body: ApiKeysDoc,
  },
  {
    slug: 'configuration',
    title: 'Configuration',
    group: 'admin',
    description: 'Reference of server environment variables for auth, ingest, public URL, and AI providers.',
    keywords: ['env', 'environment variables', 'config', 'PULSEGRID_AUTH_REQUIRED', 'PULSEGRID_INGEST_AUTH', 'PULSEGRID_JWT_SECRET', 'PULSEGRID_PUBLIC_URL', 'PULSEGRID_AI_PROVIDER'],
    body: ConfigurationDoc,
  },
  {
    slug: 'backup-upgrade',
    title: 'Backup & upgrade',
    group: 'admin',
    description: 'Snapshot and restore pulsegrid_data and upgrade Docker Compose or Helm deployments safely.',
    keywords: ['backup', 'restore', 'upgrade', 'update', 'volume', 'pvc', 'snapshot'],
    body: BackupUpgradeDoc,
  },
];

export const referencePages: DocPageDef[] = [
  {
    slug: 'ports-endpoints',
    title: 'Ports & endpoints',
    group: 'reference',
    description: 'Complete reference of network ports and HTTP routes for Caddy, control plane, MCP, and collectors.',
    keywords: ['ports', 'endpoints', '4101', '4102', '4317', '4318', 'v1/traces', 'v1/metrics', 'v1/logs', 'health', 'firewall'],
    body: PortsEndpointsDoc,
  },
  {
    slug: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'reference',
    description: 'Fix missing telemetry, 401/404 OTLP errors, Caddy TLS issues, and agent connectivity.',
    keywords: ['troubleshooting', 'debug', 'no data', '401', '404', 'tls', 'grpc', 'caddy', 'error'],
    body: TroubleshootingDoc,
  },
  {
    slug: 'faq',
    title: 'FAQ',
    group: 'reference',
    description: 'Common questions about OTLP/gRPC, storage requirements, AI privacy, and air-gapped deployments.',
    keywords: ['faq', 'questions', 'grpc', 'privacy', 'air-gapped', 'storage', 'pricing', 'license'],
    body: FaqDoc,
  },
];
