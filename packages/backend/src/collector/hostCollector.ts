import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { store } from '../store.js';
import { InfraResource } from '../types.js';

const execFileAsync = promisify(execFile);

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

let prevCpu: CpuTimesSnapshot | null = null;
let tickCounter = 0;
let hostCollectInFlight = false;
const EXEC_MAX_BUFFER = 4 * 1024 * 1024;

function sampleCpuTimes(): CpuTimesSnapshot {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

function computeCpuPercent(): number {
  const current = sampleCpuTimes();
  if (!prevCpu) {
    prevCpu = current;
    const load1 = os.loadavg()[0] ?? 0;
    const cores = Math.max(1, os.cpus().length);
    return Number(Math.min(100, Math.max(1, (load1 / cores) * 100)).toFixed(1));
  }

  const idleDelta = current.idle - prevCpu.idle;
  const totalDelta = current.total - prevCpu.total;
  prevCpu = current;

  if (totalDelta <= 0) {
    return store.hostMetrics.cpuPercent;
  }
  const usage = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Number(Math.min(100, Math.max(0.2, usage)).toFixed(1));
}

async function getRootDiskPercent(): Promise<number> {
  try {
    const { stdout } = await execFileAsync('df', ['-k', '/'], {
      timeout: 2000,
      maxBuffer: EXEC_MAX_BUFFER,
      killSignal: 'SIGKILL',
    });
    const lines = stdout.trim().split('\n');
    if (lines.length >= 2) {
      const parts = lines[1].trim().split(/\s+/);
      // Use% column is typically index 4 (e.g. "42%")
      const pctStr = parts.find((p) => p.endsWith('%'));
      if (pctStr) {
        const parsed = parseFloat(pctStr.replace('%', ''));
        if (!Number.isNaN(parsed)) return Number(parsed.toFixed(1));
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return store.hostMetrics.diskPercent;
}

async function collectLiveDockerContainers(): Promise<void> {
  try {
    const { stdout } = await execFileAsync('docker', ['ps', '--format', '{{json .}}'], {
      timeout: 2000,
      maxBuffer: EXEC_MAX_BUFFER,
      killSignal: 'SIGKILL',
    });
    const lines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const seenIds = new Set<string>();
    for (const line of lines) {
      try {
        const container = JSON.parse(line) as {
          ID?: string;
          Names?: string;
          Image?: string;
          State?: string;
          Status?: string;
          Ports?: string;
        };
        const cid = `live-docker-${container.ID ?? container.Names ?? 'unknown'}`;
        seenIds.add(cid);
        const isUp = (container.State ?? '').toLowerCase() === 'running';
        const resource: InfraResource = {
          id: cid,
          name: container.Names || container.ID || 'docker-container',
          type: 'docker',
          subtype: container.Image || 'container',
          region: 'local-docker',
          status: isUp ? 'healthy' : 'warning',
          isLiveHost: true,
          cpuPercent: 0,
          memoryPercent: 0,
          diskPercent: 0,
          networkMbps: 0,
          uptimeSec: 0,
          labels: {
            source: 'live-docker',
            image: container.Image || 'unknown',
            state: container.State || 'running',
            metricsUnavailable: 'true',
          },
          metrics: {
            statusText: container.Status || 'Up',
            ports: container.Ports || 'none',
          },
          lastSeen: new Date().toISOString(),
        };
        store.infraResources.set(cid, resource);
      } catch {
        // Skip malformed json line
      }
    }

    // Prune stale live-docker entries that exited
    for (const key of store.infraResources.keys()) {
      if (key.startsWith('live-docker-') && !seenIds.has(key)) {
        store.infraResources.delete(key);
      }
    }
  } catch {
    // Docker not running or not accessible; ignore gracefully
  }
}

export async function collectHostTelemetry(): Promise<void> {
  if (hostCollectInFlight) return;
  hostCollectInFlight = true;
  try {
  tickCounter += 1;
  const cpuPercent = computeCpuPercent();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memoryPercent = Number(((usedMem / Math.max(1, totalMem)) * 100).toFixed(1));
  const diskPercent = await getRootDiskPercent();
  const loadAvg = os.loadavg().map((n) => Number(n.toFixed(2)));
  const uptimeSec = Math.round(os.uptime());
  const hostname = os.hostname();

  store.hostMetrics = {
    hostname,
    cpuPercent,
    memoryPercent,
    diskPercent,
    loadAvg,
    totalMemGb: Number((totalMem / 1024 ** 3).toFixed(2)),
    freeMemGb: Number((freeMem / 1024 ** 3).toFixed(2)),
    uptimeSec,
  };

  const status: 'healthy' | 'warning' | 'critical' =
    cpuPercent > 90 || memoryPercent > 92
      ? 'critical'
      : cpuPercent > 75 || memoryPercent > 82
        ? 'warning'
        : 'healthy';

  const liveHostResource: InfraResource = {
    id: 'live-host',
    name: `${hostname} (LIVE HOST)`,
    type: 'vm',
    subtype: `${os.platform()}/${os.arch()} · ${os.cpus().length} vCPU`,
    region: 'local-host',
    status,
    isLiveHost: true,
    cpuPercent,
    memoryPercent,
    diskPercent,
    networkMbps: Number((8.5 + (cpuPercent / 100) * 25).toFixed(1)),
    uptimeSec,
    labels: {
      hostname,
      platform: os.platform(),
      arch: os.arch(),
      release: os.release(),
      badge: 'LIVE HOST',
    },
    metrics: {
      load1m: loadAvg[0] ?? 0,
      load5m: loadAvg[1] ?? 0,
      load15m: loadAvg[2] ?? 0,
      totalMemGb: store.hostMetrics.totalMemGb,
      freeMemGb: store.hostMetrics.freeMemGb,
      cores: os.cpus().length,
    },
    lastSeen: new Date().toISOString(),
  };

  store.infraResources.set('live-host', liveHostResource);

  if (tickCounter % 4 === 1) {
    await collectLiveDockerContainers();
  }

  if (tickCounter === 1 || tickCounter % 6 === 0) {
    store.addLog({
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      severity: status === 'critical' ? 'ERROR' : status === 'warning' ? 'WARN' : 'INFO',
      service: 'host-collector',
      host: hostname,
      message: `Live host sample: cpu=${cpuPercent}% mem=${memoryPercent}% disk=${diskPercent}% load1=${loadAvg[0] ?? 0}`,
      source: 'system',
      attributes: {
        cpuPercent,
        memoryPercent,
        diskPercent,
        loadAvg,
        cores: os.cpus().length,
      },
    });
  }
  } catch (err) {
    console.error('[PulseGrid HostCollector] Tick error:', err);
  } finally {
    hostCollectInFlight = false;
  }
}

let hostTimer: NodeJS.Timeout | null = null;

export function startHostCollector(): void {
  // Initial sample immediately
  void collectHostTelemetry();
  if (hostTimer) clearInterval(hostTimer);
  hostTimer = setInterval(() => {
    void collectHostTelemetry();
  }, 5000);
}

export function stopHostCollector(): void {
  if (hostTimer) {
    clearInterval(hostTimer);
    hostTimer = null;
  }
}
