import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Code2, Plug, Search, X } from 'lucide-react';
import { api } from '../api/client';
import { Badge } from '../components/Badge';
import { CodeBlock } from '../components/CodeBlock';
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

  return (
    <div className="space-y-8">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
          <Plug className="h-5 w-5 text-cyan-400" />
          <span>Integrations &amp; Quick Connect</span>
        </h1>
        <p className="mt-1 text-xs text-pg-muted">
          Connect any application, Kubernetes cluster, host, or database with a single copy-paste
          command, or manage modular OpenTelemetry collectors below.
        </p>
      </div>

      {/* Zero-Friction 1-Command Quick Connect Wizard */}
      <QuickConnectWizard />

      {/* Managed Integrations & Collectors */}
      <div className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-bold tracking-tight text-pg-text">
              Managed Integrations &amp; Collectors
            </h2>
            <p className="text-xs text-pg-muted">
              Toggle collectors on/off and inspect install scripts, YAML receiver configs, and
              verification commands across {integrations.length || '18+'} targets
            </p>
          </div>
        </div>

        {/* Search + Category Pills */}
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}
        <div className="flex flex-col gap-3 rounded-xl border border-pg-border bg-pg-surface p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  category === cat
                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                    : 'border border-transparent text-pg-muted hover:bg-pg-hover hover:text-pg-text'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-pg-subtle" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search integrations..."
              className="w-full rounded-lg border border-pg-border-strong bg-pg-bg py-1.5 pl-8 pr-3 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-cyan-500/50"
            />
          </div>
        </div>

        {/* Cards */}
        {loading && integrations.length === 0 ? (
          <div className="py-12 text-center text-xs text-pg-muted">Loading integrations...</div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((item) => (
              <div
                key={item.id}
                onClick={() => openSnippetModal(item)}
                className={`flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition hover:border-cyan-500/40 ${
                  item.enabled
                    ? 'border-emerald-500/25 bg-pg-surface'
                    : 'border-pg-border bg-pg-bg'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-pg-text">{item.name}</h3>
                        <Badge status={item.status || (item.enabled ? 'active' : 'disabled')} />
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] uppercase text-pg-subtle">
                        {item.category} · {item.metricsCount} metrics
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={(e) => handleToggle(e, item.id, item.enabled)}
                      aria-label={`Toggle ${item.name}`}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                        item.enabled
                          ? 'border-emerald-400/50 bg-emerald-500/30'
                          : 'border-pg-border-strong bg-pg-elevated'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                          item.enabled
                            ? 'translate-x-4 bg-emerald-400'
                            : 'translate-x-0.5 bg-zinc-400'
                        }`}
                      />
                    </button>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-pg-muted">{item.description}</p>

                  {item.tags && item.tags.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {item.tags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-pg-elevated px-1.5 py-0.5 font-mono text-[10px] text-pg-muted"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-pg-border pt-2.5 text-[11px]">
                  <span className="font-mono text-pg-subtle">id: {item.id}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-cyan-400">
                    <Code2 className="h-3.5 w-3.5" />
                    <span>Setup &amp; YAML</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Integration Snippet Detail Modal */}
      {detailItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/15 bg-pg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
              <div className="flex items-center gap-3">
                <h2 className="text-base font-bold text-white">{detailItem.name} Integration</h2>
                <Badge status={detailItem.enabled ? 'enabled' : 'disabled'} />
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <p className="text-xs text-zinc-300">{detailItem.description}</p>

              {loadingSnippet ? (
                <div className="py-8 text-center text-xs text-zinc-400">
                  Generating integration snippet...
                </div>
              ) : (
                <>
                  <CodeBlock
                    title="1. Install Collector / Exporter"
                    language="bash"
                    code={
                      snippet?.installScript ||
                      `# Install PulseGrid ${detailItem.name} collector\npulsegrid integrations enable ${detailItem.id}`
                    }
                  />
                  <CodeBlock
                    title="2. Collector YAML Configuration"
                    language="yaml"
                    code={
                      snippet?.configYaml ||
                      `receivers:\n  ${detailItem.id}:\n    collection_interval: 10s`
                    }
                  />
                  <CodeBlock
                    title="3. Verify Live Telemetry Ingestion"
                    language="bash"
                    code={
                      snippet?.verifyCommand ||
                      `curl -s http://localhost:4101/api/integrations | jq '.integrations[] | select(.id=="${detailItem.id}")'`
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
