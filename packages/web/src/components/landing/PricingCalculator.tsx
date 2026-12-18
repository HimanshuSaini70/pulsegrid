import React, { useId, useMemo, useState } from 'react';

/** PulseGrid Dedicated Cloud list pricing. */
const DEDICATED_BASE_USD = 299;
const DEDICATED_INCLUDED_GB = 200;
const DEDICATED_OVERAGE_PER_GB = 0.2;

/** Datadog public list prices (annual billing). */
const DD_INFRA_PRO_PER_HOST = 15;
const DD_APM_PER_HOST = 31;
const DD_LOG_INGEST_PER_GB = 0.1;
/** ~1M log events per GB at ~1 KB/event, indexed for 15 days at $1.70 per million events. */
const DD_LOG_INDEX_PER_GB = 1.7;

const HOSTS_MIN = 1;
const HOSTS_MAX = 1000;
const GB_MIN = 0;
const GB_MAX = 20000;

export function dedicatedCloudMonthly(gb: number): number {
  return DEDICATED_BASE_USD + Math.max(0, gb - DEDICATED_INCLUDED_GB) * DEDICATED_OVERAGE_PER_GB;
}

export function datadogMonthlyEstimate(hosts: number, gb: number, apm: boolean): number {
  return (
    hosts * DD_INFRA_PRO_PER_HOST +
    (apm ? hosts * DD_APM_PER_HOST : 0) +
    gb * DD_LOG_INGEST_PER_GB +
    gb * DD_LOG_INDEX_PER_GB
  );
}

const formatUsd = (amount: number): string =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));

function clampInt(raw: string, min: number, max: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

interface NumberFieldProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

const NumberField: React.FC<NumberFieldProps> = ({ label, hint, value, min, max, step, onChange }) => {
  const id = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-pg-text">
          {label}
        </label>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(clampInt(e.target.value, min, max))}
          className="w-28 rounded-md border border-pg-border bg-pg-bg px-2.5 py-1.5 text-right font-mono text-sm text-pg-text tabular-nums outline-none transition focus:border-[var(--pg-accent)]"
        />
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(clampInt(e.target.value, min, max))}
        className="mt-3 w-full cursor-pointer accent-[var(--pg-accent)]"
      />
      <p className="mt-1 text-xs text-pg-subtle">{hint}</p>
    </div>
  );
};

export const PricingCalculator: React.FC = () => {
  const [hosts, setHosts] = useState<number>(20);
  const [gb, setGb] = useState<number>(300);
  const [apm, setApm] = useState<boolean>(true);
  const apmId = useId();

  const { pulsegrid, datadog, annualSavings } = useMemo(() => {
    const pg = dedicatedCloudMonthly(gb);
    const dd = datadogMonthlyEstimate(hosts, gb, apm);
    return { pulsegrid: pg, datadog: dd, annualSavings: (dd - pg) * 12 };
  }, [hosts, gb, apm]);

  const saves = annualSavings > 0;

  return (
    <div className="rounded-xl border border-pg-border bg-pg-surface">
      <div className="border-b border-pg-border px-6 py-5">
        <h3 className="text-base font-semibold tracking-tight text-pg-text">
          Estimate your monthly bill
        </h3>
        <p className="mt-1 text-sm text-pg-muted">
          PulseGrid Dedicated Cloud compared with a Datadog estimate for the same footprint.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2">
        {/* Inputs */}
        <div className="space-y-7 px-6 py-6 md:border-r md:border-pg-border">
          <NumberField
            label="Hosts / nodes"
            hint="Servers, VMs or Kubernetes nodes you monitor."
            value={hosts}
            min={HOSTS_MIN}
            max={HOSTS_MAX}
            step={1}
            onChange={setHosts}
          />
          <NumberField
            label="Telemetry per month (GB)"
            hint="Logs, traces and metrics ingested per month."
            value={gb}
            min={GB_MIN}
            max={GB_MAX}
            step={10}
            onChange={setGb}
          />
          <div className="flex items-center justify-between gap-4">
            <label htmlFor={apmId} className="text-sm text-pg-text">
              Include APM (distributed tracing)
            </label>
            <button
              id={apmId}
              type="button"
              role="switch"
              aria-checked={apm}
              onClick={() => setApm((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                apm
                  ? 'border-transparent bg-[var(--pg-accent)]'
                  : 'border-pg-border-strong bg-pg-elevated'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-[#ffffff] shadow-sm transition-transform ${
                  apm ? 'translate-x-[18px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Results */}
        <div className="flex flex-col px-6 py-6">
          <dl className="divide-y divide-pg-border">
            <div className="flex items-baseline justify-between gap-4 pb-4">
              <dt className="text-sm text-pg-muted">PulseGrid Dedicated Cloud</dt>
              <dd className="font-mono text-lg font-semibold text-pg-text tabular-nums">
                {formatUsd(pulsegrid)}
                <span className="ml-1 text-xs font-normal text-pg-subtle">/mo</span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-4">
              <dt className="text-sm text-pg-muted">Datadog estimate</dt>
              <dd className="font-mono text-lg font-semibold text-pg-text tabular-nums">
                {formatUsd(datadog)}
                <span className="ml-1 text-xs font-normal text-pg-subtle">/mo</span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 pt-4">
              <dt className="text-sm font-medium text-pg-text">You save per year</dt>
              <dd
                className={`font-mono text-2xl font-semibold tabular-nums ${
                  saves ? 'text-[var(--pg-accent)]' : 'text-pg-muted'
                }`}
              >
                {saves ? formatUsd(annualSavings) : formatUsd(0)}
              </dd>
            </div>
          </dl>

          {!saves && (
            <p className="mt-3 text-xs leading-relaxed text-pg-muted">
              At this size Dedicated Cloud costs more than the estimate. The self-hosted Community
              edition has every feature and is free.
            </p>
          )}

          <p className="mt-auto pt-6 text-xs leading-relaxed text-pg-subtle">
            PulseGrid: {formatUsd(DEDICATED_BASE_USD)}/mo including {DEDICATED_INCLUDED_GB} GB, then $
            {DEDICATED_OVERAGE_PER_GB.toFixed(2)}/GB. Datadog: ${DD_INFRA_PRO_PER_HOST}/host
            Infrastructure Pro{apm ? `, $${DD_APM_PER_HOST}/host APM` : ''}, $
            {DD_LOG_INGEST_PER_GB.toFixed(2)}/GB log ingest, ~${DD_LOG_INDEX_PER_GB.toFixed(2)}/GB
            for 15-day log indexing.
          </p>
        </div>
      </div>

      <p className="border-t border-pg-border px-6 py-3.5 text-xs text-pg-subtle">
        Estimate based on Datadog&apos;s public list prices (annual billing); your contract may
        differ. Excludes custom metrics, RUM and synthetics.
      </p>
    </div>
  );
};

export default PricingCalculator;
