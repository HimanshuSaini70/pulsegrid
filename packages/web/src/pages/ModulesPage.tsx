import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import { CodeBlock } from '../components/CodeBlock';
import { pageButtonSecondary } from '../components/PageHeader';
import { usePulseGrid } from '../context/PulseGridContext';
import type { GeneratedConfigs, ModuleConfig } from '../types';

/**
 * Settings → Features.
 *
 * Plain-language on/off switches for each PulseGrid feature, plus (collapsed)
 * deployment files for teams that self-host PulseGrid.
 */

interface FeatureCopy {
  name: string;
  description: string;
}

/** Friendly names and one-sentence descriptions, keyed by module id. */
const FEATURE_COPY: Record<string, FeatureCopy> = {
  metrics: {
    name: 'Infrastructure metrics',
    description:
      'Collect CPU, memory, disk and network usage from your hosts, containers and Kubernetes clusters.',
  },
  logs: {
    name: 'Logs',
    description: 'Store and search your application logs, with similar messages grouped together.',
  },
  tracing: {
    name: 'Traces and service map',
    description:
      'Follow each request across your services to see where time is spent and how services depend on each other.',
  },
  uptime: {
    name: 'Uptime checks',
    description: 'Check your websites and APIs on a schedule and warn you when they stop responding.',
  },
  alerts: {
    name: 'Alerts',
    description: 'Notify your team by Slack, email or webhook when something goes wrong.',
  },
  slo: {
    name: 'SLOs',
    description: 'Track reliability targets and see how much error budget you have left.',
  },
  mcp: {
    name: 'AI agent access',
    description:
      'Let AI assistants such as the built-in AI Copilot, Claude or Cursor read your telemetry through MCP.',
  },
  ebpf: {
    name: 'Automatic profiling',
    description:
      'Capture service metrics from the Linux kernel without changing your code. Requires the eBPF agent on your hosts.',
  },
  grafana: {
    name: 'Grafana',
    description: 'View your PulseGrid data in a Grafana instance you already run.',
  },
  clickhouse: {
    name: 'ClickHouse storage',
    description: 'Keep long-term telemetry in a ClickHouse database that you manage.',
  },
};

const CORE_FEATURE_IDS = new Set(['metrics', 'logs', 'tracing', 'uptime', 'alerts', 'slo', 'mcp']);

type ConfigTab = 'docker' | 'otel' | 'prometheus' | 'helm' | 'env';

const CONFIG_TABS: Array<{ id: ConfigTab; label: string; filename: string; language: string }> = [
  { id: 'docker', label: 'Docker Compose', filename: 'docker-compose-run.sh', language: 'bash' },
  { id: 'helm', label: 'Helm values', filename: 'values.yaml', language: 'yaml' },
  { id: 'otel', label: 'OpenTelemetry Collector', filename: 'otel-collector-config.yaml', language: 'yaml' },
  { id: 'prometheus', label: 'Prometheus', filename: 'prometheus.yml', language: 'yaml' },
  { id: 'env', label: 'Environment file', filename: '.env', language: 'bash' },
];

function configCode(config: GeneratedConfigs, tab: ConfigTab): string {
  switch (tab) {
    case 'docker':
      return config.dockerComposeCmd;
    case 'otel':
      return config.otelCollectorYaml;
    case 'prometheus':
      return config.prometheusYaml;
    case 'helm':
      return config.helmValuesYaml;
    case 'env':
      return config.envFile;
  }
}

function featureCopy(mod: ModuleConfig): FeatureCopy {
  return FEATURE_COPY[mod.id] ?? { name: mod.name, description: mod.description };
}

const FeatureStatus: React.FC<{ mod: ModuleConfig }> = ({ mod }) => {
  if (!mod.enabled || mod.status === 'disabled') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-pg-subtle">
        <span className="h-1.5 w-1.5 rounded-full bg-pg-subtle" />
        Off
      </span>
    );
  }
  if (mod.status === 'external-ready') {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs text-amber-400"
        title="This feature is on, but the external service it needs is not reachable yet."
      >
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Waiting for connection
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      Running
    </span>
  );
};

