import type { AiConfig, Category, DB, Feature, ID, Loc, Mall, MallEvent, Offer, Product, Store, Txt, User } from '../src/domain/types';
import type { DirectoryEntry, Filters, PlanProposal, PublicAnswer, Unit } from './agent';

// Field allowlists for GET responses. Dates are epoch ms. Keys ending in Minor are integers.
type Rows<K extends keyof DB> = DB[K] extends (infer T)[] ? T : never;
type PublicStore = DirectoryEntry & Partial<Pick<Store, 'phone' | 'hours' | 'desc' | 'logo' | 'cover' | 'color'>>;
type ProductCard = Pick<Product, 'id' | 'storeId' | 'name' | 'image' | 'stock' | 'price' | 'serves'>;
type OfferCard = Pick<Offer, 'id' | 'storeId' | 'productId' | 'title' | 'type' | 'before' | 'after' | 'start' | 'end' | 'terms' | 'image'>;
type Metrics = { key: string; value: number; period: string; unit: 'count' | 'ratio' | 'USD' | 'ms' }[];
type Member = Pick<User, 'id' | 'name' | 'phone' | 'role' | 'active' | 'perms'>;
type Case = Pick<Rows<'tickets'>, 'id' | 'kind' | 'subject' | 'body' | 'status' | 'at' | 'replies'>;
type History = { id: ID; at: number; action: string; target: string; actor: string; reason: string }[];
type Review = { id: ID; kind: string; revision: string; status: string; reason: string; at: number };
type Summary = Pick<Mall, 'id' | 'name' | 'status' | 'saasStart' | 'saasEnd'>;
type MapData = {
  version: string; units: Unit[]; occupancy: { storeId: ID; unitId: ID }[]; entrances: Rows<'entrances'>[];
  facilities: Rows<'facilities'>[]; floors: Rows<'floors'>[]; zones: Rows<'zones'>[]
};
type Policy = Omit<AiConfig, 'mallId'>;
type Sub = Pick<Rows<'subs'>, 'id' | 'storeId' | 'planId' | 'start' | 'end' | 'status'> & { features: Feature[] };
type Invoice = Pick<Rows<'invoices'>, 'id' | 'no' | 'storeId' | 'subId' | 'desc' | 'amount' | 'issued' | 'due' | 'void'>;
type OwnCoupon = Pick<Rows<'coupons'>, 'id' | 'code' | 'storeId' | 'offerId' | 'issuedAt' | 'expiresAt' | 'status' | 'redeemedAt' | 'price'>;
type Log = Pick<Rows<'logs'>, 'id' | 'mallId' | 'at' | 'model' | 'inTok' | 'outTok' | 'cost' | 'ms' | 'status'>;
type Bulletin = Pick<Rows<'notices'>, 'id' | 'text' | 'at' | 'read' | 'link' | 'type'>;
export interface Slices {
  signInOptions: ('otp' | 'password')[]; self: Member & Pick<User, 'email' | 'notify'>; ownNotices: Bulletin[];
  mall: Pick<Mall, 'id' | 'name' | 'city' | 'color' | 'logo' | 'hours' | 'parking' | 'phone' | 'email' | 'timezone' | 'currency' | 'langs'>;
  languages: Mall['langs']; myPrivacy: Mall['privacy']; myLocation: Loc | null; myVisit: PlanProposal | null;
  mySavedRequest: Filters | null; myContext: Filters | null; agentOptions: Pick<Policy, 'enabled' | 'langs' | 'max'>;
  ownMessages: ({ messageId: ID; text: string; at: number; me: true } | (PublicAnswer & { at: number; me: false }))[];
  visibleCards: PublicAnswer['cards']; ownThreads: { id: ID; title: string; pinned: boolean; at: number }[];
  directory: DirectoryEntry[]; store: PublicStore; categories: Category[]; floors: MapData['floors']; map: MapData;
  facilities: MapData['facilities']; events: MallEvent[]; event: MallEvent;
  offer: OfferCard; product: ProductCard; visibleOffers: OfferCard[]; visibleProducts: ProductCard[]; todayOffers: OfferCard[];
  myQuota: { offerId: ID; left: number }[]; myCoupons: OwnCoupon[]; myFavorites: { stores: DirectoryEntry[]; products: ProductCard[]; offers: OfferCard[] };
  myRecent: { kind: 'store' | 'offer'; id: ID }[];
  shopSummary: Metrics; subscription: Sub | null; cashierStation: { storeId: ID; name: Txt };
  ownOffers: Offer[]; ownOffer: Offer; ownProduct: Product; ownProducts: Product[]; reviews: Review[];
  ownStore: Store; hours: Store['hours']; offerMetrics: Metrics; storeMetrics: Metrics; categoryDemand: Metrics;
  couponStates: Omit<OwnCoupon, 'code'>[]; attempts: Pick<Rows<'attempts'>, 'id' | 'at' | 'result'>[];
  ownCampaigns: Rows<'campaigns'>[]; ownTickets: Case[]; ownInvoices: Invoice[]; ownReceipts: Rows<'receipts'>[];
  storeTeam: Member[]; plans: Rows<'plans'>[]; mallSummary: Metrics; alerts: Bulletin[]; reviewQueue: Review[];
  diff: { reviewId: ID; changes: { field: string; before: string; after: string }[] }[];
  stores: Store[]; storeProfile: Store; owner: Pick<Member, 'id' | 'name' | 'phone'> | null; location: Unit | null;
  subscriptionState: string; counts: Metrics; published: (OfferCard | ProductCard)[]; holds: Review[];
  campaignQueue: Rows<'campaigns'>[]; rotation: Metrics; subscriptions: Sub[]; impact: Metrics; renewals: Case[];
  balances: { storeId: ID; dueMinor: number }[]; invoices: Invoice[]; payments: Rows<'payments'>[]; receipts: Rows<'receipts'>[];
  mallPolicy: Policy; effectiveLimits: Pick<Policy, 'monthly' | 'daily' | 'perSession'>;
  blockers: { storeId: ID; reason: string }[]; knowledge: Rows<'knowledge'>[]; versions: Review[]; unanswered: Rows<'unanswered'>[];
  redactedThreads: { id: ID; at: number; messages: { id: ID; me: boolean; redactedText: string }[] }[];
  reports: Pick<Rows<'reports'>, 'id' | 'convId' | 'status' | 'correction' | 'at'>[];
  zones: MapData['zones']; entrances: MapData['entrances']; qrs: Rows<'qrs'>[]; occupancy: MapData['occupancy'];
  mallMetrics: Metrics; demand: Metrics; mallTickets: Case[]; mallTeam: Member[]; mallAudit: History;
  privacy: Mall['privacy']; saasStatus: Summary;
  portfolio: Metrics; health: DB['platform']['services']; costs: Metrics; malls: Summary[]; contracts: Summary[];
  tenantSummary: Summary; flags: Mall['flags']; platformCap: number; branding: Mall['whiteLabel'];
  saasInvoices: Rows<'saas'>[]; saasPayments: Pick<Rows<'saas'>, 'id' | 'paidAt' | 'method' | 'ref'>[];
  maskedProviders: Pick<Rows<'providers'>, 'id' | 'name' | 'label' | 'keyMask' | 'conn' | 'enabled' | 'testedAt'>[]; modelRates: Rows<'models'>[];
  routing: Pick<DB['platform'], 'primary' | 'fallback' | 'autoFallback'>; ceiling: number;
  rates: Rows<'models'>[]; requestMetadata: Log[]; limits: Metrics; operators: Member[]; platformTickets: Case[]; platformAudit: History;
}
