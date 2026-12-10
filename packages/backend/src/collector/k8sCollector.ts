import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { evaluateAlerts } from '../engine/alertEngine.js';
import { evaluateRca } from '../engine/rcaEngine.js';
import { store } from '../store.js';
import {
  InfraResource,
  K8sCollectorMode,
  K8sHistoryPoint,
  K8sNamespaceSummary,
  K8sPodCondition,
  K8sPodContainerDetail,
  K8sPodDetailResponse,
  K8sPodEventItem,
  K8sProvider,
  K8sSummary,
} from '../types.js';

const SA_TOKEN_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/token';
const SA_CA_PATH = '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt';
const REQUEST_TIMEOUT_MS = 5000;
const MAX_K8S_RESPONSE_BYTES = 10 * 1024 * 1024;
const NODE_STATS_CONCURRENCY = 5;
let warnedPlaintextK8sProxy = false;

interface K8sMetadata {
  name?: string;
  namespace?: string;
  uid?: string;
  generation?: number;
  creationTimestamp?: string;
  labels?: Record<string, string>;
  ownerReferences?: Array<{ kind?: string; name?: string }>;
}

interface K8sNode {
  metadata?: K8sMetadata;
  spec?: {
    providerID?: string;
  };
  status?: {
    conditions?: Array<{ type?: string; status?: string; reason?: string }>;
    capacity?: Record<string, string>;
    allocatable?: Record<string, string>;
    nodeInfo?: {
      kubeletVersion?: string;
      osImage?: string;
      containerRuntimeVersion?: string;
    };
  };
}

interface K8sNamespace {
  metadata?: K8sMetadata;
}

interface K8sContainerSpec {
  name?: string;
  image?: string;
  ports?: Array<{ containerPort?: number; name?: string; protocol?: string }>;
  resources?: {
    limits?: Record<string, string>;
    requests?: Record<string, string>;
  };
}

interface K8sContainerStatus {
  name?: string;
  image?: string;
  ready?: boolean;
  restartCount?: number;
  state?: {
    waiting?: { reason?: string; message?: string };
    terminated?: { reason?: string; exitCode?: number };
    running?: { startedAt?: string };
  };
  lastState?: {
    terminated?: { reason?: string; exitCode?: number };
  };
}

interface K8sPodConditionRaw {
  type?: string;
  status?: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

interface K8sPod {
  metadata?: K8sMetadata;
  spec?: {
    nodeName?: string;
    serviceAccountName?: string;
    serviceAccount?: string;
    containers?: K8sContainerSpec[];
  };
  status?: {
    phase?: string;
    reason?: string;
    qosClass?: string;
    podIP?: string;
    startTime?: string;
    conditions?: K8sPodConditionRaw[];
    containerStatuses?: K8sContainerStatus[];
    initContainerStatuses?: K8sContainerStatus[];
  };
}

interface K8sEventRaw {
  type?: string;
  reason?: string;
  message?: string;
  count?: number;
  firstTimestamp?: string;
  lastTimestamp?: string;
  eventTime?: string;
  metadata?: { creationTimestamp?: string };
  source?: { component?: string; host?: string };
  reportingComponent?: string;
  reportingInstance?: string;
  series?: { count?: number; lastObservedTime?: string };
}

interface K8sDeployment {
  metadata?: K8sMetadata;
  spec?: {
    replicas?: number;
    selector?: { matchLabels?: Record<string, string> };
    template?: {
      spec?: {
        containers?: K8sContainerSpec[];
      };
    };
  };
  status?: {
    replicas?: number;
    readyReplicas?: number;
    availableReplicas?: number;
    updatedReplicas?: number;
  };
}

interface KubeletStatsSummary {
  node?: {
    nodeName?: string;
    cpu?: { usageNanoCores?: number };
    memory?: { workingSetBytes?: number };
    fs?: { usedBytes?: number; capacityBytes?: number };
    network?: {
      rxBytes?: number;
      txBytes?: number;
      interfaces?: Array<{ rxBytes?: number; txBytes?: number }>;
    };
  };
  pods?: Array<{
    podRef?: { name?: string; namespace?: string; uid?: string };
    containers?: Array<{
      name?: string;
      cpu?: { usageNanoCores?: number };
      memory?: { workingSetBytes?: number };
    }>;
    cpu?: { usageNanoCores?: number };
    memory?: { workingSetBytes?: number };
    'ephemeral-storage'?: { usedBytes?: number; capacityBytes?: number };
    network?: {
      rxBytes?: number;
      txBytes?: number;
      interfaces?: Array<{ rxBytes?: number; txBytes?: number }>;
    };
  }>;
}

export interface K8sClientConfig {
  mode: K8sCollectorMode;
  baseUrl: string;
  caCert?: Buffer;
  readToken?: () => string;
}

interface NetSample {
  bytes: number;
  ts: number;
}

const MAX_HISTORY_SAMPLES = 120;

const previousPodRestarts = new Map<string, number>();
const previousPodEffectivePhase = new Map<string, string>();
const previousNodeReady = new Map<string, boolean>();
const previousNetSamples = new Map<string, NetSample>();
const previousDeployments = new Map<string, { generation: number; images: string; replicas: number }>();

const rawPodsMap = new Map<string, K8sPod>();
const podHistoryMap = new Map<string, K8sHistoryPoint[]>();
const nodeHistoryMap = new Map<string, K8sHistoryPoint[]>();

function pushHistorySample(
  map: Map<string, K8sHistoryPoint[]>,
  key: string,
  sample: K8sHistoryPoint
): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(sample);
  if (list.length > MAX_HISTORY_SAMPLES) {
    list.splice(0, list.length - MAX_HISTORY_SAMPLES);
  }
}

let pollTimer: NodeJS.Timeout | null = null;
let pollInFlight = false;

