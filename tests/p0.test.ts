import { applyEvent, startReply, type ReplyEvent } from '../contracts/stream';
import { answer } from '../src/domain/assistant';
import { canRead, confirmationMatches, retryDecision, featureEnabled } from '../contracts/policy';
import { expect, it, expectTypeOf } from 'vitest';
import { seed } from '../src/data/seed';
import { selectSource } from '../src/data/source';
import { recall, toolPolicy, type Thread, type Saved } from '../contracts/agent';
import { lineage, relations } from '../contracts/model';
import { views } from '../contracts/views';
import type { CommandPort } from '../contracts/commands';
import { directoryFixture } from '../contracts/directory.mock';
import { ROLE_PERMS, budgetOf, checkCoupon, entitled, invState, offerVisible } from '../src/domain/rules';
import { blockerOf } from '../src/domain/selectors';
import { price, units, dollars } from '../src/domain/pricing';

const at = +new Date(2026, 11, 29, 16);
const files = import.meta.glob<string>('../src/portals/*.tsx', { eager: true, query: '?raw', import: 'default' });
it('covers visitor routes, staff permission gates, shared routes and login', () => {
  const expected: Record<string, string> = { login: 'public', 'v-home': 'visitor', 'v-chat': 'visitor', 'v-tour': 'visitor' };
  const pages = files['../src/portals/visitorPages.tsx'].match(/const pages = \{([^}]+)\}/)![1];
  for (const match of pages.matchAll(/(\w+):/g)) expected['v-' + match[1]] = 'visitor';
  for (const [portal, file] of Object.entries({ admin: 'MallAdmin', shop: 'Merchant', platform: 'PlatformPortal' })) {
    const source = files['../src/portals/' + file + '.tsx'];
    for (const m of source.matchAll(/\bv\('([\w-]+)',.*?, '([\w.]+)', (?:\(\)|\(id\)) =>/g)) expected[portal + '-' + m[1]] = m[2];
    for (const page of ['account', 'inbox']) expected[portal + '-' + page] = 'self';
  }
  expect(Object.fromEntries(Object.entries(views).map(([id, v]) => [id, v.gate]))).toEqual(expected);
});
it('keeps cashier, finance, moderation and platform powers distinct', () => {
  expect(ROLE_PERMS.cashier).toEqual(['m.redeem', 'm.settings']);
  expect(ROLE_PERMS.finance).not.toContain('moderation');
  expect(ROLE_PERMS.moderator).not.toContain('finance');
  expect(ROLE_PERMS.super).toEqual(['platform']);
  expectTypeOf<keyof CommandPort['system']>().toEqualTypeOf<'read'>();
  // @ts-expect-error simulated login must not be callable via a wire port
  expectTypeOf<CommandPort['auth']['enter']>();
});
it('maps every demo collection and resolves logical foreign keys', () => {
  expect(Object.keys(lineage).sort()).toEqual(Object.keys(seed(at)).sort());
  for (const [name, relation] of Object.entries(relations)) {
    for (const [, parent] of relation.columns.matchAll(/@(\w+)/g)) expect(Object.hasOwn(relations, parent), name + ':' + parent).toBe(true);
  }
  for (const table of ['invoice', 'payment', 'receipt', 'coupon', 'offer', 'product', 'occupancy'] as const)
    expect(relations[table].key).toBe('S');
  for (const table of ['session', 'message', 'context', 'visit', 'proposal', 'preference'] as const)
    expect(relations[table].key).toBe('V');
});
it('prevents accidental demo fallback and allows explicit injection', () => {
  const providers = { mock: () => 1, isolated: () => 2 };
  expect(selectSource('mock', providers)).toBe(1);
  expect(selectSource('isolated', providers)).toBe(2);
  for (const mode of ['remote', 'production', '__proto__']) expect(() => selectSource(mode, providers)).toThrow();
  expect(selectSource('remote', { ...providers, remote: () => 3 })).toBe(3);
});
it('projects only directory fields even for paying stores and scopes every map row', async () => {
  const db = seed(at), read = directoryFixture(db, 'm1', at), res = await read({});
  if (!res.ok) throw Error(res.code);
  const { directory, map } = res.data.data;
  expect(directory).toHaveLength(19);
  expect(map.occupancy).toHaveLength(19);
  expect(map.units.every(u => u.accuracy === 'approximate')).toBe(true);
  expect(directory.every(s => Object.keys(s).sort().join() === 'floorId,id,name,unit,way')).toBe(true);
  expect(directory.some(s => s.id === 's02')).toBe(true);
  expect(JSON.stringify(res)).not.toContain('"m2"');
  expect(await read({ floorId: 'g0' })).toEqual({ ok: false, code: 'invalid' });
  res.data.data.directory[0].name.ar = 'changed';
  expect(db.stores.some(x => x.name.ar === 'changed')).toBe(false);
  db.malls[0].status = 'suspended';
  expect((await read({})).ok).toBe(false);
});
it('blind pagination cannot select another tenant or a stale store', async () => {
  const read = directoryFixture(seed(at), 'm1', at), first = await read({ limit: 2 });
  if (!first.ok) throw Error(first.code);
  const next = await read({ cursor: first.data.nextCursor });
  if (!next.ok) throw Error(next.code);
  expect(new Set([...first.data.data.directory, ...next.data.data.directory].map(s => s.id)).size).toBe(19);
  expect(await read({ cursor: 'z01' })).toEqual({ ok: false, code: 'stale' });
});
it('keeps shape IDs on units after a swap and never guesses unmapped destinations', async () => {
  const db = seed(at);
  const read = directoryFixture(db, 'm1', at);
  const getMap = async () => { const r = await read({}); if (!r.ok) throw Error(r.code); return r.data.data.map; };
  const before = await getMap(), a = db.stores.find(x => x.id === 's01')!, b = db.stores.find(x => x.id === 's02')!;
  [a.unit, b.unit] = [b.unit, a.unit];
  const after = await getMap();
  expect(after.units).toEqual(before.units);
  expect(after.occupancy.find(x => x.storeId === a.id)?.unitId).toBe(before.occupancy.find(x => x.storeId === b.id)?.unitId);
  a.unit = 999;
  expect((await getMap()).occupancy.some(x => x.storeId === a.id)).toBe(false);
});
const scope = { visitorId: 'v1', mallId: 'm1', conversationId: 'chat1', generation: 2 };
const filters = { budgetMinor: 10000, people: 2, excluded: ['pizza'], text: 'private', location: 'private', resultIds: ['old'] };
const thread: Thread = { ...scope, filters, expiresAt: at + 1, resultIds: ['o1'], focus: 0 };
const saved: Saved = { ...scope, filters, consentedAt: at, expiresAt: at + 1 };
it('scopes memory to tenant, visitor, generation and time, even after delayed completions', () => {
  expect(recall(scope, at, thread, saved).context?.focus).toBe(0);
  for (const override of [{ mallId: 'm2' }, { visitorId: 'v2' }])
    expect(recall({ ...scope, ...override }, at, thread, saved)).toEqual({ context: null, reusable: null });
  for (const override of [{ generation: 3 }, { conversationId: 'new' }])
    expect(recall({ ...scope, ...override }, at, thread, saved).context).toBeNull();
  expect(recall(scope, at + 1, thread, saved)).toEqual({ context: null, reusable: null });
  expect(recall(scope, at - 1, thread, saved).reusable).toBeNull();
});
it('saved filters never reapply implicitly or include history, focus or location', () => {
  const memory = recall(scope, at, undefined, saved);
  expect(memory.context).toBeNull();
  expect(JSON.parse(JSON.stringify(memory.reusable))).toEqual({ budgetMinor: 10000, people: 2, excluded: ['pizza'] });
  memory.reusable!.excluded!.push('coffee');
  expect(filters.excluded).toEqual(['pizza']);
});
it('exposes no direct writes, billing or staff tools to the model', () => {
  expect(Object.keys(toolPolicy).sort()).toEqual(['direct', 'directory', 'events', 'facilities', 'knowledge', 'proposeClaim', 'proposePreference', 'proposeVisit', 'recommend', 'route']);
  for (const [tool, mode] of Object.entries(toolPolicy)) expect(mode).toBe(tool.startsWith('propose') ? 'proposal' : 'read');
});
it('a paid invoice does not revive an expired store or revoke a promised coupon', () => {
  const db = seed(at), s = db.stores.find(x => x.id === 's22')!, o = db.offers.find(x => x.id === 'o1')!;
  const inv = db.invoices.find(x => x.storeId === s.id)!;
  expect(invState(db, inv, at)).toBe('paid');
  expect(offerVisible(db, o, at)).toBe(true);
  db.subs.find(x => x.storeId === s.id)!.end = at;
  expect(entitled(db, s.id, 'ai', at)).toBe(false);
  expect(blockerOf(db, s, db.ai[0], at)).toBe('sub');
  expect(offerVisible(db, o, at)).toBe(false);
  const coupon = db.coupons.find(x => x.storeId === s.id && x.status === 'issued' && x.expiresAt > at)!;
  expect(checkCoupon(db, coupon.code, db.users.find(x => x.id === 'u-cash')!, at).result).toBe('valid');
});
it('accounts for a pending hold before starting a second model attempt', () => {
  const db = seed(at), cfg = db.ai[0], mall = db.malls[0];
  const primary = price(db.models[0], 800, 250), backup = price(db.models[2], 800, 250);
  cfg.perSession = dollars(units(primary.cost) + units(backup.cost) - 1);
  expect(budgetOf(db, mall, cfg, at, 0, primary.cost).why).toBe('');
  expect(budgetOf(db, mall, cfg, at, primary.cost, backup.cost).why).toBe('session');
  cfg.perSession = dollars(units(cfg.perSession) + 1);
  expect(budgetOf(db, mall, cfg, at, primary.cost, backup.cost).why).toBe('');
});

