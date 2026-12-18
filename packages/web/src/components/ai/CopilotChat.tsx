import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Copy,
  Loader2,
  Lock,
  Send,
  Settings,
  Shield,
  Sparkles,
  Square,
  Trash2,
  User,
  Wrench,
  Zap,
} from 'lucide-react';
import { api, AUTH_REQUIRED_EVENT, getAuthHeaders } from '../../api/client';
import type {
  AiActionProposal,
  AiActionStatus,
  AiChatContext,
  AiMode,
  AiStatusResponse,
  AiToolStep,
} from '../../types';
import { ActionProposalCard } from './ActionProposalCard';
import { AiAuditPanel } from './AiAuditPanel';
import { AiSettingsModal } from './AiSettingsModal';
import { SafeMarkdown } from './SafeMarkdown';

const CHAT_STORAGE_KEY = 'pulsegrid-ai-chat-v1';

const SUGGESTED_PROMPTS = [
  'Create a dashboard for shoplite-api latency and errors',
  'Create an alert rule if shoplite-api error rate > 5%',
  'Why is shoplite-api slow?',
  'Which pods restarted recently?',
  'Summarize active alerts',
];

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolSteps?: AiToolStep[];
  actions?: AiActionProposal[];
  statusText?: string;
  errorText?: string;
  context?: AiChatContext;
  createdAt: string;
}

export interface PendingAskRequest {
  id: number;
  question: string;
  context?: AiChatContext;
  autoSend?: boolean;
}

interface CopilotChatProps {
  compact?: boolean;
  context?: AiChatContext;
  pendingRequest?: PendingAskRequest | null;
  onClearPendingRequest?: () => void;
}

function loadStoredMessages(): StoredChatMessage[] {
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is StoredChatMessage =>
          m &&
          typeof m === 'object' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string'
      )
      .slice(-40);
  } catch {
    return [];
  }
}

