/** ما يراه الزائر فعلًا. كل البوابات تعدّ من هنا، فلا يختلف رقم بين شاشتين. */
import { discountOf, usableOffer, isOpen, entitled, isPro, offerVisible, productVisible, remaining, storeListed, subOf } from './rules';
import type { AiConfig, Campaign, CampaignState, Card, DB, ID, Loc, Offer, Product, Store, Txt, VisitorState } from './types';

export const visibleOffers = (db: DB, mallId: ID, now: number): Offer[] => db.offers.filter((o) => o.mallId === mallId && offerVisible(db, o, now));
export const visibleProducts = (db: DB, mallId: ID, now: number): Product[] => db.products.filter((p) => p.mallId === mallId && productVisible(db, p, now));
export const listedStores = (db: DB, mallId: ID): Store[] => db.stores.filter((s) => s.mallId === mallId && storeListed(s));
/** عروض اليوم: كل ما يقدر الزائر يستخدمه الآن، والأقرب انتهاءً أولًا */
export const todayOffers = (db: DB, mallId: ID, now: number) => visibleOffers(db, mallId, now).sort((a, b) => a.end - b.end);

/* ---------- بطاقة قديمة في محادثة ---------- */
export type CardState = 'ok' | 'out' | 'gone';
export const cardState = (db: DB, c: Card, now: number, visitorId?: ID): CardState => {
  if (c.kind === 'store') { const s = db.stores.find((x) => x.id === c.id); return s && storeListed(s) ? 'ok' : 'gone'; }
  if (c.kind === 'product') { const p = db.products.find((x) => x.id === c.id); return !p || !productVisible(db, p, now) ? 'gone' : p.stock === 'out' ? 'out' : 'ok'; }
  const o = db.offers.find((x) => x.id === c.id);
  return !o || !offerVisible(db, o, now) ? 'gone' : !usableOffer(db,o,now,visitorId) ? 'out' : 'ok';
};

/* ---------- الحملات الممولة ---------- */
export const campaignState = (c: Campaign, now: number): CampaignState => (c.mod !== 'approved' ? c.mod : c.end <= now ? 'expired' : c.paused ? 'paused' : c.start > now ? 'scheduled' : 'active');
export const sponsorSlotOn = (db: DB, mallId: ID) => !!db.malls.find((m) => m.id === mallId)?.flags.sponsored && !!db.ai.find((a) => a.mallId === mallId)?.sponsored;
/** حملة تظهر فعلًا: الخانة مفتوحة، والحملة سارية، والعرض نفسه مؤهل وفيه كوبونات */
export const campaignLive = (db: DB, c: Campaign, now: number) => { const o = db.offers.find((x) => x.id === c.offerId); return sponsorSlotOn(db, c.mallId) && campaignState(c, now) === 'active' && !!o && offerVisible(db, o, now) && remaining(db, o) > 0; };
export const liveCampaigns = (db: DB, mallId: ID, now: number) => db.campaigns.filter((c) => c.mallId === mallId && campaignLive(db, c, now));
export const shownTimes = (db: DB, campaignId: ID, day?: string) => db.stats.filter((s) => s.type === 'spon' && s.ref === campaignId && (!day || s.d === day)).reduce((a, s) => a + s.n, 0);
/** دور عادل: الأقل ظهورًا اليوم، ثم الأقل ظهورًا كليًا */
export const nextCampaign = (db: DB, list: Campaign[], day: string) => [...list].sort((a, b) => shownTimes(db, a.id, day) - shownTimes(db, b.id, day) || shownTimes(db, a.id) - shownTimes(db, b.id) || a.id.localeCompare(b.id))[0];

