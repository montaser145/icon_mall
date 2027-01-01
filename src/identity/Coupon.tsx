import { n, t } from '../i18n';
import type { Label } from './directoryTypes';
import { toLocal } from './mallTime';
import './coupon.css';
export type Quote = {
  title: Label;
  store: Label;
  storeId: string;
  terms: string;
  currency: string;
  expiresAt: number;
  priceMinor: number;
  quantity?: number;
  unitPriceMinor?: number;
  timezone: string;
};
export type Outcome = 'valid' | 'invalid' | 'cancelled' | 'expired' | 'used';
export const description = (result: Outcome) =>
  ({
    valid: t('صالح للصرف', 'Valid for redemption'),
    invalid: t('الكوبون غير معروف أو تابع لمحل آخر.', 'Unknown code or another store.'),
    used: t('تم صرف هذا الكوبون سابقاً', 'Already redeemed'),
    cancelled: t('كوبون ملغى', 'Cancelled'),
    expired: t('انتهت صلاحية الكوبون', 'Expired'),
  })[result];
export function PromiseDetails({ q }: { q: Quote }) {
  return (
    <div className="cp-details">
      <strong>
        <bdi>{n(q.store)}</bdi>
      </strong>
      <div className="cp-line">
        <b>
          <bdi>{n(q.title)}</bdi>
        </b>
        <bdi dir="ltr">
          {(q.priceMinor / 100).toFixed(2)} {q.currency}
        </bdi>
      </div>
      {q.quantity !== undefined && q.quantity > 1 && q.unitPriceMinor !== undefined && (
        <span>
          {t('الكمية × سعر الوحدة', 'Quantity × unit price')}{' '}
          <bdi dir="ltr">
            {q.quantity} × {(q.unitPriceMinor / 100).toFixed(2)} {q.currency}
          </bdi>
        </span>
      )}
      {q.terms && <span dir="auto">{q.terms}</span>}
      <small>
        {t('ينتهي بتوقيت المول', 'Expires, mall time')}{' '}
        <bdi dir="ltr">{toLocal(q.expiresAt, q.timezone).replace('T', ' ')}</bdi>
      </small>
    </div>
  );
}
