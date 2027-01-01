import { useEffect, useRef, useState } from 'react';
import { AddStop, type Journey } from './Journey';
import { Icon } from '../ui/art';
import { n, t } from '../i18n';
import { caption } from './catalogView';
import { ItemTile } from './ItemTile';
import { useImpressions, useShelf } from './shelf';

export default function VisitorCatalog({
  base,
  storeId,
  j,
  expired,
}: {
  base: string;
  j: Journey;
  storeId: string;
  expired: () => void;
}) {
  const [term, search] = useState(''),
    [q, filter] = useState(''),
    [kind, pick] = useState(storeId ? '' : 'offer');
  const [stack, move] = useState<string[]>([]);
  const query = new URLSearchParams({
    ...(storeId ? { storeId } : {}),
    ...(kind ? { kind } : {}),
    q,
    after: stack.at(-1) ?? '',
  });
  if (!stack.length) query.delete('after');
  const { page, failure, reload } = useShelf(base + '/catalog?' + query, expired);
  // With no offer running, the page opens on everything the stores sell.
  const first = useRef(!storeId);
  useEffect(() => {
    if (!page || !first.current) return;
    first.current = false;
    if (!page.items.length) pick('');
  }, [page]);
  const grid = useRef<HTMLDivElement>(null);
  useImpressions(base, page, grid);
  const store = storeId && page?.items[0]?.storeName;
  return (
    <section className="vw offer-browser">
      <div className="row between v-title">
        <h1 dir="auto">
          {storeId
            ? store
              ? n(store)
              : t('شو عند المحل؟', 'In this store')
            : t('شو عليه خصم؟', 'What is on offer?')}
        </h1>
        {storeId && (
          <span className="row">
            <a href={'#v-map/' + storeId} className="btn dark">
              {t('موقع المحل', 'Store location')}
            </a>
            <a href="#v-catalog" className="btn">
              {t('كل المحلات', 'All stores')}
            </a>
          </span>
        )}
      </div>
      <form
        className="v-search"
        onSubmit={(e) => {
          e.preventDefault();
          move([]);
          filter(term.trim());
          reload();
        }}
      >
        <input
          type="search"
          maxLength={100}
          aria-label={t('بحث في الكتالوج', 'Search catalog')}
          placeholder={t('ابحث باسم العرض أو المحل', 'Product, offer or store')}
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        <button aria-label={t('بحث', 'Search')}>
          <Icon k="search" />
        </button>
      </form>
      <div className="tabs" role="group" aria-label={t('نوع المحتوى', 'Content')}>
        {['offer', 'product', 'profile', ''].map((k) => (
          <button
            type="button"
            aria-pressed={k === kind}
            key={k}
            onClick={() => {
              pick(k);
              move([]);
            }}
          >
            {k === 'offer'
              ? t('العروض', 'Offers')
              : k === 'product'
                ? t('المنتجات', 'Products')
                : k
                  ? caption(k)
                  : t('الكل', 'All')}
          </button>
        ))}
      </div>
      {failure && (
        <div role="alert" className="v-alert">
          {failure}{' '}
          <button className="btn sm" onClick={reload}>
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      )}
      {!page ? (
        !failure && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
      ) : (
        <>
          {!page.items.length && (
            <div className="empty">
              <h2 role="status">{t('لا توجد نتائج متاحة حاليًا.', 'Nothing available right now.')}</h2>
              <a href="#v-stores" className="btn dark">
                {t('تصفّح الدليل', 'Browse directory')}
              </a>
            </div>
          )}
          <div className="tiles" ref={grid}>
            {page.items.map((i) => (
              <ItemTile key={i.id} item={i} zone={page.timezone} asOf={page.asOf}>
                {i.data.claimable && (
                  <a className="btn main sm cp-claim" href={'#v-coupons/' + i.id}>
                    {t('خذ الكوبون', 'Claim coupon')}
                  </a>
                )}
                {i.kind !== 'profile' && (
                  <AddStop j={j} add={[{ source: 'catalog', storeId: i.storeId, itemId: i.id }]} />
                )}
                <a href={'#v-map/' + i.storeId} className="btn sm">
                  {t('الموقع', 'Store location')}
                </a>
              </ItemTile>
            ))}
          </div>
          {(stack.length > 0 || page.after) && (
            <div className="row v-pager">
              {stack.length > 0 && (
                <button className="btn" onClick={() => move(stack.slice(0, -1))}>
                  {t('السابق', 'Previous')}
                </button>
              )}
              {page.after && (
                <button className="btn" onClick={() => move([...stack, page.after!])}>
                  {t('التالي', 'Next')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
