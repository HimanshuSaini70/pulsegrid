import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Eye,
  FileText,
  Flame,
  GitBranch,
  Globe,
  Home,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Plug,
  Search,
  Server,
  Sliders,
  Sparkles,
  Target,
  Users,
  X,
} from 'lucide-react';
import { usePulseGrid } from '../context/PulseGridContext';
import { useAuth } from '../components/AuthGate';
import { CommandPalette } from '../components/CommandPalette';
import { ThemeToggle } from '../components/ThemeToggle';
import { CopilotDrawer } from '../components/ai/CopilotDrawer';
import type { ChaosType, ModuleId } from '../types';
import { fmtTime } from '../utils/format';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  moduleId?: ModuleId;
  matchAlso?: string[];
}

interface NavSection {
  title: string;
  items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'Monitor',
    items: [
      {
        to: '/console/overview',
        label: 'Overview',
        icon: LayoutDashboard,
        matchAlso: ['/console', '/console/'],
      },
      { to: '/console/dashboards', label: 'Dashboards', icon: LayoutGrid },
      { to: '/console/infra', label: 'Infrastructure', icon: Server, moduleId: 'metrics' },
    ],
  },
  {
    title: 'Investigate',
    items: [
      { to: '/console/traces', label: 'Traces', icon: GitBranch, moduleId: 'tracing' },
      { to: '/console/logs', label: 'Logs', icon: FileText, moduleId: 'logs' },
      { to: '/console/alerts', label: 'Alerts', icon: AlertTriangle, moduleId: 'alerts' },
    ],
  },
  {
    title: 'Reliability',
    items: [
      { to: '/console/slo', label: 'SLOs', icon: Target, moduleId: 'slo' },
      { to: '/console/uptime', label: 'Uptime', icon: Globe, moduleId: 'uptime' },
    ],
  },
  {
    title: 'Platform',
    items: [
      { to: '/console/ai', label: 'AI Copilot', icon: Sparkles },
      { to: '/console/integrations', label: 'Integrations', icon: Plug },
      { to: '/console/users', label: 'Access & SSO', icon: Users },
      { to: '/console/modules', label: 'Modules', icon: Sliders },
      { to: '/console/mcp', label: 'MCP Studio', icon: Bot, moduleId: 'mcp' },
    ],
  },
];

const CHAOS_OPTIONS: Array<{ value: ChaosType | 'clear'; label: string }> = [
  { value: 'clear', label: 'Healthy Baseline' },
  { value: 'latency_spike', label: 'latency_spike (Checkout P95 +450ms)' },
  { value: 'error_burst', label: 'error_burst (Payments 5xx Surge)' },
  { value: 'redis_outage', label: 'redis_outage (Cache Drop)' },
  { value: 'db_saturation', label: 'db_saturation (Postgres Pool 98%)' },
  { value: 'pod_crashloop', label: 'pod_crashloop (K8s Inventory OOM)' },
];