it('denies foreign account, tenant, store, visitor and preview reads', () => {
  const db = seed(at);
  const as = (id: string) => ({ member: db.users.find(x => x.id === id)! });
  expect(canRead('v-history', { guest: scope }, { mallId: 'm1', visitorId: 'other' })).toBe(false);
  expect(canRead('shop-redeem', as('u-cash'), { mallId: 'm1', storeId: 's22' })).toBe(true);
  expect(canRead('shop-billing', as('u-cash'), { mallId: 'm1', storeId: 's22' })).toBe(false);
  expect(canRead('shop-redeem', as('u-cash'), { mallId: 'm1', storeId: 's05' })).toBe(false);
  expect(canRead('admin-account', as('u-admin'), { mallId: 'm1', accountId: 'u-fin' })).toBe(false);
  expect(canRead('admin-finance', as('u-fin'), { mallId: 'm1' })).toBe(true);
  expect(canRead('admin-finance', as('u-fin'), { mallId: 'm2' })).toBe(false);
  expect(canRead('admin-home', as('u-super'), { mallId: 'm1' })).toBe(false);
  const preview = { ...as('u-super'), previewMallId: 'm1' };
  expect(canRead('admin-home', preview, { mallId: 'm1' })).toBe(true);
  expect(canRead('admin-home', preview, { mallId: 'm2' })).toBe(false);
  expect(canRead('platform-users', preview, {})).toBe(false);
});
it('binds confirmation to one visitor, action, target and revision', () => {
  const action = { ...scope, sessionId: 's', proposalId: 'id', action: 'claim' as const, target: 'o1', payloadDigest: 'offer-v1', revision: 'r1' };
  const token = { ...action, expiresAt: at + 1, consumedAt: null };
  expect(confirmationMatches(token, action, at)).toBe(true);
  expect(confirmationMatches(token, action, at + 1)).toBe(false);
  expect(confirmationMatches({ ...token, consumedAt: at }, action, at)).toBe(false);
  for (const key of ['sessionId', 'proposalId', 'action', 'target', 'revision', 'mallId', 'visitorId'])
    expect(confirmationMatches(token, { ...action, [key]: 'other' }, at)).toBe(false);
});

