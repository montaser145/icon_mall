import './openHours';
/* كل عطل أُبلغ عنه في UI-03 له اختبار هنا */
import { beforeEach, describe, expect, it } from 'vitest';
import { permsOf, DAY, budgetOf, isPro, offerVisible, quotaOf, startOfMonth, subOf } from '../src/domain/rules';
import { blockerOf, campaignLive, campaignState, cardState, impactOf, shownTimes, todayOffers, visibleOffers, visitorSpot } from '../src/domain/selectors';
import { admin, auth, platform, shop, system, visitor, visitorOf } from '../src/data/services';
import { getDB, getSession, now, resetDB, setSession } from '../src/data/store';
import { AppError } from '../src/data/tx';
import { walk } from '../src/ui/plan';
import { estimate, usageIn } from '../src/portals/consumption';

const as = (id: string | null) => setSession({ userId: id });
export const ask = (q: string) => { visitor.push(q); visitor.reply(q); return getDB().convs.find((x) => x.id === visitorOf().convId)!.msgs.at(-1)!; };
const storeOf = (id: string) => [...getDB().offers, ...getDB().products].find((x) => x.id === id)?.storeId ?? id;
beforeEach(() => { resetDB(); setSession({ userId: null, visitorId: 'vt', mallId: 'm1', lang: 'ar', offline: false, ro: null }); });

describe('أعطال UI-03', () => {
  it('عروض تحت شيكل واحد لا تعرض Infinity', () => {
    for (const q of ['عروض تحت 1 شيكل', 'offers under 1 ILS', 'بدي حذاء تحت 1 شيكل', 'محرك طيارة تحت 1 شيكل']) { const m = ask(q); expect(m.text).not.toMatch(/Infinity|NaN|undefined/); expect(m.cards.filter((c) => c.kind !== 'store')).toHaveLength(0); }
    expect(ask('عروض تحت 1 شيكل').text).toMatch(/\d/);
  });
  it('محل أحذية قريب وأنا عند فرن الحارة: الأحذية لا الفرن', () => {
    for (const q of ['بدي محل أحذية قريب، أنا عند فرن الحارة', 'أنا في فرن الحارة، وين أقرب محل أحذية؟', 'I am at Furn Al-Hara, where is the nearest shoe store?']) { visitor.newChat(); const m = ask(q); expect(m.cards.length).toBeGreaterThan(0); m.cards.forEach((c) => expect(storeOf(c.id)).toBe('s13')); }
  });
  it('"الأقرب لي" تبقى في موضوع المحادثة', () => {
    ask('بدي قهوة'); const m = ask('الأقرب لي'); expect(m.cards.length).toBeGreaterThan(0);
    m.cards.forEach((c) => expect(['s05', 's21', 's23']).toContain(storeOf(c.id)));
    setSession({ lang: 'en' }); visitor.newChat(); ask('running shoes under 200'); const n = ask('Nearest to me'); n.cards.forEach((c) => expect(storeOf(c.id)).toBe('s13')); expect(n.cards.length).toBeGreaterThan(0);
  });
  it('بعد إيقاف الاشتراك لا توصية جديدة من المحل', () => {
    ask('بيتزا'); as('u-admin'); admin.sub(subOf(getDB(), 's22')!.id, 'suspend', { reason: 'تأخر' }); visitor.newChat();
    ask('بيتزا').cards.forEach((c) => c.kind === 'store' || expect(storeOf(c.id)).not.toBe('s22'));
  });
});

const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof AppError) return e.en; throw e; } return ''; };
const draft = (o = {}) => ({ title: { ar: 'بيتزا الاختبار', en: 'Test pizza' }, productId: null, type: 'price' as const, value: 40, before: 80, start: now() - 1000, end: now() + 5 * DAY, terms: { ar: '', en: '' }, qty: 5, perVisitor: 2, image: 'pizza', ...o });
const publish = (o = {}) => { as('u-s22'); const id = shop.offer(null, draft(o), true); as('u-admin'); admin.review('offers', id, true); as(null); return id; };
const live = () => visibleOffers(getDB(), 'm1', now());
const code = (id: string) => getDB().coupons.find((c) => c.id === id)!.code;

