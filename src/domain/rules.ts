import { baseTokens, dollars, price, ratesFor, units } from './pricing';
/** قواعد العمل: دوال خالصة بلا واجهة ولا تخزين. نفسها تُنقل إلى الخادم لاحقًا. */
import type { AiConfig, Coupon, DB, Feature, ID, Invoice, Lifecycle, Mall, Moderated, Offer, Perm, Product, RedeemResult, Role, Store, Subscription, User } from './types';

export const DAY = 864e5;
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const startOfMonth = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); };
export const addMonths = (t: number, m: number) => { const d = new Date(t); const day = d.getDate(); d.setMonth(d.getMonth() + m); if (d.getDate() !== day) d.setDate(0); return d.getTime(); };

/* ---------- الصلاحيات ---------- */
const MALL_ALL: Perm[] = ['dashboard', 'stores', 'categories', 'moderation', 'campaigns', 'content', 'subs', 'finance', 'ai', 'knowledge', 'convs', 'structure', 'reports', 'staff', 'audit', 'settings'];
const SHOP_ALL: Perm[] = ['m.dashboard', 'm.store', 'm.products', 'm.offers', 'm.coupons', 'm.redeem', 'm.billing', 'm.analytics', 'm.staff', 'm.settings'];
export const ROLE_PERMS: Record<Role, Perm[]> = {
  super: ['platform'],
  admin: MALL_ALL,
  finance: ['dashboard', 'subs', 'finance', 'reports'],
  moderator: ['dashboard', 'moderation', 'campaigns', 'content', 'knowledge', 'convs'],
  owner: SHOP_ALL,
  employee: ['m.dashboard', 'm.products', 'm.offers', 'm.coupons', 'm.redeem', 'm.settings'],
  cashier: ['m.redeem', 'm.settings'],
  visitor: [],
};
export const permsOf = (u: User | null): Perm[] => (!u || !u.active ? [] : u.perms ?? ROLE_PERMS[u.role]);
export const can = (u: User | null, p: Perm) => permsOf(u).includes(p);

/* ---------- الاشتراك ---------- */
export type SubState = 'none' | 'active' | 'trial' | 'suspended' | 'cancelled' | 'expired' | 'upcoming';
export const subOf = (db: DB, storeId: ID): Subscription | undefined => db.subs.filter((s) => s.storeId === storeId).sort((a, b) => b.end - a.end || b.start - a.start)[0];
export const subState = (s: Subscription | undefined, now: number): SubState => {
  if (!s) return 'none';
  if (s.status === 'suspended' || s.status === 'cancelled') return s.status;
  if (s.end <= now) return 'expired';
  if (s.start > now) return 'upcoming';
  return s.status;
};
export const isPro = (db: DB, storeId: ID, now: number) => ['active', 'trial'].includes(subState(subOf(db, storeId), now));
export const entitled = (db: DB, storeId: ID, f: Feature, now: number) => {
  if (!isPro(db, storeId, now)) return false;
  const plan = db.plans.find((p) => p.id === subOf(db, storeId)?.planId);
  return !!plan?.features.includes(f);
};
export const storeListed = (s: Store) => s.status === 'active';

/* ---------- دورة حياة المحتوى ---------- */
export const lifecycle = (x: Moderated & { start?: number; end?: number }, now: number): Lifecycle => {
  if (x.pub === 'archived') return 'archived';
  if (x.mod !== 'approved') return x.mod;
  if (x.pub === 'ended' || (x.end !== undefined && x.end <= now)) return 'expired';
  if (x.pub === 'paused') return 'paused';
  if (x.start !== undefined && x.start > now) return 'scheduled';
  return x.start === undefined ? 'approved' : 'active';
};
export const claimed = (db: DB, offerId: ID) => db.coupons.filter((c) => c.offerId === offerId && c.status !== 'cancelled').length;
export const remaining = (db: DB, o: Offer) => Math.max(0, o.qty - claimed(db, o.id));

const live = (db: DB, storeId: ID) => { const s = db.stores.find((x) => x.id === storeId); return !!s && storeListed(s); };
export const productVisible = (db: DB, p: Product, now: number) => p.mod === 'approved' && p.pub === 'active' && live(db, p.storeId) && entitled(db, p.storeId, 'products', now);
export const offerVisible = (db: DB, o: Offer, now: number) => {
  if (lifecycle(o, now) !== 'active' || !live(db, o.storeId) || !entitled(db, o.storeId, 'offers', now)) return false;
  const p = o.productId ? db.products.find((x) => x.id === o.productId) : null;
  return !p || (p.stock === 'in' && p.pub !== 'archived');
};
export const offerPrice = (type: Offer['type'], before: number, value: number) => {
  const r = type === 'percent' ? before * (1 - value / 100) : type === 'amount' ? before - value : type === 'bogo' ? before : value;
  return Math.max(0, Math.round(r * 100) / 100);
};
export const discountOf = (o: Offer) => (o.type === 'bogo' ? 50 : o.before > 0 ? Math.round((1 - o.after / o.before) * 100) : 0);

/* ---------- الدوام ---------- */
const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const isOpen = (s: Store, now: number) => {
  if (s.closedUntil && s.closedUntil > now) return false;
  if (s.holidays.some((h) => h.date === dayKey(now))) return false;
  const d = new Date(now), fri = d.getDay() === 5, m = d.getHours() * 60 + d.getMinutes();
  const a = mins(fri ? s.hours.friOpen : s.hours.open), b = mins(fri ? s.hours.friClose : s.hours.close);
  return b > a ? m >= a && m < b : m >= a || m < b;
};

