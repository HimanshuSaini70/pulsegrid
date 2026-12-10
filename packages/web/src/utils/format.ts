/**
 * Defensive number formatter that tolerates undefined, null, NaN, and Infinity.
 */
export function fmt(n: number | string | null | undefined, digits = 1): string {
  if (n === null || n === undefined || n === '') return '—';
  const num = typeof n === 'number' ? n : Number(n);
  if (Number.isNaN(num) || !Number.isFinite(num)) return '—';
  return num.toFixed(digits);
}

/**
 * Safe timestamp formatter returning HH:MM:SS or '—' on invalid values.
 */
export function fmtTime(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour12: false });
}

/**
 * Formats an uptime duration in seconds into a compact human-readable string.
 */
export function fmtUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds) || seconds < 0) {
    return '—';
  }
  const s = Math.floor(seconds);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${s % 60}s`;
  return `${s}s`;
}