describe('أرقام واحدة في كل الشاشات', () => {
  it('عروض اليوم = العروض الظاهرة في الرئيسية، ولا تفرغ', () => {
    const today = todayOffers(getDB(), 'm1', now()).map((o) => o.id).sort();
    expect(today.length).toBeGreaterThan(0); expect(today).toEqual(live().map((o) => o.id).sort());
  });
  it('رقم الإدارة يستثني عرضًا معتمدًا لا يراه الزائر (كان 9 مقابل 8)', () => {
    const db = getDB(), dated = db.offers.filter((o) => o.mallId === 'm1' && o.mod === 'approved' && o.pub === 'active' && o.start <= now() && o.end > now());
    expect(dated.length).toBeGreaterThan(live().length); live().forEach((o) => expect(offerVisible(db, o, now())).toBe(true));
  });
});

describe('بطاقات المحادثة القديمة (B وC)', () => {
  it('الإيقاف يسحب السعر والكوبون من البطاقة، والمحل يبقى، والتجديد يعيدها', () => {
    const id = publish(), card = { kind: 'offer' as const, id, sponsored: false }, st = () => cardState(getDB(), card, now()), sub = subOf(getDB(), 's22')!;
    expect(st()).toBe('ok'); const predicted = impactOf(getDB(), 's22', now()).offers.map((o) => o.id).sort(), before = live().filter((o) => o.storeId === 's22').map((o) => o.id).sort(); expect(predicted).toEqual(before);
    as('u-admin'); admin.sub(sub.id, 'suspend', { reason: 'تأخر بالدفع' });
    expect(st()).toBe('gone'); expect(live().some((o) => o.storeId === 's22')).toBe(false); expect(cardState(getDB(), { kind: 'store', id: 's22', sponsored: false }, now())).toBe('ok');
    as(null); expect(err(() => visitor.claim(id))).toMatch(/no longer available/);
    as('u-admin'); admin.sub(sub.id, 'renew'); expect(st()).toBe('ok'); as(null); expect(visitor.claim(id)).toBeTruthy();
  });
  it('كل محل غير مؤهل له سبب، ولا يقترحه المساعد', () => {
    const db = getDB(), cfg = db.ai.find((a) => a.mallId === 'm1')!;
    db.stores.filter((s) => s.mallId === 'm1' && !isPro(db, s.id, now())).forEach((s) => expect(blockerOf(db, s, cfg, now())).not.toBe(''));
  });
});

describe('الكوبونات', () => {
  it('أكثر من كوبون حتى الحد، والإلغاء يعيد الحصة', () => {
    const id = publish(), o = () => getDB().offers.find((x) => x.id === id)!, left = () => quotaOf(getDB(), o(), 'vt').left;
    expect(left()).toBe(2); const a = visitor.claim(id); expect(left()).toBe(1); const b = visitor.claim(id); expect(code(a)).not.toBe(code(b)); expect(left()).toBe(0);
    expect(err(() => visitor.claim(id))).toMatch(/2 coupons/); visitor.cancelCoupon(a); expect(left()).toBe(1); expect(visitor.claim(id)).toBeTruthy();
  });
  it('كل حالات الكاشير: صحيح، مستخدم، ملغى، منتهٍ، محل آخر، غير موجود', () => {
    const id = publish({ perVisitor: 4 }), [a, b, c] = [visitor.claim(id), visitor.claim(id), visitor.claim(id)]; visitor.cancelCoupon(b);
    as('u-cash2'); expect(shop.redeem(code(a))).toBe('wrong');
    as('u-s22'); expect(shop.redeem(code(b))).toBe('cancelled'); expect(shop.redeem(code(a).toLowerCase())).toBe('valid'); expect(shop.redeem(code(a))).toBe('used'); expect(shop.redeem('A00000')).toBe('invalid');
    system.shift(6); expect(shop.redeem(code(c))).toBe('expired');
    expect(getDB().stats.filter((x) => x.type === 'redeem' && x.ref === id).reduce((n, x) => n + x.n, 0)).toBe(1);
  });
});

