import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BellRing,
  Bot,
  Boxes,
  LayoutDashboard,
  Layers,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { PricingCalculator } from '../components/landing/PricingCalculator';
import { PricingPlans } from '../components/landing/PricingPlans';
import { LiveDemoPreview } from '../components/landing/LiveDemoPreview';
import { LandingFaq } from '../components/landing/LandingFaq';
import { useAuth } from '../components/AuthGate';
import { storeSessionToken } from '../components/iam/api';

const GITHUB_URL = 'https://github.com/HimanshuSaini70/pulsegrid';

interface Step {
  title: string;
  description: string;
  detail: string;
}

const STEPS: Step[] = [
  {
    title: 'Install',
    description: 'Run PulseGrid on a single server with Docker Compose, or on Kubernetes with Helm.',
    detail: 'docker compose up -d',
  },
  {
    title: 'Connect',
    description:
      'Point each app at PulseGrid with one environment variable, or install the agent on a server with one command.',
    detail: 'OTEL_EXPORTER_OTLP_ENDPOINT=…',
  },
  {
    title: 'Investigate',
    description:
      'Drag across any chart to see the traces, logs and deploys behind a spike, or ask the AI copilot what changed.',
    detail: 'Select a spike, get the why',
  },
];

interface Feature {
  title: string;
  description: string;
  icon: LucideIcon;
}

const FEATURES: Feature[] = [
  {
    title: 'Traces, logs and metrics together',
    description:
      'Built on OpenTelemetry. Send data over OTLP and move from a slow request to its logs and metrics in one click.',
    icon: Layers,
  },
  {
    title: 'Kubernetes explorer',
    description:
      'Browse clusters, pods and events, stream container logs, and see the traces running on each pod.',
    icon: Boxes,
  },
  {
    title: 'Alerts and SLOs',
    description:
      'Burn-rate alerts on your SLOs, delivered to Slack, Teams, Discord, Google Chat, Telegram, PagerDuty, Opsgenie, email or a webhook.',
    icon: BellRing,
  },
  {
    title: 'An AI copilot you control',
    description:
      'Use Gemini, any OpenAI-compatible API or a local Ollama model. Choose Read-only, Plan or Action mode; every step is recorded in an audit log. An MCP server lets your own agents query PulseGrid too.',
    icon: Bot,
  },
  {
    title: 'Dashboards and uptime checks',
    description:
      'Start with seven prebuilt dashboards, build your own, and run synthetic uptime checks against your endpoints.',
    icon: LayoutDashboard,
  },
  {
    title: 'Access control built in',
    description:
      'Native login, OAuth/OIDC and SAML 2.0 single sign-on, custom roles and scoped API keys, included in every edition.',
    icon: ShieldCheck,
  },
];

const PLATFORMS = ['Node.js', 'Python', 'Java', 'Go', '.NET', 'Ruby', 'PHP', 'Rust', 'Kubernetes', 'Docker', 'Linux'];

const LINUX_DISTROS = [
  'Ubuntu',
  'Debian',
  'RHEL',
  'Rocky',
  'AlmaLinux',
  'Fedora',
  'Amazon Linux',
  'SUSE',
  'Arch',
  'Alpine',
];

