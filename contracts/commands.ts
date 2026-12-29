// P0 wire contract only. Never import this catalogue to dispatch mock methods by name.
import type { admin, auth, platform, shop, system, visitor, OfferInput, ProductInput, ReviewKind, StoreInput } from '../src/data/services';
import type { AiConfig, Category, Feature, ID, Knowledge, Loc, Mall, Perm, Plan, Platform, RedeemResult, Role, Store, StoreProfile, Txt } from '../src/domain/types';
import type { Filters, PlanProposal, PublicAnswer } from './agent';

type Save<T> = { id: ID | null; data: T };
type Item = { id: ID };
type Named = { name: string; phone: string; active: boolean };
type Staff<R extends Role> = Named & { role: R };
type Content = Item & { kind: 'products' | 'offers' };
type Reason = { reason: string };
type Campaign = { offerId: ID; start: number; end: number; note: string };
type Place = { floorId: ID; name: Txt };
type LocationType =
  | { kind: 'zones'; data: Place }
  | { kind: 'entrances'; data: Place & { open: boolean } }
  | { kind: 'facilities'; data: Place & { type: import('../src/domain/types').FacilityType; note: Txt; active: boolean } }
  | { kind: 'qrs'; data: Place & { zone: string; enabled: boolean } }
  | { kind: 'events'; data: { floorId: ID; title: Txt; desc: Txt; start: number; end: number; active: boolean } };
type Transfer = { method: 'cash' } | { method: 'bank'; ref: string };
type SessionView = { name: string; role: Role; permissions: Perm[]; readOnly: boolean };
type Proof = { confirmationId: ID };
type Ack = { revision: string; id?: ID };
type Op<Gate, Input = undefined, Output = Ack> = { gate: Gate; input: Input; output: Output };
type Local = 'mock-only' | 'ui-only' | 'scheduled';
type Check<S, T extends Record<keyof S, Op<Perm | 'public' | 'self' | 'visitor' | 'content-kind' | 'ticket' | 'request' | 'place', unknown, unknown> | Local>> = T;
type Visitor<I = undefined, O = Ack> = Op<'visitor', I, O>;
type Owner<I = undefined, O = Ack> = Op<'platform', I, O>;
type Revision = { revision: string };
type Decision = { ok: true } | ({ ok: false } & Reason);