describe('حد الصرف (D)', () => {
  it('عند الحد يتوقف المساعد ويبقى البحث والدليل', () => {
    ask('بيتزا'); as('u-super'); platform.config({ ceiling: 0 }); as(null); visitor.newChat(); const spent = getDB().usage.reduce((a, u) => a + u.cost, 0), m = ask('بيتزا');
    expect(m.source).toBe('search'); expect(m.browse).toBe(true); expect(m.cards.length).toBeGreaterThan(0); expect(m.cards.every((c) => c.kind === 'store')).toBe(true);
    expect(getDB().usage.reduce((a, u) => a + u.cost, 0)).toBe(spent); expect(getDB().logs.filter((l) => l.status === 'blocked' && l.at > now() - 5000).length).toBe(1);
    as('u-super'); platform.config({ ceiling: 500 }); as(null); visitor.newChat(); expect(ask('بيتزا').source).not.toBe('search');
  });
  it('الاستهلاك الفعلي يصل إلى الحد بالأسئلة، لا بالتعيين المباشر', () => {
    const db = getDB(), used = usageIn(db, startOfMonth(now()), now() + 1).cost; as('u-super'); platform.config({ ceiling: Number((used + 0.004).toFixed(4)) }); as(null);
    let k = 0, src = ''; while (k++ < 10 && src !== 'search') { visitor.newChat(); src = ask('بدي قهوة').source ?? ''; } expect(src).toBe('search'); expect(k).toBeGreaterThan(1);
    expect(budgetOf(getDB(), getDB().malls[0], getDB().ai[0], now()).state).toBe('blocked');
  });
});

describe('الحملات الممولة (E)', () => {
  const run = (off: string, at = 's22') => { as(`u-${at}`); const id = shop.campaign(off, now() - 1000, now() + 2 * DAY, ''); return id; };
  it('طلب ثم موافقة ثم ظهور بعلامة، ثم تنتهي وحدها', () => {
    const o = publish(), c = run(o); as(null); const sp = () => { visitor.newChat(); return ask('بدي بيتزا').cards.filter((x) => x.sponsored); };
    expect(sp()).toHaveLength(0); as('u-s22'); expect(err(() => admin.campaignReview(c, true, '', true))).not.toBe('');
    as('u-admin'); expect(err(() => admin.campaignReview(c, false, ''))).not.toBe(''); admin.campaignReview(c, true, '', true); as(null);
    expect(sp().map((x) => x.id)).toEqual([o]); expect(shownTimes(getDB(), c)).toBe(1); visitor.newChat(); expect(ask('بدي حذاء رياضي').cards.some((x) => x.id === o)).toBe(false);
    as('u-admin'); admin.campaignPause(c, true); as(null); expect(sp()).toHaveLength(0); as('u-admin'); admin.campaignPause(c, false);
    system.shift(3); expect(campaignState(getDB().campaigns.find((x) => x.id === c)!, now())).toBe('expired'); as(null); expect(sp()).toHaveLength(0);
  });
  it('الدور عادل بين المؤهلين، والمحل الموقوف لا يظهر', () => {
    const a = publish(), b = publish({ title: { ar: 'بيتزا ثانية', en: 'Second pizza' } }), ca = run(a), cb = run(b); as('u-admin'); admin.campaignReview(ca, true, '', true); admin.campaignReview(cb, true); as(null);
    for (let i = 0; i < 6; i++) { visitor.newChat(); expect(ask('بدي بيتزا').cards.filter((x) => x.sponsored)).toHaveLength(1); }
    expect([shownTimes(getDB(), ca), shownTimes(getDB(), cb)]).toEqual([3, 3]);
    as('u-admin'); admin.sub(subOf(getDB(), 's22')!.id, 'suspend', { reason: 'تأخر' }); getDB().campaigns.forEach((c) => c.storeId === 's22' && expect(campaignLive(getDB(), c, now())).toBe(false));
  });
});

