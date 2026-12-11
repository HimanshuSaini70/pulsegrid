import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BellRing,
  Bot,
  Boxes,
  Check,
  Cloud,
  ExternalLink,
  GitBranch,
  Layers,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { PricingCalculator } from '../components/landing/PricingCalculator';
import { useAuth } from '../components/AuthGate';
import { storeSessionToken } from '../components/iam/api';

interface ShowcaseService {
  name: string;
  status: 'healthy' | 'degraded' | 'error' | string;
  p95Ms: number;
  rps: number;
  errorRate: number;
}

interface ShowcasePayload {
  clusterName?: string;
  status?: string;
  servicesCount?: number;
  availabilityPct?: number;
  p95LatencyMs?: number;
  errorRatePct?: number;
  requestsPerSec?: number;
  sparkline?: number[];
  services?: ShowcaseService[];
  otlpEndpoint?: string;
}

const FALLBACK_SHOWCASE: Required<ShowcasePayload> = {
  clusterName: 'prod-us-east-1',
  status: 'healthy',
  servicesCount: 14,
  availabilityPct: 99.98,
  p95LatencyMs: 42,
  errorRatePct: 0.04,
  requestsPerSec: 3420,
  sparkline: [38, 41, 39, 44, 42, 40, 45, 43, 41, 46, 44, 42, 40, 39, 43, 42],
  services: [
    { name: 'checkout-api', status: 'healthy', p95Ms: 48, rps: 1120, errorRate: 0.02 },
    { name: 'payments-gateway', status: 'healthy', p95Ms: 61, rps: 640, errorRate: 0.05 },
    { name: 'inventory-worker', status: 'healthy', p95Ms: 29, rps: 890, errorRate: 0.01 },
    { name: 'edge-router', status: 'healthy', p95Ms: 14, rps: 3420, errorRate: 0.04 },
  ],
  otlpEndpoint: 'https://ingest.pulsegrid.io/v1/traces',
};

const CORE_FEATURES = [
  {
    title: 'Unified Logs, Traces & Metrics',
    tag: 'OpenTelemetry Native',
    description:
      'Ingest OTLP HTTP/gRPC spans, structured logs, and 10s-resolution metrics into a single correlated store. Jump from any chart spike straight to the offending trace waterfall and log lines.',
    icon: Layers,
  },
  {
    title: 'Interactive Spike Correlation',
    tag: 'Causal RCA',
    description:
      'Highlight any anomaly window to correlate latency spikes, deployment change markers, upstream dependencies, and automated log signature clusters without writing complex queries.',
    icon: GitBranch,
  },
  {
    title: 'Kubernetes Explorer',
    tag: 'Real K8s API',
    description:
      'Direct Kubernetes API and kubelet stats with zero metrics-server dependency. Inspect pods, events, pod-correlated traces, and stream live Pretty or Raw container logs.',
    icon: Boxes,
  },
  {
    title: 'Burn-Rate SLOs & 9-Channel Alerts',
    tag: 'Google SRE Model',
    description:
      'Event-based 1-minute histogram buckets across 7 burn windows (5m to 72h) paired with hysteresis-aware alert rules routing to Slack, PagerDuty, Opsgenie, Teams, Email, and Webhooks.',
    icon: BellRing,
  },
  {
    title: 'Guardrailed MCP AI SRE Copilot',
    tag: '28 MCP Tools',
    description:
      'Investigate incidents in plain English using Read-Only, Approval-Gated Plan, and Scoped Action modes backed by hard denylists, per-turn caps, and an immutable audit trail.',
    icon: Bot,
  },
  {
    title: 'Enterprise OAuth/SAML & On-Premise',
    tag: 'Zero Per-Seat Tax',
    description:
      'Native scrypt auth, Google/GitHub/Okta/Azure AD OIDC, SAML 2.0 with SP Metadata XML, custom RBAC roles, and scoped API keys—included in both Cloud and Apache-2.0 Self-Hosted.',
    icon: ShieldCheck,
  },
];

