import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  FileText,
  Flame,
  GitBranch,
  Globe,
  Home,
  LayoutDashboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  Plug,
  Server,
  Sliders,
  Sparkles,
  Target,
  Users,
  X,
} from 'lucide-react';
import { usePulseGrid } from '../context/PulseGridContext';
import { LogoutButton } from '../components/AuthGate';
import { ThemeToggle } from '../components/ThemeToggle';
import { CopilotDrawer } from '../components/ai/CopilotDrawer';
import { AUTH_CHANGED_EVENT } from '../api/client';
import { getAuthMe, logoutSession } from '../components/iam/api';
import type { AuthMeResponse } from '../components/iam/types';
import type { ChaosType, ModuleId } from '../types';
import { fmtTime } from '../utils/format';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  moduleId?: ModuleId;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/console', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/console/dashboards', label: 'Dashboards', icon: LayoutGrid },
  { to: '/console/ai', label: 'AI Copilot', icon: Sparkles },
  { to: '/console/infra', label: 'Infrastructure', icon: Server, moduleId: 'metrics' },
  { to: '/console/traces', label: 'APM & Traces', icon: GitBranch, moduleId: 'tracing' },
  { to: '/console/logs', label: 'Logs Explorer', icon: FileText, moduleId: 'logs' },
  { to: '/console/uptime', label: 'Synthetic Uptime', icon: Globe, moduleId: 'uptime' },
  { to: '/console/slo', label: 'SLOs & Budgets', icon: Target, moduleId: 'slo' },
  { to: '/console/alerts', label: 'Alerts & RCA', icon: AlertTriangle, moduleId: 'alerts' },
  { to: '/console/integrations', label: 'Integrations', icon: Plug },
  { to: '/console/modules', label: 'Plug & Play Modules', icon: Sliders },
  { to: '/console/mcp', label: 'AI MCP Studio', icon: Bot, moduleId: 'mcp' },
  { to: '/console/users', label: 'Users & SSO', icon: Users },
];

const CHAOS_OPTIONS: Array<{ value: ChaosType | 'clear'; label: string }> = [
  { value: 'clear', label: 'None (Healthy Baseline)' },
  { value: 'latency_spike', label: 'latency_spike (Checkout P95 +450ms)' },
  { value: 'error_burst', label: 'error_burst (Payments 5xx Surge)' },
  { value: 'redis_outage', label: 'redis_outage (Cache Connection Drop)' },
  { value: 'db_saturation', label: 'db_saturation (Postgres Pool 98%)' },
  { value: 'pod_crashloop', label: 'pod_crashloop (K8s Inventory OOM)' },
];

