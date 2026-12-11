import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BellRing,
  Bot,
  Boxes,
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  Plug,
  Server,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Zap,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { PricingCalculator } from '../components/landing/PricingCalculator';
import { usePulseGrid } from '../context/PulseGridContext';

interface FeatureCard {
  title: string;
  tag: string;
  description: string;
  highlights: string[];
  to: string;
  cta: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
}

const ENTERPRISE_FEATURES: FeatureCard[] = [
  {
    title: 'AI SRE Copilot (Read-Only, Plan & Action Modes)',
    tag: '28 MCP Tools',
    description:
      'Natural-language incident investigation and controlled remediation with scoped permissions, inline Approve/Reject action cards, hard denylist guardrails, and an immutable AI action audit log.',
    highlights: ['Read-Only · Plan · Action modes', 'Ollama, Gemini, OpenAI & Data-Only', 'Hard denylist & per-turn caps'],
    to: '/console/ai',
    cta: 'Open AI Copilot',
    icon: Bot,
    accentClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
  },
  {
    title: 'Grafana-Style Prebuilt & Custom Dashboards',
    tag: '7 Built-In Boards',
    description:
      '7 pre-wired operational boards and 9 panel types backed by a built-in 10s-resolution TSDB, dynamic $service and $namespace template variables, and portable JSON import/export.',
    highlights: ['9 panel types + 10s TSDB', '$service & $namespace variables', 'Clone, edit & JSON export'],
    to: '/console/dashboards',
    cta: 'Explore Dashboards',
    icon: LayoutGrid,
    accentClass: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
  },
  {
    title: 'Kubernetes Explorer & Pretty Live Pod Terminal',
    tag: 'Real K8s API',
    description:
      'Real Kubernetes API and kubelet stats with zero metrics-server requirement. Inspect pod-correlated traces, stream Pretty or Raw live pod logs, and trigger dual log downloads.',
    highlights: ['No metrics-server required', 'Pretty & Raw live pod terminal', 'Pod-to-trace correlation'],
    to: '/console',
    cta: 'Inspect Clusters',
    icon: Boxes,
    accentClass: 'text-sky-400 border-sky-500/30 bg-sky-500/10',
  },
  {
    title: 'Enterprise User Management, OAuth2 & SAML 2.0 SSO',
    tag: 'Zero Per-Seat Tax',
    description:
      'Native scrypt authentication plus Google, GitHub, Okta, Azure AD, and Keycloak OIDC & SAML 2.0 with SP Metadata XML, 5 built-in + custom RBAC roles, scoped API keys, and full audit trail.',
    highlights: ['OAuth2 / OIDC & SAML 2.0 SSO', '5 built-in + custom RBAC roles', 'Scoped pgk_ API keys & audit'],
    to: '/console/users',
    cta: 'Manage Users & SSO',
    icon: Users,
    accentClass: 'text-violet-400 border-violet-500/30 bg-violet-500/10',
  },
  {
    title: 'Google SRE SLOs & Multi-Window Burn Rates',
    tag: '7 Burn Windows',
    description:
      'Event-based 1-minute histogram buckets tracking availability and latency SLOs across 7 burn windows (5m to 72h) with automated error-budget policy tiers.',
    highlights: ['1m histogram buckets', '5m · 30m · 1h · 6h · 24h · 72h', 'Error-budget policy tiers'],
    to: '/console',
    cta: 'View SLO Matrix',
    icon: Activity,
    accentClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
  },
  {
    title: 'Stateful Alerting & 9 Notification Channels',
    tag: '9 Channels',
    description:
      'Hysteresis-aware metric and log alert rules (forSec / resolveAfterSec) routing to Slack, Teams, Discord, Google Chat, Telegram, PagerDuty, Opsgenie, Email, and HMAC Webhooks with editable silences.',
    highlights: ['Hysteresis forSec & resolveAfterSec', 'Slack, PagerDuty, Opsgenie & 6 more', 'Editable maintenance silences'],
    to: '/console',
    cta: 'Configure Alerts',
    icon: BellRing,
    accentClass: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
  },
  {
    title: 'Editable Synthetic Uptime & TLS Monitoring',
    tag: 'HTTP & TLS',
    description:
      'Real synthetic blackbox monitors with expected status ranges, keyword contains/not_contains assertions, masked custom secret headers, POST bodies, pause/resume, and TLS certificate expiry alerts.',
    highlights: ['Status range & keyword assertions', 'Masked headers & POST payloads', 'TLS expiry & pause/resume'],
    to: '/console',
    cta: 'Check Uptime',
    icon: Globe,
    accentClass: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
  },
  {
    title: 'Distributed APM Tracing & Log Patterns',
    tag: 'W3C Traceparent',
    description:
      'End-to-end W3C traceparent span waterfalls, live service dependency topology maps, automated log signature clustering, and deployment change overlays on charts and Causal RCA.',
    highlights: ['W3C traceparent waterfalls', 'Automated log pattern clustering', 'Change tracking on charts & RCA'],
    to: '/console',
    cta: 'Trace & Investigate',
    icon: GitBranch,
    accentClass: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
  },
  {
    title: 'Zero-Friction 1-Command Quick Connect',
    tag: '30-Sec Setup',
    description:
      'Auto-instrument Node.js, Python, Go, Java, Kubernetes (kind/GKE/EKS/AKS), Docker/VM hosts, and PostgreSQL/Redis in 30 seconds with live telemetry verification.',
    highlights: ['Node, Python, Go & Java OTel', 'kind / GKE / EKS / AKS ready', 'Live ingest verification check'],
    to: '/console/integrations',
    cta: 'Open Quick Connect',
    icon: Plug,
    accentClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
  },
];

