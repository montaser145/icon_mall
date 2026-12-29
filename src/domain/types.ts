export type ID = string;
export interface Txt { ar: string; en: string }
export type Role = 'super' | 'admin' | 'finance' | 'moderator' | 'owner' | 'employee' | 'cashier' | 'visitor';
export type Perm =
  | 'dashboard' | 'stores' | 'categories' | 'moderation' | 'campaigns' | 'content' | 'subs' | 'finance' | 'ai' | 'knowledge' | 'convs'
  | 'structure' | 'reports' | 'staff' | 'audit' | 'settings'
  | 'm.dashboard' | 'm.store' | 'm.products' | 'm.offers' | 'm.coupons' | 'm.redeem' | 'm.billing' | 'm.analytics' | 'm.staff' | 'm.settings'
  | 'platform';

/** حالة المراجعة: منفصلة عن حالة النشر وعن توفر المنتج */
export type Moderation = 'draft' | 'pending' | 'approved' | 'rejected';
export type Publication = 'active' | 'paused' | 'ended' | 'archived';
/** الحالة المعروضة، تُحسب من الحالتين والوقت */
export type Lifecycle = 'draft' | 'pending' | 'approved' | 'rejected' | 'scheduled' | 'active' | 'paused' | 'expired' | 'archived';

