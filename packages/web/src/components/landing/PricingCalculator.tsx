import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Calculator, CheckCircle2, Server, Sparkles, TrendingDown, Users, HardDrive } from 'lucide-react';

interface Preset {
  label: string;
  hosts: number;
  gb: number;
  seats: number;
}

const PRESETS: Preset[] = [
  { label: 'Startup', hosts: 15, gb: 200, seats: 10 },
  { label: 'Growth', hosts: 50, gb: 500, seats: 25 },
  { label: 'Scale-Up', hosts: 150, gb: 2500, seats: 80 },
  { label: 'Enterprise', hosts: 400, gb: 8000, seats: 200 },
];

const formatUsd = (amount: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));

export const PricingCalculator: React.FC = () => {
  const [hosts, setHosts] = useState<number>(50);
  const [gb, setGb] = useState<number>(500);
  const [seats, setSeats] = useState<number>(25);

  const calc = useMemo(() => {
    const pulsePro = 19 + gb * 0.15;
    const pulseEnterprise = 199 + gb * 0.10;
    const datadog = hosts * 23 + gb * 0.10 + gb * 1.70;
    const dynatrace = hosts * 29 + gb * 0.20;
    const newRelic = seats * 49 + gb * 0.35;

    const legacyAvg = (datadog + dynatrace + newRelic) / 3;
    const bestPulse = Math.min(pulsePro, pulseEnterprise);
    const annualSavingsVsAvg = Math.max(0, (legacyAvg - pulsePro) * 12);
    const annualSavingsVsDatadog = Math.max(0, (datadog - pulsePro) * 12);
    const reductionPctVsAvg = legacyAvg > 0 ? Math.round(((legacyAvg - pulsePro) / legacyAvg) * 100) : 0;
    const reductionPctVsDatadog = datadog > 0 ? Math.round(((datadog - pulsePro) / datadog) * 100) : 0;
    const maxMonthly = Math.max(pulsePro, pulseEnterprise, datadog, dynatrace, newRelic, 1);

    const rows = [
      {
        id: 'pulsegrid-pro',
        name: 'PulseGrid Pro Cloud',
        badge: 'Zero Host / Seat Tax',
        formula: '$19/mo flat + $0.15/GB ($0/host, $0/seat)',
        monthly: pulsePro,
        isPulseGrid: true,
        barClass: 'bg-emerald-500',
        textClass: 'text-emerald-400',
      },
      {
        id: 'pulsegrid-enterprise',
        name: 'PulseGrid Enterprise / BYOC',
        badge: 'SAML 2.0 · Custom RBAC · VPC',
        formula: '$199/mo + $0.10/GB ($0/host, $0/seat)',
        monthly: pulseEnterprise,
        isPulseGrid: true,
        barClass: 'bg-cyan-500',
        textClass: 'text-cyan-400',
      },
      {
        id: 'newrelic',
        name: 'New Relic (est.)',
        badge: 'Per-Seat Tax',
        formula: '$49/full-platform user + $0.35/GB',
        monthly: newRelic,
        isPulseGrid: false,
        barClass: 'bg-amber-500/80',
        textClass: 'text-pg-muted',
      },
      {
        id: 'dynatrace',
        name: 'Dynatrace (est.)',
        badge: 'Per-Host Tax',
        formula: '$29/host + $0.20/GB logs/traces',
        monthly: dynatrace,
        isPulseGrid: false,
        barClass: 'bg-orange-500/80',
        textClass: 'text-pg-muted',
      },
      {
        id: 'datadog',
        name: 'Datadog (est.)',
        badge: 'Host + Indexed Log Tax',
        formula: '$23/host + $0.10/GB ingest + $1.70/GB indexed logs',
        monthly: datadog,
        isPulseGrid: false,
        barClass: 'bg-rose-500/80',
        textClass: 'text-pg-muted',
      },
    ];

    return {
      pulsePro,
      pulseEnterprise,
      bestPulse,
      datadog,
      dynatrace,
      newRelic,
      legacyAvg,
      annualSavingsVsAvg,
      annualSavingsVsDatadog,
      reductionPctVsAvg,
      reductionPctVsDatadog,
      maxMonthly,
      rows,
    };
  }, [hosts, gb, seats]);

  return (
    <div className="rounded-2xl border border-pg-border bg-pg-surface p-5 shadow-xl sm:p-7">
      {/* Header & Presets */}
      <div className="flex flex-col gap-4 border-b border-pg-border pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <Calculator className="h-3.5 w-3.5" />
            <span>Interactive SaaS Cost &amp; Savings Calculator</span>
          </div>
          <h3 className="mt-1.5 text-xl font-bold tracking-tight text-pg-text sm:text-2xl">
            See How Much You Save Without Per-Host or Per-Seat Taxes
          </h3>
          <p className="mt-1 text-xs text-pg-muted sm:text-sm">
            Drag the sliders to match your production fleet and compare monthly and annual spend in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((preset) => {
            const active = hosts === preset.hosts && gb === preset.gb && seats === preset.seats;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setHosts(preset.hosts);
                  setGb(preset.gb);
                  setSeats(preset.seats);
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                    : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sliders + Highlight Card */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls */}
        <div className="space-y-5 lg:col-span-5">
          {/* Hosts / K8s Nodes */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pg-calc-hosts"
                className="flex items-center gap-2 text-xs font-semibold text-pg-text"
              >
                <Server className="h-3.5 w-3.5 text-emerald-400" />
                <span>Hosts / K8s Nodes</span>
              </label>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-bold text-emerald-400">
                {hosts.toLocaleString()} nodes
              </span>
            </div>
            <input
              id="pg-calc-hosts"
              type="range"
              min={5}
              max={500}
              step={5}
              value={hosts}
              onChange={(e) => setHosts(Number(e.target.value))}
              className="mt-3 h-2 w-full cursor-pointer appearance-none rounded-lg bg-pg-elevated accent-emerald-500"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-pg-subtle">
              <span>5</span>
              <span>125</span>
              <span>250</span>
              <span>500</span>
            </div>
          </div>

          {/* Monthly Telemetry Ingest (GB) */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pg-calc-gb"
                className="flex items-center gap-2 text-xs font-semibold text-pg-text"
              >
                <HardDrive className="h-3.5 w-3.5 text-cyan-400" />
                <span>Monthly Telemetry Ingest (GB)</span>
              </label>
              <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-xs font-bold text-cyan-400">
                {gb.toLocaleString()} GB / mo
              </span>
            </div>
            <input
              id="pg-calc-gb"
              type="range"
              min={50}
              max={10000}
              step={50}
              value={gb}
              onChange={(e) => setGb(Number(e.target.value))}
              className="mt-3 h-2 w-full cursor-pointer appearance-none rounded-lg bg-pg-elevated accent-cyan-500"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-pg-subtle">
              <span>50 GB</span>
              <span>2,500 GB</span>
              <span>5,000 GB</span>
              <span>10,000 GB</span>
            </div>
          </div>

          {/* Team Seats */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pg-calc-seats"
                className="flex items-center gap-2 text-xs font-semibold text-pg-text"
              >
                <Users className="h-3.5 w-3.5 text-amber-400" />
                <span>Team Seats (Engineers &amp; SREs)</span>
              </label>
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-bold text-amber-400">
                {seats.toLocaleString()} seats
              </span>
            </div>
            <input
              id="pg-calc-seats"
              type="range"
              min={5}
              max={250}
              step={5}
              value={seats}
              onChange={(e) => setSeats(Number(e.target.value))}
              className="mt-3 h-2 w-full cursor-pointer appearance-none rounded-lg bg-pg-elevated accent-amber-500"
            />
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-pg-subtle">
              <span>5</span>
              <span>65</span>
              <span>125</span>
              <span>250</span>
            </div>
          </div>
        </div>

        {/* Visual Comparison & Annual Savings Highlight */}
        <div className="flex flex-col justify-between gap-5 lg:col-span-7">
          {/* Estimated Annual Savings Highlight Card */}
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  <TrendingDown className="h-3.5 w-3.5" />
                  <span>Estimated Annual Savings</span>
                </div>
                <div className="mt-2 flex flex-wrap items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-extrabold tracking-tight text-pg-text sm:text-4xl">
                    Save ~{formatUsd(calc.annualSavingsVsDatadog)} / yr
                  </span>
                  <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-400">
                    {calc.reductionPctVsDatadog}% reduction vs Datadog
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-pg-muted">
                  Average annual savings of{' '}
                  <strong className="font-mono text-pg-text">
                    {formatUsd(calc.annualSavingsVsAvg)}/year ({calc.reductionPctVsAvg}% lower)
                  </strong>{' '}
                  across legacy observability vendors — with{' '}
                  <strong className="text-pg-text">zero per-seat or per-host tax</strong>.
                </p>
              </div>

              <Link
                to="/login"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Start Free Cloud</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {/* Visual Horizontal Bar Comparison */}
          <div className="rounded-xl border border-pg-border bg-pg-bg p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-pg-subtle">
                Estimated Monthly Spend Comparison
              </span>
              <span className="font-mono text-[11px] text-pg-subtle">
                {hosts} hosts · {gb.toLocaleString()} GB · {seats} seats
              </span>
            </div>

            <div className="space-y-3.5">
              {calc.rows.map((row) => {
                const widthPct = Math.max(3, Math.round((row.monthly / calc.maxMonthly) * 100));
                return (
                  <div key={row.id} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {row.isPulseGrid && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        )}
                        <span
                          className={`font-semibold ${
                            row.isPulseGrid ? 'text-pg-text' : 'text-pg-muted'
                          }`}
                        >
                          {row.name}
                        </span>
                        <span className="hidden rounded border border-pg-border bg-pg-surface px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle sm:inline-block">
                          {row.badge}
                        </span>
                      </div>
                      <span className={`font-mono text-sm font-bold ${row.textClass}`}>
                        {formatUsd(row.monthly)}
                        <span className="text-[11px] font-normal text-pg-subtle">/mo</span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-pg-elevated">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${row.barClass}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Detailed Monthly & Annual Breakdown Table */}
      <div className="mt-6 overflow-x-auto rounded-xl border border-pg-border bg-pg-bg">
        <table className="w-full min-w-[640px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-pg-border bg-pg-elevated/60 font-mono text-[10px] uppercase tracking-wider text-pg-subtle">
              <th className="px-4 py-3">Platform</th>
              <th className="px-4 py-3">Pricing Formula</th>
              <th className="px-4 py-3 text-right">Monthly Est.</th>
              <th className="px-4 py-3 text-right">Annual Est.</th>
              <th className="px-4 py-3 text-right">vs PulseGrid Pro</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pg-border">
            {calc.rows.map((row) => {
              const annual = row.monthly * 12;
              const diffAnnual = (row.monthly - calc.pulsePro) * 12;
              return (
                <tr
                  key={row.id}
                  className={
                    row.isPulseGrid
                      ? 'bg-emerald-500/[0.04]'
                      : 'transition hover:bg-pg-hover'
                  }
                >
                  <td className="px-4 py-3 font-semibold text-pg-text">
                    <div className="flex items-center gap-2">
                      <span>{row.name}</span>
                      {row.id === 'pulsegrid-pro' && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                          Best Value
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-pg-muted">{row.formula}</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-pg-text">
                    {formatUsd(row.monthly)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-pg-muted">
                    {formatUsd(annual)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold">
                    {row.id === 'pulsegrid-pro' ? (
                      <span className="text-emerald-400">Baseline</span>
                    ) : row.id === 'pulsegrid-enterprise' ? (
                      <span className="text-cyan-400">
                        {diffAnnual <= 0
                          ? `Save ${formatUsd(Math.abs(diffAnnual))}/yr`
                          : `+${formatUsd(diffAnnual)}/yr`}
                      </span>
                    ) : (
                      <span className="text-rose-400">+{formatUsd(diffAnnual)}/yr</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footnote */}
      <p className="mt-4 text-[11px] leading-relaxed text-pg-subtle">
        * Estimates are illustrative and based on typical published list rates for standard infrastructure,
        APM, and log observability tiers (Datadog: $23/host + $0.10/GB ingest + $1.70/GB indexed logs;
        Dynatrace: $29/host + $0.20/GB logs &amp; traces; New Relic: $49/full-platform user + $0.35/GB).
        Actual enterprise contract pricing may vary by commitment volume, retention, and add-on modules.
      </p>
    </div>
  );
};
