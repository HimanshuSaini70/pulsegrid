import React from 'react';
import {
  C,
  Callout,
  CodeTabs,
  DocCode,
  DocLink,
  DocTable,
  H2,
  H3,
  OL,
  P,
  Strong,
  UL,
} from '../components';
import type { DocPageDef } from '../types';

/* -------------------------------------------------------------------------- */
/* Dashboards                                                                  */
/* -------------------------------------------------------------------------- */

const DashboardsDoc: React.FC = () => (
  <>
    <P>
      PulseGrid ships a built-in 10-second-resolution time-series engine backing two prebuilt system dashboards —{' '}
      <Strong>Service Overview</Strong> and <Strong>Kubernetes Cluster</Strong> — plus an interactive panel
      builder for custom dashboards at <C>/console/dashboards</C>.
    </P>

    <H2>Built-in dashboards</H2>
    <UL>
      <li>
        <Strong>Service Overview</Strong> (<C>builtin-service-overview</C>) — RED throughput, P95 latency, error
        rate, and top endpoints filtered by <C>$service</C>.
      </li>
      <li>
        <Strong>Kubernetes Cluster</Strong> (<C>builtin-k8s-cluster</C>) — node CPU and memory saturation, pod
        restarts, and namespace capacity filtered by <C>$namespace</C>.
      </li>
    </UL>

    <H2>Custom dashboards &amp; panels</H2>
    <P>
      Click <Strong>New dashboard</Strong> (or clone any built-in dashboard) to compose <Strong>line</Strong>,{' '}
      <Strong>area</Strong>, <Strong>bar</Strong>, or <Strong>stat</Strong> panels backed by any ingested metric.
      Use template variables (<C>$service</C>, <C>$namespace</C>) and the global time range selector (5m to 6h) to
      slice every panel at once. Dashboards export and import as portable JSON.
    </P>

    <H2>Query metrics via REST API</H2>
    <DocCode
      code={`
curl -fsS -X POST https://pulsegrid.example.com/api/dashboards/query \\
  -H "Authorization: Bearer pgk_your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '{"metric":"service.p95_ms","range":"1h","agg":"avg","groupBy":["service"]}'`}
    />
  </>
);

/* -------------------------------------------------------------------------- */
/* Alerts & Notifications                                                      */
/* -------------------------------------------------------------------------- */

