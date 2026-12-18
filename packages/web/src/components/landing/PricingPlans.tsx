import React from 'react';
import { Link } from 'react-router-dom';
import { Check, Minus } from 'lucide-react';

type PlanCta =
  | { kind: 'route'; label: string; to: string }
  | { kind: 'mailto'; label: string; href: string };

interface Plan {
  name: string;
  badge?: string;
  price: string;
  priceNote: string;
  summary: string;
  features: string[];
  cta: PlanCta;
  highlighted: boolean;
}

const PLANS: Plan[] = [
  {
    name: 'Community',
    price: '$0',
    priceNote: 'self-hosted, forever',
    summary: 'Core OpenTelemetry observability for individual developers, homelabs, and small teams.',
    features: [
      'Metrics, logs, traces & Kubernetes explorer',
      'Up to 5 users · unlimited hosts',
      '15-day retention (single-node)',
      '3 prebuilt dashboards + custom boards',
      'Slack, Email & Webhook alerting',
      'AI Copilot (Read-Only, BYO key / Ollama)',
    ],
    cta: { kind: 'route', label: 'Install free', to: '/docs/quickstart' },
    highlighted: false,
  },
  {
    name: 'SaaS Cloud',
    badge: 'Most popular',
    price: '$299',
    priceNote: 'per month · incl. 200 GB',
    summary:
      'A managed, dedicated PulseGrid instance on your subdomain. Then $0.20/GB — zero per-user or per-host fees.',
    features: [
      'Everything in Community, plus:',
      'Unlimited users & hosts · 30-day retention',
      'OAuth 2.0 / OIDC SSO (Google, GitHub, Okta)',
      'All 9 alert channels (Teams, PagerDuty, Opsgenie)',
      'AI Copilot Plan Mode (approval-gated actions)',
      'PII & secret redaction · daily backups · 99.5% target',
    ],
    cta: {
      kind: 'mailto',
      label: 'Start SaaS Cloud',
      href: 'mailto:sales@pulsegrid.io?subject=PulseGrid%20SaaS%20Cloud',
    },
    highlighted: true,
  },
  {
    name: 'Enterprise',
    price: 'Custom',
    priceNote: 'billed annually',
    summary:
      'For regulated or large organizations requiring SAML SSO, compliance controls, AI automation, and SLAs.',
    features: [
      'Everything in SaaS Cloud, plus:',
      'Volume pricing from $0.10/GB · up to 10-yr retention',
      'SAML 2.0 SSO, enforcement & custom RBAC roles',
      'Legal Hold & SOC 2 / ISO / GDPR / HIPAA / PCI exports',
      'AI Copilot Scoped Action Mode + immutable audit log',
      'BYOC / Private VPC / Air-gapped · 99.9% SLA',
    ],
    cta: {
      kind: 'mailto',
      label: 'Talk to sales',
      href: 'mailto:sales@pulsegrid.io?subject=PulseGrid%20Enterprise',
    },
    highlighted: false,
  },
];

type CellValue = boolean | string;

interface CompareRow {
  label: string;
  community: CellValue;
  cloud: CellValue;
  enterprise: CellValue;
}

const COMPARE_ROWS: CompareRow[] = [
  { label: 'Logs, traces, metrics & K8s explorer', community: true, cloud: true, enterprise: true },
  { label: 'Interactive spike correlation drawer', community: true, cloud: true, enterprise: true },
  { label: 'Users / seats', community: 'Up to 5', cloud: 'Unlimited', enterprise: 'Unlimited' },
  { label: 'Telemetry retention', community: '15 days', cloud: '30 days', enterprise: 'Custom (up to 10 yrs)' },
  { label: 'Prebuilt dashboards', community: '3 included', cloud: 'All 7 + custom', enterprise: 'All 7 + custom' },
  { label: 'Alert channels', community: 'Slack, Email, Webhook', cloud: 'All 9 providers', enterprise: 'All 9 providers' },
  { label: 'AI SRE Copilot modes', community: 'Read-Only', cloud: 'Read-Only + Plan', enterprise: 'Read-Only + Plan + Action' },
  { label: 'OAuth 2.0 / OIDC SSO', community: false, cloud: true, enterprise: true },
  { label: 'SAML 2.0 SSO & SSO enforcement', community: false, cloud: false, enterprise: true },
  { label: 'Custom RBAC roles & scoped API keys', community: 'Basic keys', cloud: 'Scoped keys', enterprise: 'Full RBAC + keys' },
  { label: 'PII & secret redaction', community: false, cloud: true, enterprise: true },
  { label: 'Legal Hold & 5-framework compliance export', community: false, cloud: false, enterprise: true },
  { label: 'Deployment', community: 'Self-hosted', cloud: 'Managed Dedicated', enterprise: 'Dedicated / BYOC / Air-gap' },
  { label: 'Support & uptime SLA', community: 'GitHub community', cloud: 'Email · 99.5% target', enterprise: 'Priority · 99.9% SLA' },
];

