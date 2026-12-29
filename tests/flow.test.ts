import './openHours';
import { beforeEach, describe, expect, it } from 'vitest';
import { DAY, balanceOf, budgetOf, can, couponState, invState, isPro, lifecycle, offerVisible, remaining, subOf, subState } from '../src/domain/rules';
import { admin, auth, inboxOf, platform, queueOf, shop, system, visitor, visitorOf, DEMO_CODE } from '../src/data/services';
import { getDB, me, now, resetDB, setSession } from '../src/data/store';
import { AppError, call } from '../src/data/tx';

const as = (id: string | null) => setSession({ userId: id });
const user = (phone: string) => getDB().users.find((u) => u.phone === phone)!;
const err = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof AppError) return e.en; throw e; } return ''; };
const ask = (q: string) => { visitor.push(q); visitor.reply(q); const c = getDB().convs.find((x) => x.id === visitorOf().convId)!; return c.msgs.at(-1)!; };
const offer = (o = {}) => ({ title: { ar: 'بيتزا الافتتاح', en: 'Opening pizza' }, productId: null, type: 'price' as const, value: 69, before: 100, start: now() - 1000, end: now() + 5 * DAY, terms: { ar: '', en: '' }, qty: 2, perVisitor: 1, image: 'pizza', ...o });

beforeEach(() => { resetDB(); setSession({ userId: null, visitorId: 'vt', mallId: 'm1', lang: 'ar', offline: false }); });

describe('الدورة الكاملة، 24 خطوة', () => {
  it('من إضافة المحل إلى عودة العرض بعد التجديد', async () => {
    as('u-admin');
    const sid = admin.store(null, { name: { ar: 'بيتزا الجبل', en: 'Jabal Pizza' }, desc: { ar: 'بيتزا', en: 'Pizza' }, phone: '', catId: 'food', floorId: 'f3', unit: 6, way: { ar: 'آخر الممر', en: 'End' }, color: '#F0381B' });
    admin.owner(sid, { name: 'كريم', phone: '0599999999' });
    admin.subscribe(sid, 'pl-m1', false);
    const inv = getDB().invoices.find((i) => i.storeId === sid)!;
    expect(isPro(getDB(), sid, now())).toBe(true); expect(balanceOf(getDB(), sid)).toBe(150);
    admin.pay(inv.id, 150, 'cash', '');
    expect(invState(getDB(), inv, now())).toBe('paid');
    expect(err(() => admin.pay(inv.id, 150, 'cash', ''))).toMatch(/already settled/);
    expect(getDB().receipts.filter((r) => r.storeId === sid)).toHaveLength(1);

    const owner = auth.verify('0599999999', DEMO_CODE);
    expect(inboxOf(owner).some((x) => x.type === 'payment')).toBe(true);
    const oid = shop.offer(null, offer(), true);
    expect(lifecycle(getDB().offers.find((o) => o.id === oid)!, now())).toBe('pending');
    as(null); expect(ask('بيتزا تحت 80').cards.some((c) => c.id === oid)).toBe(false);

    as('u-admin');
    expect(inboxOf(me()).some((x) => x.type === 'approval' && x.text.ar.includes('بيتزا الافتتاح'))).toBe(true);
    admin.review('offers', oid, true);
    expect(inboxOf(owner).some((x) => x.type === 'approved')).toBe(true);
    visitor.newChat(); as(null);
    expect(ask('بدي بيتزا تحت 80 شيكل').cards.map((c) => c.id)).toContain(oid);

    const views = () => getDB().stats.filter((s) => s.ref === oid && s.type === 'redeem').reduce((a, s) => a + s.n, 0);
    const cid = visitor.claim(oid), code = getDB().coupons.find((c) => c.id === cid)!.code;
    expect(err(() => visitor.claim(oid))).toMatch(/already claimed/);
    as('u-admin'); expect(shop.redeem(code)).toBe('forbidden');
    as('u-cash2'); expect(shop.redeem(code)).toBe('wrong');
    as(owner.id); shop.staff(null, { name: 'كاشير', phone: '0598888888', role: 'cashier', active: true });
    as(user('0598888888').id); expect(can(me(), 'm.offers')).toBe(false);
    expect(shop.redeem(code)).toBe('valid'); expect(shop.redeem(code)).toBe('used'); expect(shop.redeem('ZZZ')).toBe('invalid');
    expect(couponState(getDB().coupons.find((c) => c.id === cid)!, now())).toBe('used'); expect(views()).toBe(1);

    as('u-admin'); const sub = subOf(getDB(), sid)!;
    admin.sub(sub.id, 'suspend', { reason: 'متأخر بالدفع' });
    const o = () => getDB().offers.find((x) => x.id === oid)!;
    expect(offerVisible(getDB(), o(), now())).toBe(false); visitor.newChat();
    expect(ask('بيتزا تحت 80').cards.some((c) => c.id === oid)).toBe(false);
    expect(ask('وين بيتزا الجبل').cards).toEqual([{ kind: 'store', id: sid, sponsored: false }]);
    admin.sub(sub.id, 'renew'); expect(offerVisible(getDB(), o(), now())).toBe(true);
  });
});

