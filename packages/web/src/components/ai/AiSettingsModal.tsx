import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cpu,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import type { AiActionScope, AiMode, AiProvider } from '../../types';

interface AiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

function isMaskedSecret(val: string | undefined): boolean {
  if (!val) return false;
  return /^(\*{3,}|•{3,}|sk-[*•]{3,}|redacted)$/i.test(val.trim());
}

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  ollama: 'http://localhost:11434',
  openai: 'https://api.openai.com/v1',
  none: '',
};

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

const SUGGESTED_MODELS: Record<AiProvider, string[]> = {
  ollama: ['qwen3:4b-instruct-2507-q4_K_M', 'qwen2.5:7b-instruct', 'llama3.1:8b', 'mistral:7b'],
  openai: ['gemini-flash-latest', 'gpt-4o-mini', 'gpt-4o', 'gemini-2.5-flash', 'gemini-2.5-pro'],
  none: [],
};

const DEFAULT_SCOPES: AiActionScope[] = [
  'dashboards:write',
  'alerts:write',
  'silences:write',
  'uptime:write',
  'slos:write',
];

const SCOPE_OPTIONS: Array<{
  id: AiActionScope;
  label: string;
  description: string;
  highRisk?: boolean;
}> = [
  {
    id: 'dashboards:write',
    label: 'dashboards:write',
    description: 'Create custom dashboards',
  },
  {
    id: 'alerts:write',
    label: 'alerts:write',
    description: 'Create alert rules & acknowledge/resolve incidents',
  },
  {
    id: 'silences:write',
    label: 'silences:write',
    description: 'Create maintenance silences',
  },
  {
    id: 'uptime:write',
    label: 'uptime:write',
    description: 'Create & run uptime monitors',
  },
  {
    id: 'slos:write',
    label: 'slos:write',
    description: 'Create SRE SLOs',
  },
  {
    id: 'modules:write',
    label: 'modules:write',
    description: 'Toggle platform modules (high risk, off by default)',
    highRisk: true,
  },
];