const CTA_PRIMARY =
  'pg-btn-primary inline-flex w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium';
const CTA_SECONDARY =
  'inline-flex w-full items-center justify-center rounded-lg border border-pg-border-strong bg-pg-bg px-4 py-2.5 text-sm font-medium text-pg-text transition hover:bg-pg-hover';

const PlanButton: React.FC<{ cta: PlanCta; primary: boolean }> = ({ cta, primary }) => {
  const className = primary ? CTA_PRIMARY : CTA_SECONDARY;
  if (cta.kind === 'route') {
    return (
      <Link to={cta.to} className={className}>
        {cta.label}
      </Link>
    );
  }
  return (
    <a href={cta.href} className={className}>
      {cta.label}
    </a>
  );
};

const MatrixCell: React.FC<{ value: CellValue; highlight?: boolean }> = ({ value, highlight }) => {
  if (value === true) {
    return (
      <span className="inline-flex items-center justify-center" aria-label="Included">
        <Check
          className={`h-4 w-4 ${highlight ? 'text-[var(--pg-accent)]' : 'text-pg-text'}`}
          aria-hidden="true"
        />
      </span>
    );
  }
  if (value === false) {
    return (
      <span className="inline-flex items-center justify-center" aria-label="Not included">
        <Minus className="h-4 w-4 text-pg-subtle" aria-hidden="true" />
      </span>
    );
  }
  return <span className={`text-xs ${highlight ? 'font-medium text-pg-text' : 'text-pg-muted'}`}>{value}</span>;
};

export const PricingPlans: React.FC = () => (
  <div className="space-y-10">
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      {PLANS.map((plan) => (
        <div
          key={plan.name}
          className={`flex flex-col rounded-xl border bg-pg-surface p-6 ${
            plan.highlighted ? 'border-[var(--pg-accent-border)]' : 'border-pg-border'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-pg-text">{plan.name}</h3>
            {plan.badge && (
              <span className="rounded-full border border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--pg-accent)]">
                {plan.badge}
              </span>
            )}
          </div>

          <div className="mt-5 flex items-baseline gap-2">
            <span className="text-3xl font-semibold tracking-tight text-pg-text tabular-nums">
              {plan.price}
            </span>
            <span className="text-xs text-pg-muted">{plan.priceNote}</span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-pg-muted">{plan.summary}</p>

          <ul className="mt-6 flex-1 space-y-2.5 border-t border-pg-border pt-5">
            {plan.features.map((feature) => (
              <li key={feature} className="flex items-start gap-2.5 text-sm text-pg-text">
                <Check
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--pg-accent)]"
                  aria-hidden="true"
                />
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6">
            <PlanButton cta={plan.cta} primary={plan.highlighted} />
          </div>
        </div>
      ))}
    </div>

    {/* Compact side-by-side edition comparison */}
    <div className="overflow-hidden rounded-xl border border-pg-border bg-pg-surface">
      <div className="border-b border-pg-border px-5 py-3.5">
        <h3 className="text-sm font-semibold text-pg-text">Compare editions</h3>
        <p className="mt-0.5 text-xs text-pg-muted">
          Start free on Community, upgrade to SaaS Cloud as your team grows, or unlock full governance on Enterprise.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-pg-border bg-pg-elevated/40 text-xs font-medium text-pg-muted">
              <th className="px-5 py-3">Capability</th>
              <th className="px-4 py-3 text-center">Community</th>
              <th className="px-4 py-3 text-center text-pg-text">SaaS Cloud</th>
              <th className="px-4 py-3 text-center">Enterprise</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pg-border">
            {COMPARE_ROWS.map((row) => (
              <tr key={row.label} className="hover:bg-pg-hover/60">
                <td className="px-5 py-2.5 text-xs font-medium text-pg-text">{row.label}</td>
                <td className="px-4 py-2.5 text-center">
                  <MatrixCell value={row.community} />
                </td>
                <td className="px-4 py-2.5 text-center bg-[var(--pg-accent-soft)]/30">
                  <MatrixCell value={row.cloud} highlight />
                </td>
                <td className="px-4 py-2.5 text-center">
                  <MatrixCell value={row.enterprise} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  </div>
);

export default PricingPlans;