const SAAS_VS_SELFHOSTED = [
  {
    name: 'PulseGrid Cloud (SaaS)',
    badge: 'Managed · Fastest Start',
    price: '$19',
    unit: '/mo + $0.15/GB',
    description:
      'Instant multi-tenant workspace with zero host or seat fees. Start free with 25 GB/mo included—no credit card required.',
    icon: Cloud,
    points: [
      'PostgreSQL RLS tenant isolation & ClickHouse S3 tiering',
      '$0 per host, $0 per seat, $0 per custom metric',
      'All 7 prebuilt dashboards, 9 alert channels & AI Copilot',
      'OAuth2 / OIDC, SAML 2.0 SSO & scoped pgk_ API keys',
    ],
    primary: true,
  },
  {
    name: 'Self-Hosted & Enterprise BYOC',
    badge: 'Apache-2.0 · Full Sovereignty',
    price: '$0',
    unit: 'open source · BYOC $199/mo',
    description:
      'Deploy inside your own AWS, GCP, Azure VPC, or air-gapped Kubernetes cluster with zero telemetry leaving your network.',
    icon: Server,
    points: [
      'Single-command Docker Compose & Kubernetes Helm chart',
      '100% air-gapped AI SRE via local Ollama or private LLM',
      'No license keys, no telemetry phone-home, no seat caps',
      'Optional Enterprise BYOC SLA with SAML group sync',
    ],
    primary: false,
  },
];