it('separates personal staff pages from the mall staff-management permission', () => {
  const db = seed(at);
  const actor = (id: string) => ({ member: db.users.find(u => u.id === id)! });
  expect(canRead('admin-staff', actor('u-admin'), { mallId: 'm1' })).toBe(true);
  expect(canRead('admin-staff', actor('u-fin'), { mallId: 'm1', accountId: 'u-fin' })).toBe(false);
  expect(canRead('admin-inbox', actor('u-fin'), { mallId: 'm1', accountId: 'u-fin' })).toBe(true);
});
it('requires an active SaaS time window even with an active status', async () => {
  const db = seed(at);
  db.malls[0].saasStart = at + 1;
  expect(await directoryFixture(db, 'm1', at)({})).toEqual({ ok: false, code: 'missing' });
});

it('ignores a location embedded in a restored thread after the session ends', () => {
  const legacy = { ...thread, location: { kind: 'floor' as const, id: 'f1' } };
  expect(recall(scope, at, legacy, saved).context?.location).toBeNull();
  const active = { ...scope, sessionId: 'session-a' };
  const anchor = { ...active, expiresAt: at + 10, location: { kind: 'qr' as const, id: 'q1' } };
  expect(recall(active, at, legacy, saved, anchor).context?.location).toEqual(anchor.location);
  for (const change of [{ sessionId: 'old' }, { visitorId: 'other' }, { mallId: 'other' }, { expiresAt: at }])
    expect(recall(active, at, legacy, saved, { ...anchor, ...change }).context?.location).toBeNull();
});
it('never broadens the cashier role through a custom permission array', () => {
  const member = seed(at).users.find(x => x.id === 'u-cash')!;
  member.perms = ['m.billing', 'm.redeem'];
  expect(canRead('shop-billing', { member }, { mallId: 'm1', storeId: 's22' })).toBe(false);
  expect(canRead('shop-redeem', { member }, { mallId: 'm1', storeId: 's22' })).toBe(true);
});
it('binds confirmations to the exact proposal even if its target and revision match', () => {
  const action = { ...scope, sessionId: 's', proposalId: 'p', revision: 'r1', action: 'plan' as const, target: 'visit', payloadDigest: 'original' };
  const proof = { ...action, expiresAt: at + 1, consumedAt: null };
  expect(confirmationMatches(proof, { ...action, payloadDigest: 'changed' }, at)).toBe(false);
});

