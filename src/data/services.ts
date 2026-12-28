import { baseTokens, dollars, price, ratesFor, units } from '../domain/pricing';
/** كل عمليات النظام. الشاشات تستدعي هذه الدوال فقط ولا تلمس البيانات مباشرة. */
import { answer, searchStores } from '../domain/assistant';
import { campaignState, sponsorSlotOn, visibleOffers as visible } from '../domain/selectors';
import { addMonths, budgetOf, canClaim, checkCoupon, DAY, dayKey, dueOf, isPro, lifecycle, mallLive, offerPrice, remaining, ROLE_PERMS, subOf, subState } from '../domain/rules';
import type { AiConfig, Category, Entrance, Facility, Floor, ID, Knowledge, Loc, Mall, MallEvent, Msg, Offer, Payment, Perm, Plan, Platform, Product, Provider, QrSpot, RedeemResult, Role, Store, StoreProfile, Subscription, Ticket, Txt, User, VisitorState, Zone } from '../domain/types';
import { norm } from '../i18n';
import { getDB, getSession, now, setSession } from './store';
import { fail, tx, type Tx } from './tx';

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
export const DEMO_CODE = '4826', DEMO_PASSWORD = 'demo1234';
const phoneOf = (s: string) => norm(s).replace(/\D/g, '');

/* ================= الدخول ================= */
export const auth = {
  find(phone: string): User {
    const p = phoneOf(phone);
    if (!/^05\d{8}$/.test(p)) fail('اكتب رقم جوال من 10 أرقام يبدأ بـ05', 'Enter a 10-digit mobile number starting with 05');
    const u = getDB().users.find((x) => x.phone === p) ?? fail('هذا الرقم غير مسجل. اطلب من الإدارة إضافته.', 'This number is not registered. Ask the mall to add it.');
    if (!u.active) fail('هذا الحساب موقوف. راجع الإدارة.', 'This account is disabled. Contact management.');
    return u;
  },
  verify(phone: string, code: string) { const u = auth.find(phone); if (norm(code) !== DEMO_CODE) fail('الرمز غير صحيح', 'Incorrect code'); return auth.enter(u.id); },
  password(phone: string, pw: string) { const u = auth.find(phone); if (hash(pw) !== (u.pw ?? hash(DEMO_PASSWORD))) fail('الرقم أو كلمة السر غير صحيحة', 'Incorrect number or password'); return auth.enter(u.id); },
  enter(id: ID) { const u = getDB().users.find((x) => x.id === id)!; setSession({ userId: id, expired: false, ro: null }); return u; },
  setPassword(id: ID, pw: string) {
    if (pw.length < 8) fail('كلمة السر 8 أحرف على الأقل', 'Use at least 8 characters');
    tx((t) => { t.set('users', id, { pw: hash(pw) }); t.audit('password', 'user', id, '', '', '', t.get('users', id).mallId); });
  },
  changePassword(id: ID, old: string, pw: string) { const u = getDB().users.find((x) => x.id === id)!; if (hash(old) !== (u.pw ?? hash(DEMO_PASSWORD))) fail('كلمة السر الحالية غير صحيحة', 'Current password is incorrect'); auth.setPassword(id, pw); },
  profile(p: { name: string; email: string; notify?: Record<string, boolean> }) { tx((t) => { const u = t.user ?? fail('سجّل الدخول أولًا', 'Sign in first'); t.set('users', u.id, p); t.audit('edit', 'user', u.id, u.name, p.name); }); },
  /** يفتح لوحة المول كما يراها مديره، بلا أي صلاحية حفظ */
  preview(mallId: ID, route: string) { const s = getSession(), db = getDB(), u = db.users.find((x) => x.id === s.userId), a = db.users.find((x) => x.mallId === mallId && x.role === 'admin' && x.active); if (u?.role !== 'super') fail('المعاينة لصاحب المنصة فقط', 'Only the platform owner can preview'); if (!a) return fail('لا يوجد مدير فعّال لهذا المول', 'This mall has no active administrator'); setSession({ userId: a.id, ro: { back: u!.id, route } }); },
  endPreview() { const ro = getSession().ro; if (!ro) return ''; setSession({ userId: ro.back, ro: null }); return ro.route; },
  logout() { setSession({ userId: null, expired: false, ro: null }); },
};

