import React from 'react';
import { ChevronDown } from 'lucide-react';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'Is it really free?',
    answer:
      'Yes. The Community edition is open source under Apache-2.0 and includes every feature, with no limits on users or hosts. You only pay for the infrastructure you run it on.',
  },
  {
    question: "What's the difference between Community and Dedicated Cloud?",
    answer:
      'It is the same software. With Community you install and operate it yourself. With Dedicated Cloud we run a private instance for you on its own subdomain and take care of upgrades, daily backups and email support.',
  },
  {
    question: 'Do you charge per user or per host?',
    answer:
      'No. Community is free. Dedicated Cloud is priced on telemetry volume only: $299 per month includes 200 GB, then $0.20 per GB. Invite your whole team and monitor as many hosts as you like.',
  },
  {
    question: 'Can I bring my own LLM or run the AI copilot offline?',
    answer:
      'Yes. The copilot works with Gemini, any OpenAI-compatible API, or a local model through Ollama. On a self-hosted install with Ollama, prompts and telemetry stay on your network. The copilot is optional and can be left off entirely.',
  },
  {
    question: 'Where is my data stored?',
    answer:
      'When you self-host, everything stays on your own infrastructure and nothing is sent to us. On Dedicated Cloud, your data lives in an instance dedicated to your organization and is not shared with other customers. Contact us if you have data-residency requirements.',
  },
  {
    question: 'How do I migrate from Datadog?',
    answer:
      'PulseGrid is OpenTelemetry-native, so you point your existing OpenTelemetry SDKs or Collector at PulseGrid. If you use the Datadog agent today, you will need to switch to OpenTelemetry instrumentation. Datadog-agent-specific features, such as its integrations, monitors and dashboards, do not carry over and need to be recreated.',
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
