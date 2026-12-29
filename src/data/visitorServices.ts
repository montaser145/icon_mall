import { baseTokens, dollars, price, ratesFor, units } from '../domain/pricing';
import {sameGroup,sameLimit} from '../domain/intent';
import { answer, searchStores } from '../domain/assistant';
import { visibleOffers as visible } from '../domain/selectors';
import { budgetOf, canClaim, DAY, dayKey, mallLive, remaining, subOf, subState } from '../domain/rules';
import type { ChatCtx, ID, Loc, Msg, User, VisitorState } from '../domain/types';
import { norm } from '../i18n';
import { getDB, getSession, now, setSession } from './store';
import { fail, tx, type Tx } from './tx';

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
export const DEMO_CODE = '4826', DEMO_PASSWORD = 'demo1234';
export const phoneOf = (s: string) => norm(s).replace(/\D/g, '');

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
// A tab can switch or delete a conversation while a reply is in flight.
function conversationFor(t:Tx, messageId?:ID) {
  const session = getSession();
  return t.db.convs.find(c => c.mallId === session.mallId && c.visitorId === session.visitorId &&
    (messageId ? c.msgs.some(m => m.me && m.id === messageId) : c.id === visitorOf().convId));
}

export const visitor = {
  saveJourney(owner:ID, plan:import('../domain/visit').Visit, selected:ID[]) {
    tx(t=>{
      const v=vis(t);
      if(v.id!==owner)return;
      const previous=v.journey;
      const counted=new Set(plan.counted??[]);
      if(plan.stops.length&&previous?.origin===plan.origin)
        previous?.counted?.forEach(id=>counted.add(id));
      for(const id of new Set(selected)){
        if(counted.has(id)||!t.db.stores.some(s=>s.id===id&&s.mallId===v.mallId))continue;
        counted.add(id);
        for(const metric of ['ai','selected','eligible','planned'] as const)t.stat(v.mallId,metric,id);
      }
      t.set('visitors',v.id,{journey:{...plan,counted:[...counted],revision:crypto.randomUUID?.()??String(t.id('visit'))}});
    });
  },
  scan(zoneOrId: string) { enterZone(getSession().mallId, zoneOrId); },
  enter: enterZone,
  locate(loc: Loc | null) { tx((t) => { t.set('visitors', vis(t).id, { loc }); }); },
  clearRecent(kind:'searches'|'views') {
    tx(t=>{
      const v=vis(t);
      t.set('visitors',v.id,kind==='views'?{recent:[]}:{searchesClearedAt:t.at});
    });
  },
  open(kind: 'store' | 'offer', id: ID) { if (getSession().ro) return; tx((t) => { const v = vis(t); t.set('visitors', v.id, { recent: [{ kind, id }, ...v.recent.filter((r) => r.id !== id)].slice(0, 6) }); t.stat(v.mallId, kind === 'store' ? 'visit' : 'view', id); }); },
  favorite(kind: 'favStores' | 'favProducts' | 'favOffers', id: ID) { return tx((t) => { const v = vis(t), on = !v[kind].includes(id); t.set('visitors', v.id, { [kind]: on ? [id, ...v[kind]] : v[kind].filter((x) => x !== id) }); return on; }); },
  search(q: string) { if (getSession().ro) return; tx((t) => { const m = getSession().mallId; t.stat(m, 'search', 'all'); t.stat(m, 'term', q.trim().slice(0, 40)); if (!searchStores(t.db, m, q, t.at).length) t.stat(m, 'miss', q.trim().slice(0, 40)); }); },
  /** رسالة الزائر تظهر فورًا، والرد يأتي بعدها */
  push(text: string, retry?: ID): ID {
    return tx((t) => {
      const v = vis(t), s = getSession();
      let c = conversationFor(t);
      if (!c) { c = t.add('convs', { id: t.id('cv'), mallId: v.mallId, visitorId: s.visitorId, at: t.at, catId: null, qrId: v.qrId, loc: v.loc, lang: s.lang, msgs: [] }); t.set('visitors', v.id, { convId: c.id, spent: 0 }); }
      const id = retry ?? t.id('ms');
      t.set('convs', c.id, { msgs: retry ? c.msgs.map((m) => (m.id === retry ? { ...m, failed: false, cancelled: false } : m)) : [...c.msgs, { id, me: true, text, at: t.at, cards: [], steps: [], chips: [], cost: 0 }] });
      return id;
    });
  },
  failMsg(id: ID,cancelled=false) { tx((t) => { const c = conversationFor(t,id); if (!c) return; t.set('convs', c.id, { msgs: c.msgs.map((m) => (m.id === id ? { ...m, failed: true, cancelled } : m)) }); }); },
  reply(text: string, messageId?: ID, visit?: {text:string;source:string}, visitRevision?:string) {
    tx((t) => {
      const c = conversationFor(t,messageId);
      if (!c) return;
      const v = vis(t), s = getSession(), active = c.id === v.convId;
      const spent = active ? v.spent : c.msgs.reduce((total,m)=>total+m.cost,0);
      const location = active ? v.loc : c.loc ?? null;
      const mall = t.get('malls', v.mallId), cfg = t.db.ai.find((a) => a.mallId === v.mallId)!, first = !c.msgs.some(m => !m.me && m.cost > 0);
      const en = s.lang === 'en', p = t.db.platform, rates = ratesFor(t.db);
      const say = (m: Partial<Msg>) => t.set('convs', c.id, { msgs: [...t.get('convs', c.id).msgs, { id: t.id('ms'), me: false, text: '', at: t.at, cards: [], steps: [], chips: [], cost: 0, ...m }] });
      const log = (status: 'ok' | 'fallback' | 'blocked' | 'failed', model = '', inTok = 0, outTok = 0, cost = 0) => {
        const ok = status === 'ok' || status === 'fallback', n = ok ? 1 : 0;
        t.add('logs', { id: t.id('lg'), mallId: v.mallId, at: t.at, model, inTok, outTok, cost, ms: ok ? 420 + ((inTok + outTok) % 500) : 0, status });
        t.add('usage', { id: t.id('us'), mallId: v.mallId, at: t.at, cost, n, blocked: status === 'blocked' ? 1 : 0, model, inTok, outTok, convs: ok && first ? 1 : 0,
          visitors: ok && !t.db.usage.some(u => u.mallId === v.mallId && u.visitorId === s.visitorId) ? 1 : 0,
          ...(ok && rates ? { visitorId: s.visitorId, conversationId: c.id, rates: { inPrice: rates.inPrice, outPrice: rates.outPrice } } : {}) });
      };
      const plain = (ar: string, eng: string) => { const f = searchStores(t.db, v.mallId, text, t.at).slice(0, 4); t.stat(v.mallId, 'search', 'all'); say({ source: 'search', browse: true, text: en ? eng : ar, cards: f.map((x) => ({ kind: 'store', id: x.id, sponsored: false })) }); };
      const resting = () => plain('المساعد بيرتاح شوي. البحث العادي والدليل شغالين.', 'The assistant is resting. Normal search and the directory still work.');
      if (!cfg.enabled) return resting();
      if (!rates) { log('failed', p.primary); return plain('المساعد غير متاح الآن. هذا ما في الدليل:', 'The assistant is unavailable right now. Here is what the directory has:'); }
      const a = answer(t.db, { visitorId:s.visitorId, mallId: v.mallId, q: text, visit, lang: cfg.langs.includes(s.lang) ? s.lang : cfg.langs[0], loc: location, ctx: c.ctx, seen: c.msgs.slice(c.memorySince ?? 0).flatMap((m) => m.cards.map((x) => x.id)) }, t.at);
      // The simulator knows the entire token count before delivery. Reserve the exact
      // quote in this synchronous transaction, before logging or showing any cards.
      const inTok = baseTokens.input + text.length * 2 + a.cards.length * 40;
      const outTok = baseTokens.output + a.text.length;
      const reservation = price(rates, inTok, outTok);
      const b = budgetOf(t.db, mall, cfg, t.at, spent, reservation.cost);
      if (b.state === 'blocked') {
        log('blocked', rates.id);
        if (b.why !== 'session') t.notify('admin', v.mallId, 'budget', { ar: 'توقف المساعد: وصل الصرف إلى الحد. الدليل والبحث شغالان.', en: 'Assistant paused: spending limit reached. Directory and search still work.' }, 'admin-ai', `bud-stop-${v.mallId}-${b.why}-${dayKey(t.at)}`);
        return resting();
      }
      const cost = dollars(units(reservation.inputCost) + units(reservation.outputCost));
      log(rates.id === p.primary ? 'ok' : 'fallback', rates.id, inTok, outTok, cost);
      if (active) t.set('visitors', v.id, { spent: dollars(units(v.spent) + units(cost)), ...(a.loc ? { loc: a.loc } : {}) });
      if(a.source==='choice-save' && a.cards.length===1){
        const card=a.cards[0], key=card.kind==='offer'?'favOffers':'favProducts';
        if(!v[key].includes(card.id)) t.set('visitors',v.id,{[key]:[...v[key],card.id]});
      }
      const positions = a.source==='choice-compare' && c.ctx?.results
        ? a.cards.map(card=>c.ctx!.results!.findIndex(x=>x.id===card.id&&x.kind===card.kind)+1) : undefined;
      const requestBudget=a.source==='visit'&&sameLimit(norm(text))?c.ctx?.budget:undefined;
      const requestPeople=a.source==='visit'&&sameGroup(norm(text))?c.ctx?.people:undefined;
      say({ positions, requestPeople, requestBudget, visitRevision:visit?visitRevision:undefined, text: a.text, minimum: a.minimum, cards: a.cards, steps: a.steps, chips: a.chips, cost, source: a.source, browse: a.browse, directoryCategory: a.browse && cfg.suggestDirectory ? a.catId ?? undefined : undefined, needLoc: a.needLoc });
      t.set('convs', c.id, { ctx: a.ctx, ...(a.source==='forget'?{memorySince:c.msgs.length}:{}), loc: a.loc ?? location, ...(a.catId ? { catId: a.catId } : {}) });
      if (a.catId) t.stat(v.mallId, 'ask', a.catId);
      for (const id of a.eligibleStores ?? []) {
        t.stat(v.mallId,'eligible',id);
        if (a.cards.some(card=>card.kind==='store'?card.id===id:
          (card.kind==='offer'?t.db.offers:t.db.products).some(x=>x.id===card.id&&x.storeId===id))) t.stat(v.mallId,'selected',id);
      }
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
  forgetContext() {
    tx(t => {
      const c = conversationFor(t);
      if (c) t.set('convs', c.id, { ctx: null, memorySince: c.msgs.length });
    });
  },
  pinChat(id:ID) {
    tx(t=>{
      const c=t.get('convs',id),s=getSession();
      if(c.mallId!==s.mallId||c.visitorId!==s.visitorId) fail('المحادثة غير متاحة','Chat unavailable');
      t.set('convs',id,{pinned:!c.pinned});
    });
  },
  saveRequest(ctx?:ChatCtx) {
    tx(t=>t.set('visitors',vis(t).id,{savedRequest:ctx?{...ctx,results:undefined,focus:undefined}:undefined}));
  },
  resume(id: ID) { tx((t) => { const c = t.get('convs', id); if (c.mallId !== getSession().mallId || c.visitorId !== getSession().visitorId) fail('هذه المحادثة ليست لك', 'This chat is not yours'); t.set('visitors', vis(t).id, { convId: id, spent: c.msgs.reduce((a, m) => a + m.cost, 0) }); }); },
  dropChat(id: ID) { tx((t) => { const c = t.get('convs', id), v = vis(t); if (c.mallId !== getSession().mallId || c.visitorId !== getSession().visitorId) fail('هذه المحادثة ليست لك', 'This chat is not yours'); t.del('convs', id); if (v.convId === id) t.set('visitors', v.id, { convId: null, spent: 0 }); }); },
  newChat() { tx((t) => t.set('visitors', vis(t).id, { convId: null, spent: 0 })); },
  clearChat() { tx((t) => { const v = vis(t); const c = conversationFor(t); if (c) t.del('convs', c.id); t.set('visitors', v.id, { convId: null, spent: 0 }); }); },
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
