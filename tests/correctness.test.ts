import './openHours';
import { beforeEach, expect, it } from 'vitest';
import { admin, platform, visitor, visitorOf } from '../src/data/services';
import { getDB, getSession, now, resetDB, setSession } from '../src/data/store';
import { spentSince, startOfDay, startOfMonth } from '../src/domain/rules';
import { usageIn } from '../src/portals/consumption';

const ask = (q: string) => {
  visitor.push(q);
  visitor.reply(q);
  return getDB().convs.find(c => c.id === visitorOf().convId)!.msgs.at(-1)!;
};
beforeEach(() => {
  resetDB();
  setSession({ visitorId: 'same', userId: null, mallId: 'm1', lang: 'ar', ro: null });
});

const spent = () => spentSince(getDB(), startOfMonth(now()));
it.each(['platform', 'mall', 'daily', 'session', 'fallback'])('respects %s headroom before logging a paid reply', scope => {
  const headroom = 0.005;
  setSession({ userId: 'u-super' });
  if (scope === 'fallback') {
    platform.config({ primary: 'fast-b', fallback: 'smart-a' });
    platform.provider('openai', { simulate: 'failed' });
  } else platform.config({ primary: 'smart-a' });
  if (scope === 'platform' || scope === 'fallback') platform.config({ ceiling: spent() + headroom });
  setSession({ userId: 'u-admin' });
  if (scope === 'mall') admin.ai({ monthly: spentSince(getDB(), startOfMonth(now()), 'm1') + headroom });
  if (scope === 'daily') admin.ai({ daily: spentSince(getDB(), startOfDay(now()), 'm1') + headroom });
  if (scope === 'session') admin.ai({ perSession: headroom });
  setSession({ userId: null });
  const before = spent();
  expect(ask('بدي قهوة')).toMatchObject({ cost: 0, browse: true });
  expect(getDB().logs[0].status).toBe('blocked');
  expect(spent()).toBe(before);
  expect(visitorOf().spent).toBe(0);
});

it('allows an exact fit and debits it only once', () => {
  const price = ask('بيتزا').cost;
  visitor.newChat();
  setSession({ userId: 'u-super' });
  const ceiling = spent() + price;
  platform.config({ ceiling });
  setSession({ userId: null });
  expect(ask('بيتزا').cost).toBe(price);
  expect(ask('بيتزا').cost).toBe(0);
  expect(spent()).toBeCloseTo(ceiling, 10);
});

it.each(['شو في عروض على لابتوب؟', 'وين بلاقي نظارات؟', 'laptop deals', 'عندكم عروض آيفون؟'])('offers a directory action without unrelated cards for %s', q => {
  expect(ask(q)).toMatchObject({ cards: [], browse: true });
});
it('scopes offers and follow-ups to pizza, keeps named stores and broad queries working', () => {
  expect(ask('عروض بيتزا').cards.map(c => c.id)).toEqual(['o1']);
  expect(ask('الأقرب لي').cards.map(c => c.id)).toEqual(['o1']);
  expect(ask('وين نظارات رؤيا؟').cards.map(c => c.id)).toEqual(['s11']);
  expect(ask('شو في عروض اليوم؟').cards.length).toBeGreaterThan(1);
});

it('deduplicates successful visitors and conversations within each mall and period', () => {
  const t = now();
  ask('بيتزا'); ask('قهوة'); visitor.newChat(); ask('قهوة');
  const db = getDB();
  // Isolate the new requests from the synthetic daily aggregates.
  const rows = db.usage.slice(0, 3).reverse().map((u, i) => ({ ...u, at: t + i }));
  const data = { ...db, usage: [...rows, { ...rows[0], mallId: 'm2' }] };
  expect(usageIn(data, t, t + 3, 'm1')).toMatchObject({ visitors: 1, convs: 2, n: 3 });
  expect(usageIn(data, t + 1, t + 2)).toMatchObject({ visitors: 1, convs: 1, n: 1 });
  expect(usageIn(data, t, t + 3)).toMatchObject({ visitors: 2, convs: 3, n: 4 });
});