describe('الحالات الخاصة', () => {
  it('الرفض يحتاج سببًا، والتاجر يصلح ويعيد', () => {
    as('u-admin'); expect(err(() => admin.review('offers', 'o9', false, ''))).toMatch(/reason/); admin.review('offers', 'o9', false, 'الصورة مقطوعة');
    as('u-s22'); expect(getDB().offers.find((o) => o.id === 'o9')!.mod).toBe('rejected'); const x = getDB().offers.find((o) => o.id === 'o9')!;
    shop.offer('o9', { ...offer(), title: x.title }, true); expect(getDB().offers.find((o) => o.id === 'o9')!.mod).toBe('pending');
  });
  it('تعديل العرض المنشور لا يظهر قبل الموافقة', () => {
    as('u-s22'); const o = getDB().offers.find((x) => x.id === 'o1')!; shop.offer('o1', { ...o, value: 50 }, true);
    expect(getDB().offers.find((x) => x.id === 'o1')!.after).toBe(69); expect(queueOf(getDB(), 'm1').some((q) => q.id === 'o1')).toBe(true);
    as('u-mod'); admin.review('offers', 'o1', true); expect(getDB().offers.find((x) => x.id === 'o1')!.after).toBe(50);
  });
  it('الانتهاء: العرض والاشتراك والكوبون', () => {
    const id = visitor.claim('o1'); system.shift(4); expect(couponState(getDB().coupons.find((c) => c.id === id)!, now())).toBe('expired');
    as('u-cash'); expect(shop.redeem(getDB().coupons.find((c) => c.id === id)!.code)).toBe('expired');
    system.shift(4); expect(subState(subOf(getDB(), 's23'), now())).toBe('expired'); expect(getDB().products.some((p) => p.storeId === 's23')).toBe(true);
  });
  it('نفاد المنتج والكوبونات', () => {
    as('u-s22'); shop.stock('p1', 'out'); expect(err(() => visitor.claim('o1'))).toMatch(/no longer/); shop.stock('p1', 'in');
    const oid = shop.offer(null, offer({ qty: 1 }), true); as('u-admin'); admin.review('offers', oid, true); visitor.claim(oid);
    setSession({ visitorId: 'other' }); expect(remaining(getDB(), getDB().offers.find((o) => o.id === oid)!)).toBe(0); expect(err(() => visitor.claim(oid))).toMatch(/run out/);
  });
  it('الميزانية تتوقف والبحث يبقى', () => {
    as('u-admin'); admin.ai({ daily: 0 }); const m = ask('وين فرن الحارة'); expect(m.cost).toBe(0); expect(m.source).toBe('search'); expect(m.cards[0].id).toBe('s22');
    const db = getDB(); expect(budgetOf(db, db.malls[0], db.ai[0], now()).state).toBe('blocked'); expect(inboxOf(me()).some((n) => n.type === 'budget')).toBe(true);
    expect(err(() => admin.ai({ monthly: 500 }))).toMatch(/cap/);
  });
  it('الصلاحيات والعزل بين المولات', () => {
    as('u-fin'); expect(err(() => admin.review('offers', 'o9', true))).toMatch(/permission/); as('u-mod'); expect(err(() => admin.pay('inv2-s23', 150, 'cash', ''))).toMatch(/permission/);
    as('u-admin2'); expect(err(() => admin.review('offers', 'o9', true))).toMatch(/another mall/); expect(err(() => admin.storeStatus('s22', 'suspended', 'x x'))).toMatch(/another mall/);
    as('u-cash'); expect(err(() => shop.stock('p1', 'out'))).toMatch(/permission/); as('u-s01'); expect(err(() => shop.stock('p1', 'out'))).toMatch(/another store/);
    setSession({ mallId: 'm2' }); const m = ask('بيتزا'); expect(m.cards.every((c) => c.id.startsWith('z'))).toBe(true); expect(err(() => visitor.claim('o1'))).toMatch(/no longer/);
  });
  it('المجاني لا يحصل على توصية ولا سعر، ويظهر بالبحث', () => {
    const r = ask('عصير ومزاج'); expect(r.cards).toEqual([{ kind: 'store', id: 's21', sponsored: false }]); for (const q of ['قهوة', 'غدا تحت 80', 'عروض اليوم', 'حذاء معي 200']) { const m = ask(q); expect(m.cards.length).toBeGreaterThan(0); m.cards.forEach((c) => { if (c.kind !== 'store') { const x = [...getDB().offers, ...getDB().products].find((y) => y.id === c.id)!; expect(isPro(getDB(), x.storeId, now())).toBe(true); } expect(c.sponsored).toBe(false); }); }
  });
  it('لا يخترع: يقول لا أعرف ويسجّل السؤال', () => { const m = ask('بدي محرك طيارة'); expect(m.cards).toHaveLength(0); expect(getDB().unanswered.some((u) => u.q === 'بدي محرك طيارة')).toBe(true); });
  it('التدوير العادل بين المتساوين', () => { const first = new Set<string>(); for (let i = 0; i < 60; i++) { visitor.newChat(); first.add(ask('أكل').cards[0].id); } expect(first.size).toBeGreaterThan(1); });
  it('الدفعات: زيادة، حوالة مكررة، عكس موثق', () => {
    as('u-fin'); expect(err(() => admin.pay('inv2-s23', 200, 'cash', ''))).toMatch(/exceeds/); const rid = admin.pay('inv2-s23', 50, 'bank', 'TR-1'); const before = JSON.stringify(getDB().receipts.find((r) => r.id === rid));
    expect(err(() => admin.pay('inv2-s23', 50, 'bank', 'TR-1'))).toMatch(/already recorded/); const pid = getDB().receipts.find((r) => r.id === rid)!.paymentId; admin.reverse(pid, 'خطأ في المحل'); expect(JSON.stringify(getDB().receipts.find((r) => r.id === rid))).toBe(before);
    expect(balanceOf(getDB(), 's23')).toBe(150); expect(err(() => admin.reverse(pid, 'مرة ثانية'))).toMatch(/already reversed/);
  });
  it('المنصة: مول جديد معزول، ومزود متوقف ينتقل للاحتياطي', () => {
    as('u-super'); const id = platform.mall(null, { name: { ar: 'مول الشمال', en: 'North Mall' }, city: { ar: 'جنين', en: 'Jenin' }, annualFee: 1500, platformCap: 30, color: '#275D8C', floors: 2, adminName: 'سلمى', adminPhone: '0597777777' });
    expect(getDB().stores.filter((s) => s.mallId === id)).toHaveLength(0); expect(platform.test('openai')).toBe('unavailable'); platform.provider('anthropic', { simulate: 'failed' }); platform.provider('openai', { simulate: 'ok' });
    ask('بيتزا'); expect(getDB().usage[0].model).toBe('fast-b'); expect(err(() => platform.config({ fallback: 'fast-a' }))).toMatch(/differ/);
  });
  it('بلا إنترنت لا يُحفظ شيء', async () => { setSession({ offline: true }); await expect(call(() => visitor.claim('o1'))).rejects.toThrow(); expect(getDB().coupons.some((c) => c.visitorId === 'vt')).toBe(false); });
  it('الدخول: رمز خطأ ورقم غير مسجل', () => { expect(err(() => auth.verify('0590000005', '1111'))).toMatch(/Incorrect/); expect(err(() => auth.find('0591234567'))).toMatch(/not registered/); expect(auth.verify('٠٥٩٠٠٠٠٠٠٥', '4826').id).toBe('u-s22'); });
});