/* ---------- الكوبون ---------- */
/** كم كوبونًا بقي لهذا الزائر من هذا العرض، ضمن حد الزائر وعدد الكوبونات */
export const quotaOf = (db: DB, o: Offer, visitorId: ID) => { const taken = db.coupons.filter((c) => c.offerId === o.id && c.visitorId === visitorId && c.status !== 'cancelled').length; return { taken, limit: o.perVisitor, left: Math.max(0, Math.min(o.perVisitor - taken, remaining(db, o))) }; };
// An issued coupon still belongs to this visitor after global stock runs out.
export const usableOffer = (db:DB, o:Offer, now:number, visitorId?:ID) => {
  if(!visitorId || !entitled(db,o.storeId,'coupons',now))return remaining(db,o)>0;
  return quotaOf(db,o,visitorId).left>0 || db.coupons.some(c=>
    c.mallId===o.mallId && c.offerId===o.id && c.visitorId===visitorId &&
    c.status==='issued' && c.expiresAt>now);
};
export type ClaimError = 'hidden' | 'exhausted' | 'limit' | 'noCoupons';
export const canClaim = (db: DB, o: Offer | undefined, visitorId: ID, now: number): ClaimError | null => {
  if (!o || !offerVisible(db, o, now)) return 'hidden';
  if (!entitled(db, o.storeId, 'coupons', now)) return 'noCoupons';
  if (db.coupons.filter((c) => c.offerId === o.id && c.visitorId === visitorId && c.status !== 'cancelled').length >= o.perVisitor) return 'limit';
  if (remaining(db, o) <= 0) return 'exhausted';
  return null;
};
export type CouponState = 'ready' | 'used' | 'expired' | 'cancelled';
export const couponState = (c: Coupon, now: number): CouponState => (c.status === 'redeemed' ? 'used' : c.status === 'cancelled' ? 'cancelled' : c.expiresAt <= now ? 'expired' : 'ready');
/** الكوبون الصادر يبقى صالحًا حتى لو توقف الاشتراك بعده: وعد قُطع للزبون */
export const checkCoupon = (db: DB, code: string, u: User | null, now: number): { result: RedeemResult; coupon: Coupon | null } => {
  if (!u || !can(u, 'm.redeem') || !u.storeId) return { result: 'forbidden', coupon: null };
  const c = db.coupons.find((x) => x.code === code.trim().toUpperCase() && x.mallId === u.mallId) ?? null;
  if (!c) return { result: 'invalid', coupon: null };
  if (c.storeId !== u.storeId) return { result: 'wrong', coupon: null };
  const st = couponState(c, now);
  return { result: st === 'ready' ? 'valid' : st, coupon: c };
};

/* ---------- المال ---------- */
export const paidOf = (db: DB, invId: ID) => db.payments.filter((p) => p.invoiceId === invId).reduce((a, p) => a + p.amount, 0);
export type InvState = 'paid' | 'partial' | 'open' | 'overdue' | 'void';
export const invState = (db: DB, i: Invoice, now: number): InvState => {
  if (i.void) return 'void';
  const p = paidOf(db, i.id);
  return p >= i.amount ? 'paid' : i.due < now ? 'overdue' : p > 0 ? 'partial' : 'open';
};
export const dueOf = (db: DB, i: Invoice) => (i.void ? 0 : Math.max(0, i.amount - paidOf(db, i.id)));
export const balanceOf = (db: DB, storeId: ID) => db.invoices.filter((i) => i.storeId === storeId).reduce((a, i) => a + dueOf(db, i), 0);

/* ---------- ميزانية الذكاء الاصطناعي: مصدر واحد لكل الشاشات ---------- */
export interface Budget { spent: number; today: number; cap: number; daily: number; mallCap: number; platformLeft: number; ratio: number; state: 'ok' | 'warn' | 'blocked'; why: '' | 'monthly' | 'daily' | 'platform' | 'session' }
export const spentSince = (db: DB, t: number, mallId?: ID) => dollars(db.usage.filter((u) => u.at >= t && (!mallId || u.mallId === mallId)).reduce((a, u) => a + units(u.cost), 0));
/** المول شغّال: لم يوقفه صاحب المنصة، واشتراكه السنوي سارٍ */
export const mallLive = (m: Mall | undefined, now: number) => !!m && m.status === 'active' && m.saasEnd > now;
export const budgetOf = (db: DB, mall: Mall, cfg: AiConfig, now: number, session = 0, requestCost?: number): Budget => {
  const spent = spentSince(db, startOfMonth(now), mall.id), today = spentSince(db, startOfDay(now), mall.id), all = spentSince(db, startOfMonth(now));
  const mallCap = Math.min(cfg.monthly, mall.platformCap), platformLeft = dollars(units(db.platform.ceiling) - units(all));
  const model = ratesFor(db);
  // Dashboard: can even the smallest response fit? The actual request supplies its full quote.
  const cost = requestCost ?? (model ? price(model, baseTokens.input, baseTokens.output).cost : 0);
  const exceeds = (used: number, limit: number) =>
    !Number.isFinite(cost) || cost < 0 || !(units(limit) - units(used) >= units(cost)) || limit <= 0;
  const why = exceeds(all, db.platform.ceiling) ? 'platform' : exceeds(spent, mallCap) ? 'monthly'
    : exceeds(today, cfg.daily) ? 'daily' : exceeds(session, cfg.perSession) ? 'session' : '';
  const ratio = Math.max(mallCap ? spent / mallCap : 1, cfg.daily ? today / cfg.daily : 1);
  return { spent, today, cap: mallCap, daily: cfg.daily, mallCap, platformLeft, ratio, state: why ? 'blocked' : ratio * 100 >= cfg.warnAt ? 'warn' : 'ok', why };
};
