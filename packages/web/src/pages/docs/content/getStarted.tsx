import React from 'react';
import { C, Callout, DocCode, DocLink, DocTable, H2, P, Strong, UL } from '../components';
import type { DocPageDef } from '../types';
import { COMPOSE, IngestAuthNote, REPO_GIT } from './shared';

const Introduction: React.FC = () => (
  <>
    <P>
      PulseGrid is a self-hosted observability platform. It receives OpenTelemetry traces, metrics, and logs over
      HTTP, turns them into a live picture of your services, and tells you when something is wrong — with uptime
      checks, SLOs, alerting, and an optional AI assistant that can read the same telemetry you do. It runs as a
      single control plane container (UI + API + OTLP receiver) plus a small MCP server, so a 2 vCPU / 4 GB VM is
      enough to get started.
    </P>

    <H2>Four core concepts</H2>
    <DocTable
      head={['Concept', 'What it is in PulseGrid']}
      rows={[
        [
          <Strong>Services</Strong>,
          <>
            Anything that reports <C>service.name</C> — an API, a worker, a database seen from its clients. PulseGrid
            derives request rate, error rate, and latency (RED metrics) per service and draws the dependency map
            from trace spans.
          </>,
        ],
        [
          <Strong>Telemetry</Strong>,
          <>
            Traces, metrics, and logs in OpenTelemetry format, sent to <C>/v1/traces</C>, <C>/v1/metrics</C>, and{' '}
            <C>/v1/logs</C>. Use the official OpenTelemetry SDKs in your apps and the OpenTelemetry Collector on your
            hosts — no proprietary agent.
          </>,
        ],
        [
          <Strong>Alerts</Strong>,
          <>
            Rules evaluated continuously against service metrics. When a rule fires, PulseGrid opens an incident and
            notifies Slack, Microsoft Teams, Discord, Google Chat, Telegram, PagerDuty, Opsgenie, email, or any
            webhook.
          </>,
        ],
        [
          <Strong>SLOs</Strong>,
          <>
            Reliability targets (for example 99.9% of requests succeed) with error budgets and multi-window burn
            rates, so you get paged for budget-threatening trends instead of single spikes.
          </>,
        ],
      ]}
    />

    <H2>How data flows</H2>
    <DocCode
      lang="text"
      code={`
your apps (OpenTelemetry SDK) ─┐
hosts (otelcol-contrib agent) ─┼──  OTLP/HTTP  ──▶  PulseGrid control plane :4101
Kubernetes (Helm DaemonSet)  ──┘                     ├─ web console + REST API
                                                     ├─ alerts, SLOs, uptime checks
                                                     └─ MCP server :4102 ──▶ AI assistants`}
    />

    <H2>Where to go next</H2>
    <UL>
      <li>
        Want to try it right now? Follow the <DocLink to="quickstart">5-minute quickstart</DocLink>.
      </li>
      <li>
        Installing on a real server? Pick your distro: <DocLink to="ubuntu">Ubuntu</DocLink>,{' '}
        <DocLink to="debian">Debian</DocLink>, <DocLink to="rhel">RHEL / Rocky / Alma</DocLink>,{' '}
        <DocLink to="fedora">Fedora</DocLink>, <DocLink to="amazon-linux">Amazon Linux</DocLink>,{' '}
        <DocLink to="suse">SUSE</DocLink>, <DocLink to="arch">Arch</DocLink>, or{' '}
        <DocLink to="alpine">Alpine</DocLink> — or use <DocLink to="kubernetes">Kubernetes</DocLink>.
      </li>
      <li>
        Instrumenting an app? Start with <DocLink to="nodejs">Node.js</DocLink>,{' '}
        <DocLink to="python">Python</DocLink>, <DocLink to="java">Java</DocLink>, <DocLink to="go">Go</DocLink>,{' '}
        <DocLink to="dotnet">.NET</DocLink>, <DocLink to="ruby">Ruby</DocLink>, <DocLink to="php">PHP</DocLink>,
        or <DocLink to="rust">Rust</DocLink>.
      </li>
    </UL>
  </>
);

