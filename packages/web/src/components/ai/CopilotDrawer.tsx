import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Maximize2, Sparkles, X } from 'lucide-react';
import type { AiChatContext } from '../../types';
import { ASK_AI_EVENT, type AskAiPayload } from './askAiBus';
import { CopilotChat, type PendingAskRequest } from './CopilotChat';

interface CopilotDrawerProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}

function inferPageName(pathname: string): string {
  const seg = pathname.replace(/^\/console\/?/, '').split('/')[0];
  return seg || 'overview';
}

export const CopilotDrawer: React.FC<CopilotDrawerProps> = ({ open, onOpen, onClose }) => {
  const location = useLocation();
  const [pendingRequest, setPendingRequest] = useState<PendingAskRequest | null>(null);
  const [activeContext, setActiveContext] = useState<AiChatContext | undefined>(undefined);

  const pageContext = useMemo<AiChatContext>(
    () => ({ page: inferPageName(location.pathname) }),
    [location.pathname]
  );

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<AskAiPayload>;
      const detail = custom.detail;
      if (!detail?.question) return;
      if (detail.context) {
        setActiveContext(detail.context);
      }
      setPendingRequest({
        id: Date.now() + Math.random(),
        question: detail.question,
        context: detail.context ?? pageContext,
        autoSend: detail.autoSend ?? true,
      });
      onOpen();
    };
    window.addEventListener(ASK_AI_EVENT, handler);
    return () => window.removeEventListener(ASK_AI_EVENT, handler);
  }, [onOpen, pageContext]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI SRE Copilot Drawer"
    >
      <aside
        data-testid="ai-copilot-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col border-l border-pg-border-strong bg-pg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-pg-border px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-400">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-pg-text">AI SRE Copilot</h2>
              <div className="font-mono text-[10px] text-pg-subtle">
                Page: {(activeContext ?? pageContext).page}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Link
              to="/console/ai"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-pg-border-strong bg-pg-bg px-2.5 py-1.5 text-[11px] font-medium text-pg-muted hover:text-pg-text"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Full Page</span>
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Copilot Drawer"
              className="rounded-lg border border-pg-border-strong bg-pg-bg p-1.5 text-pg-muted hover:text-pg-text cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <CopilotChat
            compact
            context={activeContext ?? pageContext}
            pendingRequest={pendingRequest}
            onClearPendingRequest={() => setPendingRequest(null)}
          />
        </div>
      </aside>
    </div>
  );
};
