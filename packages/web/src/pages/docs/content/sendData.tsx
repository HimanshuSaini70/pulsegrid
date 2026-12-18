import React from 'react';
import {
  C,
  Callout,
  CodeTabs,
  DocCode,
  DocLink,
  DocTable,
  Ext,
  H2,
  H3,
  P,
  Strong,
  UL,
} from '../components';
import type { DocPageDef } from '../types';
import { AGENT_SCRIPT_URL, IngestAuthNote, OTELCOL_RELEASES, OTELCOL_VERSION } from './shared';

/* -------------------------------------------------------------------------- */
/* Linux agent                                                                 */
/* -------------------------------------------------------------------------- */

const GENERATED_AGENT_CONFIG = `
receivers:
  hostmetrics:
    collection_interval: 15s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      filesystem: {}
      load: {}
      network: {}
      paging: {}
      processes: {}
  filelog/syslog:
    include:
      - /var/log/syslog
      - /var/log/messages
    start_at: end
    storage: file_storage
  otlp:
    protocols:
      grpc:
        endpoint: 127.0.0.1:4317
      http:
        endpoint: 127.0.0.1:4318

extensions:
  health_check:
    endpoint: 127.0.0.1:13133
  file_storage:
    directory: /var/lib/otelcol-contrib/file_storage

processors:
  memory_limiter:
    check_interval: 5s
    limit_percentage: 75
    spike_limit_percentage: 20
  resourcedetection:
    detectors: [env, system]
    system:
      hostname_sources: [os]
  resource/service:
    attributes:
      - key: service.name
        value: my-host
        action: upsert
  batch:
    send_batch_size: 1024
    timeout: 5s

exporters:
  otlphttp:
    endpoint: https://pulsegrid.example.com
    encoding: json
    # headers:
    #   Authorization: "Bearer pgk_your_api_key"

service:
  extensions: [health_check, file_storage]
  pipelines:
    metrics:
      receivers: [hostmetrics, otlp]
      processors: [memory_limiter, resourcedetection, resource/service, batch]
      exporters: [otlphttp]
    logs:
      receivers: [filelog/syslog, otlp]
      processors: [memory_limiter, resourcedetection, resource/service, batch]
      exporters: [otlphttp]
    traces:
      receivers: [otlp]
      processors: [memory_limiter, resourcedetection, batch]
      exporters: [otlphttp]
`;

