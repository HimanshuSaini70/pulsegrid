import React from 'react';
import { Bot, Sparkles } from 'lucide-react';
import { CopilotChat } from '../components/ai/CopilotChat';

export const AiCopilotPage: React.FC = () => {
  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[540px] flex-col space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-pg-text">
            <Sparkles className="h-5 w-5 text-emerald-400" />
            <span>AI SRE Copilot</span>
          </h1>
          <p className="mt-1 text-xs text-pg-muted">
            Conversational root-cause investigation and guarded SRE actions (Read-Only, Plan, and
            Scoped Action modes) powered by live PulseGrid MCP tools
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-lg border border-pg-border bg-pg-surface px-3 py-1.5 font-mono text-[11px] text-pg-muted">
          <Bot className="h-3.5 w-3.5 text-cyan-400" />
          <span>Ollama · OpenAI · Gemini Compatible</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-pg-border bg-pg-surface shadow-sm">
        <CopilotChat context={{ page: 'ai' }} />
      </div>
    </div>
  );
};

export default AiCopilotPage;