const SectionHeader: React.FC<{ eyebrow: string; title: string; description?: string; centered?: boolean }> = ({
  eyebrow,
  title,
  description,
  centered = false,
}) => (
  <div className={centered ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
    <p className="text-sm font-medium text-[var(--pg-accent)]">{eyebrow}</p>
    <h2 className="mt-2 text-2xl font-semibold tracking-tight text-pg-text sm:text-3xl">{title}</h2>
    {description && <p className="mt-3 text-base leading-relaxed text-pg-muted">{description}</p>}
  </div>
);

const Logo: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => (
  <span className="flex items-center gap-2.5">
    <span
      className={`flex items-center justify-center rounded-md border border-pg-border-strong bg-pg-surface text-[var(--pg-accent)] ${
        size === 'md' ? 'h-7 w-7' : 'h-6 w-6'
      }`}
    >
      <Activity className={size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'} aria-hidden="true" />
    </span>
    <span className="text-sm font-semibold tracking-tight text-pg-text">PulseGrid</span>
  </span>
);

const NAV_LINK = 'transition hover:text-pg-text';

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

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
      setDemoError('The live demo is unavailable right now. Please sign in to continue.');
      navigate('/login');
    } finally {
      setDemoLoading(false);
    }
  };

  const startDemo = () => void handleStartDemo();

  return (
    <div className="min-h-screen bg-pg-bg text-pg-text">
      {/* Navigation */}
      <header className="sticky top-0 z-40 border-b border-pg-border bg-pg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-10">
            <Link to="/" aria-label="PulseGrid home">
              <Logo />
            </Link>
            <nav aria-label="Primary" className="hidden items-center gap-7 text-sm text-pg-muted md:flex">
              <a href="#product" className={NAV_LINK}>
                Product
              </a>
              <Link to="/docs" className={NAV_LINK}>
                Docs
              </Link>
              <a href="#pricing" className={NAV_LINK}>
                Pricing
              </a>
              <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={NAV_LINK}>
                GitHub
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Link
              to="/login"
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-pg-muted transition hover:text-pg-text"
            >
              Sign in
            </Link>
            <button
              type="button"
              disabled={demoLoading}
              onClick={startDemo}
              className="pg-btn-primary cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-medium disabled:opacity-60"
            >
              {demoLoading ? 'Starting…' : 'Live demo'}
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="pb-20 pt-20 sm:pb-24 sm:pt-28">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-sm text-pg-subtle">Open source · Apache-2.0 · OpenTelemetry-native</p>
              <h1 className="mt-5 text-4xl font-semibold tracking-tight text-pg-text sm:text-5xl sm:leading-[1.1]">
                Observability and an AI SRE copilot in one open-source platform
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-pg-muted sm:text-lg">
                Traces, logs, metrics, Kubernetes, alerts and SLOs in one place — self-host it free,
                or let us run it for you.
              </p>

              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <button
                  type="button"
                  disabled={demoLoading}
                  onClick={startDemo}
                  className="pg-btn-primary inline-flex cursor-pointer items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium disabled:opacity-60"
                >
                  {demoLoading ? 'Starting demo…' : 'Try the live demo'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <Link
                  to="/docs/quickstart"
                  className="inline-flex items-center gap-2 rounded-lg border border-pg-border-strong bg-pg-surface px-5 py-2.5 text-sm font-medium text-pg-text transition hover:bg-pg-elevated"
                >
                  Install in 5 minutes
                </Link>
              </div>

              {demoError && (
                <p className="mt-4 text-sm text-red-400" role="alert">
                  {demoError}
                </p>
              )}
            </div>

            <div className="mx-auto mt-16 max-w-4xl">
              <LiveDemoPreview onOpenDemo={startDemo} demoLoading={demoLoading} />
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-20 border-t border-pg-border py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeader eyebrow="How it works" title="From install to answers in three steps" />
            <ol className="mt-12 grid grid-cols-1 gap-10 md:grid-cols-3 md:gap-8">
              {STEPS.map((step, idx) => (
                <li key={step.title}>
                  <div className="flex items-center gap-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border border-pg-border-strong font-mono text-xs text-pg-muted">
                      {idx + 1}
                    </span>
                    <h3 className="text-base font-semibold text-pg-text">{step.title}</h3>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-pg-muted">{step.description}</p>
                  <p className="mt-4 inline-block rounded-md border border-pg-border bg-pg-surface px-2.5 py-1 font-mono text-xs text-pg-subtle">
                    {step.detail}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Features */}
        <section id="product" className="scroll-mt-20 border-t border-pg-border py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeader
              eyebrow="Product"
              title="Everything you need to run production, in one tool"
              description="One place to see what your systems are doing, get told when something breaks, and find out why."
            />
            <div className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-pg-border bg-pg-border sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <div key={feature.title} className="bg-pg-bg p-6">
                    <Icon className="h-5 w-5 text-[var(--pg-accent)]" aria-hidden="true" />
                    <h3 className="mt-4 text-sm font-semibold text-pg-text">{feature.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-pg-muted">{feature.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Works with */}
        <section aria-labelledby="works-with" className="border-t border-pg-border py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="lg:max-w-xs">
                <h2 id="works-with" className="text-base font-semibold text-pg-text">
                  Works with your stack
                </h2>
                <p className="mt-2 text-sm text-pg-muted">
                  Any language with an OpenTelemetry SDK, plus containers and Linux servers.
                </p>
                <Link
                  to="/docs"
                  className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-[var(--pg-accent)] hover:underline"
                >
                  See install guides
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              <div className="lg:max-w-2xl">
                <ul className="flex flex-wrap gap-2">
                  {PLATFORMS.map((name) => (
                    <li
                      key={name}
                      className="rounded-full border border-pg-border bg-pg-surface px-3 py-1 text-sm text-pg-text"
                    >
                      {name}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-xs leading-relaxed text-pg-subtle">
                  Linux: {LINUX_DISTROS.join(', ')}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 border-t border-pg-border py-20 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeader
              centered
              eyebrow="Pricing"
              title="Free to self-host. Simple when we run it."
              description="No per-user or per-host fees on any plan."
            />
            <div className="mt-12">
              <PricingPlans />
            </div>
            <div className="mx-auto mt-16 max-w-4xl">
              <PricingCalculator />
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-pg-border py-20 sm:py-24">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-3">
            <div>
              <SectionHeader eyebrow="FAQ" title="Questions, answered" />
              <p className="mt-3 text-sm text-pg-muted">
                Something else?{' '}
                <a
                  href="mailto:sales@pulsegrid.io"
                  className="font-medium text-[var(--pg-accent)] hover:underline"
                >
                  Email us
                </a>{' '}
                or open a discussion on{' '}
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--pg-accent)] hover:underline"
                >
                  GitHub
                </a>
                .
              </p>
            </div>
            <div className="lg:col-span-2">
              <LandingFaq />
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-pg-border py-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 text-sm text-pg-subtle sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-col gap-2">
            <Logo size="sm" />
            <span className="text-xs">Open-source observability. Apache-2.0 licensed.</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-pg-muted">
            <Link to="/docs" className={NAV_LINK}>
              Docs
            </Link>
            <a href="#pricing" className={NAV_LINK}>
              Pricing
            </a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={NAV_LINK}>
              GitHub
            </a>
            <a href="mailto:sales@pulsegrid.io" className={NAV_LINK}>
              Contact
            </a>
            <Link to="/login" className={NAV_LINK}>
              Sign in
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