function buildSparklinePath(values: number[], width: number, height: number): string {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 1);
  const stepX = width / (values.length - 1);
  return values
    .map((val, idx) => {
      const x = idx * stepX;
      const y = height - ((val - min) / range) * (height - 8) - 4;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [showcase, setShowcase] = useState<Required<ShowcasePayload>>(FALLBACK_SHOWCASE);
  const [isLivePreview, setIsLivePreview] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/public/showcase', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ShowcasePayload | null) => {
        if (!active || !data || typeof data !== 'object') return;
        setShowcase({
          clusterName: data.clusterName || FALLBACK_SHOWCASE.clusterName,
          status: data.status || FALLBACK_SHOWCASE.status,
          servicesCount:
            typeof data.servicesCount === 'number'
              ? data.servicesCount
              : FALLBACK_SHOWCASE.servicesCount,
          availabilityPct:
            typeof data.availabilityPct === 'number'
              ? data.availabilityPct
              : FALLBACK_SHOWCASE.availabilityPct,
          p95LatencyMs:
            typeof data.p95LatencyMs === 'number'
              ? data.p95LatencyMs
              : FALLBACK_SHOWCASE.p95LatencyMs,
          errorRatePct:
            typeof data.errorRatePct === 'number'
              ? data.errorRatePct
              : FALLBACK_SHOWCASE.errorRatePct,
          requestsPerSec:
            typeof data.requestsPerSec === 'number'
              ? data.requestsPerSec
              : FALLBACK_SHOWCASE.requestsPerSec,
          sparkline:
            Array.isArray(data.sparkline) && data.sparkline.length >= 2
              ? data.sparkline
              : FALLBACK_SHOWCASE.sparkline,
          services:
            Array.isArray(data.services) && data.services.length > 0
              ? data.services
              : FALLBACK_SHOWCASE.services,
          otlpEndpoint: data.otlpEndpoint || FALLBACK_SHOWCASE.otlpEndpoint,
        });
        setIsLivePreview(true);
      })
      .catch(() => {
        // Keep realistic fallback showcase when backend endpoint is unreachable
      });

    return () => {
      active = false;
    };
  }, []);

  const handleStartDemo = async () => {
    setDemoError(null);
    setDemoLoading(true);
    try {
      const res = await fetch('/api/auth/demo', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error('Could not start demo session');
      }
      const data = (await res.json()) as { token?: string };
      if (data.token) {
        storeSessionToken(data.token);
      }
      await refreshAuth();
      navigate('/console/overview');
    } catch {
      setDemoError('Live demo session is unavailable right now. Please sign in to continue.');
      navigate('/login');
    } finally {
      setDemoLoading(false);
    }
  };

  const sparkPath = buildSparklinePath(showcase.sparkline, 360, 72);
  const sparkArea = sparkPath ? `${sparkPath} L360,72 L0,72 Z` : '';

  return (
    <div className="min-h-screen bg-pg-bg text-pg-text">
      {/* Sticky Minimal Top Nav */}
      <header className="sticky top-0 z-40 border-b border-pg-border bg-pg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-pg-border-strong bg-pg-surface text-[var(--pg-accent)]">
              <Activity className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-pg-text">PulseGrid</span>
          </Link>

          <nav className="hidden items-center gap-7 text-xs font-medium text-pg-muted md:flex">
            <a href="#features" className="transition hover:text-pg-text">
              Product
            </a>
            <a href="#pricing" className="transition hover:text-pg-text">
              Pricing
            </a>
            <Link to="/docs" className="transition hover:text-pg-text">
              Docs
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Link
              to="/login"
              className="rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-xs font-medium text-pg-text transition hover:border-pg-border-strong hover:bg-pg-elevated"
            >
              Sign In
            </Link>
            <button
              type="button"
              disabled={demoLoading}
              onClick={() => void handleStartDemo()}
              className="pg-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium disabled:opacity-60 cursor-pointer"
            >
              <span>{demoLoading ? 'Starting…' : 'Try Live Demo'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="border-b border-pg-border py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-pg-border bg-pg-surface px-3 py-1 text-[11px] font-medium text-pg-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>OpenTelemetry-native · Apache-2.0 &amp; Managed Cloud</span>
            </div>

            <h1 className="mt-6 text-3xl font-semibold tracking-tight text-pg-text sm:text-5xl sm:leading-[1.12]">
              Full-stack observability and an AI SRE copilot—in one platform, at 1/10th the cost.
            </h1>

            <p className="mx-auto mt-5 max-w-2xl text-sm leading-relaxed text-pg-muted sm:text-base">
              Unify metrics, logs, distributed traces, Kubernetes, SLOs, and a guardrailed MCP AI
              SRE without per-host or per-seat taxes. Deploy in our cloud or self-host in minutes.
            </p>

            {demoError && (
              <p className="mt-4 text-xs text-red-400" role="alert">
                {demoError}
              </p>
            )}

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={demoLoading}
                onClick={() => void handleStartDemo()}
                className="pg-btn-primary inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium disabled:opacity-60 cursor-pointer"
              >
                <span>{demoLoading ? 'Launching Demo…' : 'Try Interactive Demo'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-lg border border-pg-border-strong bg-pg-surface px-4 py-2.5 text-sm font-medium text-pg-text transition hover:bg-pg-elevated"
              >
                Sign In to Console
              </Link>
              <Link
                to="/docs"
                className="inline-flex items-center gap-2 rounded-lg border border-pg-border bg-pg-bg px-4 py-2.5 text-sm font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
              >
                Deploy On-Premise
              </Link>
            </div>
          </div>

          {/* Live Telemetry Showcase Frame */}
          <div className="mx-auto mt-14 max-w-5xl overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-lg">
            {/* Frame Chrome */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pg-border bg-pg-elevated/70 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-pg-border-strong" />
                <span className="h-2.5 w-2.5 rounded-full bg-pg-border-strong" />
                <span className="h-2.5 w-2.5 rounded-full bg-pg-border-strong" />
                <span className="ml-2 font-mono text-[11px] text-pg-muted">
                  pulsegrid · {showcase.clusterName}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-pg-muted">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-pg-border bg-pg-surface px-2.5 py-0.5 font-mono text-[10px]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      showcase.status === 'healthy' ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  {isLivePreview ? 'Live Telemetry Preview' : 'Read-Only Preview'}
                </span>
              </div>
            </div>

            {/* Frame Body */}
            <div className="p-5 sm:p-6">
              {/* Top KPI Row */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-pg-border bg-pg-bg p-3.5">
                  <div className="text-[11px] font-medium text-pg-subtle">Active Services</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-pg-text tabular-nums">
                    {showcase.servicesCount}
                  </div>
                </div>
                <div className="rounded-lg border border-pg-border bg-pg-bg p-3.5">
                  <div className="text-[11px] font-medium text-pg-subtle">Availability</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-emerald-500 tabular-nums">
                    {showcase.availabilityPct.toFixed(2)}%
                  </div>
                </div>
                <div className="rounded-lg border border-pg-border bg-pg-bg p-3.5">
                  <div className="text-[11px] font-medium text-pg-subtle">p95 Latency</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-pg-text tabular-nums">
                    {showcase.p95LatencyMs} ms
                  </div>
                </div>
                <div className="rounded-lg border border-pg-border bg-pg-bg p-3.5">
                  <div className="text-[11px] font-medium text-pg-subtle">Error Rate</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-pg-text tabular-nums">
                    {showcase.errorRatePct.toFixed(2)}%
                  </div>
                </div>
              </div>

              {/* Sparkline + Service Table + OTLP Snippet */}
              <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Latency Sparkline + Services */}
                <div className="space-y-4 lg:col-span-7">
                  <div className="rounded-lg border border-pg-border bg-pg-bg p-4">
                    <div className="mb-3 flex items-center justify-between text-xs">
                      <span className="font-medium text-pg-text">Cluster p95 Latency (ms)</span>
                      <span className="font-mono text-[11px] text-pg-subtle tabular-nums">
                        {showcase.requestsPerSec.toLocaleString()} req/s
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 360 72"
                      className="h-18 w-full overflow-visible"
                      role="img"
                      aria-label="Cluster p95 latency sparkline"
                    >
                      <defs>
                        <linearGradient id="pg-spark-fill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--pg-accent)" stopOpacity="0.22" />
                          <stop offset="100%" stopColor="var(--pg-accent)" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      {sparkArea && <path d={sparkArea} fill="url(#pg-spark-fill)" />}
                      {sparkPath && (
                        <path
                          d={sparkPath}
                          fill="none"
                          stroke="var(--pg-accent)"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                    </svg>
                  </div>

                  <div className="overflow-hidden rounded-lg border border-pg-border bg-pg-bg">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-pg-border text-[11px] font-medium text-pg-subtle">
                          <th className="px-3.5 py-2">Service</th>
                          <th className="px-3.5 py-2 text-right">p95</th>
                          <th className="px-3.5 py-2 text-right">RPS</th>
                          <th className="px-3.5 py-2 text-right">Errors</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pg-border font-mono text-[11px]">
                        {showcase.services.slice(0, 4).map((svc) => (
                          <tr key={svc.name}>
                            <td className="px-3.5 py-2 font-sans font-medium text-pg-text">
                              <span className="inline-flex items-center gap-2">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    svc.status === 'healthy'
                                      ? 'bg-emerald-500'
                                      : svc.status === 'degraded'
                                        ? 'bg-amber-500'
                                        : 'bg-red-500'
                                  }`}
                                />
                                {svc.name}
                              </span>
                            </td>
                            <td className="px-3.5 py-2 text-right text-pg-muted tabular-nums">
                              {svc.p95Ms} ms
                            </td>
                            <td className="px-3.5 py-2 text-right text-pg-muted tabular-nums">
                              {svc.rps.toLocaleString()}
                            </td>
                            <td className="px-3.5 py-2 text-right text-pg-muted tabular-nums">
                              {svc.errorRate.toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Right: 1-Command OTLP Quick Connect Terminal */}
                <div className="flex flex-col justify-between rounded-lg border border-pg-border bg-pg-bg p-4 lg:col-span-5">
                  <div>
                    <div className="flex items-center justify-between border-b border-pg-border pb-2.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-pg-text">
                        <Terminal className="h-3.5 w-3.5 text-pg-subtle" />
                        Zero-Friction OTLP Ingest
                      </span>
                      <span className="font-mono text-[10px] text-pg-subtle">30s setup</span>
                    </div>
                    <pre className="mt-3 overflow-x-auto font-mono text-[11px] leading-relaxed text-pg-muted">
                      <code>{`# Send traces, metrics & logs via OTLP
export OTEL_SERVICE_NAME="checkout-api"
export OTEL_EXPORTER_OTLP_ENDPOINT="${showcase.otlpEndpoint}"
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer pgk_live_..."

npx @opentelemetry/auto-instrumentations-node \\
  node dist/server.js`}</code>
                    </pre>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-pg-border pt-3 text-[11px]">
                    <span className="text-pg-subtle">Node · Python · Go · Java · K8s</span>
                    <button
                      type="button"
                      disabled={demoLoading}
                      onClick={() => void handleStartDemo()}
                      className="inline-flex items-center gap-1 font-medium text-[var(--pg-accent)] hover:underline cursor-pointer"
                    >
                      <span>Open live demo</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6-Feature Architectural Grid */}
      <section id="features" className="scroll-mt-20 py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <div className="text-xs font-medium uppercase tracking-wider text-[var(--pg-accent)]">
              Architecture
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-pg-text sm:text-3xl">
              Everything your SRE team needs, engineered as one cohesive system
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted">
              No cobbled-together tools, no per-pillar billing silos, and no proprietary agents.
              Built from the ground up on OpenTelemetry, ClickHouse-ready storage, and MCP.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {CORE_FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="flex flex-col justify-between rounded-xl border border-pg-border bg-pg-surface p-5 transition hover:border-pg-border-strong"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-pg-border bg-pg-bg text-[var(--pg-accent)]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className="rounded-md border border-pg-border bg-pg-bg px-2 py-0.5 font-mono text-[10px] text-pg-subtle">
                        {feat.tag}
                      </span>
                    </div>
                    <h3 className="mt-4 text-sm font-semibold tracking-tight text-pg-text">
                      {feat.title}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-pg-muted">
                      {feat.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pricing & Interactive Calculator + SaaS vs Self-Hosted */}
      <section
        id="pricing"
        className="scroll-mt-20 border-t border-pg-border bg-pg-surface/40 py-16 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <div className="text-xs font-medium uppercase tracking-wider text-[var(--pg-accent)]">
              Transparent Pricing
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-pg-text sm:text-3xl">
              Pay for telemetry ingest—never for hosts or seats
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-pg-muted">
              Invite your entire engineering organization on day one and estimate your savings
              against Datadog, Dynatrace, and New Relic.
            </p>
          </div>

          {/* Interactive Savings Calculator */}
          <div className="mt-10">
            <PricingCalculator />
          </div>

          {/* SaaS vs Self-Hosted Comparison */}
          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2">
            {SAAS_VS_SELFHOSTED.map((plan) => {
              const Icon = plan.icon;
              return (
                <div
                  key={plan.name}
                  className={`flex flex-col justify-between rounded-xl border bg-pg-surface p-6 ${
                    plan.primary ? 'border-[var(--pg-accent-border)]' : 'border-pg-border'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-pg-border bg-pg-bg text-[var(--pg-accent)]">
                          <Icon className="h-4 w-4" />
                        </div>
                        <h3 className="text-base font-semibold text-pg-text">{plan.name}</h3>
                      </div>
                      <span className="rounded-full border border-pg-border bg-pg-bg px-2.5 py-0.5 font-mono text-[10px] text-pg-subtle">
                        {plan.badge}
                      </span>
                    </div>

                    <div className="mt-5 flex items-baseline gap-2">
                      <span className="font-mono text-3xl font-semibold text-pg-text tabular-nums">
                        {plan.price}
                      </span>
                      <span className="font-mono text-xs text-pg-subtle">{plan.unit}</span>
                    </div>

                    <p className="mt-2.5 text-xs leading-relaxed text-pg-muted">
                      {plan.description}
                    </p>

                    <ul className="mt-5 space-y-2.5 border-t border-pg-border pt-4">
                      {plan.points.map((pt) => (
                        <li key={pt} className="flex items-start gap-2 text-xs text-pg-text">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 pt-2">
                    {plan.primary ? (
                      <Link
                        to="/login"
                        className="pg-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-medium"
                      >
                        <span>Start Free in Cloud</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : (
                      <Link
                        to="/docs"
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-bg px-4 py-2.5 text-xs font-medium text-pg-text transition hover:bg-pg-elevated"
                      >
                        <span>Read Self-Hosted Docs</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Clean Footer */}
      <footer className="border-t border-pg-border bg-pg-bg py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 text-xs text-pg-subtle sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 items-center justify-center rounded-md border border-pg-border-strong bg-pg-surface text-[var(--pg-accent)]">
              <Activity className="h-3.5 w-3.5" />
            </div>
            <span className="font-semibold text-pg-text">PulseGrid</span>
            <span>· OpenTelemetry Observability &amp; AI SRE</span>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-medium text-pg-muted">
            <a href="#features" className="transition hover:text-pg-text">
              Product
            </a>
            <a href="#pricing" className="transition hover:text-pg-text">
              Pricing
            </a>
            <Link to="/docs" className="transition hover:text-pg-text">
              Docs
            </Link>
            <Link to="/login" className="transition hover:text-pg-text">
              Sign In
            </Link>
            <button
              type="button"
              onClick={() => void handleStartDemo()}
              className="transition hover:text-pg-text cursor-pointer"
            >
              Live Demo
            </button>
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
