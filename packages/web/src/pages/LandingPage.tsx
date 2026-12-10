import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Boxes,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  FileText,
  GitBranch,
  Globe,
  Layers,
  Lock,
  Network,
  Play,
  Server,
  Shield,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { CodeBlock } from '../components/CodeBlock';
import { Badge } from '../components/Badge';
import { ThemeToggle } from '../components/ThemeToggle';
import { usePulseGrid } from '../context/PulseGridContext';
import { fmt } from '../utils/format';

const DEFAULT_MODULES = [
  { id: 'metrics', name: 'Metrics & Host Telemetry', desc: 'RED/USE metrics, Linux host collector & Prometheus scrape engine', icon: Server },
  { id: 'logs', name: 'Logs & Stream Explorer', desc: 'High-cardinality structured logs correlated via traceId', icon: FileText },
  { id: 'tracing', name: 'Distributed Tracing (APM)', desc: 'OTLP HTTP/gRPC spans, service map & flame waterfall', icon: GitBranch },
  { id: 'uptime', name: 'Synthetic Uptime', desc: 'Real HTTP/TLS/DNS blackbox probes & SLA heartbeats', icon: Globe },
  { id: 'alerts', name: 'Alerting & Causal RCA', desc: 'Threshold rules, Alertmanager webhooks & Causal RCA engine', icon: AlertTriangle },
  { id: 'slo', name: 'SLOs & Error Budgets', desc: 'Multi-window 5m/1h/6h burn rates & budget policies', icon: Activity },
  { id: 'mcp', name: 'AI Agent MCP Server', desc: '14 native Model Context Protocol tools for AI SRE agents', icon: Bot },
  { id: 'ebpf', name: 'eBPF Zero-Code Profiler', desc: 'Kernel-level HTTP/gRPC/SQL capture without SDK changes', icon: Sparkles },
  { id: 'grafana', name: 'Grafana Dashboards', desc: 'Pre-provisioned LGTM & Kubernetes operational dashboards', icon: Boxes },
  { id: 'clickhouse', name: 'ClickHouse Cold Storage', desc: 'High-compression analytical OLAP telemetry backend', icon: Database },
];

const COMPARISON_ROWS = [
  {
    feature: 'Architecture',
    pulsegrid: '100% Open-Source Unified Control Plane (OTel + LGTM / ClickHouse)',
    datadog: 'Proprietary closed-source SaaS agent & storage',
    newrelic: 'Proprietary NRDB SaaS platform',
    dynatrace: 'Proprietary OneAgent & Grail SaaS',
  },
  {
    feature: 'OTel & eBPF',
    pulsegrid: 'Native OTLP HTTP/gRPC + eBPF Beyla zero-code instrumentation',
    datadog: 'Custom Datadog Agent primary; OTel secondary',
    newrelic: 'OTel supported via proprietary ingest endpoints',
    dynatrace: 'OneAgent proprietary primary; OTel add-on',
  },
  {
    feature: 'Unified Storage',
    pulsegrid: 'Correlated Metrics, Traces, Logs, Uptime & SLOs in one graph',
    datadog: 'Per-pillar billing silos (APM, Logs, Infra, RUM)',
    newrelic: 'Unified NRDB with per-GB + per-seat licensing',
    dynatrace: 'Grail lakehouse with DDU consumption',
  },
  {
    feature: 'AI Agent MCP Native',
    pulsegrid: 'Built-in 14-tool MCP Server (Antigravity, Claude, Cursor, Windsurf)',
    datadog: 'Proprietary Bits AI (SaaS tier add-on)',
    newrelic: 'Proprietary NR AI assistant',
    dynatrace: 'Davis AI (closed SaaS ecosystem)',
  },
  {
    feature: 'Synthetic Uptime',
    pulsegrid: 'Included real HTTP/TLS probe engine + 90-bar SLA history',
    datadog: 'Charged per 10k synthetic test runs',
    newrelic: 'Charged per synthetic check above free cap',
    dynatrace: 'Consumes DEM units per synthetic action',
  },
  {
    feature: 'SLO Burn Rates',
    pulsegrid: 'Native multi-window 5m/1h/6h burn-rate matrix & budget alerts',
    datadog: 'Included with Enterprise APM',
    newrelic: 'Service Levels module (tiered)',
    dynatrace: 'SLO engine (DDU metered)',
  },
  {
    feature: 'Pricing / Lock-in',
    pulsegrid: 'Apache-2.0 Open Source · Zero per-host or per-seat fees',
    datadog: '$15–$36+/host + per-GB log ingest + custom metrics fees',
    newrelic: '$99–$549/user + $0.30–$0.50/GB ingest',
    dynatrace: 'Complex host-hour + DDU enterprise contracts',
  },
  {
    feature: 'Deployment Flexibility',
    pulsegrid: 'Local binary, Docker Compose profiles, K8s Helm, Air-gapped VPC',
    datadog: 'Vendor-hosted Cloud SaaS only',
    newrelic: 'Vendor-hosted Cloud SaaS only',
    dynatrace: 'SaaS primary; Managed requires enterprise license',
  },
];