export function detectK8sMode(): K8sClientConfig {
  const toggle = (process.env.K8S_COLLECTOR || 'auto').trim().toLowerCase();
  if (toggle === 'off' || toggle === 'false' || toggle === '0') {
    return { mode: 'disabled', baseUrl: '' };
  }

  const serviceHost = process.env.KUBERNETES_SERVICE_HOST?.trim();
  if (serviceHost && fs.existsSync(SA_TOKEN_PATH)) {
    const port = process.env.KUBERNETES_SERVICE_PORT?.trim() || '443';
    const formattedHost =
      serviceHost.includes(':') && !serviceHost.startsWith('[') ? `[${serviceHost}]` : serviceHost;
    const caCert = fs.existsSync(SA_CA_PATH) ? fs.readFileSync(SA_CA_PATH) : undefined;
    return {
      mode: 'in-cluster',
      baseUrl: `https://${formattedHost}:${port}`,
      caCert,
      readToken: () => fs.readFileSync(SA_TOKEN_PATH, 'utf-8').trim(),
    };
  }

  const proxyUrl = process.env.K8S_API_URL?.trim();
  if (proxyUrl) {
    try {
      const parsed = new URL(proxyUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        console.error(`[PulseGrid K8s] Ignoring invalid K8S_API_URL protocol: ${parsed.protocol}`);
        return { mode: 'disabled', baseUrl: '' };
      }
      if (
        parsed.protocol === 'http:' &&
        !warnedPlaintextK8sProxy &&
        parsed.hostname !== 'localhost' &&
        parsed.hostname !== '127.0.0.1' &&
        parsed.hostname !== '::1'
      ) {
        warnedPlaintextK8sProxy = true;
        console.warn(`[PulseGrid K8s] Using plaintext HTTP for K8S_API_URL (${parsed.origin})`);
      }
      return {
        mode: 'proxy',
        baseUrl: proxyUrl.replace(/\/+$/, ''),
      };
    } catch {
      console.error('[PulseGrid K8s] Ignoring malformed K8S_API_URL');
      return { mode: 'disabled', baseUrl: '' };
    }
  }

  return { mode: 'disabled', baseUrl: '' };
}

export function getK8sRequestConfig(): K8sClientConfig {
  return detectK8sMode();
}

export function isK8sCollectorConnected(): boolean {
  return store.k8sSummary.connected;
}

export function parseCpuMillicores(raw?: string | number): number {
  if (raw === undefined || raw === null) return 0;
  const s = String(raw).trim();
  if (!s) return 0;
  if (s.endsWith('m')) {
    const val = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(val) ? val : 0;
  }
  if (s.endsWith('n')) {
    const val = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(val) ? val / 1_000_000 : 0;
  }
  if (s.endsWith('u')) {
    const val = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(val) ? val / 1_000 : 0;
  }
  const cores = Number.parseFloat(s);
  return Number.isFinite(cores) ? cores * 1000 : 0;
}

export function parseMemoryMi(raw?: string | number): number {
  if (raw === undefined || raw === null) return 0;
  const s = String(raw).trim();
  if (!s) return 0;

  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)$/.exec(s);
  if (!match) return 0;

  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num)) return 0;
  const unit = match[2];

  const MIB = 1024 * 1024;
  switch (unit) {
    case '':
      return num / MIB;
    case 'Ki':
      return num / 1024;
    case 'Mi':
      return num;
    case 'Gi':
      return num * 1024;
    case 'Ti':
      return num * 1024 * 1024;
    case 'Pi':
      return num * 1024 * 1024 * 1024;
    case 'Ei':
      return num * 1024 * 1024 * 1024 * 1024;
    case 'k':
    case 'K':
      return (num * 1e3) / MIB;
    case 'M':
      return (num * 1e6) / MIB;
    case 'G':
      return (num * 1e9) / MIB;
    case 'T':
      return (num * 1e12) / MIB;
    case 'P':
      return (num * 1e15) / MIB;
    case 'E':
      return (num * 1e18) / MIB;
    case 'm':
      return num / 1000 / MIB;
    default:
      return num / MIB;
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(Math.max(0, Math.min(100, value)).toFixed(1));
}

function uptimeFromTimestamp(ts?: string): number {
  if (!ts) return 0;
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.round((Date.now() - ms) / 1000));
}

function computeNetworkMbps(
  key: string,
  network:
    | {
        rxBytes?: number;
        txBytes?: number;
        interfaces?: Array<{ rxBytes?: number; txBytes?: number }>;
      }
    | undefined,
  nowMs: number
): number {
  if (!network) return 0;
  let totalBytes = (network.rxBytes ?? 0) + (network.txBytes ?? 0);
  if (totalBytes === 0 && Array.isArray(network.interfaces)) {
    for (const iface of network.interfaces) {
      totalBytes += (iface.rxBytes ?? 0) + (iface.txBytes ?? 0);
    }
  }
  const prev = previousNetSamples.get(key);
  previousNetSamples.set(key, { bytes: totalBytes, ts: nowMs });
  if (!prev || nowMs <= prev.ts || totalBytes < prev.bytes) return 0;
  const elapsedSec = (nowMs - prev.ts) / 1000;
  const mbps = ((totalBytes - prev.bytes) * 8) / (elapsedSec * 1_000_000);
  return Number(mbps.toFixed(2));
}

function detectProvider(nodes: K8sNode[]): K8sProvider {
  for (const node of nodes) {
    const pid = (node.spec?.providerID || '').toLowerCase();
    if (pid.startsWith('gce://')) return 'gke';
    if (pid.startsWith('aws://')) return 'eks';
    if (pid.startsWith('azure://')) return 'aks';
    if (pid.startsWith('kind://')) return 'kind';
    if (pid.startsWith('openshift://')) return 'openshift';
  }

  for (const node of nodes) {
    const name = (node.metadata?.name || '').toLowerCase();
    const labels = node.metadata?.labels || {};
    if (name.startsWith('kind-') || 'io.x-k8s.kind/role' in labels) return 'kind';
    if ('cloud.google.com/gke-nodepool' in labels) return 'gke';
    if ('eks.amazonaws.com/nodegroup' in labels) return 'eks';
    if ('kubernetes.azure.com/agentpool' in labels) return 'aks';
    if ('node.openshift.io/os_id' in labels) return 'openshift';
  }

  return 'unknown';
}