const FIRST_TRACE = `
PULSEGRID=https://localhost        # or https://pulsegrid.example.com
NOW=$(date +%s%N)
curl -k -sS -X POST "$PULSEGRID/v1/traces" \\
  -H 'Content-Type: application/json' \\
  -d '{"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"quickstart-demo"}}]},"scopeSpans":[{"scope":{"name":"curl"},"spans":[{"traceId":"'"$(openssl rand -hex 16)"'","spanId":"'"$(openssl rand -hex 8)"'","name":"GET /hello","kind":2,"startTimeUnixNano":"'"$((NOW-150000000))"'","endTimeUnixNano":"'"$NOW"'","attributes":[{"key":"http.request.method","value":{"stringValue":"GET"}},{"key":"http.response.status_code","value":{"intValue":"200"}}],"status":{"code":1}}]}]}]}'
`;

const Quickstart: React.FC = () => (
  <>
    <P>
      The shortest path from a fresh Linux machine to a trace on screen. You need a machine with Docker Engine and
      the Compose plugin (any distro — see <DocLink to="ubuntu">the distro guides</DocLink> if Docker isn't
      installed yet), 2 vCPU, 4 GB RAM, and ports 80/443 free.
    </P>

    <H2>1. Start PulseGrid</H2>
    <DocCode
      code={`
git clone ${REPO_GIT}
cd pulsegrid
./deploy/on-prem/setup-onprem.sh`}
    />
    <P>
      The script writes <C>deploy/on-prem/.env.onprem</C> (mode 0600) with a random JWT secret and admin password,
      validates the Compose file, and starts three containers: Caddy (HTTPS on 80/443), the PulseGrid control
      plane, and the MCP server. At the end it prints the console URL and the owner login — copy the password.
    </P>
    <Callout tone="tip" title="Have a domain?">
      <p>
        Point an A record at the server and run <C>./deploy/on-prem/setup-onprem.sh --domain pulsegrid.example.com</C>{' '}
        instead. Caddy fetches a Let's Encrypt certificate automatically. Details in{' '}
        <DocLink to="on-prem-https">Domain &amp; automatic HTTPS</DocLink>.
      </p>
    </Callout>

    <H2>2. Open the console</H2>
    <P>
      Browse to <C>https://localhost</C> (or your domain) and sign in as <C>admin@pulsegrid.io</C> with the
      password the script printed. On localhost your browser will warn about Caddy's self-signed certificate; that
      is expected. Forgot the password? It is in <C>deploy/on-prem/.env.onprem</C> as{' '}
      <C>PULSEGRID_ADMIN_PASSWORD</C>.
    </P>

    <H2>3. Send your first trace</H2>
    <P>
      This sends one OTLP/JSON span named <C>GET /hello</C> for a service called <C>quickstart-demo</C>. Drop{' '}
      <C>-k</C> when using a real domain.
    </P>
    <DocCode code={FIRST_TRACE} />
    <P>
      The response is <C>{'{"partialSuccess":{},"ingested":1}'}</C>. Open <C>/console/traces</C> — the span is
      there, and <C>quickstart-demo</C> appears in the service list.
    </P>
    <IngestAuthNote />

    <H2>4. Send real data</H2>
    <UL>
      <li>
        Host metrics and logs from any Linux server: <DocLink to="linux-agent">one-command Linux agent</DocLink>.
      </li>
      <li>
        Application traces: pick your language under <DocLink to="nodejs">Instrument your app</DocLink>.
      </li>
      <li>
        Kubernetes clusters: <DocLink to="kubernetes-agent">Kubernetes agent</DocLink>.
      </li>
    </UL>

    <H2>Stop or remove</H2>
    <DocCode
      code={`
${COMPOSE} stop        # pause, keep everything
${COMPOSE} down        # remove containers, keep data volumes
${COMPOSE} down -v     # remove containers AND all data`}
    />
  </>
);

export const getStartedPages: DocPageDef[] = [
  {
    slug: 'introduction',
    title: 'Introduction',
    group: 'get-started',
    description: 'What PulseGrid is, how data flows, and the four concepts you will use every day.',
    keywords: ['overview', 'about', 'concepts', 'services', 'telemetry', 'alerts', 'slo', 'architecture', 'what is'],
    body: Introduction,
  },
  {
    slug: 'quickstart',
    title: 'Quickstart',
    group: 'get-started',
    description: 'Docker Compose on any Linux box, open the console, and send your first trace — in about five minutes.',
    keywords: ['getting started', 'start', 'try', 'demo', 'first trace', 'curl', 'docker compose', '5 minutes', 'setup'],
    body: Quickstart,
  },
];
