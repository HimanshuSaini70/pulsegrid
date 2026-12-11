import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useChartTheme } from '../../theme/useChartTheme';

export interface InteractiveTimePoint {
  ts: number;
  value: number;
}

export interface InteractiveTimeSeries {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  fill?: boolean;
  points: InteractiveTimePoint[];
}

export interface BrushSelectionRange {
  fromMs: number;
  toMs: number;
  label: string;
}

export interface InteractiveTimeChartProps {
  title?: string;
  subtitle?: string;
  height?: number;
  unit?: string;
  series: InteractiveTimeSeries[];
  selectedRange?: { fromMs: number; toMs: number } | null;
  onSelectRange?: (range: BrushSelectionRange | null) => void;
  /** Render without outer card chrome when embedded inside another card (e.g. Dashboard PanelCard) */
  compact?: boolean;
  /** Optional warning/critical horizontal threshold hairlines */
  thresholds?: { warn?: number; crit?: number };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatTimeHms(tsMs: number): string {
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatDurationShort(ms: number): string {
  const totalSec = Math.max(1, Math.round(Math.abs(ms) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

function formatTickVal(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return '';
  const u = (unit ?? '').trim();
  if (u === '%') return `${value >= 10 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1)}%`;
  if (u === 'ms') return `${value >= 100 ? Math.round(value) : value >= 10 ? value.toFixed(0) : value.toFixed(1)}ms`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Math.abs(value) >= 100) return String(Math.round(value));
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

function formatTooltipVal(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return '—';
  const u = (unit ?? '').trim();
  const formatted =
    Math.abs(value) >= 100
      ? value.toFixed(0)
      : Math.abs(value) >= 10
        ? value.toFixed(1)
        : value.toFixed(2);
  if (!u || u === 'count') return formatted;
  if (u === '%') return `${formatted}%`;
  return `${formatted} ${u}`;
}

function computeNiceMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 10;
  const padded = rawMax * 1.12;
  const exp = Math.floor(Math.log10(padded));
  const pow = Math.pow(10, exp);
  const frac = padded / pow;
  let niceFrac = 1;
  if (frac <= 1) niceFrac = 1;
  else if (frac <= 2) niceFrac = 2;
  else if (frac <= 2.5) niceFrac = 2.5;
  else if (frac <= 5) niceFrac = 5;
  else niceFrac = 10;
  return niceFrac * pow;
}

const PAD_TOP = 12;
const PAD_RIGHT = 12;
const PAD_BOTTOM = 26;
const PAD_LEFT = 48;

export const InteractiveTimeChart: React.FC<InteractiveTimeChartProps> = ({
  title,
  subtitle,
  height = 220,
  unit,
  series,
  selectedRange,
  onSelectRange,
  compact = false,
  thresholds,
}) => {
  const chartTheme = useChartTheme();
  const plotContainerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 520,
    height,
  });

  // Track container size cleanly via ResizeObserver
  useEffect(() => {
    const el = plotContainerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        setSize({
          width: Math.max(200, Math.floor(rect.width)),
          height: compact && rect.height > 80 ? Math.floor(rect.height) : height,
        });
      }
    };
    update();

    const ro = new ResizeObserver(() => update());
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact, height]);