/* ================= الزائر ================= */
const emptyVisitor = (id: ID, mallId: ID): VisitorState => ({ id, mallId, favStores: [], favProducts: [], favOffers: [], recent: [], convId: null, qrId: null, loc: null, spent: 0 });
export const visitorOf = () => { const s = getSession(); return getDB().visitors.find((v) => v.id === `${s.visitorId}.${s.mallId}`) ?? emptyVisitor(`${s.visitorId}.${s.mallId}`, s.mallId); };
const vis = (t: Tx) => { const v = visitorOf(); if (!t.db.visitors.some((x) => x.id === v.id)) t.add('visitors', v); return t.get('visitors', v.id); };
function enterZone(mallId: ID, zone: string) {
  const session = getSession();
  tx(t => {
    const mall = t.db.malls.find(m => m.id === mallId);
    if (!mall) return fail('هذا الرابط لمول غير موجود', 'This link points to an unknown mall');
    if (!mallLive(mall, t.at)) return fail('هذا المول غير متاح', 'This mall is unavailable');
    const qr = t.db.qrs.find(q => q.mallId === mallId && (q.id === zone || q.zone === zone));
    if (!zone || !qr || !t.db.floors.some(f => f.id === qr.floorId && f.mallId === mallId))
      return fail('هذا الرمز لا يخص هذا المول', 'This code does not belong to this mall');
    if (!qr.enabled) return fail('هذا الرمز متوقف', 'This QR code is disabled');
    const id = session.visitorId + '.' + mallId;
    if (!t.db.visitors.some(v => v.id === id)) t.add('visitors', emptyVisitor(id, mallId));
    t.set('visitors', id, { qrId: qr.id, loc: { kind: 'qr', id: qr.id } });
    t.stat(mallId, 'scan', qr.id);
  });
  if (session.mallId !== mallId) setSession({ mallId });
}
export const visitor = {
  scan(zoneOrId: string) { enterZone(getSession().mallId, zoneOrId); },
  enter: enterZone,
  locate(loc: Loc | null) { tx((t) => { t.set('visitors', vis(t).id, { loc }); }); },
  open(kind: 'store' | 'offer', id: ID) { if (getSession().ro) return; tx((t) => { const v = vis(t); t.set('visitors', v.id, { recent: [{ kind, id }, ...v.recent.filter((r) => r.id !== id)].slice(0, 6) }); t.stat(v.mallId, kind === 'store' ? 'visit' : 'view', id); }); },
  favorite(kind: 'favStores' | 'favProducts' | 'favOffers', id: ID) { return tx((t) => { const v = vis(t), on = !v[kind].includes(id); t.set('visitors', v.id, { [kind]: on ? [id, ...v[kind]] : v[kind].filter((x) => x !== id) }); return on; }); },
  search(q: string) { if (getSession().ro) return; tx((t) => { const m = getSession().mallId; t.stat(m, 'search', 'all'); t.stat(m, 'term', q.trim().slice(0, 40)); if (!searchStores(t.db, m, q).length) t.stat(m, 'miss', q.trim().slice(0, 40)); }); },
  /** رسالة الزائر تظهر فورًا، والرد يأتي بعدها */
  push(text: string, retry?: ID): ID {
    return tx((t) => {
      const v = vis(t), s = getSession();
      let c = t.db.convs.find((x) => x.id === v.convId);
      if (!c) { c = t.add('convs', { id: t.id('cv'), mallId: v.mallId, visitorId: s.visitorId, at: t.at, catId: null, qrId: v.qrId, lang: s.lang, msgs: [] }); t.set('visitors', v.id, { convId: c.id, spent: 0 }); }
      const id = retry ?? t.id('ms');
      t.set('convs', c.id, { msgs: retry ? c.msgs.map((m) => (m.id === retry ? { ...m, failed: false } : m)) : [...c.msgs, { id, me: true, text, at: t.at, cards: [], steps: [], chips: [], cost: 0 }] });
      return id;
    });
  },
  failMsg(id: ID) { tx((t) => { const c = t.get('convs', vis(t).convId!); t.set('convs', c.id, { msgs: c.msgs.map((m) => (m.id === id ? { ...m, failed: true } : m)) }); }); },
  reply(text: string) {
    tx((t) => {
      const v = vis(t), s = getSession(), c = t.get('convs', v.convId!), mall = t.get('malls', v.mallId), cfg = t.db.ai.find((a) => a.mallId === v.mallId)!, first = !c.msgs.some(m => !m.me && m.cost > 0);
      const en = s.lang === 'en', p = t.db.platform, rates = ratesFor(t.db);
      const say = (m: Partial<Msg>) => t.set('convs', c.id, { msgs: [...t.get('convs', c.id).msgs, { id: t.id('ms'), me: false, text: '', at: t.at, cards: [], steps: [], chips: [], cost: 0, ...m }] });
      const log = (status: 'ok' | 'fallback' | 'blocked' | 'failed', model = '', inTok = 0, outTok = 0, cost = 0) => {
        const ok = status === 'ok' || status === 'fallback', n = ok ? 1 : 0;
        t.add('logs', { id: t.id('lg'), mallId: v.mallId, at: t.at, model, inTok, outTok, cost, ms: ok ? 420 + ((inTok + outTok) % 500) : 0, status });
        t.add('usage', { id: t.id('us'), mallId: v.mallId, at: t.at, cost, n, blocked: status === 'blocked' ? 1 : 0, model, inTok, outTok, convs: ok && first ? 1 : 0,
          visitors: ok && !t.db.usage.some(u => u.mallId === v.mallId && u.visitorId === s.visitorId) ? 1 : 0,
          ...(ok && rates ? { visitorId: s.visitorId, conversationId: c.id, rates: { inPrice: rates.inPrice, outPrice: rates.outPrice } } : {}) });
      };
      const plain = (ar: string, eng: string) => { const f = searchStores(t.db, v.mallId, text).slice(0, 4); t.stat(v.mallId, 'search', 'all'); say({ source: 'search', browse: true, text: en ? eng : ar, cards: f.map((x) => ({ kind: 'store', id: x.id, sponsored: false })) }); };
      const resting = () => plain('المساعد بيرتاح شوي. البحث العادي والدليل شغالين.', 'The assistant is resting. Normal search and the directory still work.');
      if (!cfg.enabled) return resting();
      if (!rates) { log('failed', p.primary); return plain('المساعد غير متاح الآن. هذا ما في الدليل:', 'The assistant is unavailable right now. Here is what the directory has:'); }
      const a = answer(t.db, { mallId: v.mallId, q: text, lang: cfg.langs.includes(s.lang) ? s.lang : cfg.langs[0], loc: v.loc, ctx: c.ctx, seen: c.msgs.flatMap((m) => m.cards.map((x) => x.id)) }, t.at);
      // The simulator knows the entire token count before delivery. Reserve the exact
      // quote in this synchronous transaction, before logging or showing any cards.
      const inTok = baseTokens.input + text.length * 2 + a.cards.length * 40;
      const outTok = baseTokens.output + a.text.length;
      const reservation = price(rates, inTok, outTok);
      const b = budgetOf(t.db, mall, cfg, t.at, v.spent, reservation.cost);
      if (b.state === 'blocked') {
        log('blocked', rates.id);
        if (b.why !== 'session') t.notify('admin', v.mallId, 'budget', { ar: 'توقف المساعد: وصل الصرف إلى الحد. الدليل والبحث شغالان.', en: 'Assistant paused: spending limit reached. Directory and search still work.' }, 'admin-ai', `bud-stop-${v.mallId}-${b.why}-${dayKey(t.at)}`);
        return resting();
      }
      const cost = dollars(units(reservation.inputCost) + units(reservation.outputCost));
      log(rates.id === p.primary ? 'ok' : 'fallback', rates.id, inTok, outTok, cost);
      t.set('visitors', v.id, { spent: dollars(units(v.spent) + units(cost)), ...(a.loc ? { loc: a.loc } : {}) });
      say({ text: a.text, cards: a.cards, steps: a.steps, chips: a.chips, cost, source: a.source, browse: a.browse, directoryCategory: a.browse && cfg.suggestDirectory ? a.catId ?? undefined : undefined, needLoc: a.needLoc });
      t.set('convs', c.id, { ctx: a.ctx, loc: a.loc ?? v.loc, ...(a.catId ? { catId: a.catId } : {}) });
      if (a.catId) t.stat(v.mallId, 'ask', a.catId);
      if (a.campaignId) t.stat(v.mallId, 'spon', a.campaignId);
      a.cards.forEach((x) => { const sid = x.kind === 'store' ? '' : (x.kind === 'offer' ? t.get('offers', x.id) : t.get('products', x.id)).storeId; if (sid) t.stat(v.mallId, 'ai', sid); });
      if (a.miss && !a.cards.length) {
        const key = norm(text), u = t.db.unanswered.find((x) => x.mallId === v.mallId && norm(x.q) === key);
        if (u) t.set('unanswered', u.id, { count: u.count + 1, at: t.at }); else t.add('unanswered', { id: t.id('un'), mallId: v.mallId, q: text, count: 1, status: 'open', at: t.at });
        t.stat(v.mallId, 'miss', text.slice(0, 40));
      }
      const after = budgetOf(t.db, mall, cfg, t.at);
      if (after.state === 'warn' && b.state === 'ok') t.notify('admin', v.mallId, 'budget', { ar: `صرف المساعد وصل ${Math.round(after.ratio * 100)}% من الحد`, en: `Assistant spending reached ${Math.round(after.ratio * 100)}% of the limit` }, 'admin-ai', `bud-warn-${v.mallId}-${dayKey(t.at)}`);
    });
  },
  /** يرجع لمحادثة سابقة من نفس الجهاز */
  resume(id: ID) { tx((t) => { const c = t.get('convs', id); if (c.visitorId !== getSession().visitorId) fail('هذه المحادثة ليست لك', 'This chat is not yours'); t.set('visitors', vis(t).id, { convId: id, spent: c.msgs.reduce((a, m) => a + m.cost, 0) }); }); },
  dropChat(id: ID) { tx((t) => { const c = t.get('convs', id), v = vis(t); if (c.visitorId !== getSession().visitorId) fail('هذه المحادثة ليست لك', 'This chat is not yours'); t.del('convs', id); if (v.convId === id) t.set('visitors', v.id, { convId: null, spent: 0 }); }); },
  newChat() { tx((t) => t.set('visitors', vis(t).id, { convId: null, spent: 0 })); },
  clearChat() { tx((t) => { const v = vis(t); if (v.convId) t.del('convs', v.convId); t.set('visitors', v.id, { convId: null, spent: 0 }); }); },
  report(msgId: ID, note: string) {
    tx((t) => {
      const v = vis(t), c = t.get('convs', v.convId!), i = c.msgs.findIndex((m) => m.id === msgId);
      t.set('convs', c.id, { msgs: c.msgs.map((m) => (m.id === msgId ? { ...m, reported: true } : m)) });
      t.add('reports', { id: t.id('rp'), mallId: v.mallId, convId: c.id, question: c.msgs.slice(0, i).reverse().find((m) => m.me)?.text ?? '', answer: c.msgs[i].text, note, status: 'open', at: t.at, correction: '' });
      t.notify('admin', v.mallId, 'complaint', { ar: 'زائر أبلغ عن جواب غير صحيح', en: 'A visitor reported an incorrect answer' }, 'admin-convs');
    });
  },
  claim(offerId: ID): ID {
    return tx((t) => {
      const s = getSession(), v = vis(t);
      if (!mallLive(t.db.malls.find((m) => m.id === v.mallId), t.at)) fail('خدمة المول متوقفة مؤقتًا', 'This mall service is temporarily unavailable');
      const o = t.db.offers.find((x) => x.id === offerId && x.mallId === v.mallId), e = canClaim(t.db, o, s.visitorId, t.at);
      if (e === 'limit') fail(o!.perVisitor > 1 ? `أخذت كل حصتك: ${o!.perVisitor} كوبونات` : 'أخذت هذا الكوبون من قبل. ستجده في كوبوناتي.', o!.perVisitor > 1 ? `You already claimed your ${o!.perVisitor} coupons` : 'You already claimed this coupon. See My Coupons.');
      if (e === 'exhausted') fail('خلصت الكوبونات لهذا العرض', 'This offer has run out of coupons');
      if (e) fail('هذا العرض لم يعد متاحًا', 'This offer is no longer available');
      let code = ''; do { code = `${'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)]}${Math.floor(10000 + Math.random() * 90000)}`; } while (t.db.coupons.some((c) => c.code === code));
      const c = t.add('coupons', { id: t.id('c'), code, mallId: v.mallId, storeId: o!.storeId, offerId, visitorId: s.visitorId, issuedAt: t.at, expiresAt: o!.end, status: 'issued', redeemedAt: null, redeemedBy: null, price: o!.after });
      t.stat(v.mallId, 'claim', offerId);
      const r = remaining(t.db, o!), st = t.get('stores', o!.storeId);
      if (st.ownerId && r <= Math.max(2, o!.qty * 0.1)) t.notify(st.ownerId, v.mallId, 'coupons', { ar: `بقي ${r} كوبون فقط في عرض ${o!.title.ar}`, en: `Only ${r} coupons left for ${o!.title.en || o!.title.ar}` }, 'shop-coupons', `low-${offerId}-${r === 0 ? 0 : 1}`);
      return c.id;
    });
  },
  cancelCoupon(id: ID) { tx((t) => { const c = t.get('coupons', id); if (c.visitorId !== getSession().visitorId) fail('هذا الكوبون ليس لك', 'This coupon is not yours'); if (c.status !== 'issued') fail('لا يمكن إلغاء هذا الكوبون', 'This coupon cannot be cancelled'); t.set('coupons', id, { status: 'cancelled' }); }); },
  complaint(subject: string, body: string) { tx((t) => { const m = getSession().mallId; t.add('tickets', { id: t.id('tk'), mallId: m, storeId: null, from: 'زائر', to: 'admin', kind: 'complaint', subject, body, status: 'open', at: t.at, replies: [] }); t.notify('admin', m, 'complaint', { ar: `ملاحظة من زائر: ${subject}`, en: `Visitor feedback: ${subject}` }, 'admin-support'); }); },
  wipe() { tx((t) => { const s = getSession(); t.db.visitors = t.db.visitors.filter((v) => !v.id.startsWith(`${s.visitorId}.`)); t.db.convs = t.db.convs.filter((c) => c.visitorId !== s.visitorId); }); setSession({ visitorId: `v${Math.random().toString(36).slice(2, 8)}` }); },
};

