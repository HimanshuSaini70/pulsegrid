import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';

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
    summary: 'The full platform under the Apache-2.0 license, running on your own infrastructure.',
    features: [
      'Every feature, nothing held back',
      'Unlimited users and hosts',
      'Docker Compose or Helm',
      'Community support on GitHub',
    ],
    cta: { kind: 'route', label: 'Install now', to: '/docs/quickstart' },
    highlighted: false,
  },
  {
    name: 'Dedicated Cloud',
    badge: 'Early access',
    price: '$299',
    priceNote: 'per month, from',
    summary:
      'A private PulseGrid instance we run for you on its own subdomain. Includes 200 GB of telemetry per month, then $0.20 per GB.',
    features: [
      'SSO with OAuth/OIDC and SAML',
      'Daily backups',
      'Email support',
      '99.5% uptime target',
      'No per-user or per-host fees',
    ],
    cta: {
      kind: 'mailto',
      label: 'Request access',
      href: 'mailto:sales@pulsegrid.io?subject=PulseGrid%20Dedicated%20Cloud',
    },
    highlighted: true,
  },
  {
    name: 'Enterprise',
    price: 'Custom',
    priceNote: 'billed annually',
    summary: 'Dedicated Cloud or self-hosted, with support and terms that fit your organization.',
    features: [
      'Volume pricing from $0.10/GB',
      '99.9% uptime SLA (Dedicated Cloud)',
      'Priority support with response-time SLAs',
      'Security review and DPA',
      'SSO/SAML and custom retention',
      'Private networking or BYOC',
    ],
    cta: {
      kind: 'mailto',
      label: 'Talk to us',
      href: 'mailto:sales@pulsegrid.io?subject=PulseGrid%20Enterprise',
    },
    highlighted: false,
  },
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

export const PricingPlans: React.FC = () => (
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
          <span className="text-sm text-pg-subtle">{plan.priceNote}</span>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-pg-muted">{plan.summary}</p>

        <ul className="mt-6 space-y-2.5 border-t border-pg-border pt-5">
          {plan.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2.5 text-sm text-pg-text">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-pg-subtle" aria-hidden="true" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>

        <div className="mt-auto pt-7">
          <PlanButton cta={plan.cta} primary={plan.highlighted} />
        </div>
      </div>
    ))}
  </div>
);

export default PricingPlans;
