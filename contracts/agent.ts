import type { ID, Loc, Txt } from '../src/domain/types';

export interface Filters {
  categoryId?: ID; floor?: number; excluded?: string[]; people?: number;
  budgetMinor?: number; minMinor?: number; strict?: boolean; offersOnly?: boolean;
}
export interface DirectoryEntry {
  id: ID; name: Txt; floorId: ID; unit: number; way: Txt;
}
export interface Unit {
  id: ID; floorId: ID; number: number; mapVersion: string; shapeId: string | null;
  accuracy: 'unmapped' | 'approximate' | 'verified';
}
type Quote = {
  store: DirectoryEntry; kind: 'product' | 'offer'; id: ID; title: Txt; priceMinor: number; currency: string;
  validUntil: number; sponsored: boolean; available: number
};
export interface PlanProposal {
  proposalId: ID; revision: string; expiresAt: number; currency: string;
  stops: { id: ID; quote: Quote; quantity: number; state: 'pending' | 'done' | 'skipped'; paidMinor?: number }[];
  totalMinor: number; remainingMinor: number | null; missing: string[];
}
export interface PublicAnswer {
  conversationId: ID; messageId: ID; text: string; chips: string[];
  cards: (DirectoryEntry | Quote)[]; plan?: PlanProposal;
  action?: 'browse-directory' | 'set-location' | 'review-plan' | 'clarify';
}
type Tool<I, O> = { input: I; result: O };
type Search = { query: string; filters: Filters; limit: number };
type Target = { kind: 'store' | 'facility' | 'entrance'; id: ID };
type Proposal = { proposalId: ID; summary: Txt; expiresAt: number };
export interface Tools {
  direct: Tool<{ name: string }, DirectoryEntry[]>;
  directory: Tool<{ query: string; categoryId?: ID; floorId?: ID }, DirectoryEntry[]>;
  recommend: Tool<Search, { matches: Quote[]; browseDirectory: boolean }>;
  knowledge: Tool<{ query: string }, { id: ID; answer: Txt; revision: string }[]>;
  facilities: Tool<{ type: string }, { id: ID; name: Txt; floorId: ID }[]>;
  events: Tool<{ from: number; to: number }, { id: ID; title: Txt; start: number; end: number; floorId: ID }[]>;
  route: Tool<{ target: Target; accessible: boolean }, { steps: Txt[]; unit?: Unit; needLocation: boolean }>;
  proposeVisit: Tool<{ stops: string[]; filters: Filters; baseRevision: string }, PlanProposal>;
  proposeClaim: Tool<{ offerId: ID }, Proposal>;
  proposePreference: Tool<{ filters: Filters }, Proposal>;
}
export const toolPolicy = {
  direct: 'read', directory: 'read', recommend: 'read', knowledge: 'read', facilities: 'read',
  events: 'read', route: 'read', proposeVisit: 'proposal', proposeClaim: 'proposal', proposePreference: 'proposal',
} as const satisfies Record<keyof Tools, 'read' | 'proposal'>;

export interface Scope { mallId: ID; visitorId: ID }
export interface Thread extends Scope {
  conversationId: ID; expiresAt: number; generation: number;
  filters: Filters; resultIds: ID[]; focus?: number;
}
export interface SessionLocation extends Scope {
  sessionId: ID; expiresAt: number; location: Loc;
}
export interface Saved extends Scope { filters: Filters; expiresAt: number; consentedAt: number }
const belongs = (owner: Scope, row: Scope) => owner.mallId === row.mallId && owner.visitorId === row.visitorId;

// Contract examples for replay after resume, context reset and late responses.
// Project explicitly: object spread of a client payload could include chat text or a location.
export function preferences(x: Filters): Filters {
  const { categoryId, floor, excluded, people, budgetMinor, minMinor, strict, offersOnly } = x;
  return { categoryId, floor, excluded: excluded?.slice(), people, budgetMinor, minMinor, strict, offersOnly };
}
export function recall(owner: Scope & { conversationId: ID; generation: number; sessionId?: ID }, at: number,
  thread?: Thread, saved?: Saved, anchor?: SessionLocation) {
  const location = anchor && owner.sessionId && owner.sessionId === anchor.sessionId &&
    belongs(owner, anchor) && at < anchor.expiresAt ? anchor.location : null;
  const current = thread && belongs(owner, thread) && thread.conversationId === owner.conversationId &&
    thread.generation === owner.generation && thread.expiresAt > at ? thread : null;
  // A saved request is only offered for explicit reuse. Never silently restore it after "forget".
  return {
    context: current && {
      filters: preferences(current.filters), resultIds: current.resultIds.slice(), focus: current.focus,
      location: location && { kind: location.kind, id: location.id }
    },
    reusable: saved && belongs(owner, saved) && saved.consentedAt <= at && at < saved.expiresAt ? preferences(saved.filters) : null,
  };
}