/* ================= التاجر ================= */
type Kind = 'products' | 'offers';
const LINK = { products: 'shop-products', offers: 'shop-offers' } as const;
const MATERIAL: Record<Kind, string[]> = { products: ['name', 'price', 'image', 'keywords'], offers: ['title', 'productId', 'type', 'value', 'before', 'start', 'end', 'terms', 'image'] };
const titleOf = (x: Product | Offer): Txt => ('title' in x ? x.title : x.name);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const saveContent = <K extends Kind>(t: Tx, k: K, id: ID, data: Record<string, unknown>, submit: boolean) => {
  const x = t.get(k, id) as Product | Offer, cur = x as unknown as Record<string, unknown>, mat: Record<string, unknown> = {}, now2: Record<string, unknown> = {};
  for (const [f, v] of Object.entries(data)) if (!same(cur[f], v)) (MATERIAL[k].includes(f) ? mat : now2)[f] = v;
  const what = titleOf(x);
  if (x.mod === 'approved' && x.pub !== 'archived') {
    // المنشور يبقى كما هو حتى توافق الإدارة على التعديل
    t.set(k, id, { ...now2, ...(Object.keys(mat).length ? { patch: { ...(x.patch ?? {}), ...mat }, reason: '' } : {}), updatedAt: t.at } as never);
    if (Object.keys(mat).length) t.notify('admin', x.mallId, 'approval', { ar: `تعديل بانتظار الموافقة: ${what.ar}`, en: `Edit awaiting approval: ${what.en || what.ar}` }, 'admin-moderation');
  } else {
    t.set(k, id, { ...data, ...(submit ? { mod: 'pending', reason: '', pub: 'active' } : { mod: x.mod === 'rejected' ? 'rejected' : 'draft' }), updatedAt: t.at } as never);
    if (submit) t.notify('admin', x.mallId, 'approval', { ar: `${k === 'offers' ? 'عرض' : 'منتج'} بانتظار الموافقة: ${(data.title as Txt ?? data.name as Txt ?? what).ar}`, en: `${k === 'offers' ? 'Offer' : 'Product'} awaiting approval: ${(data.title as Txt ?? data.name as Txt ?? what).en || (data.title as Txt ?? data.name as Txt ?? what).ar}` }, 'admin-moderation');
  }
  t.audit(submit ? 'submit' : 'edit', k.slice(0, -1), id, Object.fromEntries(Object.keys({ ...mat, ...now2 }).filter((f) => f !== 'image').map((f) => [f, cur[f]])), Object.fromEntries(Object.entries({ ...mat, ...now2 }).filter(([f]) => f !== 'image')));
};
const newMod = (at: number) => ({ mod: 'draft' as const, pub: 'active' as const, reason: '', patch: null, versions: [], updatedAt: at });
const checkOffer = (d: Pick<Offer, 'type' | 'value' | 'before' | 'start' | 'end' | 'qty' | 'perVisitor'>, at: number) => {
  if (!(d.before > 0)) fail('اكتب السعر قبل العرض', 'Enter the original price');
  if (d.type === 'percent' && !(d.value > 0 && d.value < 100)) fail('نسبة الخصم بين 1 و99', 'Discount must be between 1 and 99%');
  if (d.type === 'amount' && !(d.value > 0 && d.value < d.before)) fail('مبلغ الخصم أقل من السعر الأصلي', 'The discount must be less than the original price');
  if ((d.type === 'price' || d.type === 'bundle') && !(d.value > 0 && d.value < d.before)) fail('السعر الجديد لازم يكون أقل من السعر الأصلي', 'The new price must be lower than the original');
  if (!(d.end > d.start)) fail('موعد النهاية بعد موعد البداية', 'End must be after start');
  if (d.end <= at) fail('موعد النهاية مضى', 'The end date is in the past');
  if (!(d.qty >= 1)) fail('عدد الكوبونات 1 على الأقل', 'At least one coupon');
  if (!(d.perVisitor >= 1 && d.perVisitor <= d.qty)) fail('حد الزائر أكبر من عدد الكوبونات', 'Per-visitor limit exceeds quantity');
};
const checkCampaign = (t: Tx, offerId: ID, start: number, end: number, id: ID | null) => {
  const o = t.get('offers', offerId);
  if (!t.db.malls.find((m) => m.id === o.mallId)?.flags.sponsored) fail('المنصة لم تفتح الإعلانات الممولة لهذا المول', 'The platform has not enabled sponsored placement for this mall');
  if (!isPro(t.db, o.storeId, t.at)) fail('الحملات للمشتركين فقط', 'Campaigns need an active subscription');
  if (!['active', 'scheduled'].includes(lifecycle(o, t.at))) fail('اختر عرضًا وافقت عليه الإدارة ولم ينتهِ', 'Choose an approved offer that has not ended');
  if (!(end > start)) fail('نهاية الحملة بعد بدايتها', 'Campaign end must be after its start');
  if (end <= t.at) fail('موعد نهاية الحملة مضى', 'The campaign end is in the past');
  if (start >= o.end) fail('العرض ينتهي قبل بداية الحملة', 'The offer ends before the campaign starts');
  if (t.db.campaigns.some((c) => c.id !== id && c.offerId === offerId && ['pending', 'scheduled', 'active', 'paused'].includes(campaignState(c, t.at)) && c.start < end && start < c.end)) fail('لهذا العرض حملة أخرى في نفس الفترة', 'This offer already has a campaign in that period');
};
export type OfferInput = Pick<Offer, 'title' | 'productId' | 'type' | 'value' | 'before' | 'start' | 'end' | 'terms' | 'qty' | 'perVisitor' | 'image'>;
export type ProductInput = Pick<Product, 'name' | 'price' | 'image' | 'keywords' | 'catId' | 'stock'>;
const shopOf = (t: Tx, p: Perm) => { const u = t.need(p); return t.get('stores', u.storeId ?? fail('هذا الحساب غير مرتبط بمحل', 'This account is not linked to a store')); };
export const shop = {
  profile(p: StoreProfile) {
    return tx((t) => {
      const s = shopOf(t, 'm.store');
      if (!p.name.ar.trim()) fail('اكتب اسم المحل', 'Enter the store name');
      const patch = Object.fromEntries(Object.entries(p).filter(([k, v]) => k !== 'phone' && !same((s as unknown as Record<string, unknown>)[k], v)));
      const has = Object.keys(patch).length > 0;
      t.set('stores', s.id, { phone: p.phone, ...(has ? { patch } : {}) });
      if (has) t.notify('admin', s.mallId, 'approval', { ar: `${s.name.ar} عدّل بيانات محله، بانتظار الموافقة`, en: `${s.name.en || s.name.ar} edited its profile, awaiting approval` }, 'admin-moderation');
      t.audit('edit', 'store', s.id, { phone: s.phone }, { ...patch, logo: undefined, cover: undefined, phone: p.phone });
      return has;
    });
  },
  hours(p: Partial<Pick<Store, 'hours' | 'holidays' | 'closedUntil' | 'closedNote'>>) { tx((t) => { const s = shopOf(t, 'm.store'); t.set('stores', s.id, p); t.audit('hours', 'store', s.id, { closedUntil: s.closedUntil, hours: s.hours }, p); }); },
  move(floorId: ID, unit: number, note: string) { tx((t) => { const s = shopOf(t, 'm.store'); t.set('stores', s.id, { move: { floorId, unit, note } }); t.notify('admin', s.mallId, 'approval', { ar: `${s.name.ar} يطلب تغيير موقعه`, en: `${s.name.en || s.name.ar} requests a new location` }, 'admin-moderation'); t.audit('move-request', 'store', s.id, `${s.floorId}/${s.unit}`, `${floorId}/${unit}`, note); }); },
  product(id: ID | null, d: ProductInput, submit: boolean): ID {
    return tx((t) => {
      const s = shopOf(t, 'm.products');
      if (!d.name.ar.trim()) fail('اكتب اسم المنتج', 'Enter the product name');
      if (!(d.price > 0)) fail('اكتب سعرًا أكبر من صفر', 'Enter a price above zero');
      const pid = id ?? t.id('p');
      if (!id) t.add('products', { ...newMod(t.at), ...d, id: pid, mallId: s.mallId, storeId: s.id });
      t.need('m.products', { storeId: t.get('products', pid).storeId });
      saveContent(t, 'products', pid, d as unknown as Record<string, unknown>, submit);
      return pid;
    });
  },
  offer(id: ID | null, d: OfferInput, submit: boolean): ID {
    return tx((t) => {
      const s = shopOf(t, 'm.offers');
      if (!isPro(t.db, s.id, t.at)) fail('العروض للمشتركين. جدّد اشتراكك أولًا.', 'Offers need an active subscription.');
      if (!d.title.ar.trim()) fail('اكتب اسم العرض', 'Enter the offer title');
      checkOffer(d, t.at);
      const oid = id ?? t.id('o'), after = offerPrice(d.type, d.before, d.value);
      if (!id) t.add('offers', { ...newMod(t.at), ...d, after, id: oid, mallId: s.mallId, storeId: s.id });
      const o = t.get('offers', oid); t.need('m.offers', { storeId: o.storeId });
      saveContent(t, 'offers', oid, d as unknown as Record<string, unknown>, submit);
      if (t.get('offers', oid).mod !== 'approved') t.set('offers', oid, { after });
      return oid;
    });
  },
  stock(id: ID, stock: 'in' | 'out') { tx((t) => { const p = t.get('products', id); t.need('m.products', { storeId: p.storeId }); t.set('products', id, { stock }); t.audit('stock', 'product', id, p.stock, stock); }); },
  duplicate(k: Kind, id: ID) { return tx((t) => { const x = t.get(k, id) as Product & Offer; t.need(k === 'offers' ? 'm.offers' : 'm.products', { storeId: x.storeId }); const nid = t.id(k === 'offers' ? 'o' : 'p'), nm = { ar: `${titleOf(x).ar} (نسخة)`, en: titleOf(x).en ? `${titleOf(x).en} (copy)` : '' }; t.add(k, { ...x, ...newMod(t.at), hold: false, id: nid, ...(k === 'offers' ? { title: nm, start: t.at, end: Math.max(x.end, t.at + 3 * DAY) } : { name: nm }) } as never); t.audit('duplicate', k.slice(0, -1), nid, id, nid); return nid; }); },
  publication(k: Kind, id: ID, pub: 'active' | 'paused' | 'ended' | 'archived') {
    tx((t) => {
      const x = t.get(k, id) as Product | Offer; t.need(k === 'offers' ? 'm.offers' : 'm.products', { storeId: x.storeId });
      if (pub === 'active' && x.hold) fail('الإدارة أوقفت هذا المحتوى. تواصل معها لإعادته.', 'Management suspended this content. Contact them to restore it.');
      t.set(k, id, { pub }); t.audit(pub === 'active' ? 'resume' : pub, k.slice(0, -1), id, x.pub, pub);
    });
  },
  withdraw(k: Kind, id: ID) { tx((t) => { const x = t.get(k, id) as Product | Offer; t.need(k === 'offers' ? 'm.offers' : 'm.products', { storeId: x.storeId }); if (x.patch) t.set(k, id, { patch: null, reason: '' }); else if (x.mod === 'pending') t.set(k, id, { mod: 'draft' }); t.audit('withdraw', k.slice(0, -1), id, 'pending', 'draft'); }); },
  check(code: string) { return checkCoupon(getDB(), code, getDB().users.find((u) => u.id === getSession().userId) ?? null, now()); },
  redeem(code: string): RedeemResult {
    return tx((t) => {
      const u = t.user, r = checkCoupon(t.db, code, u, t.at);
      if (!u?.storeId || !u.mallId) return 'forbidden';
      t.add('attempts', { id: t.id('at'), mallId: u.mallId, storeId: u.storeId, code: code.trim().toUpperCase(), couponId: r.coupon?.id ?? null, result: r.result, by: u.id, at: t.at });
      if (r.result === 'valid' && r.coupon) {
        t.set('coupons', r.coupon.id, { status: 'redeemed', redeemedAt: t.at, redeemedBy: u.id }); t.stat(u.mallId, 'redeem', r.coupon.offerId); t.audit('redeem', 'coupon', r.coupon.id, 'issued', 'redeemed');
      }
      return r.result;
    });
  },
  /** طلب ظهور ممول: لا يظهر قبل موافقة الإدارة */
  campaign(offerId: ID, start: number, end: number, note: string): ID {
    return tx((t) => { const s = shopOf(t, 'm.offers'), o = t.get('offers', offerId); t.need('m.offers', { storeId: o.storeId }); checkCampaign(t, offerId, start, end, null); const c = t.add('campaigns', { id: t.id('cp'), mallId: s.mallId, storeId: s.id, offerId, start, end, mod: 'pending', paused: false, reason: '', note, by: t.user!.name, createdAt: t.at }); t.notify('admin', s.mallId, 'approval', { ar: `طلب حملة ممولة: ${o.title.ar}`, en: `Sponsored campaign request: ${o.title.en || o.title.ar}` }, 'admin-campaigns'); t.audit('create', 'campaign', c.id, '', o.title.ar); return c.id; });
  },
  dropCampaign(id: ID) { tx((t) => { const c = t.get('campaigns', id); t.need('m.offers', { storeId: c.storeId }); if (!['pending', 'rejected'].includes(campaignState(c, t.at))) fail('الحملة وافقت عليها الإدارة. اطلب منها إيقافها.', 'This campaign is approved. Ask management to stop it.'); t.del('campaigns', id); t.audit('delete', 'campaign', id, c.mod, ''); }); },
  staff(id: ID | null, d: { name: string; phone: string; role: Role; active: boolean }) { tx((t) => { const s = shopOf(t, 'm.staff'); saveUser(t, id, { ...d, mallId: s.mallId, storeId: s.id }, ['employee', 'cashier']); }); },
  request(kind: 'support' | 'upgrade' | 'renewal', subject: string, body: string) {
    tx((t) => { const u = t.user ?? fail('سجّل الدخول أولًا', 'Sign in first'), s = t.get('stores', u.storeId!); if (kind !== 'support' && t.db.tickets.some((k) => k.storeId === s.id && k.kind === kind && k.status === 'open')) fail('طلبك السابق ما زال مفتوحًا', 'Your previous request is still open'); t.add('tickets', { id: t.id('tk'), mallId: s.mallId, storeId: s.id, from: `${u.name}، ${s.name.ar}`, to: 'admin', kind, subject, body, status: 'open', at: t.at, replies: [] }); t.notify('admin', s.mallId, kind, { ar: `${subject}: ${s.name.ar}`, en: `${subject}: ${s.name.en || s.name.ar}` }, kind === 'support' ? 'admin-support' : 'admin-subs'); });
  },
};
const saveUser = (t: Tx, id: ID | null, d: { name: string; phone: string; role: Role; active: boolean; mallId: ID | null; storeId: ID | null; email?: string }, allowed: Role[]) => {
  const phone = phoneOf(d.phone);
  if (!d.name.trim()) fail('اكتب الاسم', 'Enter a name');
  if (!/^05\d{8}$/.test(phone)) fail('رقم الجوال 10 أرقام ويبدأ بـ05', 'Mobile must be 10 digits starting with 05');
  if (t.db.users.some((u) => u.phone === phone && u.id !== id)) fail('هذا الرقم مسجل لحساب آخر', 'This number belongs to another account');
  if (!allowed.includes(d.role)) fail('لا يمكنك منح هذا الدور', 'You cannot assign this role');
  if (id) {
    const u = t.get('users', id);
    if (u.mallId !== d.mallId || (d.storeId && u.storeId !== d.storeId)) fail('هذا الحساب خارج نطاقك', 'This account is outside your scope');
    if (u.id === t.user?.id && (!d.active || d.role !== u.role)) fail('لا يمكنك إيقاف حسابك أو تغيير دورك بنفسك', 'You cannot disable or change your own role');
    t.set('users', id, { ...d, phone, perms: u.role === d.role ? u.perms : null }); t.audit('edit', 'user', id, { name: u.name, role: u.role, active: u.active }, { name: d.name, role: d.role, active: d.active });
    return id;
  }
  const u = t.add('users', { email: '', ...d, id: t.id('u'), phone, perms: null, createdAt: t.at, notify: { offers: true, billing: true, coupons: true } });
  t.audit('create', 'user', u.id, '', { name: d.name, role: d.role }); return u.id;
};

