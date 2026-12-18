import React from 'react';
import { PageHeader } from '../components/PageHeader';
import { CopilotChat } from '../components/ai/CopilotChat';

export const AiCopilotPage: React.FC = () => {
  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[540px] flex-col">
      <PageHeader
        title="AI Copilot"
        description="Ask questions about your metrics, logs, traces and Kubernetes in plain English. In Plan mode it proposes changes for you to approve."
      />

      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-pg-border bg-pg-surface">
        <CopilotChat context={{ page: 'ai' }} />
      </div>
    </div>
  );
};

export default AiCopilotPage;
