import React from 'react';
import { C, Callout, DocCode, DocLink, H2, P, UL } from '../components';

export const REPO_URL = 'https://github.com/HimanshuSaini70/pulsegrid';
export const REPO_GIT = 'https://github.com/HimanshuSaini70/pulsegrid.git';
export const AGENT_SCRIPT_URL =
  'https://raw.githubusercontent.com/HimanshuSaini70/pulsegrid/main/deploy/agent/install.sh';
export const OTELCOL_RELEASES = 'https://github.com/open-telemetry/opentelemetry-collector-releases/releases';

/** Full Docker Compose invocation for the self-hosted stack (run from the repository root). */
export const COMPOSE =
  'docker compose -f deploy/on-prem/docker-compose.onprem.yml --env-file deploy/on-prem/.env.onprem';

/** Example collector version; always point readers at the releases page as well. */
export const OTELCOL_VERSION = '0.115.0';

export const CLONE_AND_SETUP = `
git clone ${REPO_GIT}
cd pulsegrid

# Public server with a DNS record pointing at it (automatic Let's Encrypt HTTPS):
./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com

# ...or a private/lab box without a domain (self-signed HTTPS on https://localhost):
./deploy/on-prem/setup-onprem.sh
`;

export const VERIFY_COMMANDS = `
# Containers should report "healthy" after ~30 seconds
${COMPOSE} ps

# Through Caddy with a real domain
curl -fsS https://pulsegrid.example.com/api/health

# Through Caddy on localhost (Caddy's internal CA, hence -k)
curl -kfsS https://localhost/api/health

# Directly against the control plane container (bypasses Caddy)
docker exec pulsegrid-control-plane \\
  node -e "fetch('http://127.0.0.1:4101/api/health').then(r=>r.text()).then(console.log)"
`;

/* -------------------------------------------------------------------------- */
/* Language pages: shared configuration sections                              */
/* -------------------------------------------------------------------------- */

export const otelEnvBlock = (serviceName: string) => `
export OTEL_SERVICE_NAME=${serviceName}
export OTEL_EXPORTER_OTLP_ENDPOINT=https://pulsegrid.example.com
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Only when ingest authentication is enabled on the server (PULSEGRID_INGEST_AUTH=true):
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer%20pgk_your_api_key"
`;

export const OtelEnvExplainer: React.FC = () => (
  <>
    <UL>
      <li>
        <C>OTEL_SERVICE_NAME</C> is the name the service gets in PulseGrid's service list, topology map, and
        trace search. Use one stable name per deployable unit.
      </li>
      <li>
        <C>OTEL_EXPORTER_OTLP_ENDPOINT</C> is the <em>base</em> URL of your PulseGrid server — no path. The SDK
        appends <C>/v1/traces</C>, <C>/v1/metrics</C>, and <C>/v1/logs</C> itself. Behind the bundled Caddy proxy
        that is <C>https://your-domain</C>; when talking to the control plane directly it is{' '}
        <C>http://host:4101</C>.
      </li>
      <li>
        <C>OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf</C> — PulseGrid receives OTLP over HTTP (protobuf or JSON,
        optionally gzip-compressed). It does not listen for OTLP/gRPC on port 4317.
      </li>
      <li>
        <C>OTEL_EXPORTER_OTLP_HEADERS</C> is only needed when the server runs with{' '}
        <C>PULSEGRID_INGEST_AUTH=true</C>. Create a key under{' '}
        <DocLink to="api-keys">Administration → API keys</DocLink>; it starts with <C>pgk_</C>. The value
        format is URL-encoded per the OpenTelemetry spec, so write the space after <C>Bearer</C> as{' '}
        <C>%20</C> — every SDK decodes it, while a literal space is rejected by some.
      </li>
    </UL>
    <P>
      If you set a per-signal variable such as <C>OTEL_EXPORTER_OTLP_TRACES_ENDPOINT</C>, the SDK uses it
      verbatim, so it must include the path: <C>https://pulsegrid.example.com/v1/traces</C>.
    </P>
  </>
);