function fetchK8sJson<T>(config: K8sClientConfig, apiPath: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const targetUrl = new URL(`${config.baseUrl}${apiPath}`);
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (config.readToken) {
      try {
        const token = config.readToken();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      } catch (err) {
        reject(new Error(`Failed to read serviceaccount token: ${(err as Error).message}`));
        return;
      }
    }

    const req = transport.request(
      targetUrl,
      {
        method: 'GET',
        headers,
        timeout: REQUEST_TIMEOUT_MS,
        ...(isHttps && config.caCert ? { ca: config.caCert } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let overflowed = false;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_K8S_RESPONSE_BYTES) {
            overflowed = true;
            req.destroy(
              new Error(`Kubernetes API ${apiPath} exceeded max response size (${MAX_K8S_RESPONSE_BYTES} bytes)`)
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (overflowed) return;
          const body = Buffer.concat(chunks).toString('utf-8');
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new Error(`Kubernetes API ${apiPath} returned HTTP ${status}`));
            return;
          }
          try {
            resolve(JSON.parse(body) as T);
          } catch {
            reject(new Error(`Invalid JSON from Kubernetes API ${apiPath}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Kubernetes API ${apiPath} timed out after ${REQUEST_TIMEOUT_MS}ms`));
    });
    req.on('error', (err) => {
      reject(err);
    });
    req.end();
  });
}

function resolvePodPhaseAndStatus(pod: K8sPod): {
  rawPhase: string;
  effectivePhase: string;
  status: 'healthy' | 'warning' | 'critical';
  restarts: number;
  readyContainers: number;
  totalContainers: number;
  isRunningAndReady: boolean;
} {
  const rawPhase = pod.status?.phase || 'Unknown';
  const specContainers = pod.spec?.containers || [];
  const containerStatuses = pod.status?.containerStatuses || [];
  const initStatuses = pod.status?.initContainerStatuses || [];
  const allStatuses = [...initStatuses, ...containerStatuses];

  const totalContainers = Math.max(specContainers.length, containerStatuses.length);
  const readyContainers = containerStatuses.filter((c) => c.ready).length;
  const restarts = allStatuses.reduce((sum, c) => sum + (c.restartCount ?? 0), 0);

  const CRITICAL_WAITING_REASONS = new Set([
    'CrashLoopBackOff',
    'ImagePullBackOff',
    'ErrImagePull',
    'CreateContainerConfigError',
    'InvalidImageName',
  ]);

  let waitingReason = '';
  for (const cs of allStatuses) {
    const reason = cs.state?.waiting?.reason;
    if (reason) {
      waitingReason = reason;
      if (CRITICAL_WAITING_REASONS.has(reason)) break;
    }
  }

  const effectivePhase = waitingReason || pod.status?.reason || rawPhase;

  let status: 'healthy' | 'warning' | 'critical';
  if (rawPhase === 'Failed' || CRITICAL_WAITING_REASONS.has(waitingReason)) {
    status = 'critical';
  } else if (rawPhase === 'Succeeded') {
    status = 'healthy';
  } else if (
    rawPhase === 'Running' &&
    totalContainers > 0 &&
    readyContainers === totalContainers &&
    restarts < 5
  ) {
    status = 'healthy';
  } else {
    status = 'warning';
  }

  const isRunningAndReady =
    rawPhase === 'Running' &&
    !CRITICAL_WAITING_REASONS.has(waitingReason) &&
    totalContainers > 0 &&
    readyContainers === totalContainers;

  return {
    rawPhase,
    effectivePhase,
    status,
    restarts,
    readyContainers,
    totalContainers,
    isRunningAndReady,
  };
}

function labelsMatch(
  selector: Record<string, string> | undefined,
  podLabels: Record<string, string> | undefined
): boolean {
  if (!selector || !podLabels) return false;
  const entries = Object.entries(selector);
  if (entries.length === 0) return false;
  return entries.every(([k, v]) => podLabels[k] === v);
}