/* ================= إدارة المول ================= */
const openSlot = (t: Tx, mallId: ID) => { if (sponsorSlotOn(t.db, mallId)) return; t.db.ai = t.db.ai.map((x) => (x.mallId === mallId ? { ...x, sponsored: true } : x)); t.audit('ai', 'settings', mallId, { sponsored: false }, { sponsored: true }); };
export type StoreInput = Pick<Store, 'name' | 'desc' | 'phone' | 'catId' | 'floorId' | 'unit' | 'way' | 'color'>;
export type ReviewKind = 'products' | 'offers' | 'profile' | 'move' | 'registration';
export const queueOf = (db: ReturnType<typeof getDB>, mallId: ID) => [
  ...db.offers.filter((x) => x.mallId === mallId && x.pub !== 'archived' && (x.mod === 'pending' || (x.patch && !x.reason))).map((x) => ({ kind: 'offers' as ReviewKind, id: x.id, storeId: x.storeId, title: x.title, at: x.updatedAt })),
  ...db.products.filter((x) => x.mallId === mallId && x.pub !== 'archived' && (x.mod === 'pending' || (x.patch && !x.reason))).map((x) => ({ kind: 'products' as ReviewKind, id: x.id, storeId: x.storeId, title: x.name, at: x.updatedAt })),
  ...db.stores.filter((x) => x.mallId === mallId && x.patch).map((x) => ({ kind: 'profile' as ReviewKind, id: x.id, storeId: x.id, title: x.name, at: x.createdAt })),
  ...db.stores.filter((x) => x.mallId === mallId && x.move).map((x) => ({ kind: 'move' as ReviewKind, id: x.id, storeId: x.id, title: x.name, at: x.createdAt })),
  ...db.stores.filter((x) => x.mallId === mallId && x.status === 'pending').map((x) => ({ kind: 'registration' as ReviewKind, id: x.id, storeId: x.id, title: x.name, at: x.createdAt })),
];
const owned = (t: Tx, p: Perm, row: { mallId: ID | null }) => t.need(p, { mallId: row.mallId });
const checkUnit = (t: Tx, floorId: ID, unit: number, id: ID | null) => {
  if (!(unit >= 1 && unit <= 40)) fail('رقم المحل بين 1 و40', 'Unit must be between 1 and 40');
  const x = t.db.stores.find((s) => s.floorId === floorId && s.unit === unit && s.id !== id && s.status !== 'archived');
  if (x) fail(`هذا الموقع مشغول: ${x.name.ar}`, `This unit is taken by ${x.name.en || x.name.ar}`);
};
const issueInvoice = (t: Tx, sub: Subscription, plan: Plan, desc: string) => {
  const openInv = t.db.invoices.find((i) => i.subId === sub.id && !i.void && dueOf(t.db, i) > 0);
  if (openInv) return openInv;
  const no = `INV-${1000 + t.db.invoices.length + 31}`;
  return t.add('invoices', { id: t.id('inv'), no, mallId: sub.mallId, storeId: sub.storeId, subId: sub.id, desc, amount: plan.price, issued: t.at, due: t.at + 7 * DAY, void: false });
};
export const admin = {
  store(id: ID | null, d: StoreInput): ID {
    return tx((t) => {
      const u = t.need('stores');
      if (!d.name.ar.trim()) fail('اكتب اسم المحل', 'Enter the store name');
      if (id) { const s = t.get('stores', id); owned(t, 'stores', s); checkUnit(t, d.floorId, d.unit, id); t.set('stores', id, d); t.audit('edit', 'store', id, { name: s.name, floorId: s.floorId, unit: s.unit, catId: s.catId }, { name: d.name, floorId: d.floorId, unit: d.unit, catId: d.catId }); return id; }
      checkUnit(t, d.floorId, d.unit, null);
      const m = t.get('malls', u.mallId!);
      const s = t.add('stores', { ...d, id: t.id('s'), mallId: m.id, logo: '', cover: '', status: 'active', ownerId: null, hours: { ...m.hours }, holidays: [], closedUntil: null, closedNote: '', createdAt: t.at, patch: null, move: null });
      t.audit('create', 'store', s.id, '', d.name.ar); return s.id;
    });
  },
  storeStatus(id: ID, status: Store['status'], reason = '') { tx((t) => { const s = t.get('stores', id); owned(t, 'stores', s); t.set('stores', id, { status }); t.audit(status, 'store', id, s.status, status, reason); if (s.ownerId) t.notify(s.ownerId, s.mallId, 'store', { ar: status === 'active' ? 'محلك ظاهر للزوار' : `الإدارة أخفت محلك${reason ? `: ${reason}` : ''}`, en: status === 'active' ? 'Your store is visible to visitors' : `Management hid your store${reason ? `: ${reason}` : ''}` }, 'shop-home'); }); },
  owner(storeId: ID, d: { userId?: ID; name: string; phone: string }) {
    tx((t) => {
      const s = t.get('stores', storeId); owned(t, 'stores', s);
      const uid = d.userId || saveUser(t, null, { name: d.name, phone: d.phone, role: 'owner', active: true, mallId: s.mallId, storeId }, ['owner']);
      if (d.userId) { const u = t.get('users', d.userId); if (u.mallId !== s.mallId) fail('هذا الحساب من مول آخر', 'This account belongs to another mall'); t.set('users', d.userId, { storeId, role: 'owner', perms: null }); }
      t.set('stores', storeId, { ownerId: uid }); t.audit('owner', 'store', storeId, s.ownerId ?? '', uid);
      t.notify(uid, s.mallId, 'store', { ar: `أهلًا، صار بإمكانك إدارة ${s.name.ar}`, en: `Welcome, you can now manage ${s.name.en || s.name.ar}` }, 'shop-home');
    });
  },
  review(kind: ReviewKind, id: ID, ok: boolean, reason = '') {
    tx((t) => {
      if (!ok && reason.trim().length < 3) fail('اكتب سبب الرفض ليعرف التاجر ماذا يصلح', 'Give a reason so the merchant knows what to fix');
      if (kind === 'products' || kind === 'offers') {
        const x = t.get(kind, id) as Product | Offer, name = titleOf(x), raw = x as unknown as Record<string, unknown>; owned(t, 'moderation', x);
        if (x.mod !== 'pending' && !(x.patch && !x.reason)) fail('تمت مراجعة هذا المحتوى من قبل', 'This content was already reviewed');
        const v = { at: t.at, by: t.user!.name, note: ok ? 'approved' : reason, data: Object.fromEntries((x.patch ? Object.keys(x.patch) : MATERIAL[kind]).filter((f) => f !== 'image').map((f) => [f, raw[f]])) };
        const merged = ok && x.patch ? { ...x.patch } as Partial<Offer> : {};
        if (kind === 'offers' && ok) { const o = { ...(x as Offer), ...merged }; if (o.end <= t.at) fail('انتهى موعد هذا العرض. اطلب من التاجر موعدًا جديدًا.', 'This offer already ended. Ask the merchant for new dates.'); merged.after = offerPrice(o.type, o.before, o.value); }
        t.set(kind, id, (ok ? { ...merged, mod: 'approved', patch: null, reason: '' } : x.patch ? { reason } : { mod: 'rejected', reason }) as never);
        t.set(kind, id, { versions: [v, ...x.versions], updatedAt: t.at } as never);
        const s = t.get('stores', x.storeId);
        if (s.ownerId) t.notify(s.ownerId, x.mallId, ok ? 'approved' : 'rejected', { ar: ok ? `تمت الموافقة على ${kind === 'offers' ? 'عرضك' : 'منتجك'}: ${name.ar}` : `رُفض ${kind === 'offers' ? 'عرضك' : 'منتجك'}: ${name.ar}. ${reason}`, en: ok ? `Approved: ${name.en || name.ar}` : `Rejected: ${name.en || name.ar}. ${reason}` }, LINK[kind]);
      } else {
        const s = t.get('stores', id); owned(t, 'moderation', s);
        if (kind === 'profile') t.set('stores', id, ok ? { ...s.patch, patch: null } : { patch: null });
        if (kind === 'move') { if (ok && s.move) { checkUnit(t, s.move.floorId, s.move.unit, id); t.set('stores', id, { floorId: s.move.floorId, unit: s.move.unit, move: null }); } else t.set('stores', id, { move: null }); }
        if (kind === 'registration') { if (ok) checkUnit(t, s.floorId, s.unit, id); t.set('stores', id, { status: ok ? 'active' : 'archived' }); }
        if (s.ownerId) t.notify(s.ownerId, s.mallId, ok ? 'approved' : 'rejected', { ar: ok ? 'وافقت الإدارة على طلبك' : `رُفض طلبك: ${reason}`, en: ok ? 'Management approved your request' : `Request rejected: ${reason}` }, 'shop-store');
      }
      t.audit(ok ? 'approve' : 'reject', kind, id, 'pending', ok ? 'approved' : 'rejected', reason);
    });
  },
  /** نقل محل على المخطط: إلى مكان فارغ، أو تبديل مع محل آخر */
  relocate(id: ID, floorId: ID, unit: number) { tx((t) => { const s = t.get('stores', id); owned(t, 'structure', s); if (t.get('floors', floorId).mallId !== s.mallId) fail('هذا الطابق من مول آخر', 'That floor belongs to another mall'); const other = t.db.stores.find((x) => x.floorId === floorId && x.unit === unit && x.id !== id && x.status !== 'archived'); if (other) t.set('stores', other.id, { floorId: s.floorId, unit: s.unit }); else checkUnit(t, floorId, unit, id); t.set('stores', id, { floorId, unit }); t.audit('relocate', 'store', id, `${s.floorId}/${s.unit}`, `${floorId}/${unit}`, other ? `تبديل مع ${other.name.ar}` : ''); }); },
  campaign(id: ID | null, d: { offerId: ID; start: number; end: number; note: string }, slot = false): ID {
    return tx((t) => { const u = t.need('campaigns'), o = t.get('offers', d.offerId); owned(t, 'campaigns', o); checkCampaign(t, d.offerId, d.start, d.end, id); if (id) { const c = t.get('campaigns', id); owned(t, 'campaigns', c); t.set('campaigns', id, d); t.audit('edit', 'campaign', id, c, d); } else { id = t.add('campaigns', { ...d, id: t.id('cp'), mallId: u.mallId!, storeId: o.storeId, mod: 'approved', paused: false, reason: '', by: u.name, createdAt: t.at }).id; t.audit('create', 'campaign', id, '', o.title.ar); } if (slot) openSlot(t, u.mallId!); return id!; });
  },
  campaignReview(id: ID, ok: boolean, reason = '', slot = false) { tx((t) => { const c = t.get('campaigns', id), o = t.get('offers', c.offerId), s = t.get('stores', c.storeId); owned(t, 'campaigns', c); if (c.mod !== 'pending') fail('تمت مراجعة هذا الطلب من قبل', 'This request was already reviewed'); if (!ok && reason.trim().length < 3) fail('اكتب سبب الرفض', 'Give a reason'); if (ok) checkCampaign(t, c.offerId, c.start, c.end, id); t.set('campaigns', id, ok ? { mod: 'approved', reason: '' } : { mod: 'rejected', reason }); if (ok && slot) openSlot(t, c.mallId); t.audit(ok ? 'approve' : 'reject', 'campaign', id, 'pending', ok ? 'approved' : 'rejected', reason); if (s.ownerId) t.notify(s.ownerId, c.mallId, ok ? 'approved' : 'rejected', { ar: ok ? `وافقت الإدارة على حملتك: ${o.title.ar}` : `رُفضت حملتك: ${o.title.ar}. ${reason}`, en: ok ? `Campaign approved: ${o.title.en || o.title.ar}` : `Campaign rejected: ${o.title.en || o.title.ar}. ${reason}` }, 'shop-campaigns'); }); },
  campaignPause(id: ID, paused: boolean) { tx((t) => { const c = t.get('campaigns', id); owned(t, 'campaigns', c); if (!['active', 'scheduled', 'paused'].includes(campaignState(c, t.at))) fail('هذه الحملة منتهية أو غير معتمدة', 'This campaign has ended or is not approved'); t.set('campaigns', id, { paused }); t.audit(paused ? 'paused' : 'resume', 'campaign', id, String(c.paused), String(paused)); }); },
  hold(kind: Kind, id: ID, on: boolean, reason = '') { tx((t) => { const x = t.get(kind, id) as Product | Offer; owned(t, 'content', x); if (on && reason.trim().length < 3) fail('اكتب السبب', 'Give a reason'); t.set(kind, id, { hold: on, pub: on ? 'paused' : 'active', reason: on ? reason : '' }); t.audit(on ? 'suspend' : 'restore', kind.slice(0, -1), id, x.pub, on ? 'paused' : 'active', reason); const s = t.get('stores', x.storeId); if (s.ownerId) t.notify(s.ownerId, x.mallId, on ? 'rejected' : 'approved', { ar: on ? `أوقفت الإدارة: ${titleOf(x).ar}. ${reason}` : `أعادت الإدارة: ${titleOf(x).ar}`, en: on ? `Suspended by management: ${titleOf(x).en}. ${reason}` : `Restored: ${titleOf(x).en}` }, LINK[kind]); }); },
  category(id: ID | null, d: Pick<Category, 'name' | 'icon' | 'parentId' | 'keywords' | 'active'>) { tx((t) => { const u = t.need('categories'); if (!d.name.ar.trim()) fail('اكتب اسم التصنيف', 'Enter a category name'); if (d.parentId === id && id) fail('التصنيف لا يتبع نفسه', 'A category cannot be its own parent'); if (id) { const c = t.get('categories', id); owned(t, 'categories', c); t.set('categories', id, d); t.audit('edit', 'category', id, c.name.ar, d.name.ar); } else { const c = t.add('categories', { ...d, id: t.id('cat'), mallId: u.mallId!, order: t.db.categories.filter((x) => x.mallId === u.mallId).length }); t.audit('create', 'category', c.id, '', d.name.ar); } }); },
  moveCategory(id: ID, dir: -1 | 1) { tx((t) => { const c = t.get('categories', id); owned(t, 'categories', c); const l = t.db.categories.filter((x) => x.mallId === c.mallId && x.parentId === c.parentId).sort((a, b) => a.order - b.order), i = l.findIndex((x) => x.id === id), o = l[i + dir]; if (!o) return; t.set('categories', id, { order: o.order }); t.set('categories', o.id, { order: c.order }); t.audit('reorder', 'category', id, c.order, o.order); }); },
  plan(id: ID | null, d: Omit<Plan, 'id' | 'mallId'>) { tx((t) => { const u = t.need('subs'); if (!d.name.ar.trim()) fail('اكتب اسم الباقة', 'Enter a plan name'); if (!(d.price >= 0) || !(d.months >= 1)) fail('راجع السعر والمدة', 'Check price and duration'); if (id) { const p = t.get('plans', id); owned(t, 'subs', p); t.set('plans', id, d); t.audit('edit', 'plan', id, p.price, d.price); } else { const p = t.add('plans', { ...d, id: t.id('pl'), mallId: u.mallId! }); t.audit('create', 'plan', p.id, '', d.name.ar); } }); },
  subscribe(storeId: ID, planId: ID, trial: boolean) {
    tx((t) => {
      const s = t.get('stores', storeId), p = t.get('plans', planId); owned(t, 'subs', s); owned(t, 'subs', p);
      if (isPro(t.db, storeId, t.at)) fail('لهذا المحل اشتراك فعّال', 'This store already has an active subscription');
      if (trial && t.db.subs.some((x) => x.storeId === storeId)) fail('التجربة لأول اشتراك فقط', 'Trials are for first-time subscribers');
      if (trial && !t.get('malls', s.mallId).flags.trials) fail('المنصة أوقفت التجربة المجانية لمولكم', 'The platform has turned trials off for your mall');
      if (trial && !p.trialDays) fail('هذه الباقة بلا فترة تجربة', 'This plan has no trial');
      const sub = t.add('subs', { id: t.id('sub'), mallId: s.mallId, storeId, planId, start: t.at, end: trial ? t.at + p.trialDays * DAY : addMonths(t.at, p.months), status: trial ? 'trial' : 'active', log: [{ at: t.at, by: t.user!.name, what: trial ? 'تجربة' : 'تفعيل' }] });
      if (!trial) issueInvoice(t, sub, p, `اشتراك ${p.name.ar}، ${p.months} أشهر`);
      t.db.tickets = t.db.tickets.map((k) => (k.storeId === storeId && (k.kind === 'upgrade' || k.kind === 'renewal') ? { ...k, status: 'done' } : k));
      t.audit('activate', 'subscription', sub.id, 'none', sub.status); if (s.ownerId) t.notify(s.ownerId, s.mallId, 'subscription', { ar: 'اشتراكك فعّال الآن', en: 'Your subscription is active' }, 'shop-billing');
    });
  },
  sub(id: ID, act: 'renew' | 'extend' | 'suspend' | 'resume' | 'cancel', extra: { days?: number; reason?: string } = {}) {
    tx((t) => {
      const s = t.get('subs', id), p = t.get('plans', s.planId), st = t.get('stores', s.storeId), before = `${subState(s, t.at)}`; owned(t, 'subs', s);
      const what = { renew: 'تجديد', extend: `تمديد ${extra.days ?? 0} يومًا`, suspend: 'إيقاف', resume: 'استئناف', cancel: 'إلغاء' }[act], log = [{ at: t.at, by: t.user!.name, what }, ...s.log];
      if (act === 'extend' && !(Number(extra.days) >= 1 && Number(extra.days) <= 180)) fail('التمديد من يوم إلى 180 يومًا', 'Extend between 1 and 180 days');
      if ((act === 'suspend' || act === 'cancel') && (extra.reason ?? '').trim().length < 3) fail('اكتب السبب', 'Give a reason');
      if (act === 'suspend' && !['active', 'trial'].includes(before)) fail('الاشتراك غير فعّال أصلًا', 'The subscription is not active');
      const base = Math.max(s.end, t.at);
      const next: Partial<Subscription> = act === 'renew' ? { status: 'active', end: addMonths(base, p.months) } : act === 'extend' ? { end: base + Number(extra.days) * DAY } : act === 'suspend' ? { status: 'suspended' } : act === 'resume' ? { status: 'active' } : { status: 'cancelled' };
      t.set('subs', id, { ...next, log });
      if (act === 'renew') { issueInvoice(t, t.get('subs', id), p, `تجديد ${p.name.ar}، ${p.months} أشهر`); t.db.tickets = t.db.tickets.map((k) => (k.storeId === s.storeId && k.kind === 'renewal' ? { ...k, status: 'done' } : k)); }
      t.audit(act, 'subscription', id, before, subState(t.get('subs', id), t.at), extra.reason ?? '');
      if (st.ownerId) t.notify(st.ownerId, s.mallId, 'subscription', { ar: `اشتراكك: ${what}`, en: `Subscription: ${act}` }, 'shop-billing');
    });
  },
  invoice(storeId: ID, desc: string, amount: number, due: number) { tx((t) => { const s = t.get('stores', storeId); owned(t, 'finance', s); if (!desc.trim()) fail('اكتب وصف الفاتورة', 'Describe the invoice'); if (!(amount > 0)) fail('المبلغ أكبر من صفر', 'Amount must be above zero'); const i = t.add('invoices', { id: t.id('inv'), no: `INV-${1031 + t.db.invoices.length}`, mallId: s.mallId, storeId, subId: null, desc, amount, issued: t.at, due, void: false }); t.audit('create', 'invoice', i.id, '', amount); }); },
  voidInvoice(id: ID, reason: string) { tx((t) => { const i = t.get('invoices', id); owned(t, 'finance', i); if (reason.trim().length < 3) fail('اكتب السبب', 'Give a reason'); if (dueOf(t.db, i) !== i.amount) fail('لا تُلغى فاتورة عليها دفعات. اعكس الدفعة أولًا.', 'Reverse its payments before voiding this invoice.'); t.set('invoices', id, { void: true }); t.audit('void', 'invoice', id, i.amount, 0, reason); }); },
  pay(invoiceId: ID, amount: number, method: 'cash' | 'bank', ref: string): ID {
    return tx((t) => {
      const i = t.get('invoices', invoiceId), due = dueOf(t.db, i); owned(t, 'finance', i);
      if (due <= 0) fail('هذه الفاتورة مدفوعة. لم تُسجّل دفعة ثانية.', 'This invoice is already settled. No second payment was recorded.');
      if (!(amount > 0)) fail('المبلغ أكبر من صفر', 'Amount must be above zero');
      if (amount > due) fail(`المبلغ أكبر من المتبقي (${due} شيكل)`, `Amount exceeds the ₪${due} balance`);
      if (method === 'bank' && ref.trim().length < 3) fail('اكتب رقم الحوالة', 'Enter the transfer reference');
      if (method === 'bank' && t.db.payments.some((p) => p.ref === ref.trim() && !p.reversedBy && p.amount > 0)) fail('رقم الحوالة مسجل من قبل', 'This transfer reference was already recorded');
      const s = t.get('stores', i.storeId);
      const p: Payment = t.add('payments', { id: t.id('pay'), mallId: i.mallId, storeId: i.storeId, invoiceId, amount, method, ref: ref.trim(), at: t.at, by: t.user!.id, reversedBy: null, reverses: null, reason: '' });
      const r = t.add('receipts', { id: t.id('rc'), no: `RC-${1031 + t.db.receipts.length}`, mallId: i.mallId, storeId: i.storeId, paymentId: p.id, invoiceNo: i.no, amount, method, ref: p.ref, at: t.at, by: t.user!.name, kind: 'receipt' });
      t.audit('payment', 'invoice', invoiceId, due, due - amount); if (s.ownerId) t.notify(s.ownerId, i.mallId, 'payment', { ar: `سُجّلت دفعتك: ${amount} شيكل، سند ${r.no}`, en: `Payment recorded: ₪${amount}, receipt ${r.no}` }, 'shop-billing');
      return r.id;
    });
  },
  reverse(paymentId: ID, reason: string) {
    tx((t) => {
      const p = t.get('payments', paymentId), i = t.get('invoices', p.invoiceId); owned(t, 'finance', p);
      if (p.reversedBy || p.reverses) fail('هذه الدفعة معكوسة من قبل', 'This payment was already reversed'); if (reason.trim().length < 3) fail('اكتب سبب العكس', 'Give a reason');
      const x = t.add('payments', { ...p, id: t.id('pay'), amount: -p.amount, at: t.at, by: t.user!.id, reverses: p.id, reason }); t.set('payments', p.id, { reversedBy: x.id });
      t.add('receipts', { id: t.id('rc'), no: `RC-${1031 + t.db.receipts.length}`, mallId: p.mallId, storeId: p.storeId, paymentId: x.id, invoiceNo: i.no, amount: -p.amount, method: p.method, ref: p.ref, at: t.at, by: t.user!.name, kind: 'reversal' }); t.audit('reverse', 'payment', p.id, p.amount, 0, reason);
    });
  },
  ai(p: Partial<AiConfig>) { tx((t) => { const u = t.need('ai'), m = t.get('malls', u.mallId!), c = t.db.ai.find((x) => x.mallId === m.id)!; if (p.monthly !== undefined && p.monthly > m.platformCap) fail(`سقف المنصة لهذا المول ${m.platformCap} دولارًا`, `The platform cap for this mall is $${m.platformCap}`); if ([p.monthly, p.daily, p.perSession].some((x) => x !== undefined && !(x >= 0))) fail('اكتب رقمًا صحيحًا', 'Enter a valid number'); if (p.langs && !p.langs.length) fail('اختر لغة واحدة على الأقل', 'Pick at least one language'); t.db.ai = t.db.ai.map((x) => (x.mallId === m.id ? { ...x, ...p } : x)); t.audit('ai', 'settings', m.id, Object.fromEntries(Object.keys(p).map((k) => [k, (c as unknown as Record<string, unknown>)[k]])), p); }); },
  knowledge(id: ID | null, d: Pick<Knowledge, 'type' | 'q' | 'a' | 'keywords'>, publish: boolean, from?: { unId?: ID; reportId?: ID }) {
    return tx((t) => {
      const u = t.need('knowledge'); if (!d.q.trim() || !d.a.ar.trim()) fail('اكتب السؤال والجواب', 'Enter the question and answer');
      let kid = id;
      const kw = d.keywords.trim() || norm(d.q);
      if (id) { const k = t.get('knowledge', id); owned(t, 'knowledge', k); t.set('knowledge', id, { ...d, keywords: kw, status: publish ? 'published' : 'draft', updatedAt: t.at, versions: same(k.a, d.a) ? k.versions : [{ at: t.at, by: u.name, a: k.a }, ...k.versions] }); }
      else kid = t.add('knowledge', { ...d, keywords: kw, id: t.id('kn'), mallId: u.mallId!, status: publish ? 'published' : 'draft', versions: [], updatedAt: t.at }).id;
      if (from?.unId) t.set('unanswered', from.unId, { status: 'answered' });
      if (from?.reportId) t.set('reports', from.reportId, { status: 'resolved', correction: d.a.ar });
      t.audit(publish ? 'publish' : 'edit', 'knowledge', kid!, '', d.a.ar); return kid!;
    });
  },
  dropKnowledge(id: ID) { tx((t) => { const k = t.get('knowledge', id); owned(t, 'knowledge', k); t.del('knowledge', id); t.audit('delete', 'knowledge', id, k.q, ''); }); },
  unanswered(id: ID, status: 'open' | 'absent') { tx((t) => { const u = t.get('unanswered', id); owned(t, 'knowledge', u); t.set('unanswered', id, { status }); t.audit(status, 'question', id, u.status, status); }); },
  resolveReport(id: ID, correction: string) { tx((t) => { const r = t.get('reports', id); owned(t, 'convs', r); t.set('reports', id, { status: 'resolved', correction }); t.audit('resolve', 'report', id, 'open', 'resolved', correction); }); },
  flag(convId: ID, msgId: ID, note: string) { tx((t) => { const c = t.get('convs', convId); owned(t, 'convs', c); const i = c.msgs.findIndex((m) => m.id === msgId); t.set('convs', convId, { msgs: c.msgs.map((m) => (m.id === msgId ? { ...m, reported: true } : m)) }); t.add('reports', { id: t.id('rp'), mallId: c.mallId, convId, question: c.msgs[i - 1]?.text ?? '', answer: c.msgs[i].text, note, status: 'open', at: t.at, correction: '' }); t.audit('flag', 'conversation', convId, '', note); }); },
  floor(id: ID | null, d: Pick<Floor, 'name' | 'level'>) { tx((t) => { const u = t.need('structure'); if (!d.name.ar.trim()) fail('اكتب اسم الطابق', 'Enter a floor name'); if (t.db.floors.some((f) => f.mallId === u.mallId && f.level === d.level && f.id !== id)) fail('يوجد طابق بهذا الترتيب', 'A floor with this level exists'); if (id) { owned(t, 'structure', t.get('floors', id)); t.set('floors', id, d); } else t.add('floors', { ...d, id: t.id('f'), mallId: u.mallId! }); t.audit(id ? 'edit' : 'create', 'floor', id ?? '', '', d.name.ar); }); },
  place<K extends 'zones' | 'entrances' | 'facilities' | 'qrs' | 'events'>(k: K, id: ID | null, d: Record<string, unknown>) {
    tx((t) => {
      const u = t.need(k === 'events' ? 'knowledge' : 'structure'), nm = (d.name ?? d.title) as Txt | undefined; if (nm && !nm.ar.trim()) fail('اكتب الاسم', 'Enter a name');
      if (k === 'events' && Number(d.end) <= Number(d.start)) fail('نهاية الفعالية بعد بدايتها', 'Event end must be after start');
      if (k === 'qrs' && d.zone !== undefined) { if (!/^[a-z0-9-]{2,}$/.test(String(d.zone))) fail('رمز الموقع: أحرف إنجليزية صغيرة وأرقام و-', 'Zone: lowercase letters, digits and dashes'); if (t.db.qrs.some((q) => q.mallId === u.mallId && q.zone === d.zone && q.id !== id)) fail('رمز الموقع مستخدم', 'This zone is already used'); }
      if (id) { const x = t.get(k, id) as Zone | Entrance | Facility | QrSpot | MallEvent; owned(t, k === 'events' ? 'knowledge' : 'structure', x); t.set(k, id, d as never); } else t.add(k, { ...d, id: t.id(k.slice(0, 2)), mallId: u.mallId! } as never);
      t.audit(id ? 'edit' : 'create', k, id ?? '', '', nm?.ar ?? d);
    });
  },
  dropPlace(k: 'zones' | 'entrances' | 'facilities' | 'qrs' | 'events' | 'floors', id: ID) { tx((t) => { const x = t.get(k, id) as Zone; owned(t, k === 'events' ? 'knowledge' : 'structure', x); if (k === 'floors' && t.db.stores.some((s) => s.floorId === id && s.status !== 'archived')) fail('في هذا الطابق محلات. انقلها أولًا.', 'Move the stores off this floor first.'); t.del(k, id); t.audit('delete', k, id, (x.name ?? '') as unknown, ''); }); },
  staff(id: ID | null, d: { name: string; phone: string; role: Role; active: boolean; perms?: Perm[] | null }) { tx((t) => { const u = t.need('staff'); const { perms, ...rest } = d; const uid = saveUser(t, id, { ...rest, mallId: u.mallId, storeId: null }, ['admin', 'finance', 'moderator']); if (perms !== undefined) { if (uid === u.id) fail('لا يمكنك تغيير صلاحياتك بنفسك', 'You cannot change your own permissions'); const ok = (perms ?? []).filter((p) => ROLE_PERMS.admin.includes(p)); t.set('users', uid, { perms: perms ? ok : null }); t.audit('permissions', 'user', uid, '', ok.join(', ')); } }); },
  mall(p: Partial<Mall>) { tx((t) => { const u = t.need('settings'), m = t.get('malls', u.mallId!); if (p.name && !p.name.ar.trim()) fail('اكتب اسم المول', 'Enter the mall name'); if (p.langs && !p.langs.length) fail('اختر لغة واحدة على الأقل', 'Pick at least one language'); const ok = Object.fromEntries(Object.entries(p).filter(([k]) => !['platformCap', 'annualFee', 'status', 'flags', 'whiteLabel', 'saasEnd'].includes(k))) as Partial<Mall>; t.set('malls', m.id, ok); t.audit('edit', 'mall', m.id, Object.fromEntries(Object.keys(ok).map((k) => [k, (m as unknown as Record<string, unknown>)[k]])), ok); }); },
  reply(id: ID, text: string, done: boolean) { tx((t) => { const k = t.get('tickets', id), u = t.user!; t.need(k.to === 'platform' && u.role === 'super' ? 'platform' : 'settings', u.role === 'super' ? {} : { mallId: k.mallId }); t.set('tickets', id, { status: done ? 'done' : 'open', replies: text.trim() ? [...k.replies, { by: u.name, text, at: t.at }] : k.replies }); t.audit('reply', 'ticket', id, k.status, done ? 'done' : 'open'); const s = k.storeId ? t.get('stores', k.storeId) : null; if (text.trim() && s?.ownerId) t.notify(s.ownerId, k.mallId, 'support', { ar: `رد على طلبك: ${k.subject}`, en: `Reply to your request: ${k.subject}` }, 'shop-support'); if (text.trim() && k.to === 'platform') t.notify('admin', k.mallId, 'support', { ar: `رد المنصة: ${k.subject}`, en: `Platform replied: ${k.subject}` }, 'admin-support'); }); },
  askPlatform(subject: string, body: string) { tx((t) => { const u = t.need('settings'); t.add('tickets', { id: t.id('tk'), mallId: u.mallId, storeId: null, from: u.name, to: 'platform', kind: 'support', subject, body, status: 'open', at: t.at, replies: [] } satisfies Ticket); t.notify('platform', null, 'support', { ar: `طلب دعم: ${subject}`, en: `Support request: ${subject}` }, 'platform-support'); }); },
};

