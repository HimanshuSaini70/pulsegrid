import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Gauge, Layers, ShieldCheck, X } from 'lucide-react';
import { fmt } from '../../utils/format';
import {
  SloApiError,
  createSlo,
  listSloServices,
  updateSlo,
  type SloServiceSummary,
  type SloStatus,
  type SloType,
} from './api';
import {
  HISTOGRAM_BOUNDS_MS,
  calculateErrorBudgetAllowance,
  snapLatencyThresholdMs,
} from './sloUtils';

interface SloWizardModalProps {
  open: boolean;
  initialSlo?: SloStatus | null;
  onClose: () => void;
  onSaved: (slo: SloStatus) => void;
}

const TARGET_PRESETS = [99, 99.5, 99.9, 99.95] as const;
const WINDOW_OPTIONS = [7, 28, 30] as const;

export const SloWizardModal: React.FC<SloWizardModalProps> = ({
  open,
  initialSlo = null,
  onClose,
  onSaved,
}) => {
  const isEdit = Boolean(initialSlo);

  const [services, setServices] = useState<SloServiceSummary[]>([]);
  const [servicesLoading, setServicesLoading] = useState(false);

  const [name, setName] = useState('');
  const [service, setService] = useState('');
  const [customServiceMode, setCustomServiceMode] = useState(false);
  const [type, setType] = useState<SloType>('availability');
  const [targetPercent, setTargetPercent] = useState<string>('99.9');
  const [thresholdMs, setThresholdMs] = useState<string>('250');
  const [windowDays, setWindowDays] = useState<number>(28);
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setServicesLoading(true);
    listSloServices()
      .then((list) => {
        if (!active) return;
        setServices(list);
        if (!initialSlo && list.length > 0) {
          setService((prev) => prev || list[0].name);
        }
      })
      .catch(() => {
        if (active) setServices([]);
      })
      .finally(() => {
        if (active) setServicesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, initialSlo]);

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setGeneralError(null);
    if (initialSlo) {
      setName(initialSlo.name);
      setService(initialSlo.service);
      setType(initialSlo.type);
      setTargetPercent(String(initialSlo.targetPercent));
      setThresholdMs(String(initialSlo.thresholdMs ?? 250));
      setWindowDays(initialSlo.windowDays || 28);
      setDescription(initialSlo.description ?? '');
      setCustomServiceMode(false);
    } else {
      setName('');
      setService('');
      setType('availability');
      setTargetPercent('99.9');
      setThresholdMs('250');
      setWindowDays(28);
      setDescription('');
      setCustomServiceMode(false);
    }
  }, [open, initialSlo]);

  // If editing a service not returned in /api/slo-services, make sure it appears in options
  const knownServices = useMemo(() => {
    const map = new Map<string, SloServiceSummary>();
    for (const svc of services) {
      map.set(svc.name, svc);
    }
    if (initialSlo?.service && !map.has(initialSlo.service)) {
      map.set(initialSlo.service, {
        name: initialSlo.service,
        eventsLast1h: 0,
        errorRateLast1h: 0,
        p95MsLast1h: 0,
      });
    }
    return Array.from(map.values()).sort((a, b) => b.eventsLast1h - a.eventsLast1h);
  }, [services, initialSlo?.service]);

  useEffect(() => {
    if (!open || initialSlo) return;
    if (knownServices.length > 0 && !service && !customServiceMode) {
      setService(knownServices[0].name);
    } else if (knownServices.length === 0 && !servicesLoading) {
      setCustomServiceMode(true);
    }
  }, [open, initialSlo, knownServices, service, customServiceMode, servicesLoading]);

  const selectedServiceStats = useMemo(
    () => knownServices.find((s) => s.name === service) ?? null,
    [knownServices, service]
  );

  const numericTarget = Number(targetPercent);
  const numericThreshold = Number(thresholdMs);

  const snappedThresholdMs = useMemo(
    () => snapLatencyThresholdMs(numericThreshold),
    [numericThreshold]
  );

  const budgetAllowance = useMemo(
    () => calculateErrorBudgetAllowance(numericTarget, windowDays),
    [numericTarget, windowDays]
  );

  if (!open) return null;

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setGeneralError(null);

    const trimmedName = name.trim();
    const trimmedService = service.trim();

    if (!trimmedName) {
      setFieldErrors({ name: 'SLO name is required' });
      return;
    }
    if (!trimmedService) {
      setFieldErrors({ service: 'Service name is required' });
      return;
    }
    if (!Number.isFinite(numericTarget) || numericTarget < 50 || numericTarget >= 100) {
      setFieldErrors({ targetPercent: 'Target must be between 50% and 99.999%' });
      return;
    }
    if (type === 'latency' && (!Number.isFinite(numericThreshold) || numericThreshold <= 0)) {
      setFieldErrors({ thresholdMs: 'Latency threshold must be a positive number of milliseconds' });
      return;
    }

    const payload = {
      name: trimmedName,
      service: trimmedService,
      type,
      targetPercent: numericTarget,
      windowDays,
      ...(type === 'latency' ? { thresholdMs: numericThreshold } : {}),
      ...(description.trim() ? { description: description.trim() } : { description: '' }),
    };

    setSubmitting(true);
    try {
      const saved =
        isEdit && initialSlo
          ? await updateSlo(initialSlo.id, payload)
          : await createSlo(payload);
      onSaved(saved);
    } catch (err) {
      if (err instanceof SloApiError && err.field) {
        setFieldErrors({ [err.field]: err.message });
      } else {
        setGeneralError(err instanceof Error ? err.message : 'Failed to save SLO');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="slo-wizard-title"
    >
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-pg-border-strong bg-pg-surface p-6 shadow-2xl">
        {/* Header */}
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-pg-border pb-4">
          <div>
            <h2 id="slo-wizard-title" className="text-base font-bold text-pg-text">
              {isEdit ? 'Edit Service Level Objective' : 'Create Service Level Objective'}
            </h2>
            <p className="mt-1 text-xs text-pg-muted">
              Define an SLI target, compliance window, and error budget policy backed by live telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-pg-muted transition hover:bg-pg-hover hover:text-pg-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* SLO Name */}
          <div>
            <label htmlFor="slo-name" className="mb-1.5 block font-medium text-pg-text">
              SLO Name
            </label>
            <input
              id="slo-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                clearFieldError('name');
              }}
              placeholder="e.g., Checkout API Availability 99.9%"
              className={`w-full rounded-lg border bg-pg-bg px-3 py-2 text-pg-text placeholder:text-pg-subtle outline-none transition ${
                fieldErrors.name
                  ? 'border-rose-500/70 focus:border-rose-400'
                  : 'border-pg-border focus:border-emerald-500/60'
              }`}
            />
            {fieldErrors.name && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{fieldErrors.name}</span>
              </p>
            )}
          </div>

          {/* Service Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="slo-service" className="font-medium text-pg-text">
                Target Service
              </label>
              {knownServices.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomServiceMode((prev) => !prev);
                    clearFieldError('service');
                  }}
                  className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                >
                  {customServiceMode ? 'Choose from detected services' : 'Type custom service name'}
                </button>
              )}
            </div>

            {!customServiceMode && knownServices.length > 0 ? (
              <select
                id="slo-service"
                value={service}
                onChange={(e) => {
                  setService(e.target.value);
                  clearFieldError('service');
                }}
                className={`w-full rounded-lg border bg-pg-bg px-3 py-2 font-mono text-pg-text outline-none transition ${
                  fieldErrors.service
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-pg-border focus:border-emerald-500/60'
                }`}
              >
                {knownServices.map((svc) => (
                  <option key={svc.name} value={svc.name}>
                    {svc.name} ({svc.eventsLast1h.toLocaleString()} req/1h · err{' '}
                    {fmt(svc.errorRateLast1h, 2)}% · p95 {fmt(svc.p95MsLast1h, 0)}ms)
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="slo-service"
                type="text"
                value={service}
                onChange={(e) => {
                  setService(e.target.value);
                  clearFieldError('service');
                }}
                placeholder="e.g., shoplite-api or checkout-service"
                className={`w-full rounded-lg border bg-pg-bg px-3 py-2 font-mono text-pg-text placeholder:text-pg-subtle outline-none transition ${
                  fieldErrors.service
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-pg-border focus:border-emerald-500/60'
                }`}
              />
            )}

            {fieldErrors.service && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{fieldErrors.service}</span>
              </p>
            )}

            {selectedServiceStats && selectedServiceStats.eventsLast1h > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-pg-border bg-pg-elevated px-3 py-2 font-mono text-[11px] text-pg-muted tabular-nums">
                <span className="text-pg-subtle">Last 1h telemetry:</span>
                <span>
                  Events: <strong className="text-pg-text">{selectedServiceStats.eventsLast1h.toLocaleString()}</strong>
                </span>
                <span>
                  Error rate:{' '}
                  <strong
                    className={
                      selectedServiceStats.errorRateLast1h > 1
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }
                  >
                    {fmt(selectedServiceStats.errorRateLast1h, 2)}%
                  </strong>
                </span>
                <span>
                  p95: <strong className="text-cyan-300">{fmt(selectedServiceStats.p95MsLast1h, 0)}ms</strong>
                </span>
              </div>
            )}
          </div>

          {/* SLI Type Toggle */}
          <div>
            <span className="mb-1.5 block font-medium text-pg-text">SLI Type</span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setType('availability');
                  clearFieldError('type');
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  type === 'availability'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-pg-text'
                    : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong'
                }`}
              >
                <ShieldCheck
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    type === 'availability' ? 'text-emerald-400' : 'text-pg-subtle'
                  }`}
                />
                <div>
                  <div className="font-semibold text-pg-text">Availability</div>
                  <div className="mt-0.5 text-[11px] text-pg-muted">
                    Successful non-5xx / OK spans vs total requests
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setType('latency');
                  clearFieldError('type');
                }}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  type === 'latency'
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-pg-text'
                    : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong'
                }`}
              >
                <Gauge
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    type === 'latency' ? 'text-cyan-400' : 'text-pg-subtle'
                  }`}
                />
                <div>
                  <div className="font-semibold text-pg-text">Latency</div>
                  <div className="mt-0.5 text-[11px] text-pg-muted">
                    Requests completing under latency bucket threshold
                  </div>
                </div>
              </button>
            </div>
            {fieldErrors.type && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{fieldErrors.type}</span>
              </p>
            )}
          </div>

          {/* Target & Compliance Window */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="slo-target" className="mb-1.5 block font-medium text-pg-text">
                SLO Target (%)
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {TARGET_PRESETS.map((preset) => {
                  const active = Math.abs(numericTarget - preset) < 0.0001;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setTargetPercent(String(preset));
                        clearFieldError('targetPercent');
                      }}
                      className={`rounded-md border px-2 py-1 font-mono text-[11px] transition ${
                        active
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 font-semibold'
                          : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                      }`}
                    >
                      {preset}%
                    </button>
                  );
                })}
              </div>
              <input
                id="slo-target"
                type="number"
                step="0.01"
                min={50}
                max={99.999}
                value={targetPercent}
                onChange={(e) => {
                  setTargetPercent(e.target.value);
                  clearFieldError('targetPercent');
                }}
                className={`w-full rounded-lg border bg-pg-bg px-3 py-2 font-mono text-pg-text outline-none transition ${
                  fieldErrors.targetPercent
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-pg-border focus:border-emerald-500/60'
                }`}
              />
              {fieldErrors.targetPercent && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>{fieldErrors.targetPercent}</span>
                </p>
              )}
            </div>

            <div>
              <span className="mb-1.5 block font-medium text-pg-text">Compliance Window</span>
              <div className="grid grid-cols-3 gap-1.5">
                {WINDOW_OPTIONS.map((days) => {
                  const active = windowDays === days;
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        setWindowDays(days);
                        clearFieldError('windowDays');
                      }}
                      className={`rounded-lg border px-2.5 py-2 font-mono text-center transition ${
                        active
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 font-semibold'
                          : 'border-pg-border bg-pg-bg text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                      }`}
                    >
                      {days}d
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-pg-subtle">
                {windowDays === 28
                  ? '28d (4 full weeks — Google SRE standard)'
                  : windowDays === 30
                  ? '30d rolling calendar month'
                  : '7d fast-feedback sprint window'}
              </p>
              {fieldErrors.windowDays && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>{fieldErrors.windowDays}</span>
                </p>
              )}
            </div>
          </div>

          {/* Latency Threshold & Live Bucket Snapping Preview */}
          {type === 'latency' && (
            <div className="rounded-xl border border-pg-border bg-pg-elevated p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="slo-threshold" className="font-medium text-pg-text">
                  Latency Threshold (ms)
                </label>
                <span className="font-mono text-[11px] text-cyan-300">
                  Effective threshold (snapped to bucket):{' '}
                  <strong>{snappedThresholdMs}ms</strong>
                </span>
              </div>
              <input
                id="slo-threshold"
                type="number"
                min={1}
                step={5}
                value={thresholdMs}
                onChange={(e) => {
                  setThresholdMs(e.target.value);
                  clearFieldError('thresholdMs');
                }}
                className={`w-full rounded-lg border bg-pg-bg px-3 py-2 font-mono text-pg-text outline-none transition ${
                  fieldErrors.thresholdMs
                    ? 'border-rose-500/70 focus:border-rose-400'
                    : 'border-pg-border focus:border-cyan-500/60'
                }`}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] text-pg-subtle">
                  <Layers className="h-3 w-3" />
                  Buckets:
                </span>
                {HISTOGRAM_BOUNDS_MS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      setThresholdMs(String(b));
                      clearFieldError('thresholdMs');
                    }}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                      snappedThresholdMs === b
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300 font-semibold'
                        : 'border-pg-border bg-pg-bg text-pg-subtle hover:text-pg-text'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
              {Number.isFinite(numericThreshold) && numericThreshold !== snappedThresholdMs && (
                <p className="text-[11px] text-amber-300">
                  Histogram bucket snap: {numericThreshold}ms will evaluate against the{' '}
                  <code className="font-mono">le=&quot;{snappedThresholdMs}ms&quot;</code> bucket.
                </p>
              )}
              {fieldErrors.thresholdMs && (
                <p className="flex items-center gap-1 text-[11px] text-rose-400">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>{fieldErrors.thresholdMs}</span>
                </p>
              )}
            </div>
          )}

          {/* Live Allowed Downtime / Bad Budget Preview */}
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-emerald-300">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Allowed Downtime / Bad Budget Preview</span>
              </div>
              <span className="font-mono text-xs font-bold text-pg-text tabular-nums">
                {budgetAllowance.formattedDowntime} / {windowDays}d
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
              <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5">
                <div className="text-[10px] text-pg-subtle">Error Budget</div>
                <div className="font-semibold text-pg-text">
                  {fmt(budgetAllowance.errorBudgetPercent, 3)}%
                </div>
              </div>
              <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5">
                <div className="text-[10px] text-pg-subtle">Allowed Bad / 1M</div>
                <div className="font-semibold text-pg-text">
                  {budgetAllowance.allowedBadPerMillion.toLocaleString()}
                </div>
              </div>
              <div className="rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5">
                <div className="text-[10px] text-pg-subtle">Fast Burn (14.4x)</div>
                <div className="font-semibold text-amber-300">2% in 1h</div>
              </div>
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="slo-description" className="mb-1.5 block font-medium text-pg-text">
              Description <span className="text-pg-subtle font-normal">(optional)</span>
            </label>
            <textarea
              id="slo-description"
              rows={2}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                clearFieldError('description');
              }}
              placeholder="Customer-facing checkout path reliability objective..."
              className={`w-full rounded-lg border bg-pg-bg px-3 py-2 text-pg-text placeholder:text-pg-subtle outline-none transition ${
                fieldErrors.description
                  ? 'border-rose-500/70 focus:border-rose-400'
                  : 'border-pg-border focus:border-emerald-500/60'
              }`}
            />
            {fieldErrors.description && (
              <p className="mt-1 flex items-center gap-1 text-[11px] text-rose-400">
                <AlertCircle className="h-3 w-3 shrink-0" />
                <span>{fieldErrors.description}</span>
              </p>
            )}
          </div>

          {generalError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{generalError}</span>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-pg-border pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border px-3.5 py-2 font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {submitting
                  ? isEdit
                    ? 'Saving...'
                    : 'Creating...'
                  : isEdit
                  ? 'Save Changes'
                  : 'Create SLO'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
