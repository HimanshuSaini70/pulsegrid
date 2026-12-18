import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  CornerDownLeft,
  FlaskConical,
  FileText,
  GitBranch,
  Globe,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Moon,
  Plug,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Target,
  Users,
} from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import { useAuth } from './AuthGate';
import { canUseDemoTools } from '../pages/SettingsPage';

interface PaletteItem {
  id: string;
  label: string;
  subtitle?: string;
  group: 'Monitor' | 'Investigate' | 'Reliability' | 'Workspace' | 'Settings' | 'Quick Actions';
  keywords: string[];
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenCopilot?: () => void;
}

const GROUP_ORDER: Array<PaletteItem['group']> = [
  'Monitor',
  'Investigate',
  'Reliability',
  'Workspace',
  'Settings',
  'Quick Actions',
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  onOpenCopilot,
}) => {
  const navigate = useNavigate();
  const { resolved, setTheme } = useTheme();
  const { user, role, isDemoViewer, logout } = useAuth();
  const showDemoTools = canUseDemoTools(user, role, isDemoViewer);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const go = (path: string) => {
      onOpenChange(false);
      navigate(path);
    };

    return [
      // Monitor
      {
        id: 'nav-overview',
        label: 'Overview',
        subtitle: 'Health of your services at a glance',
        group: 'Monitor',
        keywords: ['home', 'summary', 'health', 'kpis'],
        icon: LayoutDashboard,
        run: () => go('/console/overview'),
      },
      {
        id: 'nav-dashboards',
        label: 'Dashboards',
        subtitle: 'Built-in and custom charts',
        group: 'Monitor',
        keywords: ['charts', 'metrics', 'boards', 'grafana'],
        icon: LayoutGrid,
        run: () => go('/console/dashboards'),
      },
      {
        id: 'nav-infra',
        label: 'Infrastructure',
        subtitle: 'Hosts, containers and Kubernetes',
        group: 'Monitor',
        keywords: ['k8s', 'kubernetes', 'hosts', 'pods', 'nodes', 'cpu', 'memory'],
        icon: Server,
        run: () => go('/console/infra'),
      },
      // Investigate
      {
        id: 'nav-traces',
        label: 'Traces',
        subtitle: 'Follow requests across services',
        group: 'Investigate',
        keywords: ['apm', 'spans', 'waterfall', 'latency'],
        icon: GitBranch,
        run: () => go('/console/traces'),
      },
      {
        id: 'nav-logs',
        label: 'Logs',
        subtitle: 'Search and group application logs',
        group: 'Investigate',
        keywords: ['errors', 'search', 'patterns', 'stdout'],
        icon: FileText,
        run: () => go('/console/logs'),
      },
      {
        id: 'nav-alerts',
        label: 'Alerts',
        subtitle: 'Alert rules, incidents and notifications',
        group: 'Investigate',
        keywords: ['incidents', 'rca', 'pagerduty', 'slack', 'notifications'],
        icon: AlertTriangle,
        run: () => go('/console/alerts'),
      },
      // Reliability
      {
        id: 'nav-slo',
        label: 'SLOs',
        subtitle: 'Reliability targets and error budgets',
        group: 'Reliability',
        keywords: ['sla', 'budget', 'burn', 'availability'],
        icon: Target,
        run: () => go('/console/slo'),
      },
      {
        id: 'nav-uptime',
        label: 'Uptime',
        subtitle: 'Website, API and certificate checks',
        group: 'Reliability',
        keywords: ['synthetic', 'blackbox', 'tls', 'http', 'probes'],
        icon: Globe,
        run: () => go('/console/uptime'),
      },
      // Workspace
      {
        id: 'nav-ai',
        label: 'AI Copilot',
        subtitle: 'Ask questions about your systems in plain English',
        group: 'Workspace',
        keywords: ['sre', 'assistant', 'llm', 'chat', 'ask', 'ai'],
        icon: Sparkles,
        run: () => go('/console/ai'),
      },
      {
        id: 'nav-connect-data',
        label: 'Connect Data',
        subtitle: 'Send metrics, logs and traces from your apps and servers',
        group: 'Workspace',
        keywords: ['integrations', 'otel', 'opentelemetry', 'otlp', 'agents', 'sdk', 'install', 'onboarding'],
        icon: Plug,
        run: () => go('/console/integrations'),
      },
      {
        id: 'nav-settings',
        label: 'Settings',
        subtitle: 'Features, access, AI agents and more',
        group: 'Workspace',
        keywords: ['preferences', 'configuration', 'admin'],
        icon: Settings,
        run: () => go('/console/settings'),
      },
      // Settings sections
      {
        id: 'nav-settings-features',
        label: 'Features',
        subtitle: 'Turn monitoring features on or off',
        group: 'Settings',
        keywords: ['modules', 'toggles', 'plugins', 'enable', 'disable', 'self-hosting', 'helm', 'docker'],
        icon: Sliders,
        run: () => go('/console/settings?tab=features'),
      },
      {
        id: 'nav-settings-access',
        label: 'Access & SSO',
        subtitle: 'Users, roles, single sign-on and API keys',
        group: 'Settings',
        keywords: ['users', 'iam', 'rbac', 'roles', 'saml', 'oauth', 'oidc', 'sso', 'api keys', 'audit', 'invite'],
        icon: Users,
        run: () => go('/console/settings?tab=access'),
      },
      {
        id: 'nav-settings-retention',
        label: 'Retention & compliance',
        subtitle: 'Data retention, PII redaction, legal hold and readiness',
        group: 'Settings',
        keywords: ['retention', 'compliance', 'soc2', 'iso', 'gdpr', 'hipaa', 'pci', 'pii', 'redaction', 'legal hold', 'purge', 'evidence', 'ttl'],
        icon: ShieldCheck,
        run: () => go('/console/settings?tab=retention'),
      },
      {
        id: 'nav-settings-mcp',
        label: 'AI agents & MCP',
        subtitle: 'Connect Claude, Cursor or VS Code and try tools',
        group: 'Settings',
        keywords: ['mcp', 'model context protocol', 'tools', 'claude', 'cursor', 'windsurf', 'agents'],
        icon: Bot,
        run: () => go('/console/settings?tab=mcp'),
      },
      ...(showDemoTools
        ? [
            {
              id: 'nav-settings-demo',
              label: 'Demo tools',
              subtitle: 'Sample traffic and simulated incidents',
              group: 'Settings' as const,
              keywords: ['demo', 'chaos', 'simulate', 'incident', 'sample', 'traffic', 'workload', 'test'],
              icon: FlaskConical,
              run: () => go('/console/settings?tab=demo'),
            },
          ]
        : []),
      // Quick Actions
      {
        id: 'action-theme',
        label: resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        subtitle: 'Change how the console looks',
        group: 'Quick Actions',
        keywords: ['theme', 'dark', 'light', 'appearance', 'mode'],
        icon: resolved === 'dark' ? Sun : Moon,
        run: () => {
          setTheme(resolved === 'dark' ? 'light' : 'dark');
          onOpenChange(false);
        },
      },
      {
        id: 'action-copilot',
        label: 'Ask AI Copilot',
        subtitle: 'Open the AI Copilot panel on this page',
        group: 'Quick Actions',
        keywords: ['ai', 'ask', 'copilot', 'drawer', 'sre'],
        icon: Sparkles,
        run: () => {
          onOpenChange(false);
          if (onOpenCopilot) {
            onOpenCopilot();
          } else {
            navigate('/console/ai');
          }
        },
      },
      {
        id: 'action-logout',
        label: 'Sign out',
        subtitle: 'End your PulseGrid session',
        group: 'Quick Actions',
        keywords: ['logout', 'exit', 'leave', 'account'],
        icon: LogOut,
        run: () => {
          onOpenChange(false);
          void logout().then(() => navigate('/login', { replace: true }));
        },
      },
    ];
  }, [logout, navigate, onOpenChange, onOpenCopilot, resolved, setTheme, showDemoTools]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      if (item.label.toLowerCase().includes(q)) return true;
      if (item.group.toLowerCase().includes(q)) return true;
      if (item.subtitle && item.subtitle.toLowerCase().includes(q)) return true;
      return item.keywords.some((kw) => kw.toLowerCase().includes(q));
    });
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<PaletteItem['group'], PaletteItem[]>();
    for (const group of GROUP_ORDER) {
      map.set(group, []);
    }
    for (const item of filtered) {
      map.get(item.group)?.push(item);
    }
    return GROUP_ORDER.map((group) => ({
      group,
      items: map.get(group) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [filtered]);

  const flatVisible = useMemo(
    () => grouped.flatMap((g) => g.items),
    [grouped]
  );

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [open, onOpenChange]);

  // Reset state & autofocus when opened
  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Keep selectedIndex within bounds
  useEffect(() => {
    if (selectedIndex >= flatVisible.length) {
      setSelectedIndex(Math.max(0, flatVisible.length - 1));
    }
  }, [flatVisible.length, selectedIndex]);

  // Scroll active item into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-palette-idx="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, selectedIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (flatVisible.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % flatVisible.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + flatVisible.length) % flatVisible.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        flatVisible[selectedIndex]?.run();
      }
    },
    [flatVisible, selectedIndex]
  );

  if (!open) return null;

  let runningIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
        onKeyDown={handleKeyDown}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-pg-border px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-pg-subtle" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to view or run action…"
            className="w-full bg-transparent text-sm text-pg-text placeholder-pg-subtle outline-none"
            aria-label="Search commands and pages"
          />
          <kbd className="hidden rounded border border-pg-border bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-subtle sm:inline-block">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {grouped.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-pg-muted">
              No matching views or actions for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="mb-1.5 last:mb-0">
                <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-pg-subtle">
                  {section.group}
                </div>
                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    runningIndex += 1;
                    const idx = runningIndex;
                    const active = idx === selectedIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => item.run()}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition cursor-pointer ${
                          active
                            ? 'bg-[var(--pg-accent-soft)] text-pg-text'
                            : 'text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              active ? 'text-[var(--pg-accent)]' : 'text-pg-subtle'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-pg-text">
                              {item.label}
                            </div>
                            {item.subtitle && (
                              <div className="truncate text-[11px] text-pg-subtle">
                                {item.subtitle}
                              </div>
                            )}
                          </div>
                        </div>
                        {active && (
                          <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--pg-accent)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-pg-border bg-pg-bg/60 px-3.5 py-2 text-[11px] text-pg-subtle">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-pg-border bg-pg-surface px-1 font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-pg-border bg-pg-surface px-1 font-mono text-[10px]">
                ↵
              </kbd>
              Open
            </span>
          </div>
          <span className="font-mono text-[10px]">⌘K</span>
        </div>
      </div>
    </div>
  );
};
