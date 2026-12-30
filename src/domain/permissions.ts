export type Role = 'super' | 'admin' | 'finance' | 'moderator' | 'owner' | 'employee' | 'cashier' | 'visitor';
export type Perm =
  | 'dashboard' | 'stores' | 'categories' | 'moderation' | 'campaigns' | 'content' | 'subs' | 'finance' | 'ai' | 'knowledge' | 'convs'
  | 'structure' | 'reports' | 'staff' | 'audit' | 'settings'
  | 'm.dashboard' | 'm.store' | 'm.products' | 'm.offers' | 'm.coupons' | 'm.redeem' | 'm.billing' | 'm.analytics' | 'm.staff' | 'm.settings'
  | 'platform';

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

// A custom grant may restrict a role, never expand it.
export function effectivePermissions(role: Role, custom?: Perm[] | null): Perm[] {
  return ROLE_PERMS[role].filter((p) => custom == null || custom.includes(p));
}
