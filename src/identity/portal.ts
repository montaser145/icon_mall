import type { Active } from './api';

export const portalOf = (s: Active) =>
  s.preview ? 'admin' : s.role === 'super' ? 'platform' : s.storeId ? 'shop' : 'admin';
export const home = (s: Active) =>
  portalOf(s) + '-' + (s.role === 'cashier' && s.permissions.includes('m.redeem') ? 'redeem' : 'home');