export type Commands = {
  auth: Check<typeof auth, {
    find: Op<'public', { phone: string }, { challengeId: ID }>;
    verify: Op<'public', { challengeId: ID; code: string }, SessionView>;
    password: Op<'public', { phone: string; password: string }, SessionView>;
    enter: 'mock-only';
    setPassword: Op<'public', { resetTicket: string; password: string }>;
    changePassword: Op<'self', { currentPassword: string; password: string }>;
    profile: Op<'self', { name: string; email: string; notify?: Record<string, boolean> }>;
    preview: Owner<{ mallId: ID }, SessionView>;
    endPreview: Owner<undefined, SessionView>;
    logout: Op<'self'>;
  }>;
  visitor: Check<typeof visitor, {
    enter: Visitor<{ mallId: ID; zone: string }, { mallId: ID; loc: Loc }>;
    scan: Visitor<{ zone: string }, { loc: Loc }>;
    locate: Visitor<{ location: Loc | null }>;
    clearRecent: Visitor<{ kind: 'searches' | 'views' }>;
    open: Visitor<Item & { kind: 'store' | 'offer' }>;
    favorite: Visitor<Item & { kind: 'store' | 'product' | 'offer'; saved: boolean }>;
    search: Visitor<{ query: string }>;
    push: Visitor<{ conversationId: ID | null; text: string; lang: 'ar' | 'en'; visitRevision?: string }, PublicAnswer>;
    reply: 'ui-only'; failMsg: 'ui-only';
    newChat: Visitor<undefined, Item>;
    pinChat: Visitor<Item & { pinned: boolean }>;
    resume: Visitor<Item>;
    forgetContext: Visitor<{ conversationId: ID }>;
    saveRequest: Visitor<{ preferences: Filters | null } & Proof>;
    saveJourney: Visitor<Proof & Revision & { proposalId: ID }, PlanProposal>;
    editJourney: Visitor<Revision & ({ action: 'arrive' | 'skip' | 'remove'; stopId: ID } | { action: 'finish' } |
    { action: 'reorder'; stopIds: ID[] } | { action: 'spend'; stopId: ID; paidMinor: number }), PlanProposal>;
    dropChat: Visitor<Item & Proof>; clearChat: Visitor<Item & Proof>;
    report: Visitor<{ messageId: ID; note: string }>;
    claim: Visitor<{ offerId: ID } & Proof, { id: ID; code: string; priceMinor: number; expiresAt: number }>;
    cancelCoupon: Visitor<Item & Proof>;
    complaint: Visitor<{ subject: string; body: string }>;
    wipe: Visitor<Proof & { scope: 'mall' | 'device' }>;
    prepare: Visitor<({ action: 'claim' | 'cancel' | 'delete'; target: ID } | { action: 'erase'; scope: 'device' | 'mall' } |
    { action: 'preference'; filters: Filters | null } | { action: 'plan'; stops: string[]; filters: Filters; revision: string }),
      { proposalId: ID; summary: Txt; expiresAt: number }>;
    confirm: Visitor<{ proposalId: ID }, Proof>;
  }>;
  shop: Check<typeof shop, {
    profile: Op<'m.store', StoreProfile>;
    hours: Op<'m.store', Partial<Pick<Store, 'hours' | 'holidays' | 'closedUntil' | 'closedNote'>>>;
    move: Op<'m.store', { floorId: ID; unit: number; note: string }>;
    product: Op<'m.products', Save<ProductInput & { serves?: number }> & { submit: boolean }, Item & Revision>;
    offer: Op<'m.offers', Save<OfferInput> & { submit: boolean }, Item & Revision>;
    stock: Op<'m.products', Item & { stock: 'in' | 'out' }>;
    duplicate: Op<'content-kind', Content, Item & Revision>;
    publication: Op<'content-kind', Content & { pub: 'active' | 'paused' | 'ended' | 'archived' }>;
    withdraw: Op<'content-kind', Content>;
    check: Op<'m.redeem', { code: string }, { result: RedeemResult; priceMinor?: number; title?: Txt }>;
    redeem: Op<'m.redeem', { code: string }, { result: RedeemResult; attemptId: ID }>;
    campaign: Op<'m.offers', Campaign, Item & Revision>;
    dropCampaign: Op<'m.offers', Item>;
    staff: Op<'m.staff', Save<Staff<'employee' | 'cashier'>>>;
    request: Op<'request', { kind: 'support' | 'upgrade' | 'renewal'; subject: string; body: string }>;
  }>;
  admin: Check<typeof admin, {
    store: Op<'stores', Save<StoreInput>, Item & Revision>;
    storeStatus: Op<'stores', Item & { status: Store['status']; reason?: string }>;
    changeStores: Op<'stores', { rows: (Item & Revision)[]; status: 'active' | 'suspended' } & Reason>;
    owner: Op<'stores', { storeId: ID; owner: Item | { name: string; phone: string } }>;
    review: Op<'moderation', Item & { kind: ReviewKind } & Decision>;
    relocate: Op<'structure', Item & { floorId: ID; unit: number; swapRevision?: string }>;
    campaign: Op<'campaigns', Save<Campaign> & { slot: boolean }, Item & Revision>;
    campaignReview: Op<'campaigns', Item & Decision & { slot: boolean }>;
    campaignPause: Op<'campaigns', Item & { paused: boolean }>;
    hold: Op<'content', Content & Reason & { on: boolean }>;
    suspendSelected: Op<'content', { rows: (Content & Revision)[] } & Reason>;
    category: Op<'categories', Save<Pick<Category, 'name' | 'icon' | 'parentId' | 'keywords' | 'active'>>>;
    moveCategory: Op<'categories', Item & { dir: -1 | 1 }>;
    plan: Op<'subs', Save<Omit<Plan, 'id' | 'mallId' | 'features'> & { features: Feature[] }>>;
    subscribe: Op<'subs', { storeId: ID; planId: ID; trial: boolean }>;
    sub: Op<'subs', Item & ({ act: 'renew' | 'resume' } | { act: 'extend'; days: number } | ({ act: 'cancel' | 'suspend' } & Reason))>;
    invoice: Op<'finance', { storeId: ID; description: string; amountMinor: number; due: number }>;
    voidInvoice: Op<'finance', Item & Reason>;
    pay: Op<'finance', { invoiceId: ID; amountMinor: number } & Transfer, { paymentId: ID; receiptId: ID }>;
    reverse: Op<'finance', { paymentId: ID } & Reason, { paymentId: ID; receiptId: ID }>;
    ai: Op<'ai', Partial<Omit<AiConfig, 'mallId'>>>;
    knowledge: Op<'knowledge', Save<Pick<Knowledge, 'type' | 'q' | 'a' | 'keywords'>> & { publish: boolean; reportId?: ID; unId?: ID }>;
    dropKnowledge: Op<'knowledge', Item>;
    unanswered: Op<'knowledge', Item & { status: 'open' | 'absent' }>;
    resolveReport: Op<'convs', Item & { correction: string }>;
    flag: Op<'convs', { conversationId: ID; messageId: ID; note: string }>;
    floor: Op<'structure', Save<{ name: Txt; level: number }>>;
    place: Op<'place', LocationType & { id: ID | null }>;
    dropPlace: Op<'place', Item & { kind: LocationType['kind'] | 'floors' }>;
    staff: Op<'staff', Save<Staff<'admin' | 'finance' | 'moderator'> & { perms?: Perm[] | null }>>;
    mall: Op<'settings', Partial<Pick<Mall, 'name' | 'city' | 'color' | 'logo' | 'hours' | 'langs' | 'parking' | 'phone' | 'email' | 'notify' | 'privacy' | 'timezone' | 'currency'>>>;
    reply: Op<'ticket', Item & { text: string; done: boolean }>;
    askPlatform: Op<'settings', { subject: string; body: string }>;
  }>;
  platform: Check<typeof platform, {
    mall: Owner<Save<Pick<Mall, 'name' | 'city' | 'annualFee' | 'platformCap' | 'color'> & { floors: number; adminName: string; adminPhone: string }>>;
    status: Owner<Item & { status: Mall['status']; reason?: string }>;
    renew: Owner<Item>;
    pay: Owner<Item & Transfer>;
    provider: Owner<Item & { enabled: boolean; credentialRef?: ID }>;
    test: Owner<Item, { ok: boolean; testedAt: number }>;
    config: Owner<Partial<Pick<Platform, 'primary' | 'fallback' | 'ceiling' | 'autoFallback'>>>;
    tune: Owner<Item & Partial<Pick<Mall, 'platformCap' | 'flags' | 'whiteLabel' | 'color' | 'logo'>>>;
    user: Owner<Save<Staff<'super' | 'admin' | 'finance' | 'moderator'> & { mallId: ID | null }>>;
    service: 'mock-only';
  }>;
  system: Check<typeof system, {
    read: Op<'self', { ids: ID[] }>; tick: 'scheduled'; shift: 'mock-only'; setClock: 'mock-only'; realTime: 'mock-only';
  }>;
};

export type Fault = { ok: false; code: 'invalid' | 'unauthenticated' | 'forbidden' | 'missing' | 'stale' | 'expired' | 'limit' | 'budget' | 'offline' | 'unavailable'; retryAfterMs?: number };
export type Result<T> = { ok: true; data: T; requestId: ID } | Fault;
export type CommandPort = {
  [S in keyof Commands]: {
    [K in keyof Commands[S]as Commands[S][K] extends Local ? never : K]:
    Commands[S][K] extends Op<unknown, infer I, infer O>
    ? (body: I, headers: { idempotencyKey: string; ifMatch?: string }) => Promise<Result<O>> : never
  }
};
