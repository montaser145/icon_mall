import { t, n, getLang } from '../i18n';
import type { Label, Named } from './directoryTypes';
import './catalog.css';

export type Kind = 'product' | 'offer' | 'profile';
export type Product = Named & { priceMinor: number };
export type Data = {
  name: Label;
  image?: string;
  priceMinor?: number;
  catId?: string;
  keywords?: string[];
  serves?: number;
  productId?: string;
  beforeMinor?: number;
  type?: 'percent' | 'amount' | 'price' | 'bundle' | 'bogo';
  value?: number;
  start?: number;
  end?: number;
  terms?: string;
  claimable?: boolean;
  qty?: number;
  perVisitor?: number;
  desc?: string;
  phone?: string;
  color?: string;
};
export type Item = {
  id: string;
  kind: Kind;
  revision: string;
  candidate: Data;
  approved: Data | null;
  held: boolean;
  stock: 'in' | 'out';
  units: number | null;
  inventory?: { held: number; available: number | null } | null;
  productName?: Label;
  approvedProductName?: Label;
  priceChanged?: boolean;
  pub: string;
  state: string;
  storeName: string;
  history: { at: number; reason?: string; action: string; revision: number }[];
};
export type Snapshot = {
  profile: { id: string; state: string } | null;
  items: Item[];
  features: Kind[];
  categories: Named[];
  products: Product[];
  timezone: string;
  after: string | null;
  asOf: number;
};
export const money = (minor?: number) => (minor == null ? '' : (minor / 100).toFixed(2));
export const caption = (key: string) =>
  (
    ({
      product: t('منتج', 'Product'),
      offer: t('عرض', 'Offer'),
      profile: t('ملف المحل', 'Store profile'),
      approved: t('معتمد', 'Approved'),
      rejected: t('مرفوض', 'Rejected'),
      draft: t('مسودة', 'Draft'),
      pending: t('بانتظار الموافقة', 'Pending'),
      active: t('نشط', 'Active'),
      paused: t('متوقف', 'Paused'),
      ended: t('منتهٍ', 'Ended'),
      archived: t('مؤرشف', 'Archived'),
      submit: t('إرسال للمراجعة', 'Submitted'),
      withdraw: t('سحب', 'Withdrawn'),
      approve: t('موافقة', 'Approved'),
      reject: t('رفض', 'Rejected'),
      hold: t('تعليق إداري', 'On hold'),
      release: t('رفع التعليق', 'Released'),
      redeem: t('خصم المخزون عند صرف كوبون', 'Coupon stock deduction'),
      duplicate: t('نسخ', 'Duplicated'),
      in: t('متوفر', 'In stock'),
      out: t('نفد المخزون', 'Out of stock'),
      price: t('سعر خاص', 'Special price'),
      percent: t('خصم نسبي', 'Percentage'),
      amount: t('خصم ثابت', 'Fixed discount'),
      bundle: t('باقة', 'Bundle'),
      bogo: t('اشترِ واحدًا واحصل على الثاني مجانًا', 'Buy one, get one free'),
    }) as Record<string, string>
  )[key] ?? key;
export const stamp = (at: number, timezone: string) =>
  new Intl.DateTimeFormat(getLang() === 'ar' ? 'ar-PS' : 'en-GB', {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at);
export function Details({
  data: d,
  zone,
  staff = false,
  productName,
  categories,
}: {
  data: Data;
  zone: string;
  staff?: boolean;
  productName?: Label;
  categories?: Named[];
}) {
  return (
    <div className="cat-info">
      {d.image && <img loading="lazy" alt="" src={d.image} />}
      <strong dir="auto">{n(d.name)}</strong>
      {staff && d.name.ar !== d.name.en && (
        <small dir="auto">{getLang() === 'ar' ? d.name.en : d.name.ar}</small>
      )}
      {staff && productName && (
        <small>
          {t('المنتج المرتبط', 'Linked product')} · {n(productName)}
        </small>
      )}
      {d.catId &&
        categories?.filter((c) => c.id === d.catId).map((c) => <small key={c.id}>{n(c.name)}</small>)}
      {d.type && <span>{d.type === 'percent' ? d.value + '%' : caption(d.type)}</span>}
      {d.priceMinor != null && (
        <div className="cat-price" dir="ltr">
          {d.beforeMinor && d.type !== 'bogo' && <del>{money(d.beforeMinor)} ₪</del>}{' '}
          <b>{money(d.priceMinor)} ₪</b>
        </div>
      )}
      {staff && d.type && d.type !== 'bogo' && !d.productId && (
        <small>
          {t('السعر الأصلي أدخله المحل وغير مرتبط بمنتج معتمد.', 'The regular price was typed by the store, not taken from an approved product.')}
        </small>
      )}
      {d.desc && <p dir="auto">{d.desc}</p>}
      {d.phone && (
        <a href={'tel:' + d.phone} dir="ltr">
          {d.phone}
        </a>
      )}
      {d.serves && (
        <span>
          {t('يكفي لأشخاص بعدد', 'Serves')} {d.serves}
        </span>
      )}
      {d.terms && <p dir="auto">{d.terms}</p>}
      {d.start && staff && (
        <small>
          {t('من', 'From')} {stamp(d.start, zone)}
        </small>
      )}
      {d.end && (
        <small>
          {t('حتى', 'Until')} {stamp(d.end, zone)}
        </small>
      )}
      {d.qty && (
        <small>
          {t('الكمية', 'Quantity')} {d.qty} · {t('لكل زائر', 'Per visitor')} {d.perVisitor}
        </small>
      )}
      {staff && d.keywords?.length ? <small>{d.keywords.join(' · ')}</small> : null}
      {staff && d.color && <small>{d.color}</small>}
    </div>
  );
}