const ToggleSwitch: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}> = ({ checked, disabled, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
      checked ? 'border-transparent bg-pg-accent' : 'border-pg-border-strong bg-pg-elevated'
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform ${
        checked ? 'translate-x-[18px] bg-[#ffffff]' : 'translate-x-0.5 bg-pg-subtle'
      }`}
    />
  </button>
);

export interface FeatureSettingsPanelProps {
  /** When false, switches are shown read-only (e.g. demo viewer sessions). */
  canEdit?: boolean;
}

export const FeatureSettingsPanel: React.FC<FeatureSettingsPanelProps> = ({ canEdit = true }) => {
  const { modules, toggleModule, refreshModules } = usePulseGrid();
  const [config, setConfig] = useState<GeneratedConfigs | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ConfigTab>('docker');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const data = await api.getGeneratedConfig();
      setConfig(data);
      setConfigError(null);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Could not load deployment files');
    }
  }, []);

  useEffect(() => {
    void refreshModules();
    void loadConfig();
  }, [refreshModules, loadConfig]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshModules(), loadConfig()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggle = async (mod: ModuleConfig) => {
    setBusyId(mod.id);
    setError(null);
    try {
      await toggleModule(mod.id, !mod.enabled);
      await loadConfig();
    } catch (err) {
      const name = featureCopy(mod).name;
      setError(
        err instanceof Error
          ? `Could not turn ${mod.enabled ? 'off' : 'on'} ${name}: ${err.message}`
          : `Could not update ${name}`
      );
    } finally {
      setBusyId(null);
    }
  };

  const coreFeatures = modules.filter((m) => CORE_FEATURE_IDS.has(m.id));
  const addOns = modules.filter((m) => !CORE_FEATURE_IDS.has(m.id));
  const activeTabMeta = CONFIG_TABS.find((t) => t.id === activeTab) ?? CONFIG_TABS[0];

  const renderGroup = (title: string, description: string, list: ModuleConfig[]) =>
    list.length === 0 ? null : (
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-pg-text">{title}</h2>
          <p className="text-xs text-pg-muted">{description}</p>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((mod) => {
            const copy = featureCopy(mod);
            return (
              <div
                key={mod.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-pg-border bg-pg-surface p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-medium text-pg-text">{copy.name}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-pg-muted">{copy.description}</p>
                  </div>
                  <ToggleSwitch
                    checked={mod.enabled}
                    disabled={!canEdit || busyId === mod.id}
                    label={`${mod.enabled ? 'Turn off' : 'Turn on'} ${copy.name}`}
                    onChange={() => void handleToggle(mod)}
                  />
                </div>
                <FeatureStatus mod={mod} />
              </div>
            );
          })}
        </div>
      </section>
    );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-pg-muted">
          Turn features on or off for your whole workspace. Turning a feature off hides its page and
          stops collecting that kind of data.
          {!canEdit && ' You need an Admin account to change these.'}
        </p>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className={`${pageButtonSecondary} cursor-pointer`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-400"
        >
          {error}
        </div>
      )}

      {modules.length === 0 ? (
        <div className="rounded-lg border border-pg-border bg-pg-surface px-4 py-10 text-center text-sm text-pg-muted">
          Loading features…
        </div>
      ) : (
        <>
          {renderGroup('Core features', 'The building blocks of monitoring in PulseGrid.', coreFeatures)}
          {renderGroup(
            'Add-ons',
            'Optional features that connect to software you run yourself.',
            addOns
          )}
        </>
      )}

      <details className="group rounded-lg border border-pg-border bg-pg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 select-none">
          <div>
            <div className="text-sm font-medium text-pg-text">Self-hosting: deployment files</div>
            <div className="text-xs text-pg-muted">
              Running PulseGrid on your own servers? These files match the features turned on above.
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-pg-subtle transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-3 border-t border-pg-border p-4">
          <div
            role="tablist"
            aria-label="Deployment file format"
            className="flex flex-wrap gap-1 rounded-lg border border-pg-border bg-pg-bg p-1"
          >
            {CONFIG_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => setActiveTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-pg-surface text-pg-text shadow-sm ring-1 ring-pg-border'
                    : 'text-pg-muted hover:text-pg-text'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {config ? (
            <CodeBlock
              title={activeTabMeta.filename}
              filename={activeTabMeta.filename}
              language={activeTabMeta.language}
              code={configCode(config, activeTab)}
              downloadable
            />
          ) : (
            <div className="rounded-lg border border-pg-border bg-pg-bg px-4 py-8 text-center text-xs text-pg-muted">
              {configError ?? 'Loading deployment files…'}
            </div>
          )}
        </div>
      </details>
    </div>
  );
};

/** @deprecated Use Settings → Features (`/console/settings?tab=features`). */
export const ModulesPage = FeatureSettingsPanel;

export default FeatureSettingsPanel;