function getInitials(name?: string, email?: string): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getRoleLabel(
  isDemoViewer: boolean,
  roleName?: string,
  roleId?: string
): string {
  if (isDemoViewer) return 'Viewer';
  if (roleName) return roleName;
  if (roleId) {
    const cleaned = roleId.replace(/^role-/, '');
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return 'Member';
}

export const ConsoleLayout: React.FC = () => {
  const {
    overview,
    sseConnected,
    lastTimestamp,
    isModuleEnabled,
    injectChaos,
    toggleDemoWorkload,
  } = usePulseGrid();
  const { user, role, isDemoViewer, logout } = useAuth();

  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [chaosBusy, setChaosBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const isAiPage = location.pathname.startsWith('/console/ai');

  const activeChaosType = overview?.activeChaos?.type ?? 'clear';
  const demoEnabled = overview?.demoWorkloadEnabled ?? false;

  const displayName = user?.displayName || user?.name || user?.email || 'Account';
  const roleLabel = getRoleLabel(
    isDemoViewer,
    role?.name || user?.roleName,
    user?.roleId || user?.roleIds?.[0]
  );

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  const handleSwitchToAdminLogin = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleChaosChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value as ChaosType | 'clear';
    setChaosBusy(true);
    try {
      await injectChaos(val);
    } finally {
      setChaosBusy(false);
    }
  };

  const handleDemoToggle = async () => {
    setDemoBusy(true);
    try {
      await toggleDemoWorkload(!demoEnabled);
    } finally {
      setDemoBusy(false);
    }
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between border-r border-pg-border bg-pg-bg">
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-pg-border px-4 py-3.5">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-pg-border-strong bg-pg-surface text-[var(--pg-accent)]">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-pg-text leading-none">
                PulseGrid
              </div>
              <div className="mt-0.5 text-[10px] font-medium text-pg-subtle">Observability</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1 text-pg-muted hover:bg-pg-hover hover:text-pg-text lg:hidden cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search / Command Palette Trigger */}
        <div className="px-3 pt-3 pb-1">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setCmdOpen(true);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-pg-subtle" />
              <span>Search…</span>
            </span>
            <kbd className="rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* 4-Group Navigation */}
        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3" aria-label="Console navigation">
          {NAV_SECTIONS.map((section) => (
            <div key={section.title}>
              <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-pg-subtle">
                {section.title}
              </div>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const enabled = item.moduleId ? isModuleEnabled(item.moduleId) : true;
                  const manualActive =
                    item.matchAlso?.includes(location.pathname) ?? false;

                  return (
                    <div key={item.to} className="flex items-center gap-1">
                      <NavLink
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        className={({ isActive }) => {
                          const active = isActive || manualActive;
                          return `flex flex-1 items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition ${
                            active
                              ? 'border border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] text-pg-text'
                              : 'border border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                          }`;
                        }}
                      >
                        {({ isActive }) => {
                          const active = isActive || manualActive;
                          return (
                            <>
                              <span className="flex items-center gap-2.5">
                                <Icon
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    active ? 'text-[var(--pg-accent)]' : 'text-pg-subtle'
                                  }`}
                                />
                                <span>{item.label}</span>
                              </span>
                              {!enabled && (
                                <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-400">
                                  OFF
                                </span>
                              )}
                            </>
                          );
                        }}
                      </NavLink>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Sidebar Footer: User Card + Compact Links */}
      <div className="space-y-2.5 border-t border-pg-border p-3">
        {/* Signed-in User Card */}
        <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5">
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/console/users"
              onClick={() => setMobileOpen(false)}
              className="flex min-w-0 items-center gap-2.5 hover:opacity-90"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] font-mono text-[10px] font-semibold text-[var(--pg-accent)]">
                {getInitials(displayName, user?.email)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-pg-text">
                    {displayName}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      isDemoViewer
                        ? 'border border-amber-500/30 bg-amber-500/10 text-amber-400'
                        : 'border border-pg-border-strong bg-pg-elevated text-pg-muted'
                    }`}
                  >
                    {roleLabel}
                  </span>
                </div>
                {user?.email && (
                  <div className="truncate text-[11px] text-pg-subtle">{user.email}</div>
                )}
              </div>
            </Link>
          </div>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-pg-border bg-pg-bg px-2 py-1.5 text-[11px] font-medium text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text disabled:opacity-50 cursor-pointer"
          >
            <LogOut className="h-3 w-3" />
            <span>{signingOut ? 'Signing out…' : 'Sign Out'}</span>
          </button>
        </div>

        {/* Compact Status & Docs Strip */}
        <div className="flex items-center justify-between px-1 text-[11px] text-pg-subtle">
          <div className="flex items-center gap-3">
            <Link to="/" className="inline-flex items-center gap-1 hover:text-pg-text">
              <Home className="h-3 w-3" />
              <span>Site</span>
            </Link>
            <Link to="/docs" className="inline-flex items-center gap-1 hover:text-pg-text">
              <BookOpen className="h-3 w-3" />
              <span>Docs</span>
            </Link>
          </div>
          <span className="font-mono text-[10px] tabular-nums">
            Alerts:{' '}
            <strong
              className={
                (overview?.kpis?.activeAlerts ?? 0) > 0 ? 'text-red-400' : 'text-emerald-400'
              }
            >
              {overview?.kpis?.activeAlerts ?? 0}
            </strong>
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-pg-bg text-pg-text">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64">{renderSidebarContent()}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Control Bar */}
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-pg-border bg-pg-bg/90 px-4 py-2.5 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-pg-border p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text lg:hidden cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1.5 text-xs text-pg-muted transition hover:border-pg-border-strong hover:text-pg-text lg:hidden cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 text-pg-subtle" />
              <span className="hidden sm:inline">Search…</span>
              <kbd className="rounded border border-pg-border bg-pg-elevated px-1 font-mono text-[10px] text-pg-subtle">
                ⌘K
              </kbd>
            </button>

            {/* Live Stream Status */}
            <div className="flex items-center gap-2 rounded-full border border-pg-border bg-pg-surface px-2.5 py-1 text-[11px]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  sseConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="font-medium text-pg-text">
                {sseConnected ? 'Live' : 'Connecting'}
              </span>
              {lastTimestamp && (
                <span className="hidden font-mono text-[10px] text-pg-subtle tabular-nums sm:inline">
                  {fmtTime(lastTimestamp)}
                </span>
              )}
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={demoBusy || isDemoViewer}
              onClick={() => void handleDemoToggle()}
              title={
                isDemoViewer
                  ? 'Sign in with an Admin account to toggle synthetic workload'
                  : 'Toggle built-in demo workload'
              }
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                isDemoViewer ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
              } ${
                demoEnabled
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-pg-border bg-pg-surface text-pg-muted hover:border-pg-border-strong hover:text-pg-text'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  demoEnabled ? 'bg-emerald-500' : 'bg-pg-subtle'
                }`}
              />
              <span className="hidden sm:inline">Demo Traffic:</span>
              <span>{demoEnabled ? 'ON' : 'OFF'}</span>
            </button>

            <div
              className={`flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-1 ${
                isDemoViewer ? 'opacity-60' : ''
              }`}
              title={
                isDemoViewer
                  ? 'Sign in with an Admin account to inject chaos faults'
                  : 'Inject a live chaos fault'
              }
            >
              <Flame
                className={`h-3.5 w-3.5 ${
                  activeChaosType !== 'clear' ? 'text-red-500' : 'text-pg-subtle'
                }`}
              />
              <span className="hidden text-[11px] font-medium text-pg-muted sm:inline">Chaos:</span>
              <select
                value={activeChaosType}
                disabled={chaosBusy || isDemoViewer}
                onChange={(e) => void handleChaosChange(e)}
                aria-label="Chaos Fault Injector"
                className={`bg-transparent font-mono text-xs text-pg-text outline-none ${
                  isDemoViewer ? 'cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                {CHAOS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-pg-surface text-pg-text">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <ThemeToggle compact />
          </div>
        </header>

        {/* Read-Only Demo Viewer Banner */}
        {isDemoViewer && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--pg-accent-border)] bg-[var(--pg-accent-soft)] px-4 py-2 text-xs text-pg-text sm:px-6">
            <div className="flex items-center gap-2">
              <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--pg-accent)]" />
              <span>
                <strong className="font-semibold">Read-only Demo Session</strong>
                <span className="text-pg-muted">
                  {' '}
                  · Sign in with an Admin account to edit alerts, dashboards &amp; SSO
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleSwitchToAdminLogin()}
              className="pg-btn-primary rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer"
            >
              Sign in
            </button>
          </div>
        )}

        {/* Active Chaos Banner */}
        {activeChaosType !== 'clear' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-pg-text sm:px-6">
            <div className="flex items-center gap-2 font-mono">
              <Flame className="h-3.5 w-3.5 text-red-500" />
              <span>
                Active chaos fault: <strong>{activeChaosType}</strong> — telemetry, SLO burn rates
                &amp; Causal RCA are reacting live.
              </span>
            </div>
            {!isDemoViewer && (
              <button
                type="button"
                onClick={() => void injectChaos('clear')}
                className="rounded-md border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-pg-text hover:bg-red-500/25 cursor-pointer"
              >
                Clear Fault
              </button>
            )}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      {/* Global Cmd+K Command Palette */}
      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        onOpenCopilot={() => setAiDrawerOpen(true)}
      />

      {/* Floating AI SRE Copilot Drawer */}
      {!isAiPage && (
        <>
          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            data-testid="floating-ask-ai-btn"
            className="pg-btn-primary fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-medium shadow-lg cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Ask AI</span>
          </button>

          <CopilotDrawer
            open={aiDrawerOpen}
            onOpen={() => setAiDrawerOpen(true)}
            onClose={() => setAiDrawerOpen(false)}
          />
        </>
      )}
    </div>
  );
};
