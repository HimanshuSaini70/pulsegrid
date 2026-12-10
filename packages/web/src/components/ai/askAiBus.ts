import type { AiChatContext } from '../../types';

export const ASK_AI_EVENT = 'pulsegrid:ask-ai';

export interface AskAiPayload {
  question: string;
  context?: AiChatContext;
  autoSend?: boolean;
}

export function triggerAskAi(payload: AskAiPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<AskAiPayload>(ASK_AI_EVENT, { detail: payload }));
}