const INTEGRATIONS_LIST = [
  { name: 'Linux & Windows Host', category: 'Compute' },
  { name: 'Kubernetes & Helm', category: 'Orchestration' },
  { name: 'Docker Engine', category: 'Containers' },
  { name: 'PostgreSQL', category: 'Database' },
  { name: 'Redis Cluster', category: 'Cache' },
  { name: 'MySQL / MariaDB', category: 'Database' },
  { name: 'MongoDB', category: 'Database' },
  { name: 'Apache Kafka', category: 'Streaming' },
  { name: 'NGINX Ingress', category: 'Edge' },
  { name: 'Envoy / Istio Mesh', category: 'Service Mesh' },
  { name: 'Node.js OTel SDK', category: 'APM' },
  { name: 'Python OTel SDK', category: 'APM' },
  { name: 'Go OTel SDK', category: 'APM' },
  { name: 'Java Agent', category: 'APM' },
  { name: 'eBPF Beyla', category: 'Zero-Code' },
  { name: 'AWS CloudWatch', category: 'Cloud' },
  { name: 'GCP Monitoring', category: 'Cloud' },
  { name: 'Azure Monitor', category: 'Cloud' },
];

export const LandingPage: React.FC = () => {
  const { overview, modules, toggleModule, isModuleEnabled, sseConnected } = usePulseGrid();
  const [localToggles, setLocalToggles] = useState<Record<string, boolean>>({});
  const [busyModule, setBusyModule] = useState<string | null>(null);

  const isEnabled = (id: string) => {
    if (localToggles[id] !== undefined) return localToggles[id];
    if (modules.length > 0 || overview?.enabledModules) return isModuleEnabled(id);
    return true;
  };

  const handleToggleModule = async (id: string) => {
    const next = !isEnabled(id);
    setLocalToggles((prev) => ({ ...prev, [id]: next }));
    setBusyModule(id);
    try {
      await toggleModule(id, next);
    } catch {
      // keep optimistic UI if backend isn't up on marketing preview
    } finally {
      setBusyModule(null);
    }
  };

  return (
    <div className="min-h-screen bg-pg-bg text-zinc-100">
      {/* Sticky Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-pg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-base font-bold tracking-tight text-white">PulseGrid</span>
              <span className="hidden rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
                v1.0 OSS
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-zinc-400 md:flex">
            <a href="#features" className="transition hover:text-white">
              Features
            </a>
            <a href="#comparison" className="transition hover:text-white">
              Comparison
            </a>
            <a href="#architecture" className="transition hover:text-white">
              Architecture
            </a>
            <Link to="/docs" className="transition hover:text-white">
              Docs
            </Link>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggle compact />
            <Link
              to="/docs"
              className="hidden rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/20 hover:text-white sm:inline-flex"
            >
              Documentation
            </Link>
            <Link
              to="/console"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <span>Launch Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-white/[0.08] pg-grid-bg">
        <div className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-96 max-w-4xl rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="mx-auto max-w-4xl text-center">
            <div className="mb-6 inline-flex flex-wrap items-center justify-center gap-2.5 rounded-full border border-emerald-500/30 bg-pg-surface/90 px-3.5 py-1.5 text-xs">
              <Badge
                status={sseConnected ? 'live' : 'healthy'}
                label={sseConnected ? 'LIVE TELEMETRY STREAM' : 'OTEL + EBPF + MCP READY'}
                pulse
              />
              <span className="font-mono text-zinc-300 tabular-nums">
                {overview?.kpis
                  ? `${fmt(overview.kpis.rps, 2)} req/s · ${fmt(overview.kpis.p95LatencyMs, 0)}ms p95 · ${overview.kpis.activeHosts ?? 0} hosts`
                  : 'OTLP :4101 · Console :4100 · 14 AI MCP Tools'}
              </span>
            </div>

            <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl">
              Open-Source Enterprise{' '}
              <span className="bg-gradient-to-r from-emerald-400 via-cyan-300 to-teal-300 bg-clip-text text-transparent">
                Observability &amp; AI SRE
              </span>{' '}
              Control Plane
            </h1>

            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
              Unified Infrastructure, Kubernetes, Distributed Tracing, Log Correlation, Synthetic
              Uptime, Multi-Window SLOs, Causal Root Cause Analysis, and a native 14-tool MCP
              Server — zero vendor lock-in.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/console"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Launch Live Console</span>
              </Link>
              <Link
                to="/console/mcp"
                className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-5 py-2.5 text-sm font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
              >
                <Bot className="h-4 w-4" />
                <span>Explore MCP Studio</span>
              </Link>
              <Link
                to="/docs"
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-pg-surface px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-white/30 hover:text-white"
              >
                <Terminal className="h-4 w-4 text-emerald-400" />
                <span>Read Docs (8 Guides)</span>
              </Link>
            </div>

            {/* Copyable Quickstart Command */}
            <div className="mx-auto mt-10 max-w-2xl text-left">
              <CodeBlock
                title="Quickstart — Full Observability Stack + Live Demo Workload"
                language="bash"
                code={`git clone https://github.com/pulsegrid-io/pulsegrid.git && cd pulsegrid
npm install && npm run dev
# Or launch production Docker Compose with selective profiles:
docker compose --profile infra --profile apm --profile logs --profile mcp up -d`}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 10 Plug-and-Play Modules Interactive Grid */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-emerald-400">
              <Zap className="h-3.5 w-3.5" />
              <span>Modular Architecture</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              10 Plug-and-Play Observability Modules
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-zinc-400">
              Toggle any pillar on or off at runtime. PulseGrid dynamically adjusts collector
              pipelines, console navigation, and Docker/Helm manifests.
            </p>
          </div>
          <Link
            to="/console/modules"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:text-cyan-300"
          >
            <span>Open Module Configurator</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {DEFAULT_MODULES.map((mod) => {
            const Icon = mod.icon;
            const enabled = isEnabled(mod.id);
            return (
              <div
                key={mod.id}
                className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                  enabled
                    ? 'border-emerald-500/25 bg-pg-surface'
                    : 'border-white/[0.06] bg-pg-bg opacity-70'
                }`}
              >
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                        enabled
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-white/10 bg-white/[0.04] text-zinc-500'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <button
                      type="button"
                      disabled={busyModule === mod.id}
                      onClick={() => handleToggleModule(mod.id)}
                      aria-label={`Toggle ${mod.name}`}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                        enabled
                          ? 'border-emerald-400/40 bg-emerald-500/30'
                          : 'border-white/15 bg-zinc-800'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                          enabled
                            ? 'translate-x-4 bg-emerald-400'
                            : 'translate-x-0.5 bg-zinc-400'
                        }`}
                      />
                    </button>
                  </div>
                  <h3 className="text-sm font-semibold text-white">{mod.name}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{mod.desc}</p>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2.5">
                  <span className="font-mono text-[10px] text-zinc-500">module:{mod.id}</span>
                  <Badge status={enabled ? 'enabled' : 'disabled'} />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Enterprise Comparison Matrix */}
      <section id="comparison" className="border-y border-white/[0.08] bg-pg-surface/40 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-8">
            <div className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-cyan-400">
              <Shield className="h-3.5 w-3.5" />
              <span>Enterprise Benchmark</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              PulseGrid vs. Legacy Proprietary SaaS Platforms
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-zinc-400">
              Full-stack telemetry correlation and AI-ready MCP automation without per-host,
              per-seat, or ingest surprise invoices.
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-pg-bg">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-pg-surface text-zinc-400">
                  <th className="px-4 py-3.5 font-semibold uppercase tracking-wider">Capability</th>
                  <th className="px-4 py-3.5 font-semibold text-emerald-300 bg-emerald-500/[0.06] border-x border-emerald-500/20">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <span>PulseGrid (OSS)</span>
                    </div>
                  </th>
                  <th className="px-4 py-3.5 font-semibold">Datadog</th>
                  <th className="px-4 py-3.5 font-semibold">New Relic</th>
                  <th className="px-4 py-3.5 font-semibold">Dynatrace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5 font-semibold text-zinc-200">{row.feature}</td>
                    <td className="px-4 py-3.5 text-emerald-100 bg-emerald-500/[0.04] border-x border-emerald-500/15 font-medium">
                      {row.pulsegrid}
                    </td>
                    <td className="px-4 py-3.5 text-zinc-400">{row.datadog}</td>
                    <td className="px-4 py-3.5 text-zinc-400">{row.newrelic}</td>
                    <td className="px-4 py-3.5 text-zinc-400">{row.dynatrace}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* End-to-End Architecture Flow */}
      <section id="architecture" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mb-10">
          <div className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-emerald-400">
            <Network className="h-3.5 w-3.5" />
            <span>Telemetry Pipeline</span>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            End-to-End Architecture Flow
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {[
            {
              step: '01 · COLLECTION',
              title: 'Edge & Host Agents',
              icon: Cpu,
              accent: 'text-cyan-400 border-cyan-500/30',
              items: [
                'OTel SDKs (Node, Python, Go, Java)',
                'eBPF Beyla auto-instrumentation',
                'Host / Kubelet / cAdvisor metrics',
                'Blackbox Synthetic HTTP Probes',
              ],
            },
            {
              step: '02 · INGEST & STREAM',
              title: 'OTLP Collector Gateway',
              icon: Layers,
              accent: 'text-emerald-400 border-emerald-500/30',
              items: [
                'OTLP HTTP :4101/v1/{traces,metrics,logs}',
                'Tail-based error & slow-trace sampling',
                'PII scrubbing & attribute enrichment',
                'Real-time SSE telemetry stream',
              ],
            },
            {
              step: '03 · CORRELATION',
              title: 'Unified Storage & SRE Engine',
              icon: Database,
              accent: 'text-amber-400 border-amber-500/30',
              items: [
                'Trace-to-Log traceId correlation',
                'Multi-window 5m/1h/6h SLO burn rates',
                'Causal RCA dependency graph engine',
                'LGTM or ClickHouse enterprise storage',
              ],
            },
            {
              step: '04 · ACTION & AI SRE',
              title: 'Console & 14-Tool MCP Server',
              icon: Bot,
              accent: 'text-violet-400 border-violet-500/30',
              items: [
                'Obsidian Enterprise Control Plane UI',
                'Alertmanager / PagerDuty / Slack hooks',
                'MCP stdio/HTTP for Claude, Cursor, Windsurf',
                'Autonomous triage & remediation steps',
              ],
            },
          ].map((stage) => {
            const Icon = stage.icon;
            return (
              <div
                key={stage.step}
                className="relative flex flex-col rounded-xl border border-white/[0.08] bg-pg-surface p-5"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-zinc-500">
                    {stage.step}
                  </span>
                  <div className={`rounded-lg border bg-pg-bg p-2 ${stage.accent}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                </div>
                <h3 className="text-base font-semibold text-white">{stage.title}</h3>
                <ul className="mt-3 space-y-2 text-xs text-zinc-400">
                  {stage.items.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* 18+ Integrations Showcase */}
      <section className="border-t border-white/[0.08] bg-pg-surface/30 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-2 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-cyan-400">
                <Lock className="h-3.5 w-3.5" />
                <span>Turnkey Ecosystem</span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                18+ Pre-Wired Enterprise Integrations
              </h2>
              <p className="mt-2 text-sm text-zinc-400">
                Copy-paste YAML collectors, install commands, and live verification snippets right
                from the console.
              </p>
            </div>
            <Link
              to="/console/integrations"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pg-surface px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white"
            >
              <span>Browse All Integrations</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
            {INTEGRATIONS_LIST.map((item) => (
              <div
                key={item.name}
                className="rounded-lg border border-white/[0.07] bg-pg-bg px-3 py-2.5 transition hover:border-emerald-500/30"
              >
                <div className="text-xs font-semibold text-zinc-200">{item.name}</div>
                <div className="mt-0.5 font-mono text-[10px] text-zinc-500">{item.category}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quickstart Steps */}
      <section className="border-t border-white/[0.08] py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Up and Running in 60 Seconds
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400">
                Point any OpenTelemetry SDK to <code className="text-cyan-300">http://localhost:4101/v1/traces</code>,
                enable synthetic probes, or connect your AI coding assistant via MCP.
              </p>
              <div className="mt-6 space-y-4">
                {[
                  { n: '1', t: 'Start PulseGrid Control Plane', d: 'Runs Web UI (:4100), OTLP ingest & SSE API (:4101), and MCP server.' },
                  { n: '2', t: 'Select Modules & Integrations', d: 'Enable only the telemetry pillars your cluster needs.' },
                  { n: '3', t: 'Connect AI SRE via MCP', d: 'Paste the generated MCP JSON into Antigravity, Claude Desktop, or Cursor.' },
                ].map((s) => (
                  <div key={s.n} className="flex gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-500/40 bg-emerald-500/10 font-mono text-xs font-bold text-emerald-300">
                      {s.n}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-white">{s.t}</div>
                      <div className="text-xs text-zinc-400">{s.d}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              <CodeBlock
                title="Send Real OpenTelemetry Traces to PulseGrid"
                language="typescript"
                code={`import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

const sdk = new NodeSDK({
  serviceName: 'checkout-service',
  traceExporter: new OTLPTraceExporter({
    url: 'http://localhost:4101/v1/traces',
  }),
});

sdk.start();`}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/[0.08] bg-pg-bg py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <span className="font-semibold text-zinc-300">PulseGrid</span>
            <span>· Open-Source Enterprise Observability &amp; AI SRE Platform</span>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/docs" className="hover:text-zinc-200">
              Docs
            </Link>
            <Link to="/console" className="hover:text-zinc-200">
              Console
            </Link>
            <Link to="/console/mcp" className="hover:text-zinc-200">
              MCP Studio
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