  // Normalize & sort series points
  const normalizedSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        points: [...s.points]
          .filter((p) => Number.isFinite(p.ts) && Number.isFinite(p.value))
          .sort((a, b) => a.ts - b.ts),
      })),
    [series]
  );

  // Compute global time & value domains
  const domain = useMemo(() => {
    let minTs = Infinity;
    let maxTs = -Infinity;
    let maxVal = 0;

    for (const s of normalizedSeries) {
      for (const pt of s.points) {
        if (pt.ts < minTs) minTs = pt.ts;
        if (pt.ts > maxTs) maxTs = pt.ts;
        if (pt.value > maxVal) maxVal = pt.value;
      }
    }

    if (typeof thresholds?.warn === 'number' && Number.isFinite(thresholds.warn)) {
      maxVal = Math.max(maxVal, thresholds.warn);
    }
    if (typeof thresholds?.crit === 'number' && Number.isFinite(thresholds.crit)) {
      maxVal = Math.max(maxVal, thresholds.crit);
    }

    if (!Number.isFinite(minTs) || !Number.isFinite(maxTs)) {
      return null;
    }

    // Ensure non-zero time span if only 1 timestamp exists
    if (maxTs <= minTs) {
      minTs -= 30_000;
      maxTs += 30_000;
    }

    const niceMax = computeNiceMax(maxVal);
    return { minTs, maxTs, minVal: 0, maxVal: niceMax };
  }, [normalizedSeries, thresholds?.crit, thresholds?.warn]);

  const svgWidth = size.width;
  const svgHeight = compact ? size.height : height;
  const plotWidth = Math.max(40, svgWidth - PAD_LEFT - PAD_RIGHT);
  const plotHeight = Math.max(40, svgHeight - PAD_TOP - PAD_BOTTOM);

  const tsToX = useCallback(
    (ts: number): number => {
      if (!domain) return PAD_LEFT;
      const ratio = (ts - domain.minTs) / (domain.maxTs - domain.minTs);
      return PAD_LEFT + Math.max(0, Math.min(1, ratio)) * plotWidth;
    },
    [domain, plotWidth]
  );

  const xToTs = useCallback(
    (x: number): number => {
      if (!domain) return Date.now();
      const clamped = Math.max(PAD_LEFT, Math.min(PAD_LEFT + plotWidth, x));
      const ratio = (clamped - PAD_LEFT) / plotWidth;
      return Math.round(domain.minTs + ratio * (domain.maxTs - domain.minTs));
    },
    [domain, plotWidth]
  );

  const valToY = useCallback(
    (val: number): number => {
      if (!domain) return PAD_TOP + plotHeight;
      const ratio = (val - domain.minVal) / (domain.maxVal - domain.minVal || 1);
      return PAD_TOP + plotHeight - Math.max(0, Math.min(1, ratio)) * plotHeight;
    },
    [domain, plotHeight]
  );

  // Local fallback selection when uncontrolled
  const [localSelection, setLocalSelection] = useState<{ fromMs: number; toMs: number } | null>(null);
  const activeSelection = selectedRange !== undefined ? selectedRange : localSelection;

  // Hover state
  const [hoverX, setHoverX] = useState<number | null>(null);

  // Drag/brush state
  const [dragState, setDragState] = useState<{ startX: number; currentX: number } | null>(null);
  const dragRef = useRef<{ startX: number; currentX: number } | null>(null);

  const clearSelection = useCallback(() => {
    setLocalSelection(null);
    onSelectRange?.(null);
  }, [onSelectRange]);

  // Escape key clears selection
  useEffect(() => {
    if (!activeSelection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSelection, clearSelection]);

  const getLocalX = useCallback((clientX: number): number => {
    const el = plotContainerRef.current;
    if (!el) return PAD_LEFT;
    const rect = el.getBoundingClientRect();
    return Math.max(PAD_LEFT, Math.min(PAD_LEFT + plotWidth, clientX - rect.left));
  }, [plotWidth]);

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !domain) return;
    const x = getLocalX(e.clientX);
    const next = { startX: x, currentX: x };
    dragRef.current = next;
    setDragState(next);
  };

  useEffect(() => {
    if (!dragState) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const x = getLocalX(e.clientX);
      setHoverX(x);
      if (dragRef.current) {
        const next = { startX: dragRef.current.startX, currentX: x };
        dragRef.current = next;
        setDragState(next);
      }
    };

    const handleWindowMouseUp = () => {
      const current = dragRef.current;
      dragRef.current = null;
      setDragState(null);

      if (!current || !domain) return;

      const dx = Math.abs(current.currentX - current.startX);
      let fromMs: number;
      let toMs: number;

      if (dx < 6) {
        // Single click without dragging: select a +/- 30s window around clicked timestamp
        const centerTs = xToTs(current.startX);
        fromMs = centerTs - 30_000;
        toMs = centerTs + 30_000;
      } else {
        const tsA = xToTs(Math.min(current.startX, current.currentX));
        const tsB = xToTs(Math.max(current.startX, current.currentX));
        fromMs = tsA;
        toMs = tsB <= tsA ? tsA + 5_000 : tsB;
      }

      const label = `${formatTimeHms(fromMs)} – ${formatTimeHms(toMs)}`;
      setLocalSelection({ fromMs, toMs });
      onSelectRange?.({ fromMs, toMs, label });
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [dragState !== null, domain, getLocalX, onSelectRange, xToTs]);

  // Nearest point lookup for hover tooltip
  const hoverSnapshot = useMemo(() => {
    if (hoverX === null || !domain) return null;
    const hoverTs = xToTs(hoverX);

    const items: Array<{
      id: string;
      label: string;
      color: string;
      value: number;
      x: number;
      y: number;
      ts: number;
    }> = [];

    let snappedTs = hoverTs;
    let snappedDist = Infinity;

    for (const s of normalizedSeries) {
      if (s.points.length === 0) continue;
      let best = s.points[0];
      let bestDist = Math.abs(best.ts - hoverTs);
      for (let i = 1; i < s.points.length; i++) {
        const d = Math.abs(s.points[i].ts - hoverTs);
        if (d < bestDist) {
          bestDist = d;
          best = s.points[i];
        }
      }
      if (bestDist < snappedDist) {
        snappedDist = bestDist;
        snappedTs = best.ts;
      }
      items.push({
        id: s.id,
        label: s.label,
        color: s.color,
        value: best.value,
        x: tsToX(best.ts),
        y: valToY(best.value),
        ts: best.ts,
      });
    }

    if (items.length === 0) return null;
    return {
      ts: snappedTs,
      x: tsToX(snappedTs),
      items,
    };
  }, [hoverX, domain, normalizedSeries, tsToX, valToY, xToTs]);

  // Compute Y ticks (4 horizontal gridlines)
  const yTicks = useMemo(() => {
    if (!domain) return [];
    const steps = 4;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const value = (domain.maxVal / steps) * i;
      return { value, y: valToY(value) };
    });
  }, [domain, valToY]);

  // Compute X ticks (4-6 timestamps depending on width)
  const xTicks = useMemo(() => {
    if (!domain) return [];
    const count = Math.max(3, Math.min(6, Math.floor(plotWidth / 95)));
    return Array.from({ length: count }, (_, i) => {
      const ratio = count === 1 ? 0 : i / (count - 1);
      const ts = Math.round(domain.minTs + ratio * (domain.maxTs - domain.minTs));
      return { ts, x: PAD_LEFT + ratio * plotWidth, label: formatTimeHms(ts) };
    });
  }, [domain, plotWidth]);

  // Active brush band geometry (either dragging or committed selection)
  const brushBand = useMemo(() => {
    if (!domain) return null;
    if (dragState) {
      const x1 = Math.min(dragState.startX, dragState.currentX);
      const x2 = Math.max(dragState.startX, dragState.currentX);
      const fromMs = xToTs(x1);
      const toMs = xToTs(x2);
      return {
        x: x1,
        width: Math.max(1, x2 - x1),
        fromMs,
        toMs,
        isDragging: true,
      };
    }
    if (activeSelection) {
      const clampedFrom = Math.max(domain.minTs, activeSelection.fromMs);
      const clampedTo = Math.min(domain.maxTs, activeSelection.toMs);
      if (clampedTo < domain.minTs || clampedFrom > domain.maxTs) return null;
      const x1 = tsToX(clampedFrom);
      const x2 = tsToX(clampedTo);
      return {
        x: x1,
        width: Math.max(2, x2 - x1),
        fromMs: activeSelection.fromMs,
        toMs: activeSelection.toMs,
        isDragging: false,
      };
    }
    return null;
  }, [activeSelection, domain, dragState, tsToX, xToTs]);

  // Safe gradient ID prefix per chart instance
  const gradPrefix = useMemo(
    () => `pg-itc-${Math.random().toString(36).slice(2, 8)}`,
    []
  );

  const hasData = domain !== null && normalizedSeries.some((s) => s.points.length > 0);

  const chartBody = (
    <div
      ref={plotContainerRef}
      role="region"
      aria-label={title || 'Interactive time series chart'}
      className={`relative w-full select-none ${compact ? 'h-full min-h-[120px]' : ''}`}
      style={compact ? undefined : { height }}
    >
      {!hasData ? (
        <div className="flex h-full w-full items-center justify-center text-xs text-pg-subtle">
          Waiting for telemetry samples…
        </div>
      ) : (
        <>
          <svg
            width={svgWidth}
            height={svgHeight}
            className="block overflow-visible cursor-crosshair"
            onMouseDown={handleMouseDown}
            onMouseMove={(e) => {
              if (!dragRef.current) {
                setHoverX(getLocalX(e.clientX));
              }
            }}
            onMouseLeave={() => {
              if (!dragRef.current) {
                setHoverX(null);
              }
            }}
          >
            <defs>
              {normalizedSeries.map((s) =>
                s.fill ? (
                  <linearGradient
                    key={s.id}
                    id={`${gradPrefix}-${s.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
                  </linearGradient>
                ) : null
              )}
              <clipPath id={`${gradPrefix}-clip`}>
                <rect x={PAD_LEFT} y={PAD_TOP} width={plotWidth} height={plotHeight} />
              </clipPath>
            </defs>

            {/* Horizontal hairline gridlines & Y-axis ticks */}
            {yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={PAD_LEFT}
                  y1={tick.y}
                  x2={PAD_LEFT + plotWidth}
                  y2={tick.y}
                  stroke={chartTheme.grid}
                  strokeWidth={1}
                />
                <text
                  x={PAD_LEFT - 8}
                  y={tick.y + 3}
                  textAnchor="end"
                  fill={chartTheme.axis}
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatTickVal(tick.value, unit)}
                </text>
              </g>
            ))}

            {/* X-axis baseline & timestamp ticks */}
            <line
              x1={PAD_LEFT}
              y1={PAD_TOP + plotHeight}
              x2={PAD_LEFT + plotWidth}
              y2={PAD_TOP + plotHeight}
              stroke={chartTheme.grid}
              strokeWidth={1}
            />
            {xTicks.map((tick, idx) => (
              <text
                key={idx}
                x={tick.x}
                y={svgHeight - 6}
                textAnchor={idx === 0 ? 'start' : idx === xTicks.length - 1 ? 'end' : 'middle'}
                fill={chartTheme.axis}
                fontSize={10}
                fontFamily="var(--font-mono)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {tick.label}
              </text>
            ))}

            {/* Optional Threshold hairlines */}
            {typeof thresholds?.warn === 'number' && Number.isFinite(thresholds.warn) && (
              <line
                x1={PAD_LEFT}
                y1={valToY(thresholds.warn)}
                x2={PAD_LEFT + plotWidth}
                y2={valToY(thresholds.warn)}
                stroke={chartTheme.series[2]}
                strokeDasharray="4 4"
                strokeWidth={1}
                opacity={0.75}
              />
            )}
            {typeof thresholds?.crit === 'number' && Number.isFinite(thresholds.crit) && (
              <line
                x1={PAD_LEFT}
                y1={valToY(thresholds.crit)}
                x2={PAD_LEFT + plotWidth}
                y2={valToY(thresholds.crit)}
                stroke={chartTheme.series[3]}
                strokeDasharray="4 4"
                strokeWidth={1}
                opacity={0.75}
              />
            )}

            {/* Series fills & paths */}
            <g clipPath={`url(#${gradPrefix}-clip)`}>
              {normalizedSeries.map((s) => {
                if (s.points.length === 0) return null;
                const coords = s.points.map((pt) => ({
                  x: tsToX(pt.ts),
                  y: valToY(pt.value),
                }));
                const linePath = coords
                  .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                  .join(' ');
                const areaPath =
                  s.fill && coords.length > 1
                    ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(
                        PAD_TOP + plotHeight
                      ).toFixed(1)} L${coords[0].x.toFixed(1)},${(PAD_TOP + plotHeight).toFixed(
                        1
                      )} Z`
                    : null;

                return (
                  <g key={s.id}>
                    {areaPath && (
                      <path
                        d={areaPath}
                        fill={`url(#${gradPrefix}-${s.id.replace(/[^a-zA-Z0-9_-]/g, '_')})`}
                      />
                    )}
                    <path
                      d={linePath}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={1.75}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      strokeDasharray={s.dashed ? '4 3' : undefined}
                    />
                  </g>
                );
              })}

              {/* Brush selection shaded band & 1px #6366F1 start/end hairlines */}
              {brushBand && (
                <g>
                  <rect
                    x={brushBand.x}
                    y={PAD_TOP}
                    width={brushBand.width}
                    height={plotHeight}
                    fill="rgba(99, 102, 241, 0.16)"
                  />
                  <line
                    x1={brushBand.x}
                    y1={PAD_TOP}
                    x2={brushBand.x}
                    y2={PAD_TOP + plotHeight}
                    stroke="#6366F1"
                    strokeWidth={1}
                  />
                  <line
                    x1={brushBand.x + brushBand.width}
                    y1={PAD_TOP}
                    x2={brushBand.x + brushBand.width}
                    y2={PAD_TOP + plotHeight}
                    stroke="#6366F1"
                    strokeWidth={1}
                  />
                </g>
              )}

              {/* Hover vertical crosshair & series dots */}
              {hoverSnapshot && !dragState && (
                <g className="pointer-events-none">
                  <line
                    x1={hoverSnapshot.x}
                    y1={PAD_TOP}
                    x2={hoverSnapshot.x}
                    y2={PAD_TOP + plotHeight}
                    stroke={chartTheme.axis}
                    strokeWidth={1}
                    strokeDasharray="2 2"
                    opacity={0.7}
                  />
                  {hoverSnapshot.items.map((item) => (
                    <circle
                      key={item.id}
                      cx={item.x}
                      cy={item.y}
                      r={3.25}
                      fill={item.color}
                      stroke={chartTheme.surfaceBg}
                      strokeWidth={1.5}
                    />
                  ))}
                </g>
              )}
            </g>
          </svg>

          {/* Compact floating pill for active drag or committed brush selection */}
          {brushBand && (
            <div
              className="pointer-events-none absolute top-1.5 z-10 flex items-center gap-1.5 rounded-full border border-indigo-500/40 bg-pg-surface/95 px-2.5 py-0.5 font-mono text-[10px] font-medium text-pg-text shadow-sm backdrop-blur-sm tabular-nums"
              style={{
                left: `${Math.min(
                  Math.max(PAD_LEFT + 4, brushBand.x + brushBand.width / 2 - 86),
                  Math.max(PAD_LEFT + 4, svgWidth - 190)
                )}px`,
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              <span>
                {formatTimeHms(brushBand.fromMs)} – {formatTimeHms(brushBand.toMs)} (
                {formatDurationShort(brushBand.toMs - brushBand.fromMs)})
              </span>
            </div>
          )}

          {/* Crisp floating hover tooltip */}
          {hoverSnapshot && !dragState && (
            <div
              className="pointer-events-none absolute top-2 z-20 min-w-[148px] rounded-lg border border-pg-border-strong bg-pg-surface/95 px-2.5 py-2 text-[11px] shadow-lg backdrop-blur-sm"
              style={{
                left:
                  hoverSnapshot.x > svgWidth * 0.58
                    ? `${Math.max(PAD_LEFT + 4, hoverSnapshot.x - 168)}px`
                    : `${Math.min(svgWidth - 160, hoverSnapshot.x + 12)}px`,
              }}
            >
              <div className="mb-1 border-b border-pg-border pb-1 font-mono text-[10px] font-medium text-pg-muted tabular-nums">
                {formatTimeHms(hoverSnapshot.ts)}
              </div>
              <div className="space-y-1">
                {hoverSnapshot.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 font-mono text-[11px] tabular-nums"
                  >
                    <span className="flex items-center gap-1.5 truncate text-pg-muted">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="shrink-0 font-semibold text-pg-text">
                      {formatTooltipVal(item.value, unit)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Compact clear selection pill when in compact mode */}
          {compact && activeSelection && !dragState && (
            <button
              type="button"
              onClick={clearSelection}
              className="absolute right-2 top-1.5 z-20 inline-flex items-center gap-1 rounded-full border border-indigo-500/40 bg-pg-surface/95 px-2 py-0.5 text-[10px] font-medium text-indigo-400 hover:bg-indigo-500/10 transition"
            >
              <X className="h-2.5 w-2.5" />
              Clear selection
            </button>
          )}
        </>
      )}
    </div>
  );

  if (compact) {
    return chartBody;
  }

  return (
    <div className="rounded-xl border border-pg-border bg-pg-surface p-4">
      {(title || subtitle || series.length > 0) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title && (
              <h2 className="text-sm font-semibold tracking-tight text-pg-text">{title}</h2>
            )}
            {subtitle && <p className="mt-0.5 text-[11px] text-pg-muted">{subtitle}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activeSelection && (
              <button
                type="button"
                onClick={clearSelection}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-400 hover:bg-indigo-500/20 transition cursor-pointer"
              >
                <X className="h-2.5 w-2.5" />
                Clear selection
              </button>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {series.map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1.5 font-mono text-[10px] text-pg-muted"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span>{s.label}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {chartBody}
    </div>
  );
};