export interface Hours { open: string; close: string; friOpen: string; friClose: string }
export interface Mall {
  id: ID; name: Txt; city: Txt; status: 'active' | 'suspended'; color: string; logo: string; hours: Hours; currency: string; timezone: string;
  langs: ('ar' | 'en')[]; parking: Txt; phone: string; email: string; saasStart: number; saasEnd: number; annualFee: number;
  platformCap: number; flags: Record<string, boolean>; whiteLabel: { appName: string; hideBrand: boolean };
  notify: Record<string, boolean>; privacy: { keepDays: number; anonymize: boolean };
}
export interface AiConfig {
  mallId: ID; enabled: boolean; langs: ('ar' | 'en')[]; style: 'dialect' | 'formal' | 'short'; max: number;
  preferNear: boolean; fairRotation: boolean; suggestDirectory: boolean; sponsored: boolean; hidden: ID[];
  monthly: number; daily: number; perSession: number; warnAt: number;
}
export interface Floor { id: ID; mallId: ID; level: number; name: Txt }
export interface Zone { id: ID; mallId: ID; floorId: ID; name: Txt }
export interface Entrance { id: ID; mallId: ID; floorId: ID; name: Txt; open: boolean }
export type FacilityType = 'wc' | 'prayer' | 'atm' | 'elevator' | 'parking' | 'nursing' | 'service' | 'wheelchair';
export interface Facility { id: ID; mallId: ID; floorId: ID; type: FacilityType; name: Txt; note: Txt; active: boolean }
export interface QrSpot { id: ID; mallId: ID; floorId: ID; name: Txt; zone: string; enabled: boolean }
export interface Category { id: ID; mallId: ID; name: Txt; icon: string; parentId: ID | null; order: number; active: boolean; keywords: string }
export type StoreStatus = 'pending' | 'active' | 'suspended' | 'archived';
export interface StoreProfile { name: Txt; desc: Txt; phone: string; color: string; logo: string; cover: string }
export interface Holiday { id: ID; date: string; name: string }
export interface Store extends StoreProfile {
  id: ID; mallId: ID; catId: ID; floorId: ID; unit: number; way: Txt; status: StoreStatus; ownerId: ID | null;
  hours: Hours; holidays: Holiday[]; closedUntil: number | null; closedNote: string; createdAt: number;
  patchAt?:number; patch: Partial<StoreProfile> | null; move: { floorId: ID; unit: number; note: string; at?:number } | null;
}
export interface User { id: ID; name: string; phone: string; email: string; role: Role; mallId: ID | null; storeId: ID | null; active: boolean; perms: Perm[] | null; createdAt: number; notify: Record<string, boolean>; pw?: string }
export interface Version { at: number; by: string; note: string; data: Record<string, unknown> }
export interface Moderated { mod: Moderation; pub: Publication; reason: string; patch: Record<string, unknown> | null; versions: Version[]; updatedAt: number; hold?: boolean }
export interface Product extends Moderated { serves?: number; id: ID; mallId: ID; storeId: ID; name: Txt; catId: ID; price: number; image: string; stock: 'in' | 'out'; keywords: string }
export type OfferType = 'percent' | 'amount' | 'price' | 'bundle' | 'bogo';
export interface Offer extends Moderated {
  id: ID; mallId: ID; storeId: ID; productId: ID | null; title: Txt; type: OfferType; value: number; before: number; after: number;
  start: number; end: number; terms: Txt; qty: number; perVisitor: number; image: string;
}
export interface Coupon { id: ID; code: string; mallId: ID; storeId: ID; offerId: ID; visitorId: ID; issuedAt: number; expiresAt: number; status: 'issued' | 'redeemed' | 'cancelled'; redeemedAt: number | null; redeemedBy: ID | null; price: number }
export type RedeemResult = 'valid' | 'invalid' | 'used' | 'expired' | 'cancelled' | 'wrong' | 'forbidden';
export interface Attempt { id: ID; mallId: ID; storeId: ID; code: string; couponId: ID | null; result: RedeemResult; by: ID; at: number }
export type Feature = 'profile' | 'products' | 'offers' | 'coupons' | 'ai' | 'analytics';
export interface Plan { id: ID; mallId: ID; name: Txt; price: number; months: number; features: Feature[]; active: boolean; trialDays: number; remindDays: number }
export type SubStatus = 'active' | 'trial' | 'suspended' | 'cancelled';
export interface Subscription { id: ID; mallId: ID; storeId: ID; planId: ID; start: number; end: number; status: SubStatus; log: { at: number; by: string; what: string }[] }
export interface Invoice { id: ID; no: string; mallId: ID; storeId: ID; subId: ID | null; desc: string; amount: number; issued: number; due: number; void: boolean }
export interface Payment { id: ID; mallId: ID; storeId: ID; invoiceId: ID; amount: number; method: 'cash' | 'bank'; ref: string; at: number; by: ID; reversedBy: ID | null; reverses: ID | null; reason: string }
/** سند ثابت: لا يعدّل ولا يحذف بعد إصداره */
export interface Receipt { readonly id: ID; readonly no: string; readonly mallId: ID; readonly storeId: ID; readonly paymentId: ID; readonly invoiceNo: string; readonly amount: number; readonly method: 'cash' | 'bank'; readonly ref: string; readonly at: number; readonly by: string; readonly kind: 'receipt' | 'reversal' }
export interface Card { quoted?:number; kind: 'offer' | 'product' | 'store'; id: ID; sponsored: boolean }
export interface Msg { visitRevision?:string; requestBudget?:number; requestPeople?:number; positions?: number[]; minimum?: number; id: ID; me: boolean; text: string; at: number; cards: Card[]; steps: string[]; chips: string[]; cost: number; failed?: boolean; cancelled?: boolean; source?: string; reported?: boolean; /** لا توصية مؤهلة: نعرض زر الدليل */ browse?: boolean; directoryCategory?: ID; /** نحتاج موقع الزائر لترتيب أدق */ needLoc?: boolean }
export interface ChatCtx { excluded?: string[]; results?: Card[]; focus?: number; people?: number; strict?: boolean; minPrice?: number; floor?: number; offersOnly?: boolean; q: string; catId: ID | null; budget: number }
export interface Conversation { pinned?: boolean; memorySince?: number; id: ID; mallId: ID; visitorId: ID; at: number; catId: ID | null; qrId: ID | null; lang: 'ar' | 'en'; msgs: Msg[]; ctx?: ChatCtx | null; loc?: Loc | null }
export interface Report { id: ID; mallId: ID; convId: ID; question: string; answer: string; note: string; status: 'open' | 'resolved'; at: number; correction: string }
export interface Unanswered { id: ID; mallId: ID; q: string; count: number; status: 'open' | 'answered' | 'absent'; at: number }
export interface Knowledge { id: ID; mallId: ID; type: 'mall' | 'faq' | 'custom' | 'store' | 'facility' | 'event'; q: string; a: Txt; keywords: string; status: 'draft' | 'published'; versions: { at: number; by: string; a: Txt }[]; updatedAt: number }
export interface MallEvent { id: ID; mallId: ID; floorId: ID; title: Txt; desc: Txt; start: number; end: number; active: boolean }
/** تجميع يومي للماضي، وصف لكل سؤال جديد */
export interface Usage { visitorId?: ID; conversationId?: ID; rates?: Pick<Model, 'inPrice' | 'outPrice'>; id: ID; mallId: ID; at: number; cost: number; n: number; blocked: number; model: string; inTok: number; outTok: number; convs: number; visitors: number }
export interface AiLog { id: ID; mallId: ID; at: number; model: string; inTok: number; outTok: number; cost: number; ms: number; status: 'ok' | 'fallback' | 'blocked' | 'failed' }
export interface Campaign { id: ID; mallId: ID; storeId: ID; offerId: ID; start: number; end: number; mod: 'pending' | 'approved' | 'rejected'; paused: boolean; reason: string; note: string; by: string; createdAt: number }
export type CampaignState = 'pending' | 'rejected' | 'scheduled' | 'active' | 'paused' | 'expired';
export interface Notice { id: ID; mallId: ID | null; to: 'admin' | 'platform' | ID; type: string; text: Txt; at: number; read: boolean; link: string }
export type StatType = 'view' | 'ai' | 'visit' | 'claim' | 'redeem' | 'search' | 'scan' | 'ask' | 'miss' | 'term' | 'spon' | 'eligible' | 'selected' | 'planned';
/** ملخص يومي، n عدد المرات */
export interface Stat { d: string; mallId: ID; type: StatType; ref: ID; n: number }
export interface Audit { id: ID; mallId: ID | null; by: string; role: Role; action: string; entity: string; entityId: ID; before: string; after: string; reason: string; at: number }
export interface Ticket { id: ID; mallId: ID | null; storeId: ID | null; from: string; to: 'admin' | 'platform'; kind: 'support' | 'complaint' | 'upgrade' | 'renewal'; subject: string; body: string; status: 'open' | 'done'; at: number; replies: { by: string; text: string; at: number }[] }
/** مكان الزائر: من مسح QR أو من اختياره، بلا GPS */
export interface Loc { kind: 'qr' | 'entrance' | 'zone' | 'floor' | 'store'; id: ID }
export interface VisitorState { journey?: import("./visit").Visit; savedRequest?: ChatCtx; id: ID; mallId: ID; favStores: ID[]; favProducts: ID[]; favOffers: ID[]; searchesClearedAt?: number; recent: { kind: 'store' | 'offer'; id: ID }[]; convId: ID | null; qrId: ID | null; loc: Loc | null; spent: number }
export interface SaasInvoice { id: ID; no: string; mallId: ID; amount: number; issued: number; due: number; paidAt: number | null; method: string; ref: string }
export type Conn = 'untested' | 'ok' | 'failed' | 'unavailable';
export interface Provider { id: ID; name: string; label: string; keyMask: string; conn: Conn; testedAt: number | null; enabled: boolean; simulate: 'ok' | 'failed' | 'unavailable' }
export interface Model { id: string; providerId: ID; name: string; inPrice: number; outPrice: number; speed: number }
export interface Platform { primary: string; fallback: string; ceiling: number; autoFallback: boolean; services: { id: string; name: Txt; status: 'up' | 'slow' | 'down'; ms: number }[] }
export interface DB {
  v: number; seq: number; offset: number; malls: Mall[]; ai: AiConfig[]; floors: Floor[]; zones: Zone[]; entrances: Entrance[]; facilities: Facility[]; qrs: QrSpot[];
  categories: Category[]; stores: Store[]; users: User[]; products: Product[]; offers: Offer[]; coupons: Coupon[]; attempts: Attempt[]; plans: Plan[]; subs: Subscription[];
  invoices: Invoice[]; payments: Payment[]; receipts: Receipt[]; convs: Conversation[]; reports: Report[]; unanswered: Unanswered[]; knowledge: Knowledge[]; events: MallEvent[];
  usage: Usage[]; logs: AiLog[]; campaigns: Campaign[]; notices: Notice[]; stats: Stat[]; audit: Audit[]; tickets: Ticket[]; visitors: VisitorState[]; saas: SaasInvoice[]; providers: Provider[]; models: Model[]; platform: Platform;
}