it('rechecks authority and scope before replaying a confirmed payment or claim', () => {
  const request = { actor: 'a', mallId: 'm1', operation: 'admin/pay', key: 'order-1', inputDigest: 'original' };
  const prior = { ...request, state: 'committed' as const, expiresAt: at + 1 };
  expect(retryDecision(request, prior, false, at)).toBe('deny');
  expect(retryDecision(request, prior, true, at)).toBe('replay');
  expect(retryDecision(request, prior, true, at + 1)).toBe('reconcile');
  expect(retryDecision(request, { ...prior, state: 'pending' }, true, at)).toBe('reconcile');
  expect(retryDecision({ ...request, inputDigest: 'changed' }, prior, true, at)).toBe('conflict');
  expect(retryDecision({ ...request, key: '' }, prior, true, at)).toBe('invalid');
  for (const field of ['actor', 'mallId', 'operation', 'key']) {
    expect(retryDecision({ ...request, [field]: 'different' }, prior, true, at)).toBe('new');
  }
});

const run = { requestId: 'r', conversationId: 'c', generation: 3 };
const delta: ReplyEvent = { ...run, type: 'delta', seq: 1, text: 'لقيت' };
const final: ReplyEvent = {
  ...run, seq: 2, type: 'final', answer: {
    conversationId: 'c', messageId: 'm', text: 'لقيت خيار', chips: [], cards: [],
  }
};
it('does not expose actions in a partial reply, ignores duplicate or stale events and finalizes once', () => {
  const start = startReply(run);
  for (const change of [{ generation: 2 }, { requestId: 'old' }, { conversationId: 'previous' }])
    expect(applyEvent(start, { ...delta, ...change })).toBe(start);
  const partial = applyEvent(start, delta);
  expect(partial).not.toHaveProperty('answer');
  expect(applyEvent(partial, delta)).toBe(partial);
  const result = applyEvent(partial, final);
  expect(result).toMatchObject({ status: 'complete', answer: final.answer });
  expect(applyEvent(result, { ...delta, seq: 3 })).toBe(result);
});
it('rejects missing stream events and mismatched replies and drops unfinished text on budget failure', () => {
  const start = startReply(run);
  expect(applyEvent(start, final)).toMatchObject({ status: 'failed', code: 'stale' });
  const partial = applyEvent(start, delta);
  expect(applyEvent(partial, { ...final, answer: { ...final.answer, conversationId: 'other' } })).toMatchObject({ status: 'failed' });
  const blocked = applyEvent(partial, { ...run, seq: 2, type: 'failure', code: 'budget' });
  expect(blocked).not.toHaveProperty('text');
  expect(applyEvent(blocked, final)).toBe(blocked);
});

// Synthetic Arabic acceptance examples, separate from the future mall-collected evaluation set.
it.each([
  ['شو في عروض على لابتوب؟', []],
  ['عروض بيتزا', ['o1']],
  ['وين نظارات رؤيا؟', ['s11']],
  ['وين فرن الحارة؟', ['s22']],
  ['بدي حذاء رياضي بأقل من ٢٠٠ شيكل', ['o4']],
  ['بدي قهوة بأقل من ١٩ شيكل', ['p10']],
] as const)('checks the exact grounded result set for %s', (q, expected) => {
  const db = seed(at);
  const reply = answer(db, { mallId: 'm1', lang: 'ar', loc: null, q }, at);
  expect(reply.cards.map(x => x.id)).toEqual(expected);
  if (!expected.length) expect(reply.browse).toBe(true);
  for (const card of reply.cards) {
    if (card.kind === 'store') continue;
    const actual = card.kind === 'product' ? db.products.find(p => p.id === card.id)?.price
      : db.offers.find(o => o.id === card.id)?.after;
    expect(actual).toBeDefined();
    expect(card.quoted).toEqual(actual);
  }
});

it('allows only a named feature enabled for this mall after all other access checks pass', () => {
  const mall = { id: 'm1', flags: { sponsored: true, trials: false, unknown: true } };
  expect(featureEnabled(mall, 'm1', 'sponsored', true)).toBe(true);
  expect(featureEnabled(mall, 'm1', 'sponsored', false)).toBe(false);
  expect(featureEnabled(mall, 'm2', 'sponsored', true)).toBe(false);
  for (const name of ['trials', 'events', 'unknown'])
    expect(featureEnabled(mall, 'm1', name, true)).toBe(false);
});