const CAPABILITY_STRIP = [
  { value: '28', label: 'MCP Tools' },
  { value: '7', label: 'Prebuilt Dashboards' },
  { value: '9', label: 'Alert Channels' },
  { value: 'SSO + RBAC', label: 'OAuth2 · SAML 2.0' },
  { value: '1-Command', label: 'OTel Quick Connect' },
];

const DEPLOYMENT_MODELS = [
  {
    name: 'Pooled Multi-Tenant Cloud',
    badge: 'Fastest Start',
    subtitle: 'Instant SaaS workspace with strict tenant isolation & ultra-low storage cost.',
    icon: Cloud,
    accent: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    specs: [
      'PostgreSQL Row-Level Security (RLS) for tenant isolation',
      'ClickHouse S3 Tiered Storage for hot/warm/cold telemetry',
      'ARM64 Spot compute pools passing 85%+ savings to you',
      'Global OTLP HTTP/gRPC edge ingest with TLS 1.3',
    ],
    ctaLabel: 'Start Free Cloud',
    ctaTo: '/login',
  },
  {
    name: 'Enterprise BYOC',
    badge: 'Data Sovereignty',
    subtitle: 'Control plane managed by PulseGrid; all telemetry stays inside your VPC.',
    icon: ShieldCheck,
    accent: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
    specs: [
      'Deploys inside your AWS, GCP, or Azure VPC / private subnets',
      'Zero PII or raw logs leave your cloud account boundary',
      'SAML 2.0 SSO, custom RBAC roles, and immutable audit logs',
      'Dedicated ClickHouse + S3/GCS bucket with KMS encryption',
    ],
    ctaLabel: 'Configure Enterprise IAM',
    ctaTo: '/console/users',
  },
  {
    name: 'Self-Hosted Open Source',
    badge: 'Apache-2.0 · $0',
    subtitle: 'Run the complete stack on your own servers, Kubernetes clusters, or air-gapped VPC.',
    icon: Server,
    accent: 'text-violet-400 border-violet-500/30 bg-violet-500/10',
    specs: [
      'helm upgrade --install pulsegrid charts/pulsegrid',
      'docker compose up -d for single-node & LGTM profiles',
      'Zero license keys, zero telemetry phone-home, zero seat caps',
      'Local Ollama AI SRE Copilot for 100% air-gapped clusters',
    ],
    ctaLabel: 'Read Deployment Docs',
    ctaTo: '/docs',
  },
];

