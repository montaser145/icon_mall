import { AddStop, type Journey } from './Journey';
import { useState, useEffect, useRef } from 'react';
import { api, ApiFault, errorText } from './api';
import { n, t } from '../i18n';
import { Details, caption, type Kind, type Data } from './catalogView';
import type { Label } from './directoryTypes';

type Page = {
  asOf: number;
  nextAt: number | null;
  timezone: string;
  after: string | null;
  items: { id: string; kind: Kind; storeId: string; storeName: Label; data: Data }[];
};
export default function VisitorCatalog({
  base,
  storeId,
  itemId,
  initialKind = '',
  featured = false,
  j,
  expired,
}: {
  base: string;
  j: Journey;
  storeId: string;
  itemId?: string;
  initialKind?: string;
  featured?: boolean;
  expired: () => void;
}) {
  const [term, search] = useState(''),
    [q, filter] = useState(''),
    [kind, pick] = useState(initialKind);
  const [stack, move] = useState<string[]>([]),
    [version, reload] = useState(0);
  const query = new URLSearchParams({
    ...(featured ? { limit: '6' } : {}),
    ...(itemId ? { itemId } : {}),
    ...(storeId ? { storeId } : {}),
    ...(kind ? { kind } : {}),
    q,
    after: stack.at(-1) ?? '',
  });
  if (!stack.length) query.delete('after');
  const url = base + '/catalog?' + query;
  const [result, set] = useState<{ url: string; page?: Page; error?: string }>();
  const view = result?.url === url ? result : undefined;
  useEffect(() => {
    let controller: AbortController | undefined, timer: number;
    function update(clear = false) {
      window.clearTimeout(timer);
      controller?.abort();
      if (clear) set(undefined);
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const start = performance.now();
      api<Page>(url, { signal })
        .then((page) => {
          if (signal.aborted) return;
          const due = page.nextAt === null ? Infinity : page.nextAt - page.asOf - (performance.now() - start);
          if (due > 0) set({ url, page });
          else set(undefined);
          timer = window.setTimeout(() => update(due <= 15000), Math.max(75, Math.min(15000, due + 10)));
        })
        .catch((e) => {
          if (signal.aborted) return;
          if (e instanceof ApiFault && e.status === 401) expired();
          else set({ url, error: errorText(e) });
        });
    }
    const resume = () => update(true);
    update();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [url, version, expired]);
  const page = view?.page;
  const grid = useRef<HTMLDivElement>(null);
  // Record visible cards only. Analytics delivery is best effort and never blocks shopping.
  useEffect(() => {
    if (!page || !grid.current || document.hidden || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.hidden) return;
        const items: string[] = [];
        for (const e of entries) {
          const id = e.target.getAttribute('data-item');
          if (id && e.isIntersecting && e.intersectionRatio >= 0.25) {
            items.push(id);
            observer.unobserve(e.target);
          }
        }
        for (let i = 0; i < items.length; i += 30)
          void api(base + '/impressions', { body: { items: items.slice(i, i + 30) } }).catch(() => {});
      },
      { threshold: 0.25 },
    );
    grid.current.querySelectorAll('[data-item]').forEach((e) => observer.observe(e));
    return () => observer.disconnect();
  }, [page, base]);
  return (
    <section className="catalog">
      {featured ? (
        <div className="row between">
          <h2>{t('عروض اليوم', "Today's offers")}</h2>
          <a href="#v-offers">{t('كل العروض', 'All offers')}</a>
        </div>
      ) : itemId ? (
        <a href="#v-catalog" className="geo-chip">
          {t('كل المنتجات والعروض', 'All products & offers')}
        </a>
      ) : (
        <>
          <h1>{t('المنتجات والعروض', 'Products & offers')}</h1>
          {storeId && (
            <a href="#v-catalog" className="geo-chip">
              {t('كل المحلات', 'All stores')}
            </a>
          )}
          <form
            className="cat-actions"
            onSubmit={(e) => {
              e.preventDefault();
              move([]);
              filter(term.trim());
              reload((v) => v + 1);
            }}
          >
            <input
              className="inp"
              type="search"
              maxLength={100}
              aria-label={t('بحث في الكتالوج', 'Search catalog')}
              placeholder={t('منتج، عرض أو محل', 'Product, offer or store')}
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <button className="btn main">{t('بحث', 'Search')}</button>
          </form>
          <div className="cat-actions">
            {['', 'offer', 'product', 'profile'].map((k) => (
              <button
                className="btn"
                aria-pressed={k === kind}
                key={k}
                onClick={() => {
                  pick(k);
                  move([]);
                }}
              >
                {k ? caption(k) : t('الكل', 'All')}
              </button>
            ))}
          </div>
        </>
      )}
      {view?.error ? (
        <div role="alert">
          {view.error}{' '}
          <button className="btn" onClick={() => reload((v) => v + 1)}>
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      ) : !page ? (
        <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
      ) : (
        <>
          {!page.items.length && (
            <p role="status">{t('لا توجد نتائج متاحة حاليًا.', 'Nothing available right now.')}</p>
          )}
          <div className={featured ? 'live-deals' : 'cat-grid'} ref={grid}>
            {page.items.map((i) => (
              <article data-item={i.id} key={i.id} className="cat-panel">
                <div className="cat-actions">
                  <span className="cat-tag">{caption(i.kind)}</span>
                  <b dir="auto">{n(i.storeName)}</b>
                </div>
                <Details data={i.data} zone={page.timezone} />
                {!itemId && i.kind !== 'profile' && (
                  <a className="geo-chip" href={'#v-' + i.kind + '/' + i.id}>
                    {t('التفاصيل والمشاركة', 'Details & sharing')}
                  </a>
                )}
                {itemId && typeof navigator.share === 'function' && (
                  <button
                    className="geo-chip"
                    onClick={() => {
                      const link = new URL(location.href);
                      link.search = new URLSearchParams({ mall: base.split('/').at(-1)! }).toString();
                      void navigator.share({ url: link.href }).catch(() => {});
                    }}
                  >
                    {t('مشاركة', 'Share')}
                  </button>
                )}
                {i.data.claimable && (
                  <a className="geo-chip cp-claim" href={'#v-coupons/' + i.id}>
                    {t('خذ الكوبون', 'Claim coupon')}
                  </a>
                )}
                {i.kind !== 'profile' && (
                  <AddStop j={j} add={[{ source: 'catalog', storeId: i.storeId, itemId: i.id }]} />
                )}
                <a href={'#v-map/' + i.storeId} className="btn main">
                  {t('موقع المحل', 'Store location')}
                </a>
              </article>
            ))}
          </div>
          <div className="cat-actions">
            {stack.length > 0 && (
              <button className="btn" onClick={() => move(stack.slice(0, -1))}>
                {t('السابق', 'Previous')}
              </button>
            )}
            {!featured && page.after && (
              <button className="btn" onClick={() => move([...stack, page.after!])}>
                {t('التالي', 'Next')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
