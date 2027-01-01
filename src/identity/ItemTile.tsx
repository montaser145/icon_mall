import type { ReactNode } from 'react';
import { left, n, num, t } from '../i18n';
import { money, stamp, type Data } from './catalogView';
import { Picture } from './picture';
import type { ShelfItem } from './shelf';

const DAY = 864e5;
const label = (d: Data) =>
  d.type === 'percent'
    ? t('خصم ', '') + d.value + '%' + t('', ' off')
    : d.type === 'bogo'
      ? t('1+1 مجانًا', '1+1 free')
      : d.type === 'bundle'
        ? t('باقة', 'Bundle')
        : d.type
          ? d.beforeMinor && d.priceMinor != null && d.beforeMinor > d.priceMinor
            ? t('وفّر ', 'Save ') + num((d.beforeMinor - d.priceMinor) / 100, 2) + ' ₪'
            : t('سعر خاص', 'Special price')
          : '';
/** The same offer card everywhere a visitor meets one. */
export function ItemTile({
  item: i,
  zone,
  asOf,
  children,
}: {
  item: ShelfItem;
  zone: string;
  asOf: number;
  children?: ReactNode;
}) {
  const d = i.data,
    tag = label(d);
  const more = d.desc || d.terms || d.phone || d.serves || d.end || d.qty;
  return (
    <article className="offer-card" data-item={i.id} data-kind={i.kind}>
      <div className="tile">
        {tag && <span className="tag">{tag}</span>}
        <span className="pic">
          <Picture image={d.image} names={[d.name, i.storeName]} />
        </span>
        <div className="tx">
          <h3>
            <bdi>{n(d.name)}</bdi>
          </h3>
          {i.kind !== 'profile' && (
            <span className="mute">
              <bdi>{n(i.storeName)}</bdi>
            </span>
          )}
          {d.priceMinor != null && (
            <span className="price n">
              <bdi dir="ltr">{money(d.priceMinor)} ₪</bdi>
              {!!d.beforeMinor && d.type !== 'bogo' && (
                <small>
                  <s>
                    <bdi dir="ltr">{money(d.beforeMinor)} ₪</bdi>
                  </s>
                </small>
              )}
            </span>
          )}
          {d.end && (
            <span className="stockline">
              <span className={d.end - asOf < DAY ? 'ending-today' : ''}>{left(d.end, asOf)}</span>
              {d.claimable && <span>{t('بكوبون', 'Coupon')}</span>}
            </span>
          )}
          {more && children && (
            <details className="tile-more">
              <summary>{t('التفاصيل', 'Details')}</summary>
              {d.desc && <p dir="auto">{d.desc}</p>}
              {d.terms && <p dir="auto">{d.terms}</p>}
              {d.serves && (
                <p>
                  {t('يكفي لأشخاص بعدد', 'Serves')} {d.serves}
                </p>
              )}
              {d.qty && (
                <p>
                  {t('الكمية', 'Quantity')} {d.qty} · {t('لكل زائر', 'Per visitor')} {d.perVisitor}
                </p>
              )}
              {d.end && (
                <p>
                  {t('حتى', 'Until')} {stamp(d.end, zone)}
                </p>
              )}
              {d.phone && (
                <a href={'tel:' + d.phone} dir="ltr">
                  {d.phone}
                </a>
              )}
            </details>
          )}
          {children && <div className="tile-acts">{children}</div>}
        </div>
      </div>
    </article>
  );
}