describe('رابط QR (F)', () => {
  it('يختار المول والمكان، ويرفض الخطأ', () => {
    const q = getDB().qrs.find((x) => x.mallId === 'm1' && x.enabled && x.floorId !== 'f0')!; setSession({ mallId: 'm2' }); visitor.enter('m1', q.zone);
    expect(getSession().mallId).toBe('m1'); expect(visitorSpot(getDB(), visitorOf())?.floorId).toBe(q.floorId);
    ask('بدي قهوة'); const m = ask('الأقرب لي'), lvl = (f: string) => getDB().floors.find((x) => x.id === f)!.level, far = m.cards.map((c) => Math.abs(lvl(getDB().stores.find((s) => s.id === storeOf(c.id))!.floorId) - lvl(q.floorId))); expect(far).toEqual([...far].sort((x, y) => x - y));
    expect(err(() => visitor.enter('zzz', q.zone))).toMatch(/unknown mall/); expect(err(() => visitor.enter('m1', 'zzz'))).not.toBe('');
    as('u-admin'); admin.place('qrs', q.id, { enabled: false }); as(null); expect(err(() => visitor.enter('m1', q.zone))).toMatch(/disabled/);
  });
});

describe('المنصة', () => {
  it('المعاينة للقراءة فقط، لصاحب المنصة وحده', () => {
    as('u-admin'); expect(err(() => auth.preview('m1', 'x'))).not.toBe(''); as('u-super'); auth.preview('m1', 'platform-mall-m1');
    const before = JSON.stringify(getDB()); expect(err(() => admin.storeStatus('s22', 'archived', 'تجربة'))).not.toBe(''); expect(JSON.stringify(getDB())).toBe(before);
    expect(auth.endPreview()).toBe('platform-mall-m1'); expect(getSession().userId).toBe('u-super');
  });
  it('المحاكي يحسب بالضبط، ونقل محل مشغول يبدّل المكانين', () => {
    expect(estimate(1000, 4, 900, 620, { inPrice: 1, outPrice: 5 })).toBeCloseTo(16, 6); expect(estimate(0, 4, 900, 620, { inPrice: 1, outPrice: 5 })).toBe(0);
    const S = (id: string) => getDB().stores.find((x) => x.id === id)!, a = { ...S('s22') }, b = { ...S('s13') }; as('u-admin'); admin.relocate('s22', b.floorId, b.unit);
    expect([S('s22').floorId, S('s22').unit, S('s13').floorId, S('s13').unit]).toEqual([b.floorId, b.unit, a.floorId, a.unit]);
  });
});

it('الطريق على المخطط يمشي في الممر ولا يقطع الفراغ الأوسط', () => {
  const P: [number, number][] = [[240, 175], [425, 175], [535, 175], [175, 230], [175, 410], [535, 220], [535, 345], [350, 450], [535, 450]];
  for (const a of P) for (const b of P) { const w = walk(a, b); expect(w[0]).toEqual(a); expect(w.at(-1)).toEqual(b); for (let i = 1; i < w.length; i++) { const [p, q] = [w[i - 1], w[i]]; expect(p[0] === q[0] || p[1] === q[1]).toBe(true); const x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2; expect(x > 210 && x < 490 && y > 210 && y < 410).toBe(false); } }
});

it('يقيّد الدور صلاحيات الموظف المخصصة في وضع التجربة أيضًا', () => {
  const cashier = getDB().users.find(u => u.role === 'cashier')!;
  expect(permsOf({ ...cashier, active: true, perms: ['staff', 'platform', 'm.redeem'] })).toEqual(['m.redeem']);
  expect(permsOf({ ...cashier, active: true, perms: [] })).toEqual([]);
});
