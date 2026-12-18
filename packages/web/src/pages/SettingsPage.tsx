import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FlaskConical } from 'lucide-react';
import { useAuth } from '../components/AuthGate';
import type { AuthUser } from '../components/AuthGate';
import type { IamRole } from '../components/iam/types';
import { PageHeader, pageButtonPrimary, pageButtonSecondary } from '../components/PageHeader';
import { usePulseGrid } from '../context/PulseGridContext';
import type { ChaosType } from '../types';
import { FeatureSettingsPanel } from './ModulesPage';
import { McpSettingsPanel } from './McpStudioPage';
import { RetentionCompliancePanel } from '../components/settings/RetentionCompliancePanel';
import UsersPage from './UsersPage';

// ---------------------------------------------------------------------------
// Shared helpers (also used by ConsoleLayout)
// ---------------------------------------------------------------------------

export interface ChaosScenario {
  value: ChaosType;
  label: string;
  description: string;
}

/** Plain-language descriptions of the simulated incidents the demo can run. */
export const CHAOS_SCENARIOS: ChaosScenario[] = [
  {
    value: 'latency_spike',
    label: 'Slow checkout',
    description: 'The checkout service responds about 450 ms slower than usual.',
  },
  {
    value: 'error_burst',
    label: 'Payment errors',
    description: 'The payments service starts returning server errors (HTTP 5xx).',
  },
  {
    value: 'redis_outage',
    label: 'Cache outage',
    description: 'The Redis cache stops responding, so requests fall back to the database.',
  },
  {
    value: 'db_saturation',
    label: 'Database overload',
    description: 'The Postgres connection pool fills up to 98% and queries start queueing.',
  },
  {
    value: 'pod_crashloop',
    label: 'Crashing pod',
    description: 'A Kubernetes pod in the inventory service runs out of memory and keeps restarting.',
  },
];

/**
 * Demo tools (sample traffic and simulated incidents) are only for workspace
 * owners and admins. Read-only demo viewers never see them.
 */
export function canUseDemoTools(
  user: AuthUser | null,
  role: IamRole | null,
  isDemoViewer: boolean
): boolean {
  if (!user || isDemoViewer) return false;
  const roleIds = [role?.id, user.roleId, ...(user.roleIds ?? [])]
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
    .map((id) => id.toLowerCase().replace(/^role-/, ''));
  if (roleIds.some((id) => id === 'owner' || id === 'admin')) return true;
  const roleNames = [role?.name, user.roleName]
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
    .map((name) => name.trim().toLowerCase());
  return roleNames.some((name) => name === 'owner' || name === 'admin');
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

type SettingsTab = 'features' | 'access' | 'retention' | 'mcp' | 'demo';

interface TabDef {
  id: SettingsTab;
  label: string;
  adminOnly?: boolean;
}

const TABS: TabDef[] = [
  { id: 'features', label: 'Features' },
  { id: 'access', label: 'Access & SSO' },
  { id: 'retention', label: 'Retention & compliance' },
  { id: 'mcp', label: 'AI agents & MCP' },
  { id: 'demo', label: 'Demo tools', adminOnly: true },
];

const DEFAULT_TAB: SettingsTab = 'features';

function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    value === 'features' ||
    value === 'access' ||
    value === 'retention' ||
    value === 'mcp' ||
    value === 'demo'
  );
}

// ---------------------------------------------------------------------------
// Demo tools panel
// ---------------------------------------------------------------------------

function toChaosType(value: string | undefined | null): ChaosType | 'clear' {
  const match = CHAOS_SCENARIOS.find((sc) => sc.value === value);
  return match ? match.value : 'clear';
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `${sec}s`;
  return `${min}m ${sec.toString().padStart(2, '0')}s`;
}

