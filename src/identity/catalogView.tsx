import { t, n, getLang } from '../i18n';
import type { Label, Named } from './directoryTypes';
import { Badge, Rows } from './parts';
import { Picture } from './picture';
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
  history: { at: number; reason?: string; action: string; revision: number }[] | null;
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
  new Intl.DateTimeFormat(getLang() === 'ar' ? 'ar-u-nu-latn-ca-gregory' : 'en-GB', {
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
  const category = categories?.find((c) => c.id === d.catId);
  return (
    <div className="cat-info">
      <div className="cat-name">
        <span className="cat-pic">
          <Picture image={d.image} names={[d.name, productName]} w={80} />
        </span>
        <div>
          <strong>{n(d.name)}</strong>
          {staff && d.name.ar !== d.name.en && (
            <small dir="auto">{getLang() === 'ar' ? d.name.en : d.name.ar}</small>
          )}
        </div>
      </div>
      {d.desc && <p dir="auto">{d.desc}</p>}
      <Rows
        rows={[
          [
            t('السعر', 'Price'),
            d.priceMinor != null && (
              <span className="cat-price">
                {!!d.beforeMinor && d.type !== 'bogo' && <del dir="ltr">{money(d.beforeMinor)} ₪</del>}
                <b dir="ltr">{money(d.priceMinor)} ₪</b>
              </span>
            ),
          ],
          [
            t('نوع العرض', 'Offer type'),
            d.type && <Badge tone="warn">{d.type === 'percent' ? d.value + '%' : caption(d.type)}</Badge>,
          ],
          [t('المنتج المرتبط', 'Linked product'), staff && productName && n(productName)],
          [t('الفئة', 'Category'), category && n(category.name)],
          [t('يكفي لأشخاص بعدد', 'Serves'), d.serves],
          [t('من', 'From'), staff && d.start && stamp(d.start, zone)],
          [t('حتى', 'Until'), d.end && stamp(d.end, zone)],
          [t('الكمية', 'Quantity'), d.qty],
          [t('لكل زائر', 'Per visitor'), d.qty && d.perVisitor],
          [
            t('الهاتف', 'Phone'),
            d.phone && (
              <a href={'tel:' + d.phone} dir="ltr">
                {d.phone}
              </a>
            ),
          ],
          [
            t('لون الواجهة', 'Front colour'),
            staff && d.color && (
              <span
                style={{ display: 'inline-block', width: 34, height: 20, background: d.color }}
                role="img"
                aria-label={d.color}
              />
            ),
          ],
          [t('كلمات البحث', 'Keywords'), staff && d.keywords?.join(' · ')],
        ]}
      />
      {d.terms && <p dir="auto">{d.terms}</p>}
      {staff && d.type && d.type !== 'bogo' && !d.productId && (
        <small>
          {t(
            'السعر الأصلي أدخله المحل وغير مرتبط بمنتج معتمد.',
            'The regular price was typed by the store, not taken from an approved product.',
          )}
        </small>
      )}
    </div>
  );
}
