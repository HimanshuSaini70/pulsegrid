import http from 'node:http';
import https from 'node:https';
import type tls from 'node:tls';
import { store } from '../store.js';
import { UptimeCheck, UptimeMonitor, UptimeStatus } from '../types.js';
import { ALLOWED_UPTIME_METHODS, SsrfError, validateMonitorUrl } from './ssrfGuard.js';

const PROBE_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

interface ProbeResult {
  statusCode: number;
  statusMessage: string;
  sslDaysRemaining: number | null;
}

function extractSslDaysRemaining(socket: unknown): number | null {
  if (!socket || typeof (socket as tls.TLSSocket).getPeerCertificate !== 'function') {
    return null;
  }
  try {
    const cert = (socket as tls.TLSSocket).getPeerCertificate();
    if (!cert || !cert.valid_to) return null;
    const expiryMs = Date.parse(cert.valid_to);
    if (!Number.isFinite(expiryMs)) return null;
    return Math.floor((expiryMs - Date.now()) / (1000 * 60 * 60 * 24));
  } catch {
    return null;
  }
}

async function performSingleHop(
  rawUrl: string,
  method: string,
  remainingMs: number
): Promise<{
  statusCode: number;
  statusMessage: string;
  location?: string;
  sslDaysRemaining: number | null;
}> {
  const target = await validateMonitorUrl(rawUrl);
  const isHttps = target.url.protocol === 'https:';
  const transport = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    const timeoutMs = Math.max(250, remainingMs);
    const req = transport.request(
      target.url,
      {
        method,
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'PulseGrid-Synthetic-Probe/1.0',
        },
        lookup: (_hostname, options, callback) => {
          const opts = options as { all?: boolean } | undefined;
          if (opts && opts.all) {
            (callback as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
              null,
              [{ address: target.resolvedAddress, family: target.family }]
            );
          } else {
            callback(null, target.resolvedAddress, target.family);
          }
        },
      },
      (res) => {
        const sslDaysRemaining = isHttps ? extractSslDaysRemaining(res.socket) : null;
        const locationHeader = res.headers.location;
        const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
        // Drain response body immediately to free sockets cleanly
        res.resume();
        resolve({
          statusCode: res.statusCode ?? 0,
          statusMessage: res.statusMessage ?? '',
          location,
          sslDaysRemaining,
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${PROBE_TIMEOUT_MS}ms`));
    });
    req.on('error', (err) => {
      reject(err);
    });
    req.end();
  });
}

async function executeValidatedProbe(rawUrl: string, rawMethod: string): Promise<ProbeResult> {
  let method = (rawMethod || 'GET').toUpperCase();
  if (!ALLOWED_UPTIME_METHODS.has(method)) {
    throw new SsrfError(`Unsupported HTTP method: ${method}`);
  }

  let currentUrl = rawUrl;
  const deadline = Date.now() + PROBE_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`Timeout after ${PROBE_TIMEOUT_MS}ms`);
    }

    const res = await performSingleHop(currentUrl, method, remainingMs);
    if (REDIRECT_STATUS_CODES.has(res.statusCode) && res.location) {
      if (hop === MAX_REDIRECTS) {
        return {
          statusCode: res.statusCode,
          statusMessage: res.statusMessage,
          sslDaysRemaining: res.sslDaysRemaining,
        };
      }
      const nextUrl = new URL(res.location, currentUrl).toString();
      await validateMonitorUrl(nextUrl);
      currentUrl = nextUrl;
      if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && method === 'POST')) {
        method = 'GET';
      }
      continue;
    }

    return {
      statusCode: res.statusCode,
      statusMessage: res.statusMessage,
      sslDaysRemaining: res.sslDaysRemaining,
    };
  }

  throw new Error('Maximum redirect limit reached');
}

export async function probeMonitor(monitor: UptimeMonitor): Promise<UptimeMonitor> {
  const start = performance.now();

  let status: UptimeStatus = 'down';
  let statusCode = 0;
  let errorMsg: string | undefined;
  let sslDaysRemaining: number | null = null;

  try {
    const res = await executeValidatedProbe(monitor.url, monitor.method || 'GET');
    statusCode = res.statusCode;
    sslDaysRemaining = res.sslDaysRemaining;
    const latencyMs = Math.max(1, Math.round(performance.now() - start));

    if (res.statusCode >= 200 && res.statusCode < 400) {
      status = latencyMs > 1500 ? 'degraded' : 'up';
    } else if (res.statusCode >= 400 && res.statusCode < 500) {
      status = 'degraded';
      errorMsg = `HTTP ${res.statusCode} ${res.statusMessage}`.trim();
    } else {
      status = 'down';
      errorMsg = `HTTP ${res.statusCode} ${res.statusMessage}`.trim();
    }

    recordCheck(
      monitor,
      {
        timestamp: new Date().toISOString(),
        status,
        latencyMs,
        statusCode,
        error: errorMsg,
      },
      sslDaysRemaining
    );
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const message = err instanceof Error ? err.message : 'Probe failed';
    recordCheck(
      monitor,
      {
        timestamp: new Date().toISOString(),
        status: 'down',
        latencyMs,
        statusCode: 0,
        error: message.includes('aborted') ? `Timeout after ${PROBE_TIMEOUT_MS}ms` : message,
      },
      null
    );
  }

  return monitor;
}

function recordCheck(
  monitor: UptimeMonitor,
  check: UptimeCheck,
  sslDaysRemaining: number | null
): void {
  monitor.checks.push(check);
  if (monitor.checks.length > 60) {
    monitor.checks.splice(0, monitor.checks.length - 60);
  }
  monitor.status = check.status;
  monitor.lastStatusCode = check.statusCode;
  monitor.lastCheckedAt = check.timestamp;
  monitor.sslDaysRemaining = monitor.url.startsWith('https://') ? sslDaysRemaining : null;

  const total = monitor.checks.length;
  const healthyCount = monitor.checks.filter((c) => c.status !== 'down').length;
  monitor.uptime24h = Number(((healthyCount / Math.max(1, total)) * 100).toFixed(2));

  const validLatencies = monitor.checks.map((c) => c.latencyMs);
  const sum = validLatencies.reduce((acc, v) => acc + v, 0);
  monitor.avgLatencyMs = Math.round(sum / Math.max(1, validLatencies.length));
}

let probesInFlight = false;

export async function runAllUptimeProbes(): Promise<void> {
  if (probesInFlight) return;
  probesInFlight = true;
  try {
    await Promise.allSettled([...store.uptimeMonitors].map((m) => probeMonitor(m)));
  } catch (err) {
    console.error('[PulseGrid Uptime] Probe cycle error:', err);
  } finally {
    probesInFlight = false;
  }
}

let uptimeTimer: NodeJS.Timeout | null = null;
let initialProbeTimer: NodeJS.Timeout | null = null;

export function startUptimeRunner(): void {
  const mcpHealthUrl = process.env.MCP_HEALTH_URL?.trim();
  if (mcpHealthUrl) {
    const mcpMonitor = store.uptimeMonitors.find((m) => m.id === 'mon-mcp-http');
    if (mcpMonitor) {
      mcpMonitor.url = mcpHealthUrl;
      mcpMonitor.sslDaysRemaining = null;
    }
  }

  // Delay initial run slightly so Express server is already bound on :4101
  if (initialProbeTimer) clearTimeout(initialProbeTimer);
  initialProbeTimer = setTimeout(() => {
    void runAllUptimeProbes();
  }, 1500);

  if (uptimeTimer) clearInterval(uptimeTimer);
  uptimeTimer = setInterval(() => {
    void runAllUptimeProbes();
  }, 15000);
}

export function stopUptimeRunner(): void {
  if (initialProbeTimer) {
    clearTimeout(initialProbeTimer);
    initialProbeTimer = null;
  }
  if (uptimeTimer) {
    clearInterval(uptimeTimer);
    uptimeTimer = null;
  }
}
