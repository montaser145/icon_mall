import { description, type Outcome } from './Coupon';
import { n, num, t, when } from '../i18n';
import type { Label } from './directoryTypes';
import { Badge, Rows } from './parts';
import './catalog.css';
export type Summary = {
  issued: number;
  redeemed: number;
  expired: number;
  cancelled: number;
  recent: {
    at: string;
    operation: string;
    outcome: Outcome;
    by: string;
    title?: Label | null;
    priceMinor?: number | null;
    currency?: string | null;
  }[];
};
export default function CouponActivity({ data }: { data: Summary }) {
  const figures: [string, number][] = [
    [t('صدرت', 'Issued'), data.issued],
    [t('صُرفت', 'Redeemed'), data.redeemed],
    [t('أُلغيت', 'Cancelled'), data.cancelled],
    [t('انتهت', 'Expired'), data.expired],
  ];
  return (
    <>
      <div className="stats">
        {figures.map(([label, v]) => (
          <div className="stat" key={label}>
            <b className="n">{num(v)}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <h2>{t('آخر العمليات', 'Latest activity')}</h2>
      {!data.recent.length && (
        <div className="empty">
          <p>{t('لا توجد عمليات بعد.', 'No activity yet.')}</p>
        </div>
      )}
      <div className="cat-grid">
        {data.recent.map((r, i) => (
          <article className="cat-panel" key={i}>
            <h3 dir="auto">{r.title ? n(r.title) : t('كوبون', 'Coupon')}</h3>
            <Rows
              rows={[
                [
                  t('السعر', 'Price'),
                  r.title && (
                    <bdi dir="ltr">
                      {((r.priceMinor ?? 0) / 100).toFixed(2)} {r.currency}
                    </bdi>
                  ),
                ],
                [t('العملية', 'Action'), r.operation === 'check' ? t('تحقّق', 'Check') : t('صرف', 'Redeem')],
                [
                  t('النتيجة', 'Result'),
                  <Badge key="r" tone={r.outcome === 'valid' ? 'good' : ''}>
                    {r.operation === 'redeem' && r.outcome === 'valid'
                      ? t('تم الصرف', 'Redeemed')
                      : description(r.outcome)}
                  </Badge>,
                ],
                [t('مين', 'By'), <bdi key="b">{r.by}</bdi>],
                [t('متى', 'When'), when(Date.parse(r.at))],
              ]}
            />
          </article>
        ))}
      </div>
    </>
  );
}