function saveStoredMessages(messages: StoredChatMessage[]): void {
  try {
    const serializable = messages.slice(-40).map((m) => ({
      ...m,
      statusText: undefined,
      toolSteps: m.toolSteps?.map((t) => ({
        ...t,
        status: t.status === 'running' ? ('ok' as const) : t.status,
      })),
    }));
    window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // ignore quota errors
  }
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function truncatePreview(val: unknown, maxLen = 220): string {
  const str = typeof val === 'string' ? val : JSON.stringify(val);
  if (!str) return '';
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

function normalizeActionEvent(
  eventType: 'action_proposal' | 'action_executed' | 'action_blocked',
  obj: Record<string, unknown> | null
): AiActionProposal | null {
  if (!obj) return null;
  const raw =
    obj.action && typeof obj.action === 'object'
      ? (obj.action as Record<string, unknown>)
      : obj;

  const fallbackStatus: AiActionStatus =
    eventType === 'action_executed'
      ? 'executed'
      : eventType === 'action_blocked'
        ? 'blocked'
        : 'pending';

  const statusVal = String(raw.status ?? fallbackStatus) as AiActionStatus;
  const toolName = String(raw.toolName ?? raw.tool ?? raw.name ?? 'mcp_action');
  const id = String(raw.id ?? `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

  return {
    id,
    toolName,
    label: typeof raw.label === 'string' ? raw.label : undefined,
    title: typeof raw.title === 'string' ? raw.title : undefined,
    description: typeof raw.description === 'string' ? raw.description : undefined,
    scope: typeof raw.scope === 'string' ? raw.scope : 'write',
    risk:
      raw.risk === 'low' || raw.risk === 'medium' || raw.risk === 'high'
        ? raw.risk
        : undefined,
    args: raw.args ?? raw.arguments,
    status: statusVal,
    mode:
      raw.mode === 'readonly' || raw.mode === 'plan' || raw.mode === 'action'
        ? raw.mode
        : undefined,
    reason: typeof raw.reason === 'string' ? raw.reason : undefined,
    error: typeof raw.error === 'string' ? raw.error : undefined,
    output:
      typeof (obj.output ?? raw.output) === 'string'
        ? String(obj.output ?? raw.output)
        : undefined,
    resourceLink:
      typeof (obj.resourceLink ?? raw.resourceLink) === 'string'
        ? String(obj.resourceLink ?? raw.resourceLink)
        : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    decidedAt: typeof raw.decidedAt === 'string' ? raw.decidedAt : undefined,
    executedAt: typeof raw.executedAt === 'string' ? raw.executedAt : undefined,
  };
}

function upsertAction(
  existing: AiActionProposal[] | undefined,
  incoming: AiActionProposal
): AiActionProposal[] {
  const list = existing ? [...existing] : [];
  const idx = list.findIndex((a) => a.id === incoming.id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...incoming };
  } else {
    list.push(incoming);
  }
  return list;
}

export const CopilotChat: React.FC<CopilotChatProps> = ({
  compact = false,
  context,
  pendingRequest,
  onClearPendingRequest,
}) => {
  const [messages, setMessages] = useState<StoredChatMessage[]>(() => loadStoredMessages());
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [switchingMode, setSwitchingMode] = useState<AiMode | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const handledReqIdRef = useRef<number | null>(null);
  const messagesRef = useRef<StoredChatMessage[]>(messages);
  messagesRef.current = messages;

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await api.getAiStatus();
      setStatus(res);
    } catch {
      setStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    saveStoredMessages(messages);
  }, [messages]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sendMessage = useCallback(
    async (rawText: string, overrideContext?: AiChatContext) => {
      const text = rawText.trim();
      if (!text || streaming) return;

      const effectiveCtx = overrideContext ?? context;
      const userMsg: StoredChatMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: text,
        context: effectiveCtx,
        createdAt: new Date().toISOString(),
      };
      const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const assistantMsg: StoredChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        toolSteps: [],
        statusText: 'Connecting to AI Copilot…',
        createdAt: new Date().toISOString(),
      };

      const historyPayload = [...messagesRef.current, userMsg]
        .filter((m) => m.content.trim().length > 0)
        .slice(-16)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setInput('');
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const updateAssistant = (updater: (cur: StoredChatMessage) => StoredChatMessage) => {
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? updater(m) : m)));
      };

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            messages: historyPayload,
            ...(effectiveCtx ? { context: effectiveCtx } : {}),
          }),
          signal: controller.signal,
        });

        if (res.status === 401 && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail: { path: '/api/ai/chat' } }));
        }

        if (!res.ok) {
          let errMsg = `${res.status} ${res.statusText}`;
          try {
            const body = await res.json();
            if (body?.error || body?.message) errMsg = body.error || body.message;
          } catch {
            // ignore non-JSON
          }
          throw new Error(errMsg);
        }

        if (!res.body) {
          throw new Error('Streaming response body is unavailable.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const handleSseEvent = (eventType: string, rawData: string) => {
          const parsed = tryParseJson(rawData);
          const obj =
            parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;

          if (eventType === 'status') {
            const msg =
              (obj?.message as string) ||
              (obj?.status as string) ||
              (typeof parsed === 'string' ? parsed : 'Working...');
            updateAssistant((cur) => ({ ...cur, statusText: msg }));
            return;
          }

          if (eventType === 'tool_call') {
            const toolName = String(obj?.toolName ?? obj?.tool ?? obj?.name ?? 'mcp_tool');
            const stepId = String(
              obj?.id ?? `${toolName}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
            );
            const args = obj?.args ?? obj?.arguments ?? {};
            updateAssistant((cur) => ({
              ...cur,
              statusText: `Running ${toolName}...`,
              toolSteps: [
                ...(cur.toolSteps ?? []),
                {
                  id: stepId,
                  toolName,
                  args,
                  status: 'running',
                },
              ],
            }));
            return;
          }

          if (eventType === 'tool_result') {
            const toolName = String(obj?.toolName ?? obj?.tool ?? obj?.name ?? 'mcp_tool');
            const stepId = obj?.id ? String(obj.id) : undefined;
            const hasErr = Boolean(obj?.error) || obj?.ok === false || obj?.success === false;
            const previewSource = obj?.error ?? obj?.preview ?? obj?.result ?? parsed;
            const preview = truncatePreview(previewSource);
            const durationMs =
              typeof obj?.durationMs === 'number' ? obj.durationMs : undefined;

            updateAssistant((cur) => {
              const steps = [...(cur.toolSteps ?? [])];
              let targetIdx = stepId ? steps.findIndex((s) => s.id === stepId) : -1;
              if (targetIdx === -1) {
                for (let i = steps.length - 1; i >= 0; i -= 1) {
                  if (steps[i].toolName === toolName && steps[i].status === 'running') {
                    targetIdx = i;
                    break;
                  }
                }
              }
              if (targetIdx >= 0) {
                steps[targetIdx] = {
                  ...steps[targetIdx],
                  status: hasErr ? 'error' : 'ok',
                  preview,
                  durationMs,
                };
              } else {
                steps.push({
                  id: stepId || `${toolName}-${Date.now()}`,
                  toolName,
                  args: obj?.args,
                  status: hasErr ? 'error' : 'ok',
                  preview,
                  durationMs,
                });
              }
              return { ...cur, toolSteps: steps };
            });
            return;
          }

          if (
            eventType === 'action_proposal' ||
            eventType === 'action_executed' ||
            eventType === 'action_blocked'
          ) {
            const proposal = normalizeActionEvent(eventType, obj);
            if (proposal) {
              updateAssistant((cur) => ({
                ...cur,
                statusText:
                  eventType === 'action_proposal'
                    ? 'Action proposed — awaiting approval'
                    : eventType === 'action_executed'
                      ? `Executed ${proposal.label || proposal.toolName}`
                      : undefined,
                actions: upsertAction(cur.actions, proposal),
              }));
              void fetchStatus();
            }
            return;
          }

          if (eventType === 'delta') {
            const chunk =
              typeof parsed === 'string'
                ? parsed
                : String(obj?.delta ?? obj?.text ?? obj?.content ?? '');
            if (chunk) {
              updateAssistant((cur) => ({
                ...cur,
                statusText: undefined,
                content: cur.content + chunk,
              }));
            }
            return;
          }

          if (eventType === 'error') {
            const errText =
              (obj?.error as string) ||
              (obj?.message as string) ||
              (typeof parsed === 'string' ? parsed : 'AI Copilot encountered an error');
            updateAssistant((cur) => ({
              ...cur,
              statusText: undefined,
              errorText: errText,
            }));
            return;
          }

          if (eventType === 'done') {
            const finalContent = typeof obj?.content === 'string' ? obj.content : '';
            updateAssistant((cur) => ({
              ...cur,
              statusText: undefined,
              content: cur.content || finalContent,
            }));
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);

            let eventType = 'message';
            const dataLines: string[] = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
            if (dataLines.length > 0) {
              handleSseEvent(eventType, dataLines.join('\n'));
            }
            boundary = buffer.indexOf('\n\n');
          }
        }

        // Flush remaining buffered frame if stream closed without trailing \n\n
        if (buffer.trim()) {
          let eventType = 'message';
          const dataLines: string[] = [];
          for (const line of buffer.split('\n')) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            handleSseEvent(eventType, dataLines.join('\n'));
          }
        }

        updateAssistant((cur) => ({
          ...cur,
          statusText: undefined,
          toolSteps: cur.toolSteps?.map((s) =>
            s.status === 'running' ? { ...s, status: 'ok' } : s
          ),
        }));
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          updateAssistant((cur) => ({
            ...cur,
            statusText: undefined,
            content: cur.content || '_Generation stopped by user._',
          }));
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to reach AI Copilot';
          updateAssistant((cur) => ({
            ...cur,
            statusText: undefined,
            errorText: msg,
          }));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setStreaming(false);
      }
    },
    [context, streaming, fetchStatus]
  );

  // Handle incoming pulsegrid:ask-ai request
  useEffect(() => {
    if (!pendingRequest) return;
    if (handledReqIdRef.current === pendingRequest.id) return;
    handledReqIdRef.current = pendingRequest.id;

    if (pendingRequest.autoSend !== false) {
      if (!streaming) {
        void sendMessage(pendingRequest.question, pendingRequest.context);
        onClearPendingRequest?.();
      }
    } else {
      setInput(pendingRequest.question);
      onClearPendingRequest?.();
    }
  }, [pendingRequest, streaming, sendMessage, onClearPendingRequest]);

  const handleModeSwitch = async (nextMode: AiMode) => {
    if (switchingMode) return;
    const currentMode: AiMode = status?.mode ?? (status?.readOnly ? 'readonly' : 'plan');
    if (currentMode === nextMode) return;
    setSwitchingMode(nextMode);
    try {
      await api.updateAiSettings({
        mode: nextMode,
        allowWrite: nextMode !== 'readonly',
      });
      await fetchStatus();
    } catch {
      await fetchStatus();
    } finally {
      setSwitchingMode(null);
    }
  };

  const handleActionUpdated = useCallback(
    (updated: AiActionProposal) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (!m.actions || !m.actions.some((a) => a.id === updated.id)) return m;
          return {
            ...m,
            actions: m.actions.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)),
          };
        })
      );
      void fetchStatus();
    },
    [fetchStatus]
  );

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setMessages([]);
    try {
      window.localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      // ignore
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  const isReachable = Boolean(status?.reachable && status?.provider !== 'none');
  const currentMode: AiMode = status?.mode ?? (status?.readOnly ? 'readonly' : 'plan');
  const pendingCount = status?.pendingActionsCount ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-pg-bg text-pg-text">
      {/* Live Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-pg-border bg-pg-surface px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-2 rounded-full border border-pg-border bg-pg-bg px-2.5 py-1">
            <span
              className={`h-2 w-2 rounded-full ${
                statusLoading
                  ? 'bg-pg-subtle animate-pulse'
                  : isReachable
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
              }`}
            />
            <span className="text-[11px] font-medium text-pg-text">
              {statusLoading
                ? 'Checking AI…'
                : status?.provider === 'none'
                  ? 'AI model off'
                  : `${status?.provider ?? 'ollama'} · ${status?.model || 'no model set'}`}
            </span>
          </div>

          {status && (
            <span
              title={
                status.mcpConnected
                  ? 'Number of tools the Copilot can use in the current mode'
                  : 'The Copilot cannot reach the PulseGrid tool server right now'
              }
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
                status.mcpConnected
                  ? 'border-pg-border bg-pg-bg text-pg-muted'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
              }`}
            >
              <Wrench className="h-3 w-3" />
              <span>
                {status.mcpConnected
                  ? `${status.toolsCount} ${status.toolsCount === 1 ? 'tool' : 'tools'} available`
                  : 'Tools offline'}
              </span>
            </span>
          )}

          {/* 3-Mode Segmented Switcher */}
          <div
            role="group"
            aria-label="AI Copilot mode"
            className="inline-flex items-center rounded-lg border border-pg-border bg-pg-bg p-0.5"
          >
            {(
              [
                {
                  id: 'readonly' as AiMode,
                  label: 'Read-Only',
                  title: 'Read-only: the Copilot can look at data but never change anything',
                  Icon: Lock,
                  activeClass: 'bg-pg-surface text-pg-text border-pg-border-strong shadow-sm',
                },
                {
                  id: 'plan' as AiMode,
                  label: 'Plan',
                  title: 'Plan: the Copilot proposes changes and waits for your approval',
                  Icon: Shield,
                  activeClass: 'bg-pg-accent/10 text-pg-accent border-pg-accent/30',
                },
                {
                  id: 'action' as AiMode,
                  label: 'Action',
                  title: 'Action: the Copilot can make allowed changes on its own',
                  Icon: Zap,
                  activeClass: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
                },
              ]
            ).map((opt) => {
              const Icon = opt.Icon;
              const isActive = currentMode === opt.id;
              const isBusy = switchingMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.title}
                  disabled={switchingMode !== null}
                  onClick={() => void handleModeSwitch(opt.id)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition cursor-pointer disabled:opacity-60 ${
                    isActive
                      ? opt.activeClass
                      : 'border-transparent text-pg-muted hover:text-pg-text'
                  }`}
                >
                  {isBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Icon className="h-3 w-3" />
                  )}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAuditOpen(true)}
            title="Changes the Copilot proposed or made"
            className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1 text-[11px] font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
          >
            <ClipboardList className="h-3 w-3 text-pg-muted" />
            <span>Activity</span>
            {pendingCount > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-semibold tabular-nums text-amber-400">
                {pendingCount}
              </span>
            )}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear chat history"
              className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1 text-[11px] text-pg-muted hover:bg-pg-hover hover:text-pg-text cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear chat</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Choose the AI model and what the Copilot is allowed to do"
            className="inline-flex items-center gap-1 rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1 text-[11px] font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
          >
            <Settings className="h-3 w-3 text-pg-muted" />
            <span>Settings</span>
          </button>
        </div>
      </div>

      {/* Unreachable / Setup Banner */}
      {!statusLoading && (!status || !isReachable) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-[11px] text-pg-text">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {status?.provider === 'none'
                ? 'No AI model is turned on. The Copilot can still show data, but it cannot answer questions.'
                : 'The AI model cannot be reached. Start Ollama on this server or connect OpenAI or Gemini in Settings.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="rounded-md border border-pg-border-strong bg-pg-surface px-2 py-0.5 text-[11px] font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
          >
            Set up AI model
          </button>
        </div>
      )}

      {/* Messages Area */}
      <div className={`flex-1 overflow-y-auto ${compact ? 'p-3 space-y-3' : 'p-5 space-y-4'}`}>
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-center justify-center py-8 text-center space-y-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-pg-accent/30 bg-pg-accent/10 text-pg-accent">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-pg-text">What would you like to know?</h3>
              <p className="text-xs text-pg-muted">
                The Copilot looks up your live metrics, logs, traces, Kubernetes pods and alerts to
                answer. Try one of these:
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-2 pt-1">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={streaming}
                  onClick={() => void sendMessage(prompt)}
                  className="rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 text-left text-xs text-pg-text transition hover:border-pg-accent/40 hover:bg-pg-hover cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-pg-accent/30 bg-pg-accent/10 text-pg-accent">
                  <Bot className="h-3.5 w-3.5" />
                </div>
              )}

              <div
                className={`max-w-[88%] rounded-xl border px-3.5 py-2.5 space-y-2 ${
                  msg.role === 'user'
                    ? 'border-pg-accent/30 bg-pg-accent/10 text-pg-text'
                    : 'border-pg-border bg-pg-surface text-pg-text'
                }`}
              >
                {msg.context?.entity && msg.role === 'user' && (
                  <div className="text-[11px] text-pg-muted">
                    About {msg.context.entity.type}: <span className="font-mono">{msg.context.entity.id}</span>
                  </div>
                )}

                {/* Collapsible MCP Tool Steps */}
                {msg.toolSteps && msg.toolSteps.length > 0 && (
                  <div className="space-y-1.5">
                    {msg.toolSteps.map((step) => (
                      <details
                        key={step.id}
                        className="group rounded-lg border border-pg-border bg-pg-bg px-2.5 py-1.5 text-[11px]"
                      >
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
                          <span className="flex items-center gap-1.5 font-mono">
                            <ChevronRight className="h-3 w-3 text-pg-subtle transition group-open:rotate-90" />
                            {step.status === 'running' ? (
                              <Loader2 className="h-3 w-3 animate-spin text-pg-accent" />
                            ) : step.status === 'error' ? (
                              <AlertCircle className="h-3 w-3 text-rose-400" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                            )}
                            <span className="font-semibold text-pg-text">{step.toolName}</span>
                          </span>
                          <span className="font-mono text-[10px] text-pg-subtle">
                            {step.status === 'running'
                              ? 'running'
                              : step.status === 'error'
                                ? 'err'
                                : 'ok'}
                            {step.durationMs !== undefined ? ` · ${step.durationMs}ms` : ''}
                          </span>
                        </summary>

                        <div className="mt-2 space-y-1.5 border-t border-pg-border pt-2 font-mono text-[10px]">
                          {step.args !== undefined && (
                            <div>
                              <div className="text-pg-subtle">Args:</div>
                              <pre className="overflow-x-auto text-pg-text">
                                {JSON.stringify(step.args, null, 2)}
                              </pre>
                            </div>
                          )}
                          {step.preview && (
                            <div>
                              <div className="text-pg-subtle">Preview:</div>
                              <div className="break-words text-pg-muted">{step.preview}</div>
                            </div>
                          )}
                        </div>
                      </details>
                    ))}
                  </div>
                )}

                {msg.statusText && (
                  <div className="flex items-center gap-2 text-[11px] text-pg-muted">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{msg.statusText}</span>
                  </div>
                )}

                {msg.role === 'user' ? (
                  <div className="whitespace-pre-wrap text-xs leading-relaxed">{msg.content}</div>
                ) : (
                  msg.content && <SafeMarkdown content={msg.content} />
                )}

                {/* Interactive Action Plan / Execution / Guardrail Cards */}
                {msg.actions && msg.actions.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {msg.actions.map((action) => (
                      <ActionProposalCard
                        key={action.id}
                        action={action}
                        compact={compact}
                        onUpdated={handleActionUpdated}
                      />
                    ))}
                  </div>
                )}

                {msg.errorText && (
                  <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                    {msg.errorText}
                  </div>
                )}

                {msg.role === 'assistant' && msg.content && (
                  <div className="flex items-center justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-pg-subtle hover:bg-pg-hover hover:text-pg-text cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          <span className="text-pg-text">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {msg.role === 'user' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-pg-border bg-pg-elevated text-pg-muted">
                  <User className="h-3.5 w-3.5" />
                </div>
              )}
            </div>
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Prompt Chips when chat already has messages (non-compact) */}
      {!compact && messages.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-pg-border bg-pg-surface/60 px-4 py-2">
          {SUGGESTED_PROMPTS.slice(0, 3).map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={streaming}
              onClick={() => void sendMessage(prompt)}
              className="rounded-md border border-pg-border bg-pg-bg px-2 py-1 text-[11px] text-pg-muted hover:border-pg-accent/40 hover:text-pg-text disabled:opacity-50 cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Input Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-pg-border bg-pg-surface p-3"
      >
        {context?.entity && (
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-pg-muted">
            <span>Asking about {context.entity.type}:</span>
            <span className="rounded border border-pg-accent/30 bg-pg-accent/10 px-1.5 py-0.5 font-mono text-pg-text">
              {context.entity.id}
            </span>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            rows={compact ? 2 : 2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about latency, errors, pods, alerts or traces…"
            className="flex-1 resize-none rounded-lg border border-pg-border-strong bg-pg-bg px-3 py-2 text-xs text-pg-text placeholder-pg-subtle outline-none focus:border-pg-accent/50"
          />
          {streaming ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-pg-border-strong bg-pg-surface px-3.5 text-xs font-medium text-pg-text hover:bg-pg-hover cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="pg-btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Ask</span>
            </button>
          )}
        </div>
      </form>

      <AiSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={fetchStatus}
      />

      <AiAuditPanel
        open={auditOpen}
        onClose={() => setAuditOpen(false)}
        onActionUpdated={handleActionUpdated}
      />
    </div>
  );
};