interface PricingTier {
  name: string;
  price: string;
  unit: string;
  tagline: string;
  badge?: string;
  highlighted?: boolean;
  features: string[];
  ctaLabel: string;
  ctaTo: string;
}

const PRICING_TIERS: PricingTier[] = [
  {
    name: 'Community Self-Hosted',
    price: '$0',
    unit: 'forever · Apache-2.0',
    tagline: 'Full open-source observability & AI SRE stack on your own infrastructure.',
    features: [
      'Unlimited hosts, seats, dashboards & alerts',
      '28 MCP tools + Ollama / OpenAI / Gemini Copilot',
      'Docker Compose & Kubernetes Helm charts',
      'OAuth2 / OIDC, SAML 2.0 & RBAC included',
    ],
    ctaLabel: 'Deploy Self-Hosted',
    ctaTo: '/docs',
  },
  {
    name: 'Starter Cloud',
    price: '$0',
    unit: '/month · no card required',
    tagline: 'Managed multi-tenant cloud workspace for side projects and evaluation.',
    features: [
      'Up to 25 GB/mo unified OTel ingest included',
      'Unlimited team seats & unlimited hosts',
      'All 7 prebuilt dashboards & 9 alert channels',
      'AI SRE Copilot in Read-Only & Plan modes',
    ],
    ctaLabel: 'Start Free Cloud',
    ctaTo: '/login',
  },
  {
    name: 'Pro Cloud',
    price: '$19',
    unit: '/mo flat + $0.15/GB',
    tagline: 'Predictable usage-only pricing for production engineering teams.',
    badge: 'Most Popular',
    highlighted: true,
    features: [
      '$0 per host · $0 per seat · $0 per custom metric',
      'AI SRE Copilot Read-Only, Plan & Action modes',
      '30-day hot ClickHouse + S3 cold retention',
      'Google/GitHub/Okta OIDC + scoped API keys',
    ],
    ctaLabel: 'Launch Pro Cloud',
    ctaTo: '/login',
  },
  {
    name: 'Enterprise / BYOC',
    price: '$199',
    unit: '/mo + $0.10/GB',
    tagline: 'Dedicated VPC deployment, SAML 2.0 SSO, custom RBAC & enterprise SLAs.',
    badge: 'Best at Scale',
    features: [
      'Bring Your Own Cloud (AWS / GCP / Azure VPC)',
      'SAML 2.0 SP Metadata XML + IdP group-to-role sync',
      'Custom RBAC roles, audit log export & 99.95% SLA',
      'Volume ingest discounts below $0.10/GB',
    ],
    ctaLabel: 'Configure Enterprise SSO',
    ctaTo: '/console/users',
  },
];

const COMPARISON_ROWS = [
  {
    feature: 'AI Plan / Action Guardrails',
    pulsegrid: 'Read-Only, Approval-Gated Plan & Scoped Action modes + Hard Denylist + Audit Log (28 MCP tools)',
    datadog: 'Bits AI add-on (closed SaaS, limited read/triage)',
    dynatrace: 'Davis AI (closed SaaS, proprietary workflows)',
    newrelic: 'New Relic AI (query assistant, no open MCP)',
  },
  {
    feature: 'Pricing Model',
    pulsegrid: '$19/mo + $0.15/GB ($0/host, $0/seat) or $0 Self-Hosted',
    datadog: '$23+/host + $0.10/GB ingest + $1.70/GB indexed logs',
    dynatrace: '$29+/host + $0.20/GB logs/traces + DDU meters',
    newrelic: '$49+/full-platform user + $0.35/GB ingest',
  },
  {
    feature: 'SAML / OIDC / RBAC',
    pulsegrid: 'Included: Native scrypt, OAuth2/OIDC, SAML 2.0 + SP Metadata XML, 5 built-in + custom RBAC',
    datadog: 'SAML & custom roles gated to Enterprise tiers',
    dynatrace: 'SSO & fine-grained IAM in Enterprise contracts',
    newrelic: 'SAML & custom RBAC gated to Pro/Enterprise',
  },
  {
    feature: 'K8s Live Pod Terminal',
    pulsegrid: 'Real K8s API + kubelet stats (no metrics-server) + Pretty/Raw live logs & dual download',
    datadog: 'Requires Datadog Cluster Agent DaemonSet',
    dynatrace: 'Requires OneAgent Operator on every node',
    newrelic: 'Pixie / nri-bundle agent required',
  },
  {
    feature: 'Built-In Dashboards',
    pulsegrid: '7 prebuilt boards, 9 panel types, built-in 10s TSDB, $service/$namespace vars, JSON export',
    datadog: 'Proprietary dashboard JSON (per-pillar widgets)',
    dynatrace: 'Grail notebooks & dashboards (DQL)',
    newrelic: 'NRQL dashboards (per-user seat required)',
  },
  {
    feature: 'Self-Hosted / BYOC Option',
    pulsegrid: 'Pooled Cloud, Enterprise BYOC (AWS/GCP/Azure), or 100% Air-Gapped Self-Hosted',
    datadog: 'Vendor-hosted Cloud SaaS only',
    dynatrace: 'Cloud SaaS primary; Managed requires enterprise license',
    newrelic: 'Vendor-hosted Cloud SaaS only',
  },
  {
    feature: 'OpenTelemetry Native',
    pulsegrid: '100% OTLP HTTP/gRPC native + 1-command Quick Connect (Node, Python, Go, Java, K8s)',
    datadog: 'Proprietary Datadog Agent primary; OTel secondary',
    dynatrace: 'Proprietary OneAgent primary; OTel add-on',
    newrelic: 'OTel ingested into proprietary NRDB',
  },
];