const MODE_OPTIONS: Array<{
  id: AiMode;
  title: string;
  subtitle: string;
  Icon: React.FC<{ className?: string }>;
  activeClass: string;
}> = [
  {
    id: 'readonly',
    title: 'Read-Only',
    subtitle: 'Inspect telemetry only',
    Icon: Lock,
    activeClass: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  },
  {
    id: 'plan',
    title: 'Plan',
    subtitle: 'Approval Required',
    Icon: Shield,
    activeClass: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300',
  },
  {
    id: 'action',
    title: 'Action',
    subtitle: 'Scoped Auto-Execute',
    Icon: Zap,
    activeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
  },
];

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [provider, setProvider] = useState<AiProvider>('ollama');
  const [baseUrl, setBaseUrl] = useState('http://localhost:11434');
  const [model, setModel] = useState('qwen3:4b-instruct-2507-q4_K_M');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasExistingKey, setHasExistingKey] = useState(false);
  const [maskedKeyHint, setMaskedKeyHint] = useState('');
  const [clearStoredKey, setClearStoredKey] = useState(false);

  const [mode, setMode] = useState<AiMode>('readonly');
  const [scopes, setScopes] = useState<AiActionScope[]>(DEFAULT_SCOPES);
  const [maxActionsPerTurn, setMaxActionsPerTurn] = useState<number>(3);

  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchModels = async () => {
    setLoadingModels(true);
    try {
      const list = await api.getAiModels();
      setAvailableModels(list);
    } catch {
      // fallback to suggestions cleanly
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setApiKeyInput('');
    setClearStoredKey(false);
    setModelSearch('');
    setShowModelDropdown(false);

    Promise.allSettled([api.getAiSettings(), api.getAiModels()])
      .then(([settingsRes, modelsRes]) => {
        if (!active) return;
        if (settingsRes.status === 'fulfilled') {
          const s = settingsRes.value;
          const p = (
            s.provider === 'openai' || s.provider === 'none' ? s.provider : 'ollama'
          ) as AiProvider;
          setProvider(p);
          setBaseUrl(s.baseUrl ?? DEFAULT_BASE_URLS[p]);
          setModel(s.model ?? '');

          const resolvedMode: AiMode =
            s.mode === 'readonly' || s.mode === 'plan' || s.mode === 'action'
              ? s.mode
              : s.allowWrite
                ? 'plan'
                : 'readonly';
          setMode(resolvedMode);

          if (Array.isArray(s.scopes)) {
            setScopes(s.scopes);
          } else {
            setScopes(DEFAULT_SCOPES);
          }

          const maxAct =
            typeof s.maxActionsPerTurn === 'number' &&
            s.maxActionsPerTurn >= 1 &&
            s.maxActionsPerTurn <= 5
              ? Math.round(s.maxActionsPerTurn)
              : 3;
          setMaxActionsPerTurn(maxAct);

          const masked = isMaskedSecret(s.apiKey);
          setHasExistingKey(Boolean(s.hasApiKey || masked || (s.apiKey && s.apiKey.trim())));
          setMaskedKeyHint(masked && s.apiKey ? s.apiKey : '••••••••••••');
        }
        if (modelsRes.status === 'fulfilled') {
          setAvailableModels(modelsRes.value ?? []);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const mergedModels = useMemo(() => {
    const set = new Set<string>([...availableModels, ...(SUGGESTED_MODELS[provider] ?? [])]);
    if (model.trim()) set.add(model.trim());
    const q = (modelSearch || model).trim().toLowerCase();
    const all = Array.from(set);
    if (!modelSearch.trim()) return all;
    return all.filter((m) => m.toLowerCase().includes(q));
  }, [availableModels, provider, model, modelSearch]);

  if (!open) return null;

  const applyPreset = (preset: 'ollama' | 'gemini' | 'none') => {
    setShowModelDropdown(false);
    setModelSearch('');
    if (preset === 'ollama') {
      const keepExistingUrl =
        provider === 'ollama' && baseUrl.trim().length > 0 && baseUrl !== GEMINI_BASE_URL;
      setProvider('ollama');
      setBaseUrl(keepExistingUrl ? baseUrl : DEFAULT_BASE_URLS.ollama);
      setModel('qwen3:4b-instruct-2507-q4_K_M');
    } else if (preset === 'gemini') {
      setProvider('openai');
      setBaseUrl(GEMINI_BASE_URL);
      setModel('gemini-flash-latest');
    } else {
      setProvider('none');
    }
  };

  const handleProviderChange = (next: AiProvider) => {
    setProvider(next);
    if (
      !baseUrl.trim() ||
      baseUrl === DEFAULT_BASE_URLS.ollama ||
      baseUrl === DEFAULT_BASE_URLS.openai ||
      baseUrl === GEMINI_BASE_URL
    ) {
      setBaseUrl(DEFAULT_BASE_URLS[next]);
    }
    if (next === 'ollama' && (!model.trim() || SUGGESTED_MODELS.openai.includes(model))) {
      setModel(SUGGESTED_MODELS.ollama[0]);
    } else if (next === 'openai' && (!model.trim() || SUGGESTED_MODELS.ollama.includes(model))) {
      setModel(SUGGESTED_MODELS.openai[0]);
    }
  };

  const toggleScope = (scopeId: AiActionScope) => {
    setScopes((prev) =>
      prev.includes(scopeId) ? prev.filter((s) => s !== scopeId) : [...prev, scopeId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: {
        provider: AiProvider;
        baseUrl: string;
        model: string;
        apiKey?: string;
        allowWrite: boolean;
        mode: AiMode;
        scopes: AiActionScope[];
        maxActionsPerTurn: number;
      } = {
        provider,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        allowWrite: mode !== 'readonly',
        mode,
        scopes,
        maxActionsPerTurn,
      };

      const trimmedKey = apiKeyInput.trim();
      if (clearStoredKey) {
        payload.apiKey = '';
      } else if (trimmedKey && !isMaskedSecret(trimmedKey)) {
        payload.apiKey = trimmedKey;
      }

      await api.updateAiSettings(payload);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save AI Copilot settings');
    } finally {
      setSaving(false);
    }
  };

  const isOllamaPreset = provider === 'ollama';
  const isGeminiPreset = provider === 'openai' && baseUrl.includes('generativelanguage.googleapis.com');
  const isNonePreset = provider === 'none';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI Copilot Settings"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-xl border border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-pg-text">AI SRE Copilot Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Settings"
            className="rounded-lg border border-pg-border-strong bg-pg-bg p-1 text-pg-muted hover:text-pg-text cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="max-h-[82vh] overflow-y-auto p-5 space-y-4 text-xs">
          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-8 text-center text-pg-subtle">Loading AI settings...</div>
          ) : (
            <>
              {/* 1-Click Quick Presets */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-pg-text">1-Click Provider Presets</span>
                  <span className="font-mono text-[10px] text-pg-subtle">Auto-fills endpoint &amp; model</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyPreset('ollama')}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                      isOllamaPreset
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                    }`}
                  >
                    Local Ollama (Free)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('gemini')}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                      isGeminiPreset
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                        : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                    }`}
                  >
                    Google Gemini
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('none')}
                    className={`rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                      isNonePreset
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                        : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                    }`}
                  >
                    Data-Only (No LLM)
                  </button>
                </div>
              </div>

              {/* Provider */}
              <div>
                <label className="mb-1.5 block font-medium text-pg-text">LLM Provider</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'ollama', label: 'Ollama (Local)' },
                      { id: 'openai', label: 'OpenAI / Gemini' },
                      { id: 'none', label: 'Disabled' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleProviderChange(opt.id)}
                      className={`rounded-lg border px-3 py-2 text-center font-medium transition cursor-pointer ${
                        provider === opt.id
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                          : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {provider !== 'none' && (
                <>
                  {/* Base URL */}
                  <div>
                    <label className="mb-1 block font-medium text-pg-text">Base URL</label>
                    <input
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder={
                        provider === 'ollama'
                          ? 'http://localhost:11434'
                          : 'https://api.openai.com/v1'
                      }
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                    />
                  </div>

                  {/* Model searchable select + text fallback */}
                  <div className="relative">
                    <div className="mb-1 flex items-center justify-between">
                      <label className="flex items-center gap-1.5 font-medium text-pg-text">
                        <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                        <span>Model</span>
                      </label>
                      <button
                        type="button"
                        onClick={fetchModels}
                        disabled={loadingModels}
                        className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-300 hover:underline cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                        <span>Refresh models ({availableModels.length})</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={model}
                      onFocus={() => setShowModelDropdown(true)}
                      onChange={(e) => {
                        setModel(e.target.value);
                        setModelSearch(e.target.value);
                        setShowModelDropdown(true);
                      }}
                      placeholder="Select or type model name..."
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                    />
                    {showModelDropdown && mergedModels.length > 0 && (
                      <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-pg-border-strong bg-pg-bg p-1 shadow-lg">
                        <div className="flex items-center justify-between px-2 py-1 text-[10px] font-mono uppercase text-pg-subtle">
                          <span>Available &amp; Suggested Models</span>
                          <button
                            type="button"
                            onClick={() => setShowModelDropdown(false)}
                            className="text-pg-muted hover:text-pg-text cursor-pointer"
                          >
                            Hide
                          </button>
                        </div>
                        {mergedModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setModel(m);
                              setModelSearch('');
                              setShowModelDropdown(false);
                            }}
                            className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left font-mono text-[11px] transition cursor-pointer ${
                              model === m
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'text-pg-text hover:bg-pg-hover'
                            }`}
                          >
                            <span className="truncate">{m}</span>
                            {model === m && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* API Key */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="flex items-center gap-1.5 font-medium text-pg-text">
                        <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                        <span>API Key {provider === 'ollama' ? '(optional)' : ''}</span>
                      </label>
                      {hasExistingKey && !clearStoredKey && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearStoredKey(true);
                            setApiKeyInput('');
                          }}
                          className="font-mono text-[10px] text-rose-300 hover:underline cursor-pointer"
                        >
                          Clear stored key
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => {
                        setApiKeyInput(e.target.value);
                        if (e.target.value) setClearStoredKey(false);
                      }}
                      placeholder={
                        hasExistingKey && !clearStoredKey
                          ? `${maskedKeyHint} (preserved — type new key to replace)`
                          : provider === 'ollama'
                            ? 'Not required for local Ollama'
                            : 'sk-... or Gemini API key'
                      }
                      autoComplete="off"
                      className="w-full rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 font-mono text-pg-text placeholder-pg-subtle outline-none focus:border-emerald-500/50"
                    />
                  </div>
                </>
              )}

              {/* Execution Mode Selector */}
              <div className="space-y-1.5 border-t border-pg-border pt-3">
                <label className="block font-medium text-pg-text">Copilot Execution Mode</label>
                <div className="grid grid-cols-3 gap-2">
                  {MODE_OPTIONS.map((opt) => {
                    const Icon = opt.Icon;
                    const active = mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMode(opt.id)}
                        className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition cursor-pointer ${
                          active
                            ? opt.activeClass
                            : 'border-pg-border-strong bg-pg-bg text-pg-muted hover:text-pg-text'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <Icon className="h-3.5 w-3.5" />
                          <span>{opt.title}</span>
                        </div>
                        <span className="mt-0.5 text-[10px] opacity-85">{opt.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Permission Scopes */}
              <div className="space-y-2 rounded-lg border border-pg-border bg-pg-bg p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-medium text-pg-text">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                    <span>Permission Scopes</span>
                  </div>
                  <span className="font-mono text-[10px] text-pg-subtle">
                    {mode === 'readonly'
                      ? 'Applies in Plan & Action modes'
                      : `${scopes.length}/${SCOPE_OPTIONS.length} enabled`}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {SCOPE_OPTIONS.map((scope) => {
                    const checked = scopes.includes(scope.id);
                    return (
                      <label
                        key={scope.id}
                        className={`flex items-start gap-2 rounded-lg border p-2 transition cursor-pointer ${
                          checked
                            ? scope.highRisk
                              ? 'border-rose-500/40 bg-rose-500/5'
                              : 'border-emerald-500/35 bg-emerald-500/5'
                            : 'border-pg-border bg-pg-surface hover:bg-pg-hover'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScope(scope.id)}
                          className="mt-0.5 h-3.5 w-3.5 accent-emerald-500"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="font-mono text-[11px] font-semibold text-pg-text">
                              {scope.label}
                            </code>
                            {scope.highRisk && (
                              <span className="rounded border border-rose-500/35 bg-rose-500/10 px-1 py-0.2 font-mono text-[9px] font-semibold text-rose-300">
                                HIGH RISK
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] leading-snug text-pg-muted">
                            {scope.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Max Actions Per Turn Guardrail */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pg-border bg-pg-bg px-3 py-2.5">
                <div>
                  <div className="font-medium text-pg-text">Max Actions / Turn</div>
                  <div className="text-[10px] text-pg-muted">
                    Guardrail cap on write actions proposed or executed in a single chat turn
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-surface p-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxActionsPerTurn(n)}
                      className={`h-6 w-7 rounded-md font-mono text-[11px] font-semibold transition cursor-pointer ${
                        maxActionsPerTurn === n
                          ? 'bg-emerald-500 text-zinc-950'
                          : 'text-pg-muted hover:text-pg-text'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-pg-border pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pg-border-strong bg-pg-bg px-3.5 py-2 font-medium text-pg-muted hover:text-pg-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || loading}
              className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
