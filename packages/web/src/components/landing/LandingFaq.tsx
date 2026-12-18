import React from 'react';
import { ChevronDown } from 'lucide-react';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Is Community really free forever?',
    answer:
      'Yes. Community is open source under Apache-2.0 and includes core OpenTelemetry observability (metrics, logs, traces, Kubernetes explorer, SLOs, alerts, and Read-Only AI Copilot) for up to 5 users and unlimited hosts. You only pay for the server you run it on.',
  },
  {
    question: "What's the difference between Community, SaaS Cloud, and Enterprise?",
    answer:
      'Community is self-hosted for small teams. SaaS Cloud adds a managed dedicated instance, unlimited users, OAuth 2.0/OIDC SSO, all 9 notification channels (including PagerDuty, Opsgenie, and Teams), AI Plan Mode, PII redaction, and daily backups. Enterprise adds SAML 2.0 SSO with enforcement, custom RBAC roles, Legal Hold, 5-framework compliance evidence exports, AI Scoped Action Mode, BYOC/air-gapped deployment, and a 99.9% uptime SLA.',
  },
  {
    question: 'Do you charge per user or per host on SaaS Cloud?',
    answer:
      'No. SaaS Cloud is priced on telemetry volume only: $299 per month includes 200 GB, then $0.20 per GB. Invite your entire engineering team and monitor as many hosts and Kubernetes nodes as you like.',
  },
  {
    question: 'Can I bring my own LLM or run the AI copilot offline?',
    answer:
      'Yes. The copilot works with Gemini, any OpenAI-compatible API, or a local model through Ollama. On a self-hosted or air-gapped install with Ollama, prompts and telemetry stay on your network. The copilot is optional and can be disabled entirely.',
  },
  {
    question: 'Where is my data stored?',
    answer:
      'When you self-host, everything stays on your own infrastructure and nothing is sent to us. On SaaS Cloud, your data lives in an instance dedicated to your organization and is not shared with other customers. Enterprise customers can choose their region or deploy BYOC inside their own VPC.',
  },
  {
    question: 'How do I migrate from Datadog?',
    answer:
      'PulseGrid is OpenTelemetry-native, so you point your existing OpenTelemetry SDKs or Collector at PulseGrid. If you use the Datadog agent today, you will need to switch to OpenTelemetry instrumentation. Datadog-agent-specific features, such as its proprietary integrations, monitors, and dashboards, do not carry over and need to be recreated.',
  },
];

export const LandingFaq: React.FC = () => (
  <div className="divide-y divide-pg-border border-y border-pg-border">
    {FAQ_ITEMS.map((item) => (
      <details key={item.question} className="group py-1">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-left text-sm font-medium text-pg-text [&::-webkit-details-marker]:hidden">
          <span>{item.question}</span>
          <ChevronDown
            className="h-4 w-4 shrink-0 text-pg-subtle transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <p className="pb-5 pr-8 text-sm leading-relaxed text-pg-muted">{item.answer}</p>
      </details>
    ))}
  </div>
);

export default LandingFaq;
