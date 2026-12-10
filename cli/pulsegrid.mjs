#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.resolve(REPO_ROOT, 'data/config.json');
const API_URL = (process.env.PULSEGRID_API_URL || 'http://localhost:4101').replace(/\/+$/, '');
const MCP_URL = (process.env.PULSEGRID_MCP_URL || 'http://localhost:4102').replace(/\/+$/, '');

const MODULES_CATALOG = [
  {
    id: 'metrics',
    name: 'Metrics & Host Telemetry',
    dockerProfile: 'metrics',
    defaultEnabled: true,
    description: 'Real-time RED/USE metrics, Linux host collector, and Prometheus remote scrape engine.',
  },
  {
    id: 'logs',
    name: 'Logs & Stream Explorer',
    dockerProfile: 'logs',
    defaultEnabled: true,
    description: 'Structured log ingestion, trace-correlated log search, and Loki storage connector.',
  },
  {
    id: 'tracing',
    name: 'Distributed Tracing & Topology',
    dockerProfile: 'tracing',
    defaultEnabled: true,
    description: 'End-to-end waterfall spans, service dependency graph, and Tempo backend support.',
  },
  {
    id: 'uptime',
    name: 'Synthetic Uptime Probes',
    dockerProfile: 'uptime',
    defaultEnabled: true,
    description: 'Active HTTP(S)/Blackbox endpoint availability probing with latency histograms and TLS checks.',
  },
  {
    id: 'alerts',
    name: 'Alerting & Incident Manager',
    dockerProfile: 'alerts',
    defaultEnabled: true,
    description: 'Threshold & burn-rate alert evaluator with Alertmanager webhook ingestion and ack/resolve.',
  },
  {
    id: 'slo',
    name: 'SLO & Error Budget Engine',
    dockerProfile: null,
    defaultEnabled: true,
    description: 'Availability and latency SLIs with multi-window burn rates (5m/1h/6h) and policy triggers.',
  },
  {
    id: 'mcp',
    name: 'AI MCP Server & Studio',
    dockerProfile: null,
    defaultEnabled: true,
    description: 'Model Context Protocol server exposing live observability & RCA tools for AI agents.',
  },
  {
    id: 'ebpf',
    name: 'eBPF Zero-Code Profiler',
    dockerProfile: null,
    defaultEnabled: false,
    description: 'Kernel-level eBPF network flow, syscall latency, and zero-instrumentation JVM/Go tracing.',
  },
  {
    id: 'grafana',
    name: 'Grafana Dashboards',
    dockerProfile: 'grafana',
    defaultEnabled: false,
    description: 'Pre-provisioned Grafana instance wired to Prometheus, Loki, and Tempo datasources.',
  },
  {
    id: 'clickhouse',
    name: 'ClickHouse Telemetry Store',
    dockerProfile: 'clickhouse',
    defaultEnabled: false,
    description: 'High-cardinality columnar storage for long-term trace, log, and OTLP metric retention.',
  },
];

