// Acceptance model for decoded visitor.push events only. No network or model calls.
import type { PublicAnswer } from './agent';
import type { Fault } from './commands';

export interface Run {
  requestId: string;
  conversationId: string;
  generation: number;
}
export type ReplyEvent = Run & { seq: number } & (
  | { type: 'progress'; phase: 'searching' | 'checking' | 'planning' }
  | { type: 'delta'; text: string }
  | { type: 'final'; answer: PublicAnswer }
  | { type: 'failure'; code: Fault['code'] }
);
export type ReplyState = Run & { seq: number } & (
  | { status: 'open'; text: string }
  | { status: 'complete'; answer: PublicAnswer }
  | { status: 'failed'; code: Fault['code'] }
);

export function startReply(run: Run): ReplyState {
  return { ...run, seq: 0, status: 'open', text: '' };
}

export function applyEvent(state: ReplyState, event: ReplyEvent): ReplyState {
  if (state.status !== 'open' || state.requestId !== event.requestId ||
    state.conversationId !== event.conversationId || state.generation !== event.generation ||
    event.seq <= state.seq) return state;
  const { requestId, conversationId, generation } = state;
  const envelope = { requestId, conversationId, generation, seq: event.seq };
  if (event.seq !== state.seq + 1 || (event.type === 'final' && event.answer.conversationId !== conversationId))
    return { ...envelope, status: 'failed', code: 'stale' };
  switch (event.type) {
    case 'progress': return { ...state, seq: event.seq };
    case 'delta': return { ...state, seq: event.seq, text: state.text + event.text };
    case 'final': return { ...envelope, status: 'complete', answer: event.answer };
    case 'failure': return { ...envelope, status: 'failed', code: event.code };
  }
}