export async function collectK8sSnapshot(): Promise<K8sSummary> {
  if (pollInFlight) {
    return store.k8sSummary;
  }

  const config = detectK8sMode();
  if (config.mode === 'disabled') {
    store.k8sSummary = {
      ...store.k8sSummary,
      connected: false,
      mode: 'disabled',
      error: undefined,
    };
    return store.k8sSummary;
  }

  pollInFlight = true;
  try {
    const [versionRes, nodesRes, namespacesRes, podsRes, deploymentsRes] = await Promise.all([
      fetchK8sJson<{ gitVersion?: string }>(config, '/version'),
      fetchK8sJson<{ items?: K8sNode[] }>(config, '/api/v1/nodes'),
      fetchK8sJson<{ items?: K8sNamespace[] }>(config, '/api/v1/namespaces'),
      fetchK8sJson<{ items?: K8sPod[] }>(config, '/api/v1/pods'),
      fetchK8sJson<{ items?: K8sDeployment[] }>(config, '/apis/apps/v1/deployments'),
    ]);

    const nodes = nodesRes.items ?? [];
    const namespaces = namespacesRes.items ?? [];
    const pods = podsRes.items ?? [];
    const deployments = deploymentsRes.items ?? [];

    const nodeNames = nodes
      .map((n) => n.metadata?.name)
      .filter((name): name is string => Boolean(name));
    const nodeStatsResults: Array<
      PromiseSettledResult<{ nodeName: string; stats: KubeletStatsSummary }>
    > = [];
    for (let i = 0; i < nodeNames.length; i += NODE_STATS_CONCURRENCY) {
      const batch = nodeNames.slice(i, i + NODE_STATS_CONCURRENCY);
      const batchResults = await Promise.allSettled(
        batch.map(async (nodeName) => {
          const stats = await fetchK8sJson<KubeletStatsSummary>(
            config,
            `/api/v1/nodes/${encodeURIComponent(nodeName)}/proxy/stats/summary`
          );
          return { nodeName, stats };
        })
      );
      nodeStatsResults.push(...batchResults);
    }

    const nodeStatsMap = new Map<string, KubeletStatsSummary['node']>();
    const podStatsMap = new Map<
      string,
      NonNullable<KubeletStatsSummary['pods']>[number]
    >();

    for (const res of nodeStatsResults) {
      if (res.status === 'fulfilled') {
        const { nodeName, stats } = res.value;
        if (stats.node) {
          nodeStatsMap.set(nodeName, stats.node);
        }
        if (Array.isArray(stats.pods)) {
          for (const ps of stats.pods) {
            const pNs = ps.podRef?.namespace;
            const pName = ps.podRef?.name;
            if (pNs && pName) {
              podStatsMap.set(`${pNs}/${pName}`, ps);
            }
          }
        }
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const provider = detectProvider(nodes);
    const clusterName =
      process.env.CLUSTER_NAME?.trim() || (provider === 'kind' ? 'kind' : 'k8s-cluster');
    const k8sVersion = versionRes.gitVersion || 'unknown';

    const nodeCapacities = new Map<
      string,
      { cpuMillicores: number; memoryMi: number; region: string }
    >();
    let fallbackNodeCpuMillicores = 0;
    let fallbackNodeMemMi = 0;

    const newK8sIds = new Set<string>();

    // Count pods running per node
    const runningPodsByNode = new Map<string, number>();
    for (const pod of pods) {
      const nodeName = pod.spec?.nodeName;
      if (nodeName && pod.status?.phase === 'Running') {
        runningPodsByNode.set(nodeName, (runningPodsByNode.get(nodeName) ?? 0) + 1);
      }
    }

    // Map Nodes
    for (const node of nodes) {
      const nodeName = node.metadata?.name || 'unknown-node';
      const nodeId = `k8s-node-${nodeName}`;
      newK8sIds.add(nodeId);

      const cpuCapMillicores = parseCpuMillicores(
        node.status?.capacity?.cpu || node.status?.allocatable?.cpu
      );
      const memCapMi = parseMemoryMi(
        node.status?.capacity?.memory || node.status?.allocatable?.memory
      );
      const region =
        node.metadata?.labels?.['topology.kubernetes.io/region'] ||
        node.metadata?.labels?.['failure-domain.beta.kubernetes.io/region'] ||
        clusterName;

      nodeCapacities.set(nodeName, {
        cpuMillicores: cpuCapMillicores,
        memoryMi: memCapMi,
        region,
      });
      if (fallbackNodeCpuMillicores === 0 && cpuCapMillicores > 0) {
        fallbackNodeCpuMillicores = cpuCapMillicores;
      }
      if (fallbackNodeMemMi === 0 && memCapMi > 0) {
        fallbackNodeMemMi = memCapMi;
      }

      const nStat = nodeStatsMap.get(nodeName);
      const cpuMillicores = Number(((nStat?.cpu?.usageNanoCores ?? 0) / 1_000_000).toFixed(1));
      const memoryMi = Number(((nStat?.memory?.workingSetBytes ?? 0) / (1024 * 1024)).toFixed(1));
      pushHistorySample(nodeHistoryMap, nodeName, { ts: nowMs, cpuMillicores, memoryMi });

      const cpuPercent =
        cpuCapMillicores > 0 ? clampPercent((cpuMillicores / cpuCapMillicores) * 100) : 0;
      const memoryPercent = memCapMi > 0 ? clampPercent((memoryMi / memCapMi) * 100) : 0;

      const fsUsed = nStat?.fs?.usedBytes ?? 0;
      const fsCap = nStat?.fs?.capacityBytes ?? 0;
      const diskPercent = fsCap > 0 ? clampPercent((fsUsed / fsCap) * 100) : 0;
      const networkMbps = computeNetworkMbps(nodeId, nStat?.network, nowMs);

      const readyCond = node.status?.conditions?.find((c) => c.type === 'Ready');
      const isReady = readyCond?.status === 'True';
      const status: 'healthy' | 'warning' | 'critical' = !isReady
        ? 'critical'
        : memoryPercent > 90
          ? 'warning'
          : 'healthy';

      const prevReady = previousNodeReady.get(nodeName);
      if (!isReady && prevReady !== false) {
        store.addChangeEvent({
          id: `chg-node-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          ts: nowMs,
          type: 'node_not_ready',
          name: nodeName,
          summary: `Node ${nodeName} became NotReady (reason=${readyCond?.reason || 'Unknown'})`,
          details: {
            reason: readyCond?.reason || 'Unknown',
            cluster: clusterName,
          },
        });
        store.addLog({
          id: `k8s-node-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          severity: 'WARN',
          service: 'k8s-node',
          host: nodeName,
          message: `Kubernetes node ${nodeName} became NotReady (reason=${readyCond?.reason || 'Unknown'})`,
          source: 'system',
          attributes: {
            'k8s.cluster.name': clusterName,
            'k8s.node.name': nodeName,
            'k8s.namespace.name': '',
            'k8s.pod.name': '',
          },
        });
      }
      previousNodeReady.set(nodeName, isReady);

      const resource: InfraResource = {
        id: nodeId,
        name: nodeName,
        type: 'k8s',
        subtype: 'node',
        region,
        status,
        isLiveHost: false,
        cpuPercent,
        memoryPercent,
        diskPercent,
        networkMbps,
        uptimeSec: uptimeFromTimestamp(node.metadata?.creationTimestamp),
        labels: {
          cluster: clusterName,
          provider,
          source: 'kubernetes-api',
        },
        metrics: {
          kubeletVersion: node.status?.nodeInfo?.kubeletVersion || k8sVersion,
          osImage: node.status?.nodeInfo?.osImage || 'Linux',
          containerRuntime: node.status?.nodeInfo?.containerRuntimeVersion || 'containerd',
          cpuCapacityCores: Number((cpuCapMillicores / 1000).toFixed(2)),
          memoryCapacityGi: Number((memCapMi / 1024).toFixed(2)),
          podsRunning: runningPodsByNode.get(nodeName) ?? 0,
          cpuMillicores,
          memoryMi,
          ready: isReady ? 'Ready' : 'NotReady',
        },
        lastSeen: nowIso,
      };
      store.infraResources.set(nodeId, resource);
    }

    // Namespace accumulators
    const nsMap = new Map<string, K8sNamespaceSummary>();
    for (const ns of namespaces) {
      const name = ns.metadata?.name;
      if (name) {
        nsMap.set(name, { name, pods: 0, runningPods: 0, deployments: 0 });
      }
    }
    const ensureNs = (name: string): K8sNamespaceSummary => {
      let entry = nsMap.get(name);
      if (!entry) {
        entry = { name, pods: 0, runningPods: 0, deployments: 0 };
        nsMap.set(name, entry);
      }
      return entry;
    };

    // Map Pods (keep references for Deployment resource aggregation)
    const podResourcesList: Array<{ pod: K8sPod; resource: InfraResource }> = [];
    let totalRunningPods = 0;

    for (const pod of pods) {
      const podName = pod.metadata?.name || 'unknown-pod';
      const ns = pod.metadata?.namespace || 'default';
      const podId = `k8s-pod-${ns}-${podName}`;
      const podKey = `${ns}/${podName}`;
      newK8sIds.add(podId);

      const {
        effectivePhase,
        status,
        restarts,
        readyContainers,
        totalContainers,
        isRunningAndReady,
      } = resolvePodPhaseAndStatus(pod);

      const nsSummary = ensureNs(ns);
      nsSummary.pods += 1;
      if (isRunningAndReady) {
        nsSummary.runningPods += 1;
        totalRunningPods += 1;
      }

      const pStat = podStatsMap.get(podKey);
      let usageNanoCores = 0;
      let usageWorkingSetBytes = 0;
      if (pStat?.containers && pStat.containers.length > 0) {
        for (const c of pStat.containers) {
          usageNanoCores += c.cpu?.usageNanoCores ?? 0;
          usageWorkingSetBytes += c.memory?.workingSetBytes ?? 0;
        }
      } else if (pStat) {
        usageNanoCores = pStat.cpu?.usageNanoCores ?? 0;
        usageWorkingSetBytes = pStat.memory?.workingSetBytes ?? 0;
      }

      const cpuMillicores = Number((usageNanoCores / 1_000_000).toFixed(1));
      const memoryMi = Number((usageWorkingSetBytes / (1024 * 1024)).toFixed(1));
      rawPodsMap.set(podKey, pod);
      pushHistorySample(podHistoryMap, podKey, { ts: nowMs, cpuMillicores, memoryMi });

      const containersSpec = pod.spec?.containers || [];
      let cpuLimitMillicores = 0;
      let memoryLimitMi = 0;
      for (const c of containersSpec) {
        cpuLimitMillicores += parseCpuMillicores(c.resources?.limits?.cpu);
        memoryLimitMi += parseMemoryMi(c.resources?.limits?.memory);
      }
      cpuLimitMillicores = Number(cpuLimitMillicores.toFixed(1));
      memoryLimitMi = Number(memoryLimitMi.toFixed(1));

      const nodeName = pod.spec?.nodeName;
      const nodeCap = nodeName ? nodeCapacities.get(nodeName) : undefined;
      const refCpuCap = nodeCap?.cpuMillicores || fallbackNodeCpuMillicores;
      const refMemCap = nodeCap?.memoryMi || fallbackNodeMemMi;

      const cpuDenominator = cpuLimitMillicores > 0 ? cpuLimitMillicores : refCpuCap;
      const memDenominator = memoryLimitMi > 0 ? memoryLimitMi : refMemCap;

      const cpuPercent = cpuDenominator > 0 ? clampPercent((cpuMillicores / cpuDenominator) * 100) : 0;
      const memoryPercent = memDenominator > 0 ? clampPercent((memoryMi / memDenominator) * 100) : 0;

      const ephUsed = pStat?.['ephemeral-storage']?.usedBytes ?? 0;
      const ephCap = pStat?.['ephemeral-storage']?.capacityBytes ?? 0;
      const diskPercent = ephCap > 0 ? clampPercent((ephUsed / ephCap) * 100) : 0;
      const networkMbps = computeNetworkMbps(podId, pStat?.network, nowMs);

      const ownerRef = pod.metadata?.ownerReferences?.[0];
      const ownerKind = ownerRef?.kind || '';
      const ownerName = ownerRef?.name || '';
      const primaryImage = containersSpec.map((c) => c.image).filter(Boolean).join(', ');

      // Track restart deltas & critical phase transitions
      const prevRestarts = previousPodRestarts.get(podKey);
      if (prevRestarts !== undefined && restarts > prevRestarts) {
        const delta = restarts - prevRestarts;
        store.recordPodRestartEvent(podId, podName, ns, delta, nowMs);
        store.addChangeEvent({
          id: `chg-restart-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          ts: nowMs,
          type: 'pod_restart',
          namespace: ns,
          name: podName,
          summary: `Pod ${ns}/${podName} restarted (+${delta}, total=${restarts}, phase=${effectivePhase})`,
          details: {
            delta,
            restarts,
            phase: effectivePhase,
            ...(ownerName ? { ownerName } : {}),
            ...(nodeName ? { node: nodeName } : {}),
          },
        });
        store.addLog({
          id: `k8s-restart-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          severity: 'WARN',
          service: ownerName || podName,
          host: nodeName || clusterName,
          message: `Pod ${ns}/${podName} restart count increased by ${delta} (total=${restarts}, phase=${effectivePhase})`,
          source: 'system',
          attributes: {
            'k8s.cluster.name': clusterName,
            'k8s.namespace.name': ns,
            'k8s.pod.name': podName,
            ...(nodeName ? { 'k8s.node.name': nodeName } : {}),
            restarts,
            restartDelta: delta,
            phase: effectivePhase,
          },
        });
      }
      previousPodRestarts.set(podKey, restarts);

      const prevPhase = previousPodEffectivePhase.get(podKey);
      const isCriticalPhase =
        effectivePhase === 'CrashLoopBackOff' ||
        effectivePhase === 'ImagePullBackOff' ||
        effectivePhase === 'ErrImagePull' ||
        effectivePhase === 'CreateContainerConfigError' ||
        effectivePhase === 'InvalidImageName' ||
        effectivePhase === 'Failed';
      if (isCriticalPhase && prevPhase !== effectivePhase) {
        store.addChangeEvent({
          id: `chg-crash-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          ts: nowMs,
          type: 'pod_crash',
          namespace: ns,
          name: podName,
          summary: `Pod ${ns}/${podName} entered ${effectivePhase} (restarts=${restarts})`,
          details: {
            phase: effectivePhase,
            restarts,
            ...(ownerName ? { ownerName } : {}),
            ...(nodeName ? { node: nodeName } : {}),
          },
        });
        store.addLog({
          id: `k8s-phase-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowIso,
          severity: 'WARN',
          service: ownerName || podName,
          host: nodeName || clusterName,
          message: `Pod ${ns}/${podName} entered ${effectivePhase} (restarts=${restarts})`,
          source: 'system',
          attributes: {
            'k8s.cluster.name': clusterName,
            'k8s.namespace.name': ns,
            'k8s.pod.name': podName,
            ...(nodeName ? { 'k8s.node.name': nodeName } : {}),
            restarts,
            phase: effectivePhase,
          },
        });
      }
      previousPodEffectivePhase.set(podKey, effectivePhase);

      const resource: InfraResource = {
        id: podId,
        name: podName,
        type: 'k8s',
        subtype: 'pod',
        region: nodeCap?.region || clusterName,
        status,
        isLiveHost: false,
        cpuPercent,
        memoryPercent,
        diskPercent,
        networkMbps,
        uptimeSec: uptimeFromTimestamp(pod.status?.startTime || pod.metadata?.creationTimestamp),
        labels: {
          cluster: clusterName,
          provider,
          namespace: ns,
          ...(nodeName ? { node: nodeName } : {}),
          source: 'kubernetes-api',
        },
        metrics: {
          phase: effectivePhase,
          ready: `${readyContainers}/${totalContainers}`,
          restarts,
          cpuMillicores,
          memoryMi,
          cpuLimitMillicores,
          memoryLimitMi,
          containers: containersSpec.length,
          image: primaryImage,
          podIP: pod.status?.podIP || '',
          ownerKind,
          ownerName,
        },
        lastSeen: nowIso,
      };
      store.infraResources.set(podId, resource);
      podResourcesList.push({ pod, resource });
    }

    // Map Deployments
    for (const deploy of deployments) {
      const deployName = deploy.metadata?.name || 'unknown-deploy';
      const ns = deploy.metadata?.namespace || 'default';
      const deployId = `k8s-deploy-${ns}-${deployName}`;
      newK8sIds.add(deployId);

      const nsSummary = ensureNs(ns);
      nsSummary.deployments += 1;

      const replicas = deploy.spec?.replicas ?? deploy.status?.replicas ?? 0;
      const readyReplicas = deploy.status?.readyReplicas ?? 0;
      const availableReplicas = deploy.status?.availableReplicas ?? 0;
      const updatedReplicas = deploy.status?.updatedReplicas ?? 0;

      const status: 'healthy' | 'warning' | 'critical' =
        readyReplicas === replicas
          ? 'healthy'
          : replicas > 0 && readyReplicas === 0
            ? 'critical'
            : 'warning';

      const selectorLabels = deploy.spec?.selector?.matchLabels;
      const ownedPods = podResourcesList.filter(({ pod, resource }) => {
        if (resource.labels.namespace !== ns) return false;
        if (labelsMatch(selectorLabels, pod.metadata?.labels)) return true;
        const ownerName = String(resource.metrics.ownerName || '');
        return ownerName === deployName || ownerName.startsWith(`${deployName}-`);
      });

      const avgCpu =
        ownedPods.length > 0
          ? Number(
              (
                ownedPods.reduce((s, p) => s + p.resource.cpuPercent, 0) / ownedPods.length
              ).toFixed(1)
            )
          : 0;
      const avgMem =
        ownedPods.length > 0
          ? Number(
              (
                ownedPods.reduce((s, p) => s + p.resource.memoryPercent, 0) / ownedPods.length
              ).toFixed(1)
            )
          : 0;
      const sumNet =
        ownedPods.length > 0
          ? Number(ownedPods.reduce((s, p) => s + p.resource.networkMbps, 0).toFixed(2))
          : 0;

      const deployImage = (deploy.spec?.template?.spec?.containers || [])
        .map((c) => c.image)
        .filter(Boolean)
        .join(', ');
      const deployKey = `${ns}/${deployName}`;
      const generation = deploy.metadata?.generation ?? 0;
      const prevDeploy = previousDeployments.get(deployKey);
      if (prevDeploy && (generation !== prevDeploy.generation || deployImage !== prevDeploy.images)) {
        const details: Record<string, string | number> = {
          generation,
          previousGeneration: prevDeploy.generation,
          replicas,
          readyReplicas,
        };
        if (deployImage !== prevDeploy.images) {
          details.fromImage = prevDeploy.images;
          details.toImage = deployImage;
        }
        const summary =
          deployImage !== prevDeploy.images
            ? `Deployment ${ns}/${deployName} rolled out (${prevDeploy.images} -> ${deployImage})`
            : `Deployment ${ns}/${deployName} updated (generation ${prevDeploy.generation} -> ${generation})`;
        store.addChangeEvent({
          id: `chg-deploy-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          ts: nowMs,
          type: 'deployment',
          namespace: ns,
          name: deployName,
          summary,
          details,
        });
      }
      previousDeployments.set(deployKey, { generation, images: deployImage, replicas });

      const resource: InfraResource = {
        id: deployId,
        name: deployName,
        type: 'k8s',
        subtype: 'deployment',
        region: clusterName,
        status,
        isLiveHost: false,
        cpuPercent: avgCpu,
        memoryPercent: avgMem,
        diskPercent: 0,
        networkMbps: sumNet,
        uptimeSec: uptimeFromTimestamp(deploy.metadata?.creationTimestamp),
        labels: {
          cluster: clusterName,
          provider,
          namespace: ns,
          source: 'kubernetes-api',
        },
        metrics: {
          replicas,
          readyReplicas,
          availableReplicas,
          updatedReplicas,
          image: deployImage,
        },
        lastSeen: nowIso,
      };
      store.infraResources.set(deployId, resource);
    }

    // Clear stale K8s entries and any simulated type:'k8s' entries while connected
    for (const [id, res] of store.infraResources.entries()) {
      if (res.type === 'k8s' && !newK8sIds.has(id)) {
        store.infraResources.delete(id);
      }
    }

    // Prune tracking maps for deleted pods/nodes/deployments
    const activePodKeys = new Set(
      pods.map((p) => `${p.metadata?.namespace || 'default'}/${p.metadata?.name || 'unknown-pod'}`)
    );
    for (const key of previousPodRestarts.keys()) {
      if (!activePodKeys.has(key)) {
        previousPodRestarts.delete(key);
        previousPodEffectivePhase.delete(key);
      }
    }
    for (const key of rawPodsMap.keys()) {
      if (!activePodKeys.has(key)) {
        rawPodsMap.delete(key);
        podHistoryMap.delete(key);
      }
    }
    const activeNodeNames = new Set(nodes.map((n) => n.metadata?.name || 'unknown-node'));
    for (const key of previousNodeReady.keys()) {
      if (!activeNodeNames.has(key)) {
        previousNodeReady.delete(key);
      }
    }
    for (const key of nodeHistoryMap.keys()) {
      if (!activeNodeNames.has(key)) {
        nodeHistoryMap.delete(key);
      }
    }
    const activeDeployKeys = new Set(
      deployments.map(
        (d) => `${d.metadata?.namespace || 'default'}/${d.metadata?.name || 'unknown-deploy'}`
      )
    );
    for (const key of previousDeployments.keys()) {
      if (!activeDeployKeys.has(key)) {
        previousDeployments.delete(key);
      }
    }
    for (const key of previousNetSamples.keys()) {
      if (!newK8sIds.has(key)) {
        previousNetSamples.delete(key);
      }
    }

    store.pruneOldRestartEvents(nowMs);

    const namespacesSummary = Array.from(nsMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );

    const summary: K8sSummary = {
      connected: true,
      mode: config.mode,
      cluster: {
        name: clusterName,
        provider,
        version: k8sVersion,
        nodeCount: nodes.length,
        namespaceCount: namespacesSummary.length,
        podCount: pods.length,
        runningPods: totalRunningPods,
        deploymentCount: deployments.length,
      },
      namespaces: namespacesSummary,
      lastSyncAt: nowIso,
    };

    store.k8sSummary = summary;
    evaluateAlerts();
    evaluateRca();
    return summary;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error('[PulseGrid K8s] Snapshot error:', rawMsg);
    const sanitized = rawMsg.includes('timed out')
      ? 'Kubernetes API request timed out'
      : rawMsg.includes('HTTP ')
        ? rawMsg.replace(/:.*/s, '')
        : 'Kubernetes API collection failed';
    store.k8sSummary = {
      ...store.k8sSummary,
      connected: false,
      mode: config.mode,
      error: sanitized,
    };
    return store.k8sSummary;
  } finally {
    pollInFlight = false;
  }
}

export function stopK8sCollector(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function startK8sCollector(): void {
  const pollSecRaw = Number(process.env.K8S_POLL_SEC || 15);
  const pollMs = Math.max(3, Number.isFinite(pollSecRaw) ? pollSecRaw : 15) * 1000;

  const config = detectK8sMode();
  store.k8sSummary = {
    ...store.k8sSummary,
    mode: config.mode,
    connected: false,
  };

  if (config.mode === 'disabled') {
    return;
  }

  void collectK8sSnapshot();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void collectK8sSnapshot();
  }, pollMs);
}

function resolvePodServiceName(
  namespace: string,
  podName: string,
  labels: Record<string, string>
): string | null {
  for (const tr of store.traces) {
    if (tr.source !== 'otlp') continue;
    for (const sp of tr.spans) {
      if (String(sp.tags['k8s.pod.name'] ?? '') === podName) {
        const spanNs = sp.tags['k8s.namespace.name'];
        if (spanNs === undefined || String(spanNs) === '' || String(spanNs) === namespace) {
          return sp.service;
        }
      }
    }
  }
  const k8sName = labels['app.kubernetes.io/name']?.trim();
  if (k8sName) return k8sName;
  const appLabel = labels.app?.trim();
  if (appLabel) return appLabel;
  return null;
}

export function getK8sNodeHistory(nodeName: string): K8sHistoryPoint[] {
  return [...(nodeHistoryMap.get(nodeName) ?? [])];
}

export function getK8sPodDetail(namespace: string, name: string): K8sPodDetailResponse | null {
  const podKey = `${namespace}/${name}`;
  const podId = `k8s-pod-${namespace}-${name}`;
  const resource = store.infraResources.get(podId);
  const rawPod = rawPodsMap.get(podKey);
  if (!resource || !rawPod) {
    return null;
  }

  const labels = rawPod.metadata?.labels ?? {};
  const ownerRef = rawPod.metadata?.ownerReferences?.[0];
  const conditions: K8sPodCondition[] = (rawPod.status?.conditions ?? []).map((c) => ({
    type: c.type || '',
    status: c.status || '',
    ...(c.reason ? { reason: c.reason } : {}),
    ...(c.message ? { message: c.message } : {}),
    ...(c.lastTransitionTime ? { lastTransitionTime: c.lastTransitionTime } : {}),
  }));

  const statusMap = new Map<string, K8sContainerStatus>();
  for (const cs of rawPod.status?.containerStatuses ?? []) {
    if (cs.name) statusMap.set(cs.name, cs);
  }

  const containers: K8sPodContainerDetail[] = (rawPod.spec?.containers ?? []).map((specC) => {
    const cName = specC.name || '';
    const st = statusMap.get(cName);
    let state: 'running' | 'waiting' | 'terminated' = 'running';
    let stateReason: string | undefined;
    if (st?.state?.waiting) {
      state = 'waiting';
      stateReason = st.state.waiting.reason;
    } else if (st?.state?.terminated) {
      state = 'terminated';
      stateReason = st.state.terminated.reason;
    }
    const lastTerminationReason = st?.lastState?.terminated?.reason;
    const ports = (specC.ports ?? [])
      .map((p) => p.containerPort)
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));

    return {
      name: cName,
      image: specC.image || st?.image || '',
      ready: Boolean(st?.ready),
      restartCount: st?.restartCount ?? 0,
      state,
      ...(stateReason ? { stateReason } : {}),
      ...(lastTerminationReason ? { lastTerminationReason } : {}),
      ...(specC.resources?.requests?.cpu ? { cpuRequest: specC.resources.requests.cpu } : {}),
      ...(specC.resources?.limits?.cpu ? { cpuLimit: specC.resources.limits.cpu } : {}),
      ...(specC.resources?.requests?.memory
        ? { memoryRequest: specC.resources.requests.memory }
        : {}),
      ...(specC.resources?.limits?.memory ? { memoryLimit: specC.resources.limits.memory } : {}),
      ports,
    };
  });

  const serviceName = resolvePodServiceName(namespace, name, labels);
  const history = [...(podHistoryMap.get(podKey) ?? [])];

  const relatedAlerts = store.incidents.filter(
    (inc) =>
      inc.status !== 'resolved' &&
      ((inc.labels?.pod === name &&
        (!inc.labels?.namespace || inc.labels.namespace === namespace)) ||
        inc.labels?.resourceId === podId ||
        inc.service === name ||
        (serviceName !== null && inc.service === serviceName))
  );

  const relatedSlos = serviceName
    ? store.sloStatuses
        .filter((slo) => slo.service === serviceName)
        .map((slo) => ({
          id: slo.id,
          name: slo.name,
          status: !slo.compliant
            ? 'breached'
            : slo.burnRate5m >= 1.5
              ? 'warning'
              : 'compliant',
        }))
    : [];

  return {
    resource,
    pod: {
      namespace,
      name,
      node: rawPod.spec?.nodeName || '',
      podIP: rawPod.status?.podIP || '',
      phase: String(resource.metrics.phase || rawPod.status?.phase || 'Unknown'),
      qosClass: rawPod.status?.qosClass || 'BestEffort',
      startTime: rawPod.status?.startTime || rawPod.metadata?.creationTimestamp || '',
      serviceAccount: rawPod.spec?.serviceAccountName || rawPod.spec?.serviceAccount || 'default',
      labels,
      ownerKind: ownerRef?.kind || String(resource.metrics.ownerKind || ''),
      ownerName: ownerRef?.name || String(resource.metrics.ownerName || ''),
      conditions,
      containers,
    },
    serviceName,
    history,
    relatedAlerts,
    relatedSlos,
  };
}

export async function getK8sPodEvents(
  namespace: string,
  name: string
): Promise<K8sPodEventItem[]> {
  const config = detectK8sMode();
  if (config.mode === 'disabled') {
    return [];
  }

  const fieldSelector = encodeURIComponent(`involvedObject.name=${name}`);
  const apiPath = `/api/v1/namespaces/${encodeURIComponent(namespace)}/events?fieldSelector=${fieldSelector}`;
  const res = await fetchK8sJson<{ items?: K8sEventRaw[] }>(config, apiPath);
  const items = res.items ?? [];

  return items
    .map((ev): K8sPodEventItem => {
      const firstSeen =
        ev.firstTimestamp || ev.eventTime || ev.metadata?.creationTimestamp || '';
      const lastSeen =
        ev.lastTimestamp ||
        ev.series?.lastObservedTime ||
        ev.eventTime ||
        ev.metadata?.creationTimestamp ||
        firstSeen;
      const source =
        [ev.source?.component || ev.reportingComponent, ev.source?.host || ev.reportingInstance]
          .filter(Boolean)
          .join('/') || 'kubernetes';

      return {
        type: ev.type === 'Warning' ? 'Warning' : 'Normal',
        reason: ev.reason || '',
        message: ev.message || '',
        count: ev.count ?? ev.series?.count ?? 1,
        firstSeen,
        lastSeen,
        source,
      };
    })
    .sort((a, b) => Date.parse(b.lastSeen || '0') - Date.parse(a.lastSeen || '0'));
}
