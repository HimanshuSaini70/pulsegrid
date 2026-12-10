import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Sliders } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import { usePulseGrid } from '../context/PulseGridContext';
import type { GeneratedConfigs } from '../types';

type ConfigTab = 'docker' | 'otel' | 'prometheus' | 'helm' | 'env';

export const ModulesPage: React.FC = () => {
  const { modules, toggleModule, refreshModules } = usePulseGrid();
  const [config, setConfig] = useState<GeneratedConfigs | null>(null);
  const [activeTab, setActiveTab] = useState<ConfigTab>('docker');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const data = await api.getGeneratedConfig();
      setConfig(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load generated configuration');
    }
  }, []);

  useEffect(() => {
    refreshModules();
    loadConfig();
  }, [refreshModules, loadConfig]);

  const handleToggle = async (id: string, current: boolean) => {
    setBusyId(id);
    setError(null);
    try {
      await toggleModule(id, !current);
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle module');
    } finally {
      setBusyId(null);
    }
  };

  const getTabCode = (): { code: string; language: string; filename: string; title: string } => {
    const enabledList =
      config?.enabledProfiles ??
      modules.filter((m) => m.enabled).map((m) => m.dockerProfile || m.id);
    switch (activeTab) {
      case 'docker':
        return {
          title: 'Docker Compose CLI',
          filename: 'docker-compose-run.sh',
          language: 'bash',
          code:
            config?.dockerComposeCmd ||
            `docker compose -f deploy/docker-compose.yml ${enabledList.map((m) => `--profile ${m}`).join(' ')} up -d`,
        };
      case 'otel':
        return {
          title: 'otel-collector-config.yaml',
          filename: 'otel-collector-config.yaml',
          language: 'yaml',
          code:
            config?.otelCollectorYaml ||
            `receivers:\n  otlp:\n    protocols:\n      http:\n        endpoint: 0.0.0.0:4318\n# Enabled profiles: ${enabledList.join(', ')}`,
        };
      case 'prometheus':
        return {
          title: 'prometheus.yml',
          filename: 'prometheus.yml',
          language: 'yaml',
          code:
            config?.prometheusYaml ||
            `global:\n  scrape_interval: 15s\nscrape_configs:\n  - job_name: pulsegrid-control-plane\n    static_configs:\n      - targets: ['localhost:4101']`,
        };
      case 'helm':
        return {
          title: 'helm values.yaml',
          filename: 'values.yaml',
          language: 'yaml',
          code:
            config?.helmValuesYaml ||
            `modules:\n${modules.map((m) => `  ${m.id}:\n    enabled: ${m.enabled}`).join('\n')}`,
        };
      case 'env':
        return {
          title: '.env Configuration',
          filename: '.env',
          language: 'bash',
          code:
            config?.envFile ||
            `PULSEGRID_ENABLED_MODULES=${enabledList.join(',')}\nOTLP_PORT=4101`,
        };
    }
  };

  const tabContent = getTabCode();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-white">
            <Sliders className="h-5 w-5 text-emerald-400" />
            <span>Plug-and-Play Modules &amp; Config Generator</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Enable or disable any of the 10 observability pillars. Sidebar navigation and deployment
            manifests update live.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            refreshModules();
            loadConfig();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-pg-surface px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* 10 Module Toggle Grid */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {modules.map((mod) => (
          <div
            key={mod.id}
            className={`flex flex-col justify-between rounded-xl border p-4 transition ${
              mod.enabled
                ? 'border-emerald-500/30 bg-pg-surface'
                : 'border-white/[0.07] bg-pg-bg opacity-80'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{mod.name}</h3>
                    <Badge status={mod.status || (mod.enabled ? 'enabled' : 'disabled')} />
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                    id: {mod.id} · {mod.category}
                    {mod.port ? ` · :${mod.port}` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busyId === mod.id}
                  onClick={() => handleToggle(mod.id, mod.enabled)}
                  aria-label={`Toggle ${mod.name}`}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
                    mod.enabled
                      ? 'border-emerald-400/50 bg-emerald-500/30'
                      : 'border-white/15 bg-zinc-800'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full transition ${
                      mod.enabled ? 'translate-x-5 bg-emerald-400' : 'translate-x-1 bg-zinc-400'
                    }`}
                  />
                </button>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-zinc-400">{mod.description}</p>
            </div>

            {mod.features && mod.features.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-2.5">
                {mod.features.map((f) => (
                  <span
                    key={f}
                    className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                  >
                    {f}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Live Generated Config Tabs */}
      <div className="rounded-xl border border-white/[0.08] bg-pg-surface p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Live Generated Deployment Manifests</h2>
            <p className="text-[11px] text-zinc-400">
              Automatically synchronized with your active module selection
              {config?.enabledProfiles && config.enabledProfiles.length > 0
                ? ` (${config.enabledProfiles.length} active profiles)`
                : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-white/[0.08] bg-pg-bg p-1">
            {(
              [
                { id: 'docker', label: 'Docker Compose CLI' },
                { id: 'otel', label: 'otel-collector-config.yaml' },
                { id: 'prometheus', label: 'prometheus.yml' },
                { id: 'helm', label: 'helm values.yaml' },
                { id: 'env', label: '.env' },
              ] as Array<{ id: ConfigTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`rounded-md px-3 py-1.5 font-mono text-xs transition ${
                  activeTab === t.id
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <CodeBlock
          title={tabContent.title}
          filename={tabContent.filename}
          language={tabContent.language}
          code={tabContent.code}
          downloadable
        />
      </div>
    </div>
  );
};