const DemoToolsPanel: React.FC = () => {
  const { overview, injectChaos, toggleDemoWorkload } = usePulseGrid();
  const demoEnabled = overview?.demoWorkloadEnabled ?? false;
  const activeChaos = overview?.activeChaos ?? null;
  const activeType: ChaosType | 'clear' = toChaosType(activeChaos?.type);

  const [selected, setSelected] = useState<ChaosType>(
    activeType !== 'clear' ? activeType : CHAOS_SCENARIOS[0].value
  );
  const [demoBusy, setDemoBusy] = useState(false);
  const [chaosBusy, setChaosBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (activeType !== 'clear') setSelected(activeType);
  }, [activeType]);

  useEffect(() => {
    if (!activeChaos) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeChaos]);

  const activeScenario = CHAOS_SCENARIOS.find((sc) => sc.value === activeType);
  const remainingMs = activeChaos ? activeChaos.expiresAt - now : 0;

  const handleDemoToggle = async () => {
    setDemoBusy(true);
    setError(null);
    try {
      await toggleDemoWorkload(!demoEnabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change sample traffic');
    } finally {
      setDemoBusy(false);
    }
  };

  const runChaos = async (type: ChaosType | 'clear') => {
    setChaosBusy(true);
    setError(null);
    try {
      await injectChaos(type);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the simulated incident');
    } finally {
      setChaosBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-pg-muted">
        Tools for demos and testing. They create fake data in this workspace, so only owners and
        admins can see them.
      </p>

      {error && (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
          {error}
        </div>
      )}

      {/* Sample traffic */}
      <section className="flex flex-col gap-4 rounded-lg border border-pg-border bg-pg-surface p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-pg-text">Sample traffic</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-pg-muted">
            Generate realistic requests, logs and traces from a built-in demo shop so you can explore
            PulseGrid before connecting your own services. Turning it off also stops any simulated
            incident and removes the sample data.
          </p>
          <div className="mt-3 inline-flex items-center gap-1.5 text-xs">
            <span className={`h-1.5 w-1.5 rounded-full ${demoEnabled ? 'bg-emerald-500' : 'bg-pg-subtle'}`} />
            <span className={demoEnabled ? 'text-emerald-400' : 'text-pg-subtle'}>
              {demoEnabled ? 'On' : 'Off'}
            </span>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={demoEnabled}
          aria-label={demoEnabled ? 'Turn off sample traffic' : 'Turn on sample traffic'}
          disabled={demoBusy}
          onClick={() => void handleDemoToggle()}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 cursor-pointer ${
            demoEnabled ? 'border-transparent bg-pg-accent' : 'border-pg-border-strong bg-pg-elevated'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform ${
              demoEnabled ? 'translate-x-[18px] bg-[#ffffff]' : 'translate-x-0.5 bg-pg-subtle'
            }`}
          />
        </button>
      </section>

      {/* Simulated incidents */}
      <section className="space-y-4 rounded-lg border border-pg-border bg-pg-surface p-4 sm:p-5">
        <div>
          <h2 className="text-sm font-semibold text-pg-text">Simulate an incident</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-pg-muted">
            Break something on purpose to see how charts, alerts, SLOs and the AI Copilot react. A
            simulation stops by itself after 2 minutes.
            {!demoEnabled && ' Turn on sample traffic first for the clearest results.'}
          </p>
        </div>

        {activeScenario && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-pg-text">
            <span className="flex items-center gap-2">
              <FlaskConical className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                <strong className="font-semibold">{activeScenario.label}</strong> is running
                {remainingMs > 0 && (
                  <span className="text-pg-muted"> · ends in {formatRemaining(remainingMs)}</span>
                )}
              </span>
            </span>
            <button
              type="button"
              disabled={chaosBusy}
              onClick={() => void runChaos('clear')}
              className={`${pageButtonSecondary} cursor-pointer`}
            >
              {chaosBusy ? 'Stopping…' : 'Stop simulation'}
            </button>
          </div>
        )}

        <fieldset className="space-y-2" disabled={chaosBusy}>
          <legend className="sr-only">Incident to simulate</legend>
          {CHAOS_SCENARIOS.map((sc) => {
            const checked = selected === sc.value;
            return (
              <label
                key={sc.value}
                className={`flex cursor-pointer items-start gap-3 rounded-md border px-3.5 py-2.5 transition ${
                  checked ? 'border-pg-accent/30 bg-pg-accent/10' : 'border-pg-border hover:bg-pg-hover'
                }`}
              >
                <input
                  type="radio"
                  name="chaos-scenario"
                  value={sc.value}
                  checked={checked}
                  onChange={() => setSelected(sc.value)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--pg-accent)]"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-pg-text">
                    {sc.label}
                    {activeType === sc.value && (
                      <span className="ml-2 text-xs font-normal text-amber-400">Running</span>
                    )}
                  </span>
                  <span className="block text-xs text-pg-muted">{sc.description}</span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={chaosBusy || activeType === selected}
            onClick={() => void runChaos(selected)}
            className={`${pageButtonPrimary} pg-btn-primary cursor-pointer`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>
              {chaosBusy
                ? 'Starting…'
                : activeType === 'clear'
                  ? 'Start simulation'
                  : activeType === selected
                    ? 'Already running'
                    : 'Switch simulation'}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export const SettingsPage: React.FC = () => {
  const { user, role, isDemoViewer } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const showDemo = canUseDemoTools(user, role, isDemoViewer);

  const visibleTabs = useMemo(() => TABS.filter((t) => !t.adminOnly || showDemo), [showDemo]);

  const requested = searchParams.get('tab');
  const activeTab: SettingsTab =
    isSettingsTab(requested) && visibleTabs.some((t) => t.id === requested) ? requested : DEFAULT_TAB;

  const selectTab = (tab: SettingsTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === DEFAULT_TAB) {
      next.delete('tab');
    } else {
      next.set('tab', tab);
    }
    setSearchParams(next, { replace: true });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const idx = visibleTabs.findIndex((t) => t.id === activeTab);
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextTab = visibleTabs[(idx + delta + visibleTabs.length) % visibleTabs.length];
    selectTab(nextTab.id);
    requestAnimationFrame(() => document.getElementById(`settings-tab-${nextTab.id}`)?.focus());
  };

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Choose which features are on, manage who can sign in, and connect AI agents."
      >
        <div
          role="tablist"
          aria-label="Settings sections"
          onKeyDown={handleTabKeyDown}
          className="flex gap-1 overflow-x-auto border-b border-pg-border"
        >
          {visibleTabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                id={`settings-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-pg-accent text-pg-text'
                    : 'border-transparent text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </PageHeader>

      <div
        role="tabpanel"
        id={`settings-panel-${activeTab}`}
        aria-labelledby={`settings-tab-${activeTab}`}
      >
        {activeTab === 'features' && <FeatureSettingsPanel canEdit={!isDemoViewer} />}
        {activeTab === 'access' && <UsersPage />}
        {activeTab === 'retention' && <RetentionCompliancePanel />}
        {activeTab === 'mcp' && <McpSettingsPanel />}
        {activeTab === 'demo' && showDemo && <DemoToolsPanel />}
      </div>
    </div>
  );
};

export default SettingsPage;