it('splits mixed-model usage using the rates at request time', () => {
  setSession({ userId: 'u-super' }); platform.config({ primary: 'smart-a' }); setSession({ userId: null });
  ask('بيتزا');
  setSession({ userId: 'u-super' }); platform.provider('anthropic', { simulate: 'failed' }); platform.provider('openai', { simulate: 'ok' }); setSession({ userId: null });
  ask('قهوة');
  const db = getDB(), [b, a] = db.usage;
  expect([a.model, b.model]).toEqual(['smart-a', 'fast-b']);
  const s = usageIn({ ...db, usage: [a,b], models: [] }, 0, now()+1);
  expect(s).toMatchObject({ inputCost: (a.inTok * 3 + b.inTok) / 1e6, outputCost: (a.outTok * 15 + b.outTok * 6) / 1e6 });
  expect(s.cost).toBeCloseTo(a.cost + b.cost, 10);
});

it('preserves mall and location on unknown or disabled QR in another mall', () => {
  const qr = getDB().qrs.find(q => q.mallId === 'm1')!;
  setSession({ userId: 'u-admin' }); admin.place('qrs', qr.id, { enabled: false });
  setSession({ userId: null, mallId: 'm2' });
  const loc = { kind: 'store' as const, id: 'z01' };
  visitor.locate(loc);
  for (const zone of ['nope', qr.zone]) {
    expect(() => visitor.enter('m1', zone)).toThrow();
    expect(getSession().mallId).toBe('m2');
    expect(visitorOf().loc).toEqual(loc);
  }
});

const activeChat = () => getDB().convs.find(c => c.id === visitorOf().convId)!;

it('keeps preferences in the right chat and only carries budgets to new topics on request', () => {
  ask('عروض بيتزا بحدود ٨٠ شيكل');
  const first = activeChat().id;
  visitor.newChat();
  ask('قهوة');
  expect(activeChat().ctx?.budget).toBe(0);
  visitor.resume(first);
  expect(ask('ميزانيتي ٥٠').minimum).toBe(69);
  expect(activeChat().ctx).toMatchObject({budget: 50, offersOnly: true});
  ask('قهوة بنفس الميزانية');
  expect(activeChat().ctx).toMatchObject({budget: 50, offersOnly: false});
  ask('بيتزا');
  expect(activeChat().ctx?.budget).toBe(0);
  ask('عروض فقط');
  expect(activeChat().ctx).toMatchObject({q:'بيتزا', offersOnly:true});
  expect(ask('عروض اليوم').cards.length).toBeGreaterThan(1);
  ask('بيتزا');
  expect(ask('شو في عروض اليوم؟ لحد 50 شيكل').cards.length).toBeGreaterThan(0);
  expect(activeChat().ctx?.q).not.toContain('بيتزا');
});

it('refines floor and budget independently and never suggests a higher price on the wrong floor', () => {
  ask('Pizza offers around 80 ILS');
  expect(ask('Fifth floor').cards).toEqual([]);
  expect(ask('my budget is 50').minimum).toBeUndefined();
  expect(activeChat().ctx).toMatchObject({budget:50, floor:5, offersOnly:true});
  ask('No budget limit');
  expect(activeChat().ctx).toMatchObject({budget:0, floor:5});
  const floor = getDB().stores.find(s=>s.id==='s22')!.floorId;
  expect(ask('floor ' + getDB().floors.find(f=>f.id===floor)!.level).cards.map(c=>c.id)).toEqual(['o1']);
});

it('clears only request memory, preserving the transcript and isolating visitors and malls', () => {
  ask('بيتزا بحدود ٨٠');
  const {id,msgs} = activeChat();
  visitor.forgetContext();
  expect(activeChat().ctx).toBeNull();
  expect(activeChat().msgs).toEqual(msgs);
  expect(ask('ميزانيتي ٨٠').cards).toEqual([]);
  expect(ask('بيتزا').cards.map(c => c.id)).toEqual(['o1']);
  expect(activeChat().ctx?.budget).toBe(80);
  setSession({mallId:'m2'});
  expect(()=>visitor.resume(id)).toThrow();
  expect(()=>visitor.dropChat(id)).toThrow();
  setSession({mallId:'m1',visitorId:'other'});
  expect(()=>visitor.resume(id)).toThrow();
  expect(()=>visitor.dropChat(id)).toThrow();
});
