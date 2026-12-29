import type { Perm, ID } from '../src/domain/types';
import type { Result } from './commands';
import type { Slices } from './projections';

// GET /v1/views/{key}. Slice names denote filtered projections, never raw DB tables.
type Gate = Perm | 'visitor' | 'self' | 'public';
const view = <S extends keyof Slices>(gate: Gate, ...slices: S[]) => ({ gate, slices });
const v = <S extends keyof Slices>(...slices: S[]) => view('visitor', ...slices);
const p = <S extends keyof Slices>(...slices: S[]) => view('platform', ...slices);
const account = { inbox: view('self', 'ownNotices'), account: view('self', 'self') };
export const views = {
  login: view('public', 'signInOptions'),
  'v-home': v('mall', 'todayOffers', 'events', 'myVisit'),
  'v-chat': v('agentOptions', 'ownMessages', 'visibleCards', 'myContext', 'myVisit', 'mySavedRequest', 'myLocation'),
  'v-history': v('ownThreads'), 'v-offers': v('todayOffers', 'categories', 'myQuota'),
  'v-offer': v('offer', 'store', 'myQuota', 'myCoupons'), 'v-stores': v('directory', 'categories', 'floors', 'map'),
  'v-store': v('store', 'visibleProducts', 'visibleOffers', 'myFavorites'),
  'v-product': v('product', 'store', 'visibleOffers'), 'v-event': v('event', 'floors'),
  'v-way': v('store', 'map', 'myLocation', 'myVisit'), 'v-tour': v('map', 'directory', 'myLocation', 'myVisit'),
  'v-coupons': v('myCoupons', 'directory'), 'v-saved': v('myFavorites', 'myRecent'),
  'v-info': v('mall', 'events', 'facilities'), 'v-settings': v('myPrivacy', 'languages', 'mySavedRequest'),
  'shop-home': view('m.dashboard', 'shopSummary', 'subscription'),
  'shop-redeem': view('m.redeem', 'cashierStation'),
  'shop-offers': view('m.offers', 'ownOffers', 'subscription'),
  'shop-offer': view('m.offers', 'ownOffer', 'ownProducts', 'reviews', 'offerMetrics'),
  'shop-product': view('m.products', 'ownProduct', 'categories', 'reviews'),
  'shop-products': view('m.products', 'ownProducts', 'categories'),
  'shop-coupons': view('m.coupons', 'couponStates', 'attempts'),
  'shop-campaigns': view('m.offers', 'ownCampaigns', 'ownOffers'),
  'shop-reports': view('m.analytics', 'storeMetrics', 'categoryDemand'),
  'shop-store': view('m.store', 'ownStore', 'hours', 'floors', 'reviews'),
  'shop-billing': view('m.billing', 'plans', 'subscription', 'ownInvoices', 'ownReceipts'),
  'shop-staff': view('m.staff', 'storeTeam'), 'shop-support': view('m.settings', 'ownTickets'),
  'shop-inbox': account.inbox, 'shop-account': account.account,
  'admin-home': view('dashboard', 'mallSummary', 'alerts'),
  'admin-moderation': view('moderation', 'reviewQueue', 'diff'),
  'admin-stores': view('stores', 'stores', 'categories', 'floors'),
  'admin-store': view('stores', 'storeProfile', 'owner', 'location', 'subscriptionState'),
  'admin-categories': view('categories', 'categories', 'counts'),
  'admin-content': view('content', 'published', 'holds'),
  'admin-campaigns': view('campaigns', 'campaignQueue', 'rotation'),
  'admin-subs': view('subs', 'plans', 'subscriptions', 'impact', 'renewals'),
  'admin-finance': view('finance', 'balances', 'invoices', 'payments', 'receipts'),
  'admin-ai': view('ai', 'mallPolicy', 'effectiveLimits', 'blockers'),
  'admin-knowledge': view('knowledge', 'knowledge', 'versions', 'unanswered', 'events'),
  'admin-convs': view('convs', 'redactedThreads', 'reports'),
  'admin-structure': view('structure', 'floors', 'zones', 'entrances', 'facilities', 'qrs', 'map', 'occupancy'),
  'admin-reports': view('reports', 'mallMetrics', 'demand'),
  'admin-support': view('settings', 'mallTickets'), 'admin-staff': view('staff', 'mallTeam'),
  'admin-audit': view('audit', 'mallAudit'), 'admin-settings': view('settings', 'mall', 'privacy', 'saasStatus'),
  'admin-inbox': account.inbox, 'admin-account': account.account,
  'platform-home': p('portfolio', 'health', 'costs'), 'platform-malls': p('malls', 'contracts'),
  'platform-mall': p('tenantSummary', 'flags', 'platformCap', 'branding'),
  'platform-billing': p('contracts', 'saasInvoices', 'saasPayments'),
  'platform-ai': p('maskedProviders', 'modelRates', 'routing', 'ceiling'),
  'platform-usage': p('costs', 'rates', 'requestMetadata', 'limits'), 'platform-users': p('operators'),
  'platform-health': p('health'), 'platform-support': p('platformTickets'),
  'platform-audit': p('platformAudit'), 'platform-inbox': account.inbox, 'platform-account': account.account,
} as const;
export type Page = keyof typeof views;
export type Query = {
  id?: ID; q?: string; from?: number; to?: number; categoryId?: ID; floorId?: ID;
  open?: boolean; cursor?: string; limit?: number; lang?: 'ar' | 'en'
};
export type ReadPort = {
  [P in Page]: (query: Query, signal?: AbortSignal) => Promise<Result<{
    revision: string; asOf: number; nextCursor?: string;
    data: { [K in typeof views[P]['slices'][number]]: Slices[K] }
  }>>
};