const LinuxAgent: React.FC = () => (
  <>
    <P>
      PulseGrid uses the official upstream{' '}
      <Strong>OpenTelemetry Collector Contrib</Strong> (<C>otelcol-contrib</C>) as its host agent — there is no
      proprietary binary. The installer detects your distribution and CPU architecture (<C>amd64</C> or{' '}
      <C>arm64</C>), installs the native <C>.deb</C>, <C>.rpm</C>, or tarball package, writes{' '}
      <C>/etc/otelcol-contrib/config.yaml</C>, and enables the systemd (or OpenRC on Alpine) service.
    </P>

    <H2>1. One-command install</H2>
    <DocCode
      code={`
curl -fsSL ${AGENT_SCRIPT_URL} \\
  | sudo bash -s -- \\
      --endpoint https://<your-pulsegrid-host> \\
      [--api-key pgk_xxx] \\
      [--service-name my-host]`}
    />
    <DocTable
      head={['Flag', 'Required', 'Purpose']}
      rows={[
        [<C>--endpoint &lt;url&gt;</C>, 'Yes', 'Base URL of your PulseGrid server (e.g. https://pulsegrid.example.com or http://10.0.0.10:4101).'],
        [<C>--api-key &lt;pgk_...&gt;</C>, 'If ingest auth is on', 'Bearer token sent in the Authorization header.'],
        [<C>--service-name &lt;name&gt;</C>, 'No', 'Value for service.name on host metrics and logs. Defaults to the machine hostname.'],
        [<C>--version &lt;x.y.z|latest&gt;</C>, 'No', 'Pin a specific otelcol-contrib release or pass latest.'],
        [<C>--no-start</C>, 'No', 'Install and write config without starting the service.'],
      ]}
    />
    <P>
      Re-running the command is safe and idempotent: it updates the collector if needed and backs up the previous
      config file only when the contents change.
    </P>
    <IngestAuthNote />

    <H2>2. Verify the agent</H2>
    <CodeTabs
      syncKey="init-system"
      tabs={[
        {
          label: 'systemd (most distros)',
          code: `
sudo systemctl status otelcol-contrib
sudo journalctl -u otelcol-contrib -f
curl -fsS http://127.0.0.1:13133/   # local health check`,
        },
        {
          label: 'OpenRC (Alpine)',
          code: `
sudo rc-service otelcol-contrib status
sudo tail -f /var/log/otelcol-contrib/otelcol-contrib.log
curl -fsS http://127.0.0.1:13133/`,
        },
      ]}
    />
    <P>
      Within 15–30 seconds the host appears under <C>/console/infra</C> with CPU, memory, disk, filesystem, load,
      and network charts, and syslog entries stream into <C>/console/logs</C>. Local apps on the same host can also
      send OTLP (gRPC on <C>127.0.0.1:4317</C> or HTTP on <C>127.0.0.1:4318</C>) to the agent.
    </P>

    <H2>Generated configuration</H2>
    <P>
      The installer writes <C>/etc/otelcol-contrib/config.yaml</C>. You can edit it to add database receivers
      (such as <DocLink to="postgresql">PostgreSQL</DocLink> or <DocLink to="redis">Redis</DocLink>) or extra log
      paths, then run <C>sudo systemctl restart otelcol-contrib</C>.
    </P>
    <DocCode lang="yaml" title="/etc/otelcol-contrib/config.yaml" code={GENERATED_AGENT_CONFIG} />

    <H2>Manual installation (without the script)</H2>
    <P>
      Download the package for your architecture from the{' '}
      <Ext href={OTELCOL_RELEASES}>OpenTelemetry Collector releases</Ext> page, drop the config above into{' '}
      <C>/etc/otelcol-contrib/config.yaml</C>, and start the service:
    </P>
    <CodeTabs
      syncKey="linux-pkg"
      tabs={[
        {
          label: 'Debian / Ubuntu (.deb)',
          code: `
VER=${OTELCOL_VERSION}
ARCH=$(dpkg --print-architecture)   # amd64 or arm64
curl -fsSLO "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v\${VER}/otelcol-contrib_\${VER}_linux_\${ARCH}.deb"
sudo dpkg -i "otelcol-contrib_\${VER}_linux_\${ARCH}.deb"
sudo systemctl enable --now otelcol-contrib`,
        },
        {
          label: 'RHEL / Rocky / Fedora / SUSE (.rpm)',
          code: `
VER=${OTELCOL_VERSION}
ARCH=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')
curl -fsSLO "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v\${VER}/otelcol-contrib_\${VER}_linux_\${ARCH}.rpm"
sudo rpm -Uvh "otelcol-contrib_\${VER}_linux_\${ARCH}.rpm"
sudo systemctl enable --now otelcol-contrib`,
        },
        {
          label: 'Arch / Alpine / generic (.tar.gz)',
          code: `
VER=${OTELCOL_VERSION}
ARCH=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')
curl -fsSLO "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v\${VER}/otelcol-contrib_\${VER}_linux_\${ARCH}.tar.gz"
sudo tar -xzf "otelcol-contrib_\${VER}_linux_\${ARCH}.tar.gz" -C /usr/local/bin otelcol-contrib
sudo mkdir -p /etc/otelcol-contrib /var/lib/otelcol-contrib/file_storage
# Save config.yaml into /etc/otelcol-contrib/config.yaml, then run:
/usr/local/bin/otelcol-contrib --config /etc/otelcol-contrib/config.yaml`,
        },
      ]}
    />

    <H2>Uninstall</H2>
    <DocCode
      code={`
curl -fsSL ${AGENT_SCRIPT_URL} | sudo bash -s -- --uninstall`}
    />
    <P>
      This stops and disables <C>otelcol-contrib</C>, removes the package or binary, and deletes{' '}
      <C>/etc/otelcol-contrib</C> and <C>/var/lib/otelcol-contrib</C>.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* Kubernetes agent                                                            */
/* -------------------------------------------------------------------------- */

const HELM_BASE =
  'helm upgrade --install pulsegrid ./infra/helm/pulsegrid -n pulsegrid-system --create-namespace';

const KubernetesAgent: React.FC = () => (
  <>
    <P>
      The PulseGrid Helm chart (<C>infra/helm/pulsegrid</C>) deploys an OpenTelemetry Collector{' '}
      <Strong>DaemonSet</Strong> on every node. It scrapes <C>kubeletstats</C>, tails container logs from{' '}
      <C>/var/log/pods</C>, enriches every span, metric, and log with <C>k8sattributes</C> (pod, namespace,
      deployment, node), and accepts OTLP from your workloads on ports <C>4317</C> (gRPC) and <C>4318</C> (HTTP).
    </P>

    <H2>Install with provider values</H2>
    <CodeTabs
      syncKey="k8s-provider"
      tabs={[
        {
          label: 'kind',
          code: `${HELM_BASE} \\\n  -f infra/helm/pulsegrid/values-kind.yaml`,
        },
        {
          label: 'GKE',
          code: `${HELM_BASE} \\\n  -f infra/helm/pulsegrid/values-gke.yaml \\\n  --set clusterName=my-gke-cluster`,
        },
        {
          label: 'EKS',
          code: `${HELM_BASE} \\\n  -f infra/helm/pulsegrid/values-eks.yaml \\\n  --set clusterName=my-eks-cluster`,
        },
        {
          label: 'AKS',
          code: `${HELM_BASE} \\\n  -f infra/helm/pulsegrid/values-aks.yaml \\\n  --set clusterName=my-aks-cluster`,
        },
      ]}
    />

    <H2>Spoke-only mode (send to an existing PulseGrid server)</H2>
    <P>
      Already running PulseGrid on another cluster or VM? Disable the in-cluster control plane and MCP server so
      only the collector DaemonSet runs on the spoke cluster:
    </P>
    <DocCode
      code={`
${HELM_BASE} \\
  -f infra/helm/pulsegrid/values-eks.yaml \\
  --set clusterName=prod-eu-west \\
  --set controlPlane.enabled=false \\
  --set mcpServer.enabled=false \\
  --set otelCollector.pulsegridEndpoint=https://pulsegrid.example.com`}
    />

    <H2>Point application pods at the collector</H2>
    <P>
      Workloads in the same cluster send OTLP to the DaemonSet Service. Because the collector accepts both gRPC
      and HTTP, any OpenTelemetry SDK works without extra configuration:
    </P>
    <DocCode
      lang="yaml"
      title="deployment.yaml"
      code={`
env:
  - name: OTEL_SERVICE_NAME
    value: checkout-api
  - name: OTEL_EXPORTER_OTLP_ENDPOINT
    value: http://pulsegrid-otel-collector.pulsegrid-system.svc.cluster.local:4318
  - name: OTEL_EXPORTER_OTLP_PROTOCOL
    value: http/protobuf`}
    />

    <H2>Verify</H2>
    <DocCode
      code={`
kubectl -n pulsegrid-system get ds,pods
kubectl -n pulsegrid-system logs ds/pulsegrid-otel-collector --tail=50`}
    />
    <P>
      Open <C>/console/infra</C> to see nodes, pods, restarts, and deployment change events. For full Helm
      options (Ingress, persistence, secrets) see <DocLink to="kubernetes">Install on Kubernetes</DocLink>.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* Docker                                                                      */
/* -------------------------------------------------------------------------- */

const DOCKER_OTEL_CONFIG = `
receivers:
  docker_stats:
    endpoint: unix:///var/run/docker.sock
    collection_interval: 15s
  filelog/docker:
    include:
      - /var/lib/docker/containers/*/*-json.log
    include_file_path: true
    operators:
      - type: json_parser
        timestamp:
          parse_from: attributes.time
          layout: '%Y-%m-%dT%H:%M:%S.%LZ'
      - type: move
        from: attributes.log
        to: body
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }

processors:
  batch:
    timeout: 5s

exporters:
  otlphttp:
    endpoint: https://pulsegrid.example.com
    # headers:
    #   Authorization: "Bearer pgk_your_api_key"

service:
  pipelines:
    metrics: { receivers: [docker_stats, otlp], processors: [batch], exporters: [otlphttp] }
    logs:    { receivers: [filelog/docker, otlp], processors: [batch], exporters: [otlphttp] }
    traces:  { receivers: [otlp], processors: [batch], exporters: [otlphttp] }
`;

const DockerData: React.FC = () => (
  <>
    <P>
      Collect CPU, memory, network, and block I/O metrics plus JSON container logs from every container on a
      Docker host by running the OpenTelemetry Collector Contrib container with read-only access to the Docker
      socket and container log directory.
    </P>

    <H2>1. Save the collector config</H2>
    <DocCode lang="yaml" title="otel-docker.yaml" code={DOCKER_OTEL_CONFIG} />

    <H2>2. Start the collector container</H2>
    <DocCode
      code={`
docker run -d --name pulsegrid-docker-agent --restart unless-stopped \\
  -p 127.0.0.1:4317:4317 \\
  -p 127.0.0.1:4318:4318 \\
  -v /var/run/docker.sock:/var/run/docker.sock:ro \\
  -v /var/lib/docker/containers:/var/lib/docker/containers:ro \\
  -v "$PWD/otel-docker.yaml:/etc/otelcol-contrib/config.yaml:ro" \\
  otel/opentelemetry-collector-contrib:${OTELCOL_VERSION}`}
    />
    <Callout tone="tip" title="Rootless Docker or non-root user">
      <p>
        The collector needs read permission on <C>/var/run/docker.sock</C> and{' '}
        <C>/var/lib/docker/containers</C>. Pass <C>--user 0:0</C> or add the host <C>docker</C> group ID with{' '}
        <C>--group-add $(getent group docker | cut -d: -f3)</C> if you see permission errors in{' '}
        <C>docker logs pulsegrid-docker-agent</C>.
      </p>
    </Callout>

    <H2>3. Verify</H2>
    <DocCode code="docker logs -f --tail=40 pulsegrid-docker-agent" />
    <P>
      Container metrics appear in <C>/console/infra</C> and container stdout/stderr logs flow into{' '}
      <C>/console/logs</C>.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* PostgreSQL                                                                  */
/* -------------------------------------------------------------------------- */

const PostgresqlData: React.FC = () => (
  <>
    <P>
      Use the OpenTelemetry Collector Contrib <C>postgresql</C> receiver to monitor connections, transaction
      commits/rollbacks, cache hit ratio, dead tuples, replication lag, and locks without installing a database
      extension.
    </P>

    <H2>1. Create a read-only monitoring user</H2>
    <DocCode
      lang="sql"
      code={`
CREATE ROLE pulsegrid_ro WITH LOGIN PASSWORD 'replace-with-strong-password';
GRANT pg_monitor TO pulsegrid_ro;`}
    />
    <P>
      On PostgreSQL 10+, <C>pg_monitor</C> grants read-only access to all statistics views (<C>pg_stat_database</C>,{' '}
      <C>pg_stat_bgwriter</C>, <C>pg_stat_activity</C>, <C>pg_locks</C>) without access to application tables.
    </P>

    <H2>2. Add the receiver to your collector</H2>
    <P>
      Add the <C>postgresql</C> block to <C>/etc/otelcol-contrib/config.yaml</C> (installed by the{' '}
      <DocLink to="linux-agent">Linux agent</DocLink>) or a standalone collector:
    </P>
    <DocCode
      lang="yaml"
      title="otelcol-contrib config.yaml (excerpt)"
      code={`
receivers:
  postgresql:
    endpoint: 127.0.0.1:5432
    transport: tcp
    username: pulsegrid_ro
    password: \${env:PG_MONITOR_PASSWORD}
    databases:
      - app_production
    collection_interval: 15s
    tls:
      insecure: true    # set insecure: false and ca_file in production

processors:
  batch: {}

exporters:
  otlphttp:
    endpoint: https://pulsegrid.example.com
    # headers:
    #   Authorization: "Bearer pgk_your_api_key"

service:
  pipelines:
    metrics:
      receivers: [postgresql]
      processors: [batch]
      exporters: [otlphttp]`}
    />
    <P>
      Export <C>PG_MONITOR_PASSWORD</C> in <C>/etc/otelcol-contrib/otelcol-contrib.conf</C> (chmod 600) and
      restart the collector: <C>sudo systemctl restart otelcol-contrib</C>.
    </P>

    <H2>What gets collected</H2>
    <UL>
      <li>Active, idle, and max backend connections (<C>postgresql.backends</C>)</li>
      <li>Commits, rollbacks, and deadlocks (<C>postgresql.commits</C>, <C>postgresql.rollbacks</C>)</li>
      <li>Buffer cache hits vs disk reads (<C>postgresql.blocks_read</C>)</li>
      <li>Table/index bloat and vacuum activity (<C>postgresql.rows</C>, <C>postgresql.deadlocks</C>)</li>
      <li>Database size and WAL / replication lag (<C>postgresql.db_size</C>)</li>
    </UL>
  </>
);

/* -------------------------------------------------------------------------- */
/* Redis                                                                       */
/* -------------------------------------------------------------------------- */

const RedisData: React.FC = () => (
  <>
    <P>
      Use the OpenTelemetry Collector Contrib <C>redis</C> receiver to scrape Redis <C>INFO</C> statistics —
      memory usage, hit/miss ratio, evicted keys, connected clients, command latency, and replication offset.
    </P>

    <H2>1. Configure the receiver</H2>
    <DocCode
      lang="yaml"
      title="otelcol-contrib config.yaml (excerpt)"
      code={`
receivers:
  redis:
    endpoint: 127.0.0.1:6379
    # username: pulsegrid_ro         # optional Redis 6+ ACL user
    password: \${env:REDIS_PASSWORD} # omit if Redis has no password
    collection_interval: 15s
    tls:
      insecure: true                 # set insecure: false when using TLS

processors:
  batch: {}

exporters:
  otlphttp:
    endpoint: https://pulsegrid.example.com
    # headers:
    #   Authorization: "Bearer pgk_your_api_key"

service:
  pipelines:
    metrics:
      receivers: [redis]
      processors: [batch]
      exporters: [otlphttp]`}
    />
    <H3>Least-privilege Redis 6+ ACL user (optional)</H3>
    <DocCode
      lang="text"
      code={`ACL SETUSER pulsegrid_ro on >replace-with-strong-password -@all +info +ping`}
    />

    <H2>2. Restart and verify</H2>
    <DocCode
      code={`
sudo systemctl restart otelcol-contrib
sudo journalctl -u otelcol-contrib -n 40 --no-pager`}
    />
    <P>
      Redis metrics (<C>redis.memory.used</C>, <C>redis.keyspace.hits</C>, <C>redis.keyspace.misses</C>,{' '}
      <C>redis.keys.evicted</C>, <C>redis.clients.connected</C>) appear in <C>/console/infra</C> and can be
      graphed in custom <DocLink to="dashboards">dashboards</DocLink> or alerted on.
    </P>
  </>
);

export const sendDataPages: DocPageDef[] = [
  {
    slug: 'linux-agent',
    title: 'Linux server agent',
    navTitle: 'Linux agent',
    group: 'send-data',
    description: 'One-command OpenTelemetry Collector install for host metrics, syslog, and local app forwarding.',
    keywords: ['linux', 'agent', 'hostmetrics', 'otelcol', 'otelcol-contrib', 'install.sh', 'vm', 'server', 'systemd', 'syslog', 'deb', 'rpm'],
    body: LinuxAgent,
  },
  {
    slug: 'kubernetes-agent',
    title: 'Kubernetes agent',
    navTitle: 'Kubernetes agent',
    group: 'send-data',
    description: 'Deploy the OTel Collector DaemonSet with Helm on kind, GKE, EKS, AKS, or spoke clusters.',
    keywords: ['kubernetes', 'k8s', 'daemonset', 'helm', 'kubeletstats', 'k8sattributes', 'pod logs', 'kind', 'gke', 'eks', 'aks', 'spoke', 'multi-cluster'],
    body: KubernetesAgent,
  },
  {
    slug: 'docker',
    title: 'Docker containers',
    navTitle: 'Docker',
    group: 'send-data',
    description: 'Collect container CPU, memory, network stats, and JSON logs using the OpenTelemetry Collector.',
    keywords: ['docker', 'containers', 'docker_stats', 'container logs', 'filelog', 'docker.sock'],
    body: DockerData,
  },
  {
    slug: 'postgresql',
    title: 'PostgreSQL',
    group: 'send-data',
    description: 'Scrape PostgreSQL connections, cache hits, locks, and transactions via the OTel Collector.',
    keywords: ['postgresql', 'postgres', 'pg', 'database', 'sql', 'pg_monitor', 'receiver'],
    body: PostgresqlData,
  },
  {
    slug: 'redis',
    title: 'Redis',
    group: 'send-data',
    description: 'Collect Redis memory, hit ratio, evictions, and client metrics via the OTel Collector.',
    keywords: ['redis', 'valkey', 'cache', 'memory', 'evictions', 'acl', 'receiver'],
    body: RedisData,
  },
];