/* ================= صاحب المنصة ================= */
export const platform = {
  mall(id: ID | null, d: { name: Txt; city: Txt; annualFee: number; platformCap: number; color: string; floors: number; adminName: string; adminPhone: string }): ID {
    return tx((t) => {
      t.need('platform'); if (!d.name.ar.trim()) fail('اكتب اسم المول', 'Enter the mall name'); if (!(d.annualFee >= 0) || !(d.platformCap >= 0)) fail('راجع المبالغ', 'Check the amounts');
      const main = { name: d.name, city: d.city, annualFee: d.annualFee, platformCap: d.platformCap, color: d.color };
      if (id) { const m = t.get('malls', id); t.set('malls', id, main); t.audit('edit', 'mall', id, { fee: m.annualFee, cap: m.platformCap }, { fee: d.annualFee, cap: d.platformCap }, '', id); return id; }
      if (!(d.floors >= 1 && d.floors <= 8)) fail('عدد الطوابق من 1 إلى 8', 'Between 1 and 8 floors');
      const base = t.db.malls[0], mid = t.id('m');
      t.add('malls', { ...base, ...main, id: mid, logo: '', status: 'active', saasStart: t.at, saasEnd: addMonths(t.at, 12), flags: { ...base.flags }, whiteLabel: { appName: 'ICON AI', hideBrand: false }, parking: { ar: '', en: '' }, email: '' });
      t.db.ai = [...t.db.ai, { ...t.db.ai[0], mallId: mid, hidden: [], enabled: true, sponsored: false, monthly: Math.min(60, d.platformCap) }];
      const N = [['الطابق الأرضي', 'Ground floor'], ['الطابق الأول', 'First floor'], ['الطابق الثاني', 'Second floor'], ['الطابق الثالث', 'Third floor']];
      for (let i = 0; i < d.floors; i++) t.add('floors', { id: t.id('f'), mallId: mid, level: i, name: { ar: N[i]?.[0] ?? `الطابق ${i}`, en: N[i]?.[1] ?? `Floor ${i}` } });
      t.db.categories.filter((c) => c.mallId === 'm1' && !c.parentId).slice(0, 8).forEach((c) => t.add('categories', { ...c, id: t.id('cat'), mallId: mid }));
      t.add('plans', { ...t.get('plans', 'pl-m1'), id: t.id('pl'), mallId: mid });
      const f0 = t.db.floors.find((f) => f.mallId === mid && f.level === 0)!; t.add('qrs', { id: t.id('q'), mallId: mid, floorId: f0.id, name: { ar: 'المدخل الرئيسي', en: 'Main entrance' }, zone: 'main-gate', enabled: true });
      t.add('entrances', { id: t.id('en'), mallId: mid, floorId: f0.id, name: { ar: 'المدخل الرئيسي', en: 'Main entrance' }, open: true });
      saveUser(t, null, { name: d.adminName, phone: d.adminPhone, role: 'admin', active: true, mallId: mid, storeId: null }, ['admin']);
      t.add('saas', { id: t.id('sa'), no: `SaaS-${201 + t.db.saas.length}`, mallId: mid, amount: d.annualFee, issued: t.at, due: t.at + 14 * DAY, paidAt: null, method: '', ref: '' });
      t.audit('create', 'mall', mid, '', d.name.ar, '', mid); return mid;
    });
  },
  status(id: ID, status: Mall['status'], reason = '') { tx((t) => { t.need('platform'); const m = t.get('malls', id); if (status === 'suspended' && reason.trim().length < 3) fail('اكتب السبب', 'Give a reason'); t.set('malls', id, { status }); t.audit(status, 'mall', id, m.status, status, reason, id); }); },
  renew(id: ID) { tx((t) => { t.need('platform'); const m = t.get('malls', id); if (t.db.saas.some((x) => x.mallId === id && !x.paidAt)) fail('يوجد فاتورة سنوية غير مدفوعة. سجّلها أولًا.', 'An annual invoice is still unpaid. Settle it first.'); t.set('malls', id, { saasEnd: addMonths(Math.max(m.saasEnd, t.at), 12) }); t.add('saas', { id: t.id('sa'), no: `SaaS-${201 + t.db.saas.length}`, mallId: id, amount: m.annualFee, issued: t.at, due: t.at + 14 * DAY, paidAt: null, method: '', ref: '' }); t.audit('renew', 'saas', id, m.saasEnd, t.get('malls', id).saasEnd, '', id); }); },
  pay(id: ID, method: string, ref: string) { tx((t) => { t.need('platform'); const s = t.get('saas', id); if (s.paidAt) fail('هذه الفاتورة مدفوعة', 'This invoice is already paid'); if (method === 'bank' && ref.trim().length < 3) fail('اكتب رقم الحوالة', 'Enter the transfer reference'); t.set('saas', id, { paidAt: t.at, method, ref }); t.audit('payment', 'saas', id, 0, s.amount, '', s.mallId); t.notify('admin', s.mallId, 'payment', { ar: `سُجّل اشتراككم السنوي: ${s.no}`, en: `Annual subscription recorded: ${s.no}` }, 'admin-settings'); }); },
  provider(id: ID, p: Partial<Provider>) { tx((t) => { t.need('platform'); const x = t.get('providers', id); t.set('providers', id, p); t.audit('edit', 'provider', id, { enabled: x.enabled, keyMask: x.keyMask }, p); }); },
  /** اختبار محاكى: النتيجة من إعداد المحاكاة، ولا يخرج أي طلب من المتصفح */
  test(id: ID) { return tx((t) => { t.need('platform'); const p = t.get('providers', id); if (!p.keyMask) fail('أضف مفتاحًا تجريبيًا أولًا', 'Add a mock key first'); t.set('providers', id, { conn: p.simulate, testedAt: t.at }); t.audit('test', 'provider', id, p.conn, p.simulate); return p.simulate; }); },
  config(p: Partial<Platform>) { tx((t) => { t.need('platform'); const c = t.db.platform; if (p.ceiling !== undefined && !(p.ceiling >= 0)) fail('اكتب سقفًا صحيحًا', 'Enter a valid ceiling'); const n = { ...c, ...p }; if (n.primary === n.fallback) fail('الاحتياطي لازم يختلف عن الأساسي', 'Fallback must differ from primary'); t.db.platform = n; t.audit('ai', 'platform', 'platform', Object.fromEntries(Object.keys(p).map((k) => [k, (c as unknown as Record<string, unknown>)[k]])), p); }); },
  tune(id: ID, p: Partial<Pick<Mall, 'platformCap' | 'flags' | 'whiteLabel' | 'color' | 'logo'>>) { tx((t) => { t.need('platform'); const m = t.get('malls', id); if (p.platformCap !== undefined && !(p.platformCap >= 0)) fail('اكتب حدًا صحيحًا', 'Enter a valid limit'); t.set('malls', id, p); t.audit('tune', 'mall', id, Object.fromEntries(Object.keys(p).filter((k) => k !== 'logo').map((k) => [k, (m as unknown as Record<string, unknown>)[k]])), { ...p, logo: undefined }, '', id); }); },
  user(id: ID | null, d: { name: string; phone: string; role: Role; active: boolean; mallId: ID | null }) { tx((t) => { t.need('platform'); if (d.role === 'admin' && !d.mallId) fail('اختر المول', 'Choose a mall'); const mallId = d.role === 'super' ? null : d.mallId; if (id) { t.set('users', id, { mallId }); } saveUser(t, id, { ...d, mallId, storeId: null }, ['super', 'admin', 'finance', 'moderator']); }); },
  service(id: string, status: 'up' | 'slow' | 'down') { tx((t) => { t.need('platform'); t.db.platform = { ...t.db.platform, services: t.db.platform.services.map((s) => (s.id === id ? { ...s, status, ms: status === 'up' ? 60 : status === 'slow' ? 2900 : 0 } : s)) }; t.audit('health', 'service', id, '', status); }); },
};