export const LandingPage: React.FC = () => {
  const { sseConnected } = usePulseGrid();

  return (
    <div className="min-h-screen bg-pg-bg text-pg-text">
      {/* Sticky SaaS Navbar */}
      <header className="sticky top-0 z-40 border-b border-pg-border bg-pg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-base font-bold tracking-tight text-pg-text">PulseGrid</span>
              <span className="hidden rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-pg-subtle sm:inline-block">
                AI SRE Cloud
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-6 text-xs font-medium text-pg-muted lg:flex">
            <a href="#features" className="transition hover:text-pg-text">
              Platform
            </a>
            <a href="#ai-sre" className="transition hover:text-pg-text">
              AI SRE
            </a>
            <a href="#enterprise" className="transition hover:text-pg-text">
              Enterprise IAM
            </a>
            <a href="#pricing" className="transition hover:text-pg-text">
              Pricing
            </a>
            <a href="#architecture" className="transition hover:text-pg-text">
              Architecture
            </a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <ThemeToggle compact />
            <Link
              to="/docs"
              className="hidden rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text sm:inline-flex"
            >
              Docs
            </Link>
            <Link
              to="/login"
              className="rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-pg-border-strong hover:bg-pg-elevated"
            >
              Sign In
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
      <section className="relative overflow-hidden border-b border-pg-border py-16 sm:py-24">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.12),transparent_60%)]" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-4xl text-center">
            <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-1 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              <Sparkles className="h-3.5 w-3.5" />
              <span>OPEN-SOURCE &amp; CLOUD SAAS · ZERO PER-SEAT TAX · 28 MCP TOOLS</span>
              {sseConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Live Engine Online
                </span>
              )}
            </div>

            <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-pg-text sm:text-5xl lg:text-6xl">
              The World&apos;s Best AI SRE Platform —{' '}
              <span className="text-emerald-400">One Stack</span> for Your Entire Organization.
            </h1>

            <p className="mx-auto mt-5 max-w-3xl text-base leading-relaxed text-pg-muted sm:text-lg">
              Replace <strong className="text-pg-text">Datadog</strong>,{' '}
              <strong className="text-pg-text">Dynatrace</strong>,{' '}
              <strong className="text-pg-text">New Relic</strong>,{' '}
              <strong className="text-pg-text">Grafana</strong>,{' '}
              <strong className="text-pg-text">PagerDuty</strong>, and{' '}
              <strong className="text-pg-text">UptimeRobot</strong> with one unified OpenTelemetry +
              AI SRE Copilot platform — at up to{' '}
              <strong className="text-emerald-400">90% lower cost</strong> with zero per-host or
              per-seat fees.
            </p>

            {/* Primary CTAs */}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/console"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
              >
                <Activity className="h-4 w-4" />
                <span>Launch Live Console</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/console/ai"
                className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-5 py-3 text-sm font-semibold text-cyan-400 transition hover:bg-cyan-500/20"
              >
                <Bot className="h-4 w-4" />
                <span>Try AI SRE Copilot</span>
              </Link>
              <a
                href="#pricing"
                className="inline-flex items-center gap-2 rounded-xl border border-pg-border bg-pg-surface px-5 py-3 text-sm font-semibold text-pg-text transition hover:border-pg-border-strong hover:bg-pg-elevated"
              >
                <Zap className="h-4 w-4 text-amber-400" />
                <span>Calculate Savings</span>
              </a>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-xl border border-pg-border bg-pg-bg px-5 py-3 text-sm font-semibold text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
              >
                <Lock className="h-4 w-4" />
                <span>Sign In / Start Free</span>
              </Link>
            </div>
          </div>

          {/* Crisp Live Platform Capability Strip */}
          <div className="mx-auto mt-12 max-w-5xl rounded-2xl border border-pg-border bg-pg-surface p-4 shadow-sm sm:p-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {CAPABILITY_STRIP.map((cap) => (
                <div
                  key={cap.label}
                  className="flex flex-col items-center justify-center rounded-xl border border-pg-border bg-pg-bg px-3 py-3 text-center"
                >
                  <span className="font-mono text-base font-bold text-emerald-400 sm:text-lg">
                    {cap.value}
                  </span>
                  <span className="mt-0.5 text-xs font-medium text-pg-muted">{cap.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Complete Enterprise Feature Matrix (9 Cards) */}
      <section id="features" className="scroll-mt-20 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-emerald-400">
              <Layers className="h-3.5 w-3.5" />
              <span>Complete Enterprise Platform</span>
            </div>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-pg-text sm:text-4xl">
              Nine Production Pillars, One Unified Control Plane
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted sm:text-base">
              Every signal — metrics, logs, traces, Kubernetes pods, synthetic uptime, Google SRE
              SLOs, alerting, IAM, and AI remediation — shares a single correlation graph and zero
              vendor lock-in.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {ENTERPRISE_FEATURES.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="group flex flex-col justify-between rounded-2xl border border-pg-border bg-pg-surface p-5 transition hover:border-pg-border-strong"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${card.accentClass}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="rounded-md border border-pg-border bg-pg-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-pg-subtle">
                        {card.tag}
                      </span>
                    </div>

                    <h3 className="mt-4 text-base font-bold tracking-tight text-pg-text">
                      {card.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-pg-muted">{card.description}</p>

                    <ul className="mt-4 space-y-1.5">
                      {card.highlights.map((item) => (
                        <li
                          key={item}
                          className="flex items-center gap-2 text-xs font-medium text-pg-text"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-5 border-t border-pg-border pt-4">
                    <Link
                      to={card.to}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 transition group-hover:gap-2"
                    >
                      <span>{card.cta}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* AI SRE Copilot & Enterprise IAM Deep-Dive Spotlights */}
      <section className="border-y border-pg-border bg-pg-surface/50 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6">
          {/* AI SRE Spotlight */}
          <div
            id="ai-sre"
            className="scroll-mt-24 grid grid-cols-1 gap-6 rounded-2xl border border-pg-border bg-pg-surface p-6 lg:grid-cols-12 lg:items-center sm:p-8"
          >
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-cyan-400">
                <Bot className="h-3.5 w-3.5" />
                <span>AI SRE Copilot &amp; MCP Engine</span>
              </div>
              <h3 className="mt-2 text-2xl font-bold tracking-tight text-pg-text sm:text-3xl">
                Autonomous Incident Triage with Enterprise Guardrails
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-pg-muted">
                Give every engineer an AI SRE powered by 28 native Model Context Protocol tools. Run
                completely offline with local Ollama or connect OpenAI and Gemini — while enforcing
                strict mode policies and an immutable audit log.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  to="/console/ai"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  <span>Try AI SRE Copilot</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  to="/console/dashboards"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-bg px-4 py-2 text-xs font-semibold text-pg-text transition hover:border-pg-border-strong"
                >
                  <span>Open Live Dashboards</span>
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-6">
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                  Mode 1
                </span>
                <div className="mt-2.5 text-sm font-bold text-pg-text">Read-Only</div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Zero mutations. Queries metrics, logs, traces, pods, SLOs, and runs Causal RCA.
                </p>
              </div>
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
                <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-400">
                  Mode 2
                </span>
                <div className="mt-2.5 text-sm font-bold text-pg-text">Plan (Approval)</div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Proposes dashboards, alert rules, silences, or SLOs with inline Approve / Reject
                  cards.
                </p>
              </div>
              <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
                <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-400">
                  Mode 3
                </span>
                <div className="mt-2.5 text-sm font-bold text-pg-text">Action (Scoped)</div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Executes inside granted write scopes with hard denylist blocks &amp; per-turn caps.
                </p>
              </div>
            </div>
          </div>

          {/* Enterprise IAM Spotlight */}
          <div
            id="enterprise"
            className="scroll-mt-24 grid grid-cols-1 gap-6 rounded-2xl border border-pg-border bg-pg-surface p-6 lg:grid-cols-12 lg:items-center sm:p-8"
          >
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-violet-400">
                <Shield className="h-3.5 w-3.5" />
                <span>Enterprise Identity &amp; Access Management</span>
              </div>
              <h3 className="mt-2 text-2xl font-bold tracking-tight text-pg-text sm:text-3xl">
                OAuth2 / OIDC, SAML 2.0 SSO &amp; Custom RBAC Without the Enterprise Tax
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-pg-muted">
                Onboard your entire engineering organization without paying $49+ per seat. Connect
                Okta, Microsoft Entra ID (Azure AD), Google Workspace, GitHub, or Keycloak with
                automated IdP group-to-role mapping and scoped automation API keys.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  to="/console/users"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  <span>Open Users &amp; SSO Console</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  to="/docs"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-bg px-4 py-2 text-xs font-semibold text-pg-text transition hover:border-pg-border-strong"
                >
                  <span>Read IAM &amp; SAML Docs</span>
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-6">
              {[
                {
                  icon: KeyRound,
                  title: 'SAML 2.0 + SP Metadata XML',
                  desc: 'One-click SP Metadata XML download, ACS callback, and IdP group-to-role sync.',
                },
                {
                  icon: Lock,
                  title: 'OAuth 2.0 / OIDC Providers',
                  desc: 'Pre-wired Google, GitHub, Okta, Azure AD, and Keycloak social & enterprise login.',
                },
                {
                  icon: Users,
                  title: '5 Built-In + Custom RBAC',
                  desc: 'Owner, Admin, SRE, Developer, Viewer — plus fine-grained custom permission roles.',
                },
                {
                  icon: Terminal,
                  title: 'Scoped pgk_ API Keys & Audit',
                  desc: 'Least-privilege CI/CD and OTel keys with full immutable authentication audit trail.',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-xl border border-pg-border bg-pg-bg p-4"
                  >
                    <Icon className="h-4 w-4 text-violet-400" />
                    <div className="mt-2 text-xs font-bold text-pg-text">{item.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-pg-muted">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* SaaS Architecture & Deployment Models */}
      <section id="architecture" className="scroll-mt-20 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-cyan-400">
              <Cpu className="h-3.5 w-3.5" />
              <span>Cloud-Native SaaS Architecture</span>
            </div>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-pg-text sm:text-4xl">
              Deploy in Our Cloud, Your VPC (BYOC), or Air-Gapped Self-Hosted
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted sm:text-base">
              Built on a three-layer architecture engineered for extreme unit economics — delivering
              sub-second queries across billions of spans without Datadog&apos;s margin markup.
            </p>
          </div>

          {/* 3-Layer Visual Flow Diagram */}
          <div className="mt-10 rounded-2xl border border-pg-border bg-pg-surface p-5 sm:p-6">
            <div className="mb-4 font-mono text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
              Three-Layer PulseGrid Data &amp; Control Plane
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl border border-emerald-500/30 bg-pg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold uppercase text-emerald-400">
                    Layer 1 · Ingest &amp; Edge
                  </span>
                  <Plug className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-2 text-sm font-bold text-pg-text">
                  OTLP HTTP/gRPC + Real K8s + Synthetics
                </div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Zero-friction 1-command collectors for Node.js, Python, Go, Java, Kubernetes API
                  &amp; kubelet stats, Docker/VM hosts, and global HTTP/TLS probes.
                </p>
              </div>

              <div className="rounded-xl border border-cyan-500/30 bg-pg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold uppercase text-cyan-400">
                    Layer 2 · Storage &amp; Isolation
                  </span>
                  <Database className="h-4 w-4 text-cyan-400" />
                </div>
                <div className="mt-2 text-sm font-bold text-pg-text">
                  PostgreSQL RLS + ClickHouse S3 Tiering
                </div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Row-Level Security isolates multi-tenant metadata while ClickHouse + S3 object
                  tiering and ARM64 Spot nodes keep telemetry storage under $0.03/GB raw cost.
                </p>
              </div>

              <div className="rounded-xl border border-violet-500/30 bg-pg-bg p-4">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold uppercase text-violet-400">
                    Layer 3 · Intelligence &amp; IAM
                  </span>
                  <ShieldCheck className="h-4 w-4 text-violet-400" />
                </div>
                <div className="mt-2 text-sm font-bold text-pg-text">
                  AI SRE Copilot (28 MCP) + SAML / RBAC
                </div>
                <p className="mt-1 text-xs leading-relaxed text-pg-muted">
                  Unified Dashboards, 7-window SLO burn rates, stateful alerting across 9 channels,
                  and guardrailed AI remediation governed by OAuth2/SAML 2.0 &amp; custom RBAC.
                </p>
              </div>
            </div>
          </div>

          {/* 3 Deployment Model Cards */}
          <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
            {DEPLOYMENT_MODELS.map((model) => {
              const Icon = model.icon;
              return (
                <div
                  key={model.name}
                  className="flex flex-col justify-between rounded-2xl border border-pg-border bg-pg-surface p-6"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div
                        className={`flex h-10 w-10 items-center justify-center rounded-xl border ${model.accent}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="rounded-full border border-pg-border bg-pg-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-pg-subtle">
                        {model.badge}
                      </span>
                    </div>
                    <h3 className="mt-4 text-lg font-bold text-pg-text">{model.name}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-pg-muted">{model.subtitle}</p>
                    <ul className="mt-4 space-y-2">
                      {model.specs.map((spec) => (
                        <li key={spec} className="flex items-start gap-2 text-xs text-pg-text">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span>{spec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 border-t border-pg-border pt-4">
                    <Link
                      to={model.ctaTo}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:underline"
                    >
                      <span>{model.ctaLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Transparent Disruptive Pricing Section */}
      <section id="pricing" className="scroll-mt-20 border-t border-pg-border bg-pg-surface/40 py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-emerald-400">
              <Zap className="h-3.5 w-3.5" />
              <span>Transparent Disruptive Pricing</span>
            </div>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-pg-text sm:text-4xl">
              Pay Only for Telemetry Ingest — Never for Hosts or Seats
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted sm:text-base">
              Invite your entire engineering, SRE, and product organization on day one. Scale to
              thousands of ephemeral Kubernetes nodes with zero surprise overages.
            </p>
          </div>

          {/* Interactive Calculator */}
          <div className="mt-10">
            <PricingCalculator />
          </div>

          {/* 4 Pricing Tier Cards */}
          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
            {PRICING_TIERS.map((tier) => (
              <div
                key={tier.name}
                className={`flex flex-col justify-between rounded-2xl border p-6 ${
                  tier.highlighted
                    ? 'border-emerald-500/50 bg-pg-surface shadow-lg shadow-emerald-500/10'
                    : 'border-pg-border bg-pg-surface'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-pg-text">{tier.name}</h3>
                    {tier.badge && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          tier.highlighted
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/40'
                            : 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/35'
                        }`}
                      >
                        {tier.badge}
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-extrabold text-pg-text">
                      {tier.price}
                    </span>
                    <span className="font-mono text-xs text-pg-subtle">{tier.unit}</span>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-pg-muted">{tier.tagline}</p>

                  <ul className="mt-5 space-y-2.5 border-t border-pg-border pt-4">
                    {tier.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2 text-xs text-pg-text">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 pt-2">
                  <Link
                    to={tier.ctaTo}
                    className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                      tier.highlighted
                        ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                        : 'border border-pg-border bg-pg-bg text-pg-text hover:border-pg-border-strong hover:bg-pg-elevated'
                    }`}
                  >
                    <span>{tier.ctaLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Enterprise Feature Comparison Table */}
      <section className="border-t border-pg-border py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Head-to-Head Comparison</span>
            </div>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-pg-text sm:text-4xl">
              PulseGrid vs. Legacy Observability Platforms
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted sm:text-base">
              Built from the ground up for OpenTelemetry, Kubernetes, Enterprise IAM, and guardrailed
              AI SRE workflows — without per-pillar billing silos.
            </p>
          </div>

          <div className="mt-8 overflow-x-auto rounded-2xl border border-pg-border bg-pg-surface">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-pg-border bg-pg-elevated/70 font-mono text-[11px] uppercase tracking-wider text-pg-subtle">
                  <th className="px-4 py-3.5">Capability</th>
                  <th className="bg-emerald-500/10 px-4 py-3.5 text-emerald-400">PulseGrid</th>
                  <th className="px-4 py-3.5">Datadog</th>
                  <th className="px-4 py-3.5">Dynatrace</th>
                  <th className="px-4 py-3.5">New Relic</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pg-border">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature} className="transition hover:bg-pg-hover">
                    <td className="px-4 py-3.5 font-semibold text-pg-text">{row.feature}</td>
                    <td className="bg-emerald-500/[0.04] px-4 py-3.5 font-medium text-pg-text">
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{row.pulsegrid}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-pg-muted">{row.datadog}</td>
                    <td className="px-4 py-3.5 text-pg-muted">{row.dynatrace}</td>
                    <td className="px-4 py-3.5 text-pg-muted">{row.newrelic}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Final CTA Banner */}
      <section className="border-t border-pg-border bg-pg-surface/60 py-14">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 sm:px-6 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-pg-text sm:text-3xl">
              Ready to Cut Your Observability Bill by Up to 90%?
            </h2>
            <p className="mt-2 text-sm text-pg-muted">
              Connect your first OpenTelemetry service or Kubernetes cluster in 30 seconds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/console/integrations"
              className="inline-flex items-center gap-1.5 rounded-xl border border-pg-border bg-pg-bg px-4 py-2.5 text-xs font-semibold text-pg-text transition hover:border-pg-border-strong"
            >
              <Plug className="h-3.5 w-3.5 text-emerald-400" />
              <span>1-Command Quick Connect</span>
            </Link>
            <Link
              to="/console"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <span>Launch Live Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {/* Clean Footer */}
      <footer className="border-t border-pg-border bg-pg-bg py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 text-xs text-pg-subtle sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Activity className="h-3.5 w-3.5" />
            </div>
            <div>
              <span className="font-bold text-pg-text">PulseGrid</span>
              <span className="ml-2 text-pg-muted">
                · Enterprise AI SRE &amp; OpenTelemetry Observability Platform
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-medium text-pg-muted">
            <Link to="/console" className="transition hover:text-pg-text">
              Console
            </Link>
            <Link to="/docs" className="transition hover:text-pg-text">
              Docs
            </Link>
            <Link to="/console/integrations" className="transition hover:text-pg-text">
              Quick Connect
            </Link>
            <Link to="/console/users" className="transition hover:text-pg-text">
              Users &amp; SSO
            </Link>
            <Link to="/console/ai" className="transition hover:text-pg-text">
              AI Copilot
            </Link>
            <Link to="/console/dashboards" className="transition hover:text-pg-text">
              Dashboards
            </Link>
            <Link to="/login" className="transition hover:text-pg-text">
              Sign In
            </Link>
            <a
              href="https://github.com/HimanshuSaini70/pulsegrid"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 transition hover:text-pg-text"
            >
              <span>GitHub</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