async function fetchJson(url, options = {}, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function checkBackendHealth() {
  try {
    const data = await fetchJson(`${API_URL}/api/health`);
    return { reachable: true, data };
  } catch {
    return { reachable: false, data: null };
  }
}

function readLocalConfig() {
  const defaults = {};
  for (const mod of MODULES_CATALOG) {
    defaults[mod.id] = mod.defaultEnabled;
  }

  if (!fs.existsSync(CONFIG_PATH)) {
    return { exists: false, raw: { modules: defaults }, moduleStates: defaults };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    const moduleStates = { ...defaults };
    if (parsed && typeof parsed.modules === 'object' && parsed.modules !== null) {
      for (const mod of MODULES_CATALOG) {
        if (typeof parsed.modules[mod.id] === 'boolean') {
          moduleStates[mod.id] = parsed.modules[mod.id];
        }
      }
    }
    return { exists: true, raw: parsed, moduleStates };
  } catch (err) {
    console.error(`Warning: Failed to parse ${CONFIG_PATH}: ${err.message}`);
    return { exists: false, raw: { modules: defaults }, moduleStates: defaults };
  }
}

function writeLocalConfig(rawConfig, moduleStates) {
  const dir = path.dirname(CONFIG_PATH);
  fs.mkdirSync(dir, { recursive: true });
  const next = {
    ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}),
    modules: { ...moduleStates },
  };
  const tmpPath = `${CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, CONFIG_PATH);
}

async function loadModules() {
  const health = await checkBackendHealth();
  if (health.reachable) {
    try {
      const payload = await fetchJson(`${API_URL}/api/modules`);
      const list = Array.isArray(payload) ? payload : payload.modules || [];
      if (list.length > 0) {
        const states = {};
        for (const mod of MODULES_CATALOG) {
          const match = list.find((m) => m.id === mod.id);
          states[mod.id] = match ? Boolean(match.enabled) : mod.defaultEnabled;
        }
        return { source: 'api', backendReachable: true, moduleStates: states };
      }
    } catch {
      // Fall back to local config file
    }
  }

  const local = readLocalConfig();
  return {
    source: local.exists ? 'file' : 'defaults',
    backendReachable: health.reachable,
    moduleStates: local.moduleStates,
  };
}

function getEnabledProfiles(moduleStates) {
  const profiles = [];
  for (const mod of MODULES_CATALOG) {
    if (moduleStates[mod.id] && mod.dockerProfile && !profiles.includes(mod.dockerProfile)) {
      profiles.push(mod.dockerProfile);
    }
  }
  return profiles;
}

function buildComposeCommand(moduleStates) {
  const profiles = getEnabledProfiles(moduleStates);
  const profileFlags = profiles.map((p) => `--profile ${p}`).join(' ');
  return profileFlags
    ? `docker compose -f infra/docker-compose.yml ${profileFlags} up -d`
    : `docker compose -f infra/docker-compose.yml up -d`;
}

async function cmdStatus() {
  const state = await loadModules();
  const enabledMods = MODULES_CATALOG.filter((m) => state.moduleStates[m.id]);
  const profiles = getEnabledProfiles(state.moduleStates);

  console.log('PulseGrid Control Plane Status');
  console.log('==============================');
  console.log(`Backend API (${API_URL}): ${state.backendReachable ? 'ONLINE' : 'OFFLINE (using local config)'}`);
  console.log(`Config Source: ${state.source === 'api' ? API_URL : CONFIG_PATH}`);
  console.log(`Enabled Modules: ${enabledMods.length}/${MODULES_CATALOG.length}`);
  console.log(`Active Modules:  ${enabledMods.map((m) => m.id).join(', ') || 'none'}`);
  console.log(`Docker Profiles: ${profiles.join(', ') || 'core only (otel-collector)'}`);
  console.log('');
  console.log(`Compose Command:\n  ${buildComposeCommand(state.moduleStates)}`);
}

async function cmdList() {
  const state = await loadModules();
  console.log(`PulseGrid Modules (source: ${state.source})`);
  console.log('------------------------------------------------------------------------');
  for (const mod of MODULES_CATALOG) {
    const enabled = Boolean(state.moduleStates[mod.id]);
    const badge = enabled ? '\x1b[32m[ON]\x1b[0m ' : '\x1b[90m[OFF]\x1b[0m';
    const idCol = mod.id.padEnd(12, ' ');
    console.log(`${badge} ${idCol} ${mod.name}`);
    console.log(`                  ${mod.description}`);
  }
}

async function cmdToggle(moduleId, enabled) {
  const mod = MODULES_CATALOG.find((m) => m.id === moduleId);
  if (!mod) {
    console.error(`Error: Unknown module "${moduleId}".`);
    console.error(`Valid modules: ${MODULES_CATALOG.map((m) => m.id).join(', ')}`);
    process.exit(1);
  }

  const health = await checkBackendHealth();
  if (health.reachable) {
    try {
      await fetchJson(`${API_URL}/api/modules/${encodeURIComponent(moduleId)}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      console.log(`[API] Module "${moduleId}" is now ${enabled ? 'ENABLED' : 'DISABLED'}.`);
      return;
    } catch (err) {
      console.error(`Warning: API toggle failed (${err.message}); falling back to ${CONFIG_PATH}.`);
    }
  }

  const local = readLocalConfig();
  local.moduleStates[moduleId] = enabled;
  writeLocalConfig(local.raw, local.moduleStates);
  console.log(`[Local] Module "${moduleId}" is now ${enabled ? 'ENABLED' : 'DISABLED'} in ${path.relative(REPO_ROOT, CONFIG_PATH)}.`);
}

async function cmdComposeCmd() {
  const state = await loadModules();
  console.log(buildComposeCommand(state.moduleStates));
}

function cmdMcpConfig() {
  const stdioEntry = path.resolve(REPO_ROOT, 'packages/mcp-server/dist/index.js');
  const configs = {
    antigravity: {
      mcpServers: {
        pulsegrid: {
          serverUrl: `${MCP_URL}/mcp`,
        },
      },
    },
    claudeDesktop: {
      mcpServers: {
        pulsegrid: {
          command: 'node',
          args: [stdioEntry, '--stdio'],
          env: {
            PULSEGRID_API_URL: API_URL,
          },
        },
      },
    },
    cursor: {
      mcpServers: {
        pulsegrid: {
          url: `${MCP_URL}/mcp`,
        },
      },
    },
  };

  console.log('# Paste into your AI client MCP configuration:\n');
  console.log('## Antigravity / Streamable HTTP');
  console.log(JSON.stringify(configs.antigravity, null, 2));
  console.log('\n## Claude Desktop (stdio)');
  console.log(JSON.stringify(configs.claudeDesktop, null, 2));
  console.log('\n## Cursor (.cursor/mcp.json)');
  console.log(JSON.stringify(configs.cursor, null, 2));
}

