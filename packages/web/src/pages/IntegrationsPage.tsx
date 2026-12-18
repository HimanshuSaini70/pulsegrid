import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ChevronDown, Code2, Search, X } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
import { PageHeader, pageButtonSecondary } from '../components/PageHeader';
import { QuickConnectWizard } from '../components/integrations/QuickConnectWizard';
import type { IntegrationConfig, IntegrationSnippet } from '../types';

export const IntegrationsPage: React.FC = () => {
  const [integrations, setIntegrations] = useState<IntegrationConfig[]>([]);
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [detailItem, setDetailItem] = useState<IntegrationConfig | null>(null);
  const [snippet, setSnippet] = useState<IntegrationSnippet | null>(null);
  const [loadingSnippet, setLoadingSnippet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getIntegrations();
      setIntegrations(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load integrations');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const item of integrations) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [integrations]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return integrations.filter((item) => {
      const catOk = category === 'All' || item.category === category;
      const qOk =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q));
      return catOk && qOk;
    });
  }, [integrations, category, query]);

  const handleToggle = async (e: React.MouseEvent, id: string, currentEnabled: boolean) => {
    e.stopPropagation();
    setBusyId(id);
    setError(null);
    try {
      await api.toggleIntegration(id, !currentEnabled);
      await loadIntegrations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle integration');
    } finally {
      setBusyId(null);
    }
  };

  const openSnippetModal = async (item: IntegrationConfig) => {
    setDetailItem(item);
    setSnippet(null);
    setLoadingSnippet(true);
    setError(null);
    try {
      const data = await api.getIntegrationSnippet(item.id);
      setSnippet(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load integration snippet');
    } finally {
      setLoadingSnippet(false);
    }
  };

  const enabledCount = integrations.filter((i) => i.enabled).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connect Data"
        description="Send traces, logs and metrics from your apps, servers and Kubernetes clusters."
        actions={
          <Link to="/docs" className={pageButtonSecondary}>
            <BookOpen className="h-4 w-4" />
            <span>Docs</span>
          </Link>
        }
      />

      <QuickConnectWizard />

      {/* Advanced: managed collector configs (collapsed by default) */}
      <section className="rounded-xl border border-pg-border bg-pg-surface">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          aria-controls="advanced-collector-configs"
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left cursor-pointer"
        >
          <div>
            <h2 className="text-sm font-semibold text-pg-text">Advanced: collector configs</h2>
            <p className="mt-0.5 text-xs text-pg-muted">
              Turn individual collectors on or off and view their install script and YAML.
              {integrations.length > 0 && (
                <span className="text-pg-subtle">
                  {' '}
                  {enabledCount} of {integrations.length} enabled.
                </span>
              )}
            </p>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-pg-muted transition-transform ${
              showAdvanced ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showAdvanced && (
          <div id="advanced-collector-configs" className="space-y-4 border-t border-pg-border p-5">
            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    aria-pressed={category === cat}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      category === cat
                        ? 'border-pg-accent/40 bg-pg-accent/10 text-pg-text'
                        : 'border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-pg-subtle" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search collectors…"
                  aria-label="Search collectors"
                  className="w-full rounded-md border border-pg-border bg-pg-bg py-1.5 pl-8 pr-3 text-sm text-pg-text placeholder:text-pg-subtle outline-none focus:border-pg-accent/60"
                />
              </div>
            </div>

            {loading && integrations.length === 0 ? (
              <div className="py-10 text-center text-sm text-pg-muted">Loading collectors…</div>
            ) : filtered.length === 0 ? (
              <div className="py-10 text-center text-sm text-pg-muted">
                No collectors match your search.
              </div>
            ) : (
              <ul className="divide-y divide-pg-border overflow-hidden rounded-lg border border-pg-border">
                {filtered.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 bg-pg-bg px-4 py-3 transition-colors hover:bg-pg-hover"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-pg-text">{item.name}</span>
                        <span className="text-[11px] text-pg-subtle">
                          {item.category} · {item.metricsCount} metrics
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-pg-muted">{item.description}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => openSnippetModal(item)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-pg-border bg-pg-surface px-2 py-1 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      <span>View config</span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.enabled}
                      disabled={busyId === item.id}
                      onClick={(e) => handleToggle(e, item.id, item.enabled)}
                      aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.name}`}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-50 ${
                        item.enabled
                          ? 'border-pg-accent/60 bg-pg-accent'
                          : 'border-pg-border-strong bg-pg-elevated'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full shadow transition ${
                          item.enabled ? 'translate-x-4 bg-[#fff]' : 'translate-x-0.5 bg-pg-subtle'
                        }`}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Collector config modal */}
      {detailItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setDetailItem(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="collector-config-title"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
              <div className="flex items-center gap-3">
                <h2 id="collector-config-title" className="text-base font-semibold text-pg-text">
                  {detailItem.name}
                </h2>
                <Badge
                  status={detailItem.enabled ? 'enabled' : 'disabled'}
                  label={detailItem.enabled ? 'Enabled' : 'Disabled'}
                />
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                aria-label="Close"
                className="rounded-md p-1.5 text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <p className="text-sm text-pg-muted">{detailItem.description}</p>

              {loadingSnippet ? (
                <div className="py-8 text-center text-sm text-pg-muted">Loading config…</div>
              ) : (
                <>
                  <CodeBlock
                    title="1. Install"
                    language="bash"
                    code={
                      snippet?.installScript ||
                      `# Install PulseGrid ${detailItem.name} collector\npulsegrid integrations enable ${detailItem.id}`
                    }
                  />
                  <CodeBlock
                    title="2. Collector config"
                    language="yaml"
                    code={
                      snippet?.configYaml ||
                      `receivers:\n  ${detailItem.id}:\n    collection_interval: 10s`
                    }
                  />
                  <CodeBlock
                    title="3. Verify"
                    language="bash"
                    code={
                      snippet?.verifyCommand ||
                      `curl -s ${window.location.origin}/api/integrations | jq '.integrations[] | select(.id=="${detailItem.id}")'`
                    }
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