export const GRPC_COLLECTOR_CONFIG = `
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318
processors:
  batch: {}
exporters:
  otlphttp:
    endpoint: https://pulsegrid.example.com
    # headers:
    #   Authorization: "Bearer pgk_your_api_key"
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp] }
    logs:    { receivers: [otlp], processors: [batch], exporters: [otlphttp] }
`;

export const GrpcBridgeSection: React.FC = () => (
  <>
    <H2>Apps that only speak gRPC</H2>
    <P>
      Some SDKs or vendor agents can only export OTLP over gRPC (port 4317). Put an OpenTelemetry Collector in
      between: it accepts gRPC from the app and forwards OTLP/HTTP to PulseGrid. Save this as{' '}
      <C>otel-bridge.yaml</C>:
    </P>
    <DocCode lang="yaml" title="otel-bridge.yaml" code={GRPC_COLLECTOR_CONFIG} />
    <DocCode
      code={`
docker run -d --name otel-bridge --restart unless-stopped \\
  -p 4317:4317 -p 4318:4318 \\
  -v "$PWD/otel-bridge.yaml:/etc/otelcol-contrib/config.yaml:ro" \\
  otel/opentelemetry-collector-contrib:${OTELCOL_VERSION}
`}
    />
    <P>
      Then point the app at <C>http://localhost:4317</C> with <C>OTEL_EXPORTER_OTLP_PROTOCOL=grpc</C>. Check the{' '}
      <a className="text-pg-accent underline" href={OTELCOL_RELEASES} target="_blank" rel="noreferrer noopener">
        collector releases page
      </a>{' '}
      for the latest version tag.
    </P>
  </>
);

export const VerifyInPulseGridSection: React.FC<{ serviceName: string }> = ({ serviceName }) => (
  <>
    <H2>Verify in PulseGrid</H2>
    <UL>
      <li>
        Send a few requests to your app, then open the console at <C>/console/traces</C> and filter by service{' '}
        <C>{serviceName}</C>. New spans usually appear within 10 seconds (SDKs batch exports every ~5 s).
      </li>
      <li>
        The service shows up on the overview and topology map at <C>/console/overview</C> once it has received
        traffic; downstream calls (databases, HTTP clients) appear as edges.
      </li>
      <li>
        Logs exported through OpenTelemetry carry the active <C>traceId</C>, so <C>/console/logs</C> can jump
        straight from a log line to its trace.
      </li>
    </UL>
    <P>
      Nothing showing up? Run the app with SDK debug logging (see Troubleshooting below) and read{' '}
      <DocLink to="troubleshooting">No data showing up</DocLink>.
    </P>
  </>
);

export const CommonTroubleshooting: React.FC = () => (
  <UL>
    <li>
      <strong className="text-pg-text">404 on /v1/v1/traces or /v1/traces/v1/traces</strong> — the endpoint
      already contained a path. Set <C>OTEL_EXPORTER_OTLP_ENDPOINT</C> to the bare origin.
    </li>
    <li>
      <strong className="text-pg-text">401 Unauthorized</strong> — ingest auth is on and the header is missing or
      the key was revoked. Check <C>OTEL_EXPORTER_OTLP_HEADERS</C>.
    </li>
    <li>
      <strong className="text-pg-text">Connection refused on :4317</strong> — the SDK is using gRPC. Set{' '}
      <C>OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf</C> or use a collector bridge.
    </li>
    <li>
      <strong className="text-pg-text">TLS errors with a self-signed server</strong> — trust Caddy's root
      certificate on the client, or use a real domain so Let's Encrypt issues a public certificate.
    </li>
  </UL>
);

/* -------------------------------------------------------------------------- */
/* Small helpers used by several pages                                         */
/* -------------------------------------------------------------------------- */

export const IngestAuthNote: React.FC = () => (
  <Callout title="Ingest authentication">
    <p>
      By default the OTLP endpoints accept data from anyone who can reach them. On an internet-facing server, set{' '}
      <C>PULSEGRID_INGEST_AUTH=true</C> for the control plane and send{' '}
      <C>Authorization: Bearer pgk_...</C> with every export. See <DocLink to="api-keys">API keys</DocLink>.
    </p>
  </Callout>
);