const AlertsNotificationsDoc: React.FC = () => (
  <>
    <P>
      Alert rules evaluate continuously against service RED metrics, host saturation, Kubernetes pod health, SLO
      burn rates, synthetic uptime checks, and log streams (<C>logErrorCount</C> and <C>logPatternCount</C>).
      Configure rules, channels, and silences at <C>/console/alerts</C>.
    </P>

    <H2>Flap-free hysteresis</H2>
    <P>
      Every rule moves through <C>pending</C> → <C>firing</C> → <C>resolved</C>. A breach stays{' '}
      <C>pending</C> until it persists for <C>forSec</C> seconds before promoting to <C>firing</C> and sending
      notifications. Recovery must hold for <C>resolveAfterSec</C> seconds before resolving, eliminating paging
      storms on transient spikes.
    </P>

    <H2>9 built-in notification channels</H2>
    <DocTable
      head={['Channel', 'Key configuration']}
      rows={[
        [<Strong>Slack</Strong>, 'Incoming Webhook URL, optional #channel override.'],
        [<Strong>Microsoft Teams</Strong>, 'Incoming Webhook or Workflows webhook URL.'],
        [<Strong>Discord</Strong>, 'Discord Webhook URL with severity-colored embeds.'],
        [<Strong>Google Chat</Strong>, 'Space Webhook URL.'],
        [<Strong>Telegram</Strong>, 'Bot Token and Chat ID.'],
        [<Strong>PagerDuty</Strong>, 'Events API v2 Routing Key (auto-triggers and auto-resolves).'],
        [<Strong>Opsgenie</Strong>, 'Alert API Key and US/EU region endpoint.'],
        [<Strong>Email (SMTP)</Strong>, 'SMTP host, port, TLS, credentials, and recipient list.'],
        [<Strong>Webhook</Strong>, 'Custom URL with optional HMAC-SHA256 signing secret.'],
      ]}
    />

    <H2>Secret substitution &amp; silences</H2>
    <P>
      Never paste raw webhook URLs or API keys into exported configs: reference environment variables using{' '}
      <C>{'${env:VAR_NAME}'}</C>. PulseGrid resolves them at delivery time and keeps secrets masked in the UI and
      API.
    </P>
    <DocCode
      lang="json"
      title="Example channel & log pattern rule"
      code={`
{
  "channel": {
    "name": "SRE Slack",
    "type": "slack",
    "config": {
      "webhookUrl": "\${env:SLACK_WEBHOOK_URL}",
      "channel": "#sre-alerts"
    }
  },
  "rule": {
    "name": "Checkout OOM / Connection Refused",
    "service": "checkout-api",
    "metric": "logPatternCount",
    "pattern": "ECONNREFUSED|OutOfMemoryError",
    "condition": ">=",
    "threshold": 3,
    "windowSec": 120,
    "forSec": 30,
    "resolveAfterSec": 90,
    "severity": "critical"
  }
}`}
    />
    <P>
      Use <Strong>Maintenance Silences</Strong> to suppress outbound notifications for a specific service or rule
      during planned deployments without disabling rule evaluation.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* SLOs                                                                        */
/* -------------------------------------------------------------------------- */

const SlosDoc: React.FC = () => (
  <>
    <P>
      Service Level Objectives at <C>/console/slo</C> track reliability targets (such as 99.9% successful
      requests or 99% under 250 ms) over a rolling window, compute remaining error budgets, and alert on burn rate
      rather than noisy single-minute blips.
    </P>

    <H2>Multi-window burn-rate alerting</H2>
    <P>
      PulseGrid follows the Google SRE multi-window, multi-burn-rate pattern:
    </P>
    <DocTable
      head={['Tier', 'Short / long window', 'Burn rate', 'Meaning']}
      rows={[
        [<Strong>Fast burn (Critical)</Strong>, '5m / 1h', '14.4x', '2% of the 30-day error budget consumed in 1 hour — page immediately.'],
        [<Strong>Slow burn (Warning)</Strong>, '30m / 6h', '6.0x', '5% of the 30-day error budget consumed in 6 hours — create a ticket.'],
      ]}
    />
    <P>
      Both the short and long windows must exceed the threshold simultaneously so an alert stops firing quickly
      once an incident is mitigated.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* Uptime                                                                      */
/* -------------------------------------------------------------------------- */

const UptimeDoc: React.FC = () => (
  <>
    <P>
      Synthetic blackbox uptime monitors at <C>/console/uptime</C> probe HTTP and HTTPS endpoints on a schedule
      from the PulseGrid control plane, verifying availability even when no real user traffic is hitting a service.
    </P>

    <H2>What each check validates</H2>
    <UL>
      <li>HTTP status code (for example <C>200</C> or <C>2xx</C>)</li>
      <li>Response latency threshold in milliseconds</li>
      <li>Optional response body substring assertion</li>
      <li>TLS certificate validity and DNS/TCP reachability</li>
    </UL>
    <P>
      Click <Strong>Run now</Strong> on any monitor to trigger an immediate live probe, or wire monitor failures
      into <DocLink to="alerts-notifications">alert rules</DocLink> so downtime pages your team automatically.
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* Investigate Spikes                                                          */
/* -------------------------------------------------------------------------- */

const InvestigateSpikesDoc: React.FC = () => (
  <>
    <P>
      When a latency or error-rate chart spikes, you should not have to copy timestamps across four tabs.
      PulseGrid supports <Strong>brush-to-correlate</Strong>: drag directly across any time-series chart to open
      the <Strong>Time Window Investigation</Strong> drawer scoped to that exact interval.
    </P>

    <H2>How to use it</H2>
    <OL>
      <li>
        Open <C>/console/overview</C> or any custom dashboard in <C>/console/dashboards</C>.
      </li>
      <li>
        Click and drag horizontally across a spike on any chart to highlight the start and end timestamps.
      </li>
      <li>
        Release the mouse to open the <Strong>Time Window Investigation</Strong> drawer.
      </li>
    </OL>

    <H2>What the drawer correlates</H2>
    <UL>
      <li>
        <Strong>Error &amp; slow traces</Strong> — spans inside the brushed window sorted by duration and error
        status, with one-click jump to the full waterfall.
      </li>
      <li>
        <Strong>Correlated logs</Strong> — <C>WARN</C> and <C>ERROR</C> log lines emitted during the exact window,
        linked to their <C>traceId</C>.
      </li>
      <li>
        <Strong>Recent change events</Strong> — Kubernetes rollouts, image updates, and config changes that landed
        immediately before the spike.
      </li>
      <li>
        <Strong>Ask AI</Strong> — hand the locked window straight to the{' '}
        <DocLink to="ai-copilot">AI Copilot</DocLink> for a root-cause summary.
      </li>
    </UL>
  </>
);

/* -------------------------------------------------------------------------- */
/* AI Copilot                                                                  */
/* -------------------------------------------------------------------------- */

const AiCopilotDoc: React.FC = () => (
  <>
    <P>
      The built-in AI SRE Copilot lives at <C>/console/ai</C> and in the floating <Strong>Ask AI</Strong> drawer
      available on every console page. It queries the exact same live traces, logs, metrics, Kubernetes pods, and
      alert incidents that you see, using either a cloud provider (Gemini or any OpenAI-compatible API) or a
      completely offline local <Strong>Ollama</Strong> model.
    </P>

    <H2>Provider configuration</H2>
    <CodeTabs
      syncKey="ai-provider"
      tabs={[
        {
          label: 'Local Ollama (offline)',
          code: `
# In deploy/on-prem/.env.onprem (with --profile local-ai):
PULSEGRID_AI_PROVIDER=ollama
PULSEGRID_AI_BASE_URL=http://ollama:11434
PULSEGRID_AI_MODEL=qwen3:4b-instruct-2507-q4_K_M`,
        },
        {
          label: 'Gemini / OpenAI-compatible',
          code: `
PULSEGRID_AI_PROVIDER=openai
PULSEGRID_AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
PULSEGRID_AI_MODEL=gemini-2.5-flash
PULSEGRID_AI_API_KEY=your-api-key`,
        },
        {
          label: 'Disabled',
          code: `PULSEGRID_AI_PROVIDER=none`,
        },
      ]}
    />

    <H2>Three safety modes</H2>
    <DocTable
      head={['Mode', 'Behavior']}
      rows={[
        [
          <Strong>Read-only (default)</Strong>,
          'Zero mutations allowed. The copilot can only call read-only observability tools (metrics, logs, traces, pods, alerts, RCA).',
        ],
        [
          <Strong>Plan (approval-gated)</Strong>,
          'Proposes write actions (create dashboard, alert rule, silence, uptime monitor, or SLO) as reviewable cards requiring explicit human Approve or Reject.',
        ],
        [
          <Strong>Action (scoped auto-run)</Strong>,
          'Executes write tools automatically within enabled permission scopes, capped at maxActionsPerTurn (default 3) per turn.',
        ],
      ]}
    />

    <H2>Permission scopes, denylist &amp; audit log</H2>
    <P>
      Enable only the write scopes you want (<C>dashboards:write</C>, <C>alerts:write</C>,{' '}
      <C>silences:write</C>, <C>uptime:write</C>, <C>slos:write</C>, <C>modules:write</C>). Destructive actions
      (deleting rules or dashboards, rotating secrets, modifying notification credentials, or shell execution) are
      enforced on a <Strong>hard denylist</Strong> and can never be called by the model.
    </P>
    <P>
      Every proposed, approved, rejected, and auto-executed action is recorded in the immutable{' '}
      <Strong>AI Action Audit Log</Strong> (<C>GET /api/ai/audit</C>).
    </P>
  </>
);

/* -------------------------------------------------------------------------- */
/* MCP Server                                                                  */
/* -------------------------------------------------------------------------- */

const McpDoc: React.FC = () => (
  <>
    <P>
      PulseGrid includes a Model Context Protocol (MCP) server exposing 28 live observability and SRE tools so
      external AI clients — <Strong>Antigravity</Strong>, <Strong>Claude Desktop</Strong>, <Strong>Cursor</Strong>,
      and <Strong>Windsurf</Strong> — can query metrics, search logs and traces, inspect Kubernetes pods, run RCA,
      and triage alerts directly from your editor.
    </P>

    <H2>Connect via Streamable HTTP (recommended)</H2>
    <P>
      In Docker Compose and Kubernetes deployments, Caddy / Ingress routes <C>/mcp</C> directly to the MCP server
      with streaming enabled. Point any MCP client at <C>https://&lt;your-pulsegrid-host&gt;/mcp</C>:
    </P>
    <CodeTabs
      syncKey="mcp-client"
      tabs={[
        {
          label: 'Antigravity / Cursor',
          lang: 'json',
          title: 'mcp_config.json / .cursor/mcp.json',
          code: `
{
  "mcpServers": {
    "pulsegrid": {
      "url": "https://pulsegrid.example.com/mcp",
      "headers": {
        "Authorization": "Bearer pgk_your_api_key"
      }
    }
  }
}`,
        },
        {
          label: 'Claude Desktop (Streamable HTTP)',
          lang: 'json',
          title: 'claude_desktop_config.json',
          code: `
{
  "mcpServers": {
    "pulsegrid": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://pulsegrid.example.com/mcp",
        "--header",
        "Authorization: Bearer pgk_your_api_key"
      ]
    }
  }
}`,
        },
        {
          label: 'Local stdio (from source)',
          lang: 'json',
          title: 'mcp_config.json',
          code: `
{
  "mcpServers": {
    "pulsegrid": {
      "command": "node",
      "args": ["/path/to/pulsegrid/packages/mcp-server/dist/index.js"],
      "env": {
        "PULSEGRID_API_URL": "http://localhost:4101"
      }
    }
  }
}`,
        },
      ]}
    />
    <Callout tone="tip" title="API key for remote MCP">
      <p>
        Create a dedicated <C>pgk_...</C> key under <DocLink to="api-keys">Administration → API keys</DocLink> so
        you can revoke or rotate MCP client access independently.
      </p>
    </Callout>

    <H2>Key tools exposed</H2>
    <DocTable
      head={['Category', 'Tools']}
      rows={[
        ['Overview & RCA', <><C>get_system_overview</C>, <C>get_service_topology</C>, <C>run_root_cause_analysis</C>, <C>get_change_events</C></>],
        ['Metrics, Traces & Logs', <><C>query_metrics</C>, <C>query_timeseries</C>, <C>search_traces</C>, <C>get_trace_details</C>, <C>search_logs</C></>],
        ['Infrastructure & K8s', <><C>get_infrastructure_inventory</C>, <C>get_kubernetes_overview</C>, <C>get_pod_details</C>, <C>get_pod_logs</C></>],
        ['Alerts, SLOs & Uptime', <><C>list_alerts</C>, <C>triage_alert</C>, <C>create_silence</C>, <C>get_slo_status</C>, <C>check_uptime_monitors</C>, <C>trigger_uptime_check</C></>],
        ['Provisioning (scoped)', <><C>list_dashboards</C>, <C>create_dashboard</C>, <C>create_alert_rule</C>, <C>create_uptime_monitor</C>, <C>create_slo</C></>],
      ]}
    />
  </>
);

export const usePulseGridPages: DocPageDef[] = [
  {
    slug: 'dashboards',
    title: 'Dashboards',
    group: 'use',
    description: 'Built-in Service Overview and Kubernetes dashboards, custom panel builder, variables, and JSON export.',
    keywords: ['dashboards', 'charts', 'panels', 'tsdb', 'variables', 'service overview', 'kubernetes', 'export'],
    body: DashboardsDoc,
  },
  {
    slug: 'alerts-notifications',
    title: 'Alerts & notifications',
    group: 'use',
    description: 'Hysteresis alert rules, log pattern alerts, maintenance silences, and 9 notification channels.',
    keywords: ['alerts', 'notifications', 'slack', 'teams', 'discord', 'google chat', 'telegram', 'pagerduty', 'opsgenie', 'email', 'smtp', 'webhook', 'hysteresis', 'silence', 'logPatternCount'],
    body: AlertsNotificationsDoc,
  },
  {
    slug: 'slos',
    title: 'SLOs & error budgets',
    navTitle: 'SLOs',
    group: 'use',
    description: 'Define availability and latency SLOs with Google SRE multi-window burn-rate alerting.',
    keywords: ['slo', 'sli', 'error budget', 'burn rate', 'availability', 'latency', 'sre'],
    body: SlosDoc,
  },
  {
    slug: 'uptime',
    title: 'Uptime monitors',
    navTitle: 'Uptime',
    group: 'use',
    description: 'Synthetic HTTP/HTTPS blackbox probes with status, latency, and body assertions.',
    keywords: ['uptime', 'synthetic', 'blackbox', 'http check', 'probe', 'availability', 'ping'],
    body: UptimeDoc,
  },
  {
    slug: 'investigate-spikes',
    title: 'Investigate spikes',
    group: 'use',
    description: 'Drag across any chart spike to open the correlated Time Window Investigation drawer.',
    keywords: ['spike', 'brush', 'correlate', 'time window', 'investigation', 'drawer', 'rca', 'root cause'],
    body: InvestigateSpikesDoc,
  },
  {
    slug: 'ai-copilot',
    title: 'AI Copilot',
    group: 'use',
    description: 'Investigate incidents with Gemini, OpenAI-compatible APIs, or local Ollama in Read-only, Plan, or Action mode.',
    keywords: ['ai', 'copilot', 'ollama', 'gemini', 'openai', 'qwen', 'read-only', 'plan', 'action', 'audit log', 'denylist'],
    body: AiCopilotDoc,
  },
  {
    slug: 'mcp',
    title: 'MCP server',
    group: 'use',
    description: 'Connect Antigravity, Claude Desktop, Cursor, or Windsurf to PulseGrid over Streamable HTTP.',
    keywords: ['mcp', 'model context protocol', 'antigravity', 'claude desktop', 'cursor', 'windsurf', 'streamable http', 'tools'],
    body: McpDoc,
  },
];