/* ---------- لماذا لا يقترحه المساعد ---------- */
export type Blocker = '' | 'hidden-store' | 'sub' | 'plan' | 'excluded' | 'closed' | 'empty';
export const blockerOf = (db: DB, s: Store, cfg: AiConfig, now: number, visitorId?: ID): Blocker => {
  if (!storeListed(s)) return 'hidden-store';
  if (!isPro(db, s.id, now)) return 'sub';
  if (!entitled(db, s.id, 'ai', now)) return 'plan';
  if (cfg.hidden.includes(s.id)) return 'excluded';
  if (!isOpen(s,now)) return 'closed';
  const any = db.offers.some((o) => o.storeId === s.id && offerVisible(db, o, now) && usableOffer(db,o,now,visitorId)) || db.products.some((p) => p.storeId === s.id && productVisible(db, p, now) && p.stock === 'in');
  return any ? '' : 'empty';
};

/* ---------- ماذا يحدث لو توقف الاشتراك: محاكاة على نسخة، لا نص ثابت ---------- */
export interface Impact { offers: Offer[]; products: Product[]; campaigns: Campaign[]; coupons: number; ai: boolean; stays: Txt }
export const impactOf = (db: DB, storeId: ID, now: number): Impact => {
  const s = db.stores.find((x) => x.id === storeId)!, sub = subOf(db, storeId), after: DB = { ...db, subs: db.subs.map((x) => (x.id === sub?.id ? { ...x, status: 'suspended' } : x)) }, mine = <T extends { storeId: ID }>(l: T[]) => l.filter((x) => x.storeId === storeId);
  const keep = new Set([...visibleOffers(after, s.mallId, now), ...visibleProducts(after, s.mallId, now)].map((x) => x.id)), camp = new Set(liveCampaigns(after, s.mallId, now).map((c) => c.id));
  return { offers: mine(visibleOffers(db, s.mallId, now)).filter((o) => !keep.has(o.id)), products: mine(visibleProducts(db, s.mallId, now)).filter((p) => !keep.has(p.id)), campaigns: mine(liveCampaigns(db, s.mallId, now)).filter((c) => !camp.has(c.id)), coupons: db.coupons.filter((c) => c.storeId === storeId && c.status === 'issued' && c.expiresAt > now).length, ai: entitled(db, storeId, 'ai', now), stays: s.name };
};

/* ---------- المكان والطريق ---------- */
export interface Spot { floorId: ID; unit: number | null; label: Txt }
export const spotOf = (db: DB, l: Loc | null | undefined): Spot | null => {
  if (!l) return null;
  if (l.kind === 'store') { const s = db.stores.find((x) => x.id === l.id); return s ? { floorId: s.floorId, unit: s.unit, label: s.name } : null; }
  if (l.kind === 'floor') { const f = db.floors.find((x) => x.id === l.id); return f ? { floorId: f.id, unit: null, label: f.name } : null; }
  const x = (l.kind === 'qr' ? db.qrs : l.kind === 'entrance' ? db.entrances : db.zones).find((y) => y.id === l.id);
  return x ? { floorId: x.floorId, unit: null, label: x.name } : null;
};
export const visitorSpot = (db: DB, v: VisitorState) => spotOf(db, v.loc);
/** عند غياب الموقع نحسب من المدخل الرئيسي، ونقول ذلك */
export const defaultSpot = (db: DB, mallId: ID): Spot | null => { const e = db.entrances.find((x) => x.mallId === mallId && x.open) ?? db.entrances.find((x) => x.mallId === mallId); if (e) return { floorId: e.floorId, unit: null, label: e.name }; const f = db.floors.filter((x) => x.mallId === mallId).sort((a, b) => a.level - b.level)[0]; return f ? { floorId: f.id, unit: null, label: f.name } : null; };
const level = (db: DB, id: ID) => db.floors.find((f) => f.id === id)?.level ?? 0;
export const distance = (db: DB, from: Spot, s: Pick<Store, 'floorId' | 'unit'>) => Math.abs(level(db, from.floorId) - level(db, s.floorId)) * 10 + (from.floorId === s.floorId && from.unit !== null ? Math.min(9, Math.abs(from.unit - s.unit)) : 5);
export const bestDiscount = (l: Offer[]) => Math.max(0, ...l.map(discountOf));
