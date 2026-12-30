import type { Label } from './directoryTypes';
import { digits } from './api';
export type Plan = {
  id: string;
  name: Label;
  priceMinor: number;
  trialDays: number;
  months: number;
  remindDays: number;
  active: boolean;
  features: string[];
  revision: string;
};
export type Term = {
  id: string;
  planId: string | null;
  name: Label | null;
  start: number;
  end: number;
  trial: boolean;
  state: string;
  effective: boolean;
  features: string[];
  reason?: string;
  revision: string;
  renewed: boolean;
};
export type Receipt = {
  id: string;
  receiptId: string;
  number: string;
  amountMinor: number;
  at: number;
  method: string;
  actor: string;
  ref?: string;
  reason?: string;
  reverses: string | null;
};
export type Invoice = {
  id: string;
  number: string;
  issuer: string;
  party: string;
  description: string;
  amountMinor: number;
  paidMinor: number;
  issued: number;
  due: number;
  currency: string;
  revision: string;
  voidReason?: string;
  receipts: Receipt[];
  termId: string | null;
};
export type BillingData = {
  mall: {
    id: string;
    name: string;
    currency: string;
    timezone: string;
    annualMinor?: number;
    trialEnabled: boolean;
    active: boolean;
    saasEnd: number | null;
    revision: string;
  };
  stores: { name: string; id: string; active: boolean }[];
  storeId: string | null;
  terms: Term[];
  asOf: number;
  before: string | null;
  plans: Plan[];
  invoices: Invoice[];
};
export type Send = (op: string, body: object, revision?: string) => void;
export function minor(value: string) {
  const v = digits(value).trim().replace(/[٫,]/, '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return 0;
  const [main, frac = ''] = v.split('.');
  return Number(main) * 100 + Number(frac.padEnd(2, '0'));
}
export const numberOf = (form: FormData, field: string) => Number(digits(String(form.get(field))));
export const money = (v: number) => (v / 100).toFixed(2);
export const code = (n: string) => n.padStart(6, '0');
