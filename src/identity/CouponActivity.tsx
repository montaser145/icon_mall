import { description, type Outcome } from './Coupon';
import { getLang, t } from '../i18n';
export type Summary = {
  issued: number;
  redeemed: number;
  expired: number;
  cancelled: number;
  recent: { at: string; operation: string; outcome: Outcome }[];
};
export default function CouponActivity({ data }: { data: Summary }) {
  return (
    <section className="cp-shell">
      <div className="cp-card">
        <div className="cp-summary">
          <div>
            {t('صدرت', 'Issued')}
            <b>{data.issued}</b>
          </div>
          <div>
            {t('صُرفت', 'Redeemed')}
            <b>{data.redeemed}</b>
          </div>
          <div>
            {t('أُلغيت', 'Cancelled')}
            <b>{data.cancelled}</b>
          </div>
          <div>
            {t('انتهت', 'Expired')}
            <b>{data.expired}</b>
          </div>
        </div>
        <h2>{t('آخر العمليات', 'Latest activity')}</h2>
        {!data.recent.length && <p>{t('لا توجد عمليات بعد.', 'No activity yet.')}</p>}
        {data.recent.map((r, i) => (
          <div key={i}>
            <b>{r.operation === 'check' ? t('تحقّق', 'Check') : t('صرف', 'Redeem')}</b> ·{' '}
            {r.operation === 'redeem' && r.outcome === 'valid'
              ? t('تم الصرف', 'Redeemed')
              : description(r.outcome)}
            <div>
              <small>{new Date(r.at).toLocaleString(getLang())}</small>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