/* ================= عام ================= */
const PREF: Record<string, string> = { approval: 'approvals', payment: 'payments', budget: 'budget', complaint: 'complaints' }, MINE: Record<string, string> = { approved: 'offers', rejected: 'offers', subscription: 'billing', payment: 'billing', coupons: 'coupons' };
const forRole = (u: User, type: string) => u.role === 'admin' || (u.role === 'moderator' && ['approval', 'complaint'].includes(type)) || (u.role === 'finance' && ['renewal', 'upgrade', 'payment'].includes(type));
/** إشعارات الحساب حسب دوره وما اختار أن يُنبَّه عنه */
export const inboxOf = (u: User | null) => {
  if (!u) return [];
  const db = getDB(), mall = db.malls.find((m) => m.id === u.mallId);
  return db.notices.filter((x) => (x.to === u.id ? u.notify[MINE[x.type]] !== false : x.to === 'platform' ? u.role === 'super' : x.to === 'admin' && u.mallId === x.mallId && !u.storeId && forRole(u, x.type) && mall?.notify[PREF[x.type]] !== false));
};
export const system = {
  read(ids: ID[]) { if (getSession().ro) return; tx((t) => { t.db.notices = t.db.notices.map((x) => (ids.includes(x.id) ? { ...x, read: true } : x)); }); },
  /** ما يعمله الخادم كل يوم: تنبيه الانتهاء. هنا يعمل عند الفتح وعند تغيير الوقت */
  tick() {
    if (getSession().ro) return;
    const db = getDB(), at = now();
    const due = db.stores.filter((s) => s.ownerId).map((s) => ({ s, sub: subOf(db, s.id) })).filter(({ s, sub }) => { if (!sub || !['active', 'trial', 'expired'].includes(subState(sub, at))) return false; const days = (sub.end - at) / DAY, remind = db.plans.find((p) => p.id === sub.planId)?.remindDays ?? 10; return days <= remind && !db.notices.some((x) => x.id === `exp-${s.id}-${sub.end}-${days <= 0 ? 'end' : 'soon'}`); });
    if (due.length) tx((t) => due.forEach(({ s, sub }) => { const over = sub!.end <= at; t.notify(s.ownerId!, s.mallId, 'subscription', over ? { ar: 'انتهى اشتراكك. محلك باقٍ في الدليل، وعروضك متوقفة.', en: 'Your subscription ended. You stay in the directory; offers are paused.' } : { ar: 'اشتراكك ينتهي قريبًا. اطلب التجديد.', en: 'Your subscription ends soon. Request a renewal.' }, 'shop-billing', `exp-${s.id}-${sub!.end}-${over ? 'end' : 'soon'}`); }));
  },
  shift(days: number) { tx((t) => { t.db.offset += days * DAY; }); system.tick(); },
  setClock(ts: number) { tx((t) => { t.db.offset = ts - Date.now(); }); system.tick(); },
  realTime() { tx((t) => { t.db.offset = 0; }); },
};
export const visibleOffers = (mallId: ID) => visible(getDB(), mallId, now());