export const ConsoleLayout: React.FC = () => {
  const {
    overview,
    sseConnected,
    lastTimestamp,
    isModuleEnabled,
    injectChaos,
    toggleDemoWorkload,
  } = usePulseGrid();

  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [chaosBusy, setChaosBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [authMe, setAuthMe] = useState<AuthMeResponse | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const isAiPage = location.pathname.startsWith('/console/ai');

  useEffect(() => {
    let active = true;
    const loadMe = () => {
      getAuthMe()
        .then((res) => {
          if (active) setAuthMe(res);
        })
        .catch(() => {
          if (active) setAuthMe(null);
        });
    };
    loadMe();
    window.addEventListener(AUTH_CHANGED_EVENT, loadMe);
    return () => {
      active = false;
      window.removeEventListener(AUTH_CHANGED_EVENT, loadMe);
    };
  }, []);

  const handleIamSignOut = async () => {
    setSigningOut(true);
    try {
      await logoutSession();
      setAuthMe((prev) => (prev ? { ...prev, authenticated: false, user: null, role: null } : null));
    } catch {
      // ignore sign-out network errors
    } finally {
      setSigningOut(false);
    }
  };

  const activeChaosType = overview?.activeChaos?.type ?? 'clear';
  const demoEnabled = overview?.demoWorkloadEnabled ?? false;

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
    <div className="flex h-full flex-col justify-between bg-pg-bg border-r border-pg-border">
      <div>
        {/* Brand */}
        <div className="flex items-center justify-between border-b border-pg-border px-4 py-3.5">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold leading-none text-pg-text">PulseGrid</div>
              <div className="mt-0.5 font-mono text-[10px] text-pg-subtle">CONTROL PLANE</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded p-1 text-pg-muted hover:bg-pg-hover lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="space-y-1 p-2.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const enabled = item.moduleId ? isModuleEnabled(item.moduleId) : true;
            return (
              <div key={item.to} className="flex items-center gap-1">
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex flex-1 items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                      isActive
                        ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/30'
                        : 'text-pg-muted hover:bg-pg-hover hover:text-pg-text border border-transparent'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {!enabled && (
                    <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-300">
                      [OFF]
                    </span>
                  )}
                </NavLink>
                {!enabled && (
                  <Link
                    to="/console/modules"
                    title="Enable module"
                    className="rounded border border-pg-border-strong bg-pg-hover px-1.5 py-1 font-mono text-[9px] text-cyan-300 hover:border-cyan-400/40"
                  >
                    ON
                  </Link>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Bottom Links */}
      <div className="space-y-2 border-t border-pg-border p-3">
        {/* Compact Account / Sign In Pill */}
        {authMe?.user ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-pg-border bg-pg-surface px-2.5 py-2 text-[11px]">
            <Link
              to="/console/users"
              onClick={() => setMobileOpen(false)}
              className="flex min-w-0 items-center gap-2 hover:opacity-90"
            >
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-emerald-500/35 bg-emerald-500/15 font-mono text-[10px] font-bold text-emerald-300">
                {(authMe.user.name || authMe.user.email || 'U').slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate font-semibold leading-tight text-pg-text">
                  {authMe.user.name}
                </div>
                <div className="truncate font-mono text-[9px] text-pg-subtle">
                  {authMe.role?.name || authMe.user.roleName || authMe.user.roleId}
                </div>
              </div>
            </Link>
            <button
              type="button"
              disabled={signingOut}
              onClick={handleIamSignOut}
              title="Sign Out"
              aria-label="Sign Out"
              className="shrink-0 rounded-md p-1 text-pg-muted hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <Link
            to="/login"
            onClick={() => setMobileOpen(false)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>Sign In / SSO</span>
          </Link>
        )}

        <div className="rounded-lg border border-pg-border bg-pg-surface p-2.5 text-[11px]">
          <div className="flex items-center justify-between text-pg-muted">
            <span>OTLP HTTP</span>
            <span className="font-mono text-emerald-400">:4101/v1</span>
          </div>
          <div className="mt-1 flex items-center justify-between text-pg-muted">
            <span>Active Alerts</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                (overview?.kpis?.activeAlerts ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {overview?.kpis?.activeAlerts ?? 0}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Link
            to="/"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2 py-1.5 text-[11px] font-medium text-pg-muted hover:border-pg-text/25 hover:text-pg-text"
          >
            <Home className="h-3 w-3" />
            <span>Website</span>
          </Link>
          <Link
            to="/docs"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2 py-1.5 text-[11px] font-medium text-pg-muted hover:border-pg-text/25 hover:text-pg-text"
          >
            <BookOpen className="h-3 w-3" />
            <span>Docs</span>
          </Link>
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
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64">{renderSidebarContent()}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Control Bar */}
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-pg-border bg-pg-bg/90 px-4 py-2.5 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-pg-border-strong p-1.5 text-pg-muted hover:bg-pg-hover lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Live SSE Indicator */}
            <div className="flex items-center gap-2 rounded-full border border-pg-border bg-pg-surface px-3 py-1 text-[11px]">
              <span className="relative flex h-2 w-2">
                {sseConnected && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    sseConnected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </span>
              <span className="font-mono font-medium text-pg-text">
                {sseConnected ? 'SSE STREAM LIVE' : 'CONNECTING STREAM'}
              </span>
              {lastTimestamp && (
                <span className="hidden font-mono text-[10px] text-pg-subtle sm:inline">
                  {fmtTime(lastTimestamp)}
                </span>
              )}
            </div>
          </div>

          {/* Right Controls: Demo Workload, Chaos Fault Injector, Theme Toggle & Logout */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Demo Workload Switch */}
            <button
              type="button"
              disabled={demoBusy}
              onClick={handleDemoToggle}
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                demoEnabled
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-pg-border-strong bg-pg-surface text-pg-muted'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  demoEnabled ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              <span>Demo Workload: {demoEnabled ? 'ON' : 'OFF'}</span>
            </button>

            {/* Chaos Fault Injector */}
            <div className="flex items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-2.5 py-1">
              <Flame
                className={`h-3.5 w-3.5 ${
                  activeChaosType !== 'clear' ? 'text-rose-400 animate-pulse' : 'text-amber-400'
                }`}
              />
              <span className="hidden text-[11px] font-medium text-pg-muted sm:inline">
                Chaos:
              </span>
              <select
                value={activeChaosType}
                disabled={chaosBusy}
                onChange={handleChaosChange}
                aria-label="Chaos Fault Injector"
                className="bg-transparent font-mono text-xs text-pg-text outline-none cursor-pointer"
              >
                {CHAOS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-pg-surface text-pg-text">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>

        {/* Active Chaos Banner */}
        {activeChaosType !== 'clear' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200 sm:px-6">
            <div className="flex items-center gap-2 font-mono">
              <Flame className="h-3.5 w-3.5 text-rose-400" />
              <span>
                ACTIVE CHAOS FAULT: <strong className="text-pg-text">{activeChaosType}</strong> —
                telemetry, SLO burn rates &amp; Causal RCA are reacting live.
              </span>
            </div>
            <button
              type="button"
              onClick={() => injectChaos('clear')}
              className="rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-pg-text hover:bg-rose-500/30 cursor-pointer"
            >
              Clear Fault
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      {!isAiPage && (
        <>
          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            data-testid="floating-ask-ai-btn"
            className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 shadow-lg transition hover:bg-emerald-400 cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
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
