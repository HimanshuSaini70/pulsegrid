import { store } from '../store.js';
import { UptimeCheck, UptimeMonitor, UptimeStatus } from '../types.js';

export async function probeMonitor(monitor: UptimeMonitor): Promise<UptimeMonitor> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  const start = performance.now();

  let status: UptimeStatus = 'down';
  let statusCode = 0;
  let errorMsg: string | undefined;

  try {
    const res = await fetch(monitor.url, {
      method: monitor.method || 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'PulseGrid-Synthetic-Probe/1.0',
      },
    });
    statusCode = res.status;
    const latencyMs = Math.max(1, Math.round(performance.now() - start));

    if (res.status >= 200 && res.status < 400) {
      status = latencyMs > 1500 ? 'degraded' : 'up';
    } else if (res.status >= 400 && res.status < 500) {
      status = 'degraded';
      errorMsg = `HTTP ${res.status} ${res.statusText}`;
    } else {
      status = 'down';
      errorMsg = `HTTP ${res.status} ${res.statusText}`;
    }

    recordCheck(monitor, {
      timestamp: new Date().toISOString(),
      status,
      latencyMs,
      statusCode,
      error: errorMsg,
    });
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const message = err instanceof Error ? err.message : 'Probe failed';
    recordCheck(monitor, {
      timestamp: new Date().toISOString(),
      status: 'down',
      latencyMs,
      statusCode: 0,
      error: message.includes('aborted') ? 'Timeout after 5000ms' : message,
    });
  } finally {
    clearTimeout(timeout);
  }

  return monitor;
}

function recordCheck(monitor: UptimeMonitor, check: UptimeCheck): void {
  monitor.checks.push(check);
  if (monitor.checks.length > 60) {
    monitor.checks.splice(0, monitor.checks.length - 60);
  }
  monitor.status = check.status;
  monitor.lastStatusCode = check.statusCode;
  monitor.lastCheckedAt = check.timestamp;
  monitor.sslDaysRemaining = monitor.url.startsWith('https://') ? 82 : null;

  const total = monitor.checks.length;
  const healthyCount = monitor.checks.filter((c) => c.status !== 'down').length;
  monitor.uptime24h = Number(((healthyCount / Math.max(1, total)) * 100).toFixed(2));

  const validLatencies = monitor.checks.map((c) => c.latencyMs);
  const sum = validLatencies.reduce((acc, v) => acc + v, 0);
  monitor.avgLatencyMs = Math.round(sum / Math.max(1, validLatencies.length));
}

export async function runAllUptimeProbes(): Promise<void> {
  await Promise.allSettled(store.uptimeMonitors.map((m) => probeMonitor(m)));
}

let uptimeTimer: NodeJS.Timeout | null = null;

export function startUptimeRunner(): void {
  const mcpHealthUrl = process.env.MCP_HEALTH_URL?.trim();
  if (mcpHealthUrl) {
    const mcpMonitor = store.uptimeMonitors.find((m) => m.id === 'mon-mcp-http');
    if (mcpMonitor) {
      mcpMonitor.url = mcpHealthUrl;
      mcpMonitor.sslDaysRemaining = mcpHealthUrl.startsWith('https://') ? 82 : null;
    }
  }

  // Delay initial run slightly so Express server is already bound on :4101
  setTimeout(() => {
    void runAllUptimeProbes();
  }, 1500);

  if (uptimeTimer) clearInterval(uptimeTimer);
  uptimeTimer = setInterval(() => {
    void runAllUptimeProbes();
  }, 15000);
}