async function cmdGenerateConfigs() {
  const state = await loadModules();
  const artifacts = [
    { label: 'Docker Compose Stack', path: 'infra/docker-compose.yml' },
    { label: 'OTel Collector Config', path: 'infra/otel/otel-collector-config.yaml' },
    { label: 'Prometheus Config', path: 'infra/prometheus/prometheus.yml' },
    { label: 'Prometheus Recording Rules', path: 'infra/prometheus/rules/recording_rules.yml' },
    { label: 'Prometheus SLO Rules', path: 'infra/prometheus/rules/slo_rules.yml' },
    { label: 'Prometheus Alert Rules', path: 'infra/prometheus/rules/alert_rules.yml' },
    { label: 'Loki Config', path: 'infra/loki/loki-config.yaml' },
    { label: 'Promtail Config', path: 'infra/loki/promtail-config.yaml' },
    { label: 'Tempo Config', path: 'infra/tempo/tempo-config.yaml' },
    { label: 'Alertmanager Config', path: 'infra/alertmanager/alertmanager.yml' },
    { label: 'Blackbox Exporter Config', path: 'infra/blackbox/blackbox.yml' },
    { label: 'Grafana Datasources', path: 'infra/grafana/provisioning/datasources/datasources.yml' },
    { label: 'Grafana Dashboards Provider', path: 'infra/grafana/provisioning/dashboards/dashboards.yml' },
    { label: 'Grafana USE Dashboard', path: 'infra/grafana/provisioning/dashboards/infrastructure-use.json' },
    { label: 'Grafana APM RED Dashboard', path: 'infra/grafana/provisioning/dashboards/apm-red-traces.json' },
    { label: 'Grafana SRE SLO Dashboard', path: 'infra/grafana/provisioning/dashboards/sre-slo-burnrate.json' },
    { label: 'Helm Chart', path: 'infra/helm/pulsegrid/Chart.yaml' },
    { label: 'Helm Values', path: 'infra/helm/pulsegrid/values.yaml' },
    { label: 'Universal Installer', path: 'infra/scripts/install-agent.sh' },
  ];

  console.log('PulseGrid Infrastructure Configuration Summary');
  console.log('==============================================');
  console.log(`Enabled Profiles: ${getEnabledProfiles(state.moduleStates).join(', ') || 'core'}`);
  console.log(`Compose Command:  ${buildComposeCommand(state.moduleStates)}\n`);
  console.log('Configuration Files:');
  for (const item of artifacts) {
    const abs = path.resolve(REPO_ROOT, item.path);
    const exists = fs.existsSync(abs) ? 'OK' : 'MISSING';
    console.log(`  [${exists}] ${item.label.padEnd(30, ' ')} -> ${item.path}`);
  }
}

function printHelp() {
  console.log(`PulseGrid CLI — Modular Open-Source Observability Control

Usage:
  node cli/pulsegrid.mjs <command> [options]

Commands:
  status                 Show active modules, enabled count, profiles, and API reachability
  list                   List all 10 modules with [ON]/[OFF] and description
  enable <module>        Enable a module (via API if running, else data/config.json)
  disable <module>       Disable a module (via API if running, else data/config.json)
  compose-cmd            Print docker compose command for currently enabled modules
  mcp-config             Print ready-to-paste MCP config for Antigravity, Claude Desktop, and Cursor
  generate-configs       Print summary & file paths of generated infra configs

Environment:
  PULSEGRID_API_URL      Control plane URL (default: http://localhost:4101)
  PULSEGRID_MCP_URL      MCP HTTP server URL (default: http://localhost:4102)
`);
}

async function main() {
  const [command, arg] = process.argv.slice(2);
  switch (command) {
    case 'status':
      await cmdStatus();
      break;
    case 'list':
      await cmdList();
      break;
    case 'enable':
      if (!arg) {
        console.error('Error: Missing <module> argument. Usage: pulsegrid enable <module>');
        process.exit(1);
      }
      await cmdToggle(arg, true);
      break;
    case 'disable':
      if (!arg) {
        console.error('Error: Missing <module> argument. Usage: pulsegrid disable <module>');
        process.exit(1);
      }
      await cmdToggle(arg, false);
      break;
    case 'compose-cmd':
      await cmdComposeCmd();
      break;
    case 'mcp-config':
      cmdMcpConfig();
      break;
    case 'generate-configs':
      await cmdGenerateConfigs();
      break;
    case '-h':
    case '--help':
    case 'help':
    case undefined:
      printHelp();
      break;
    default:
      console.error(`Error: Unknown command "${command}"\n`);
      printHelp();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Fatal error: ${err.message}`);
  process.exit(1);
});
