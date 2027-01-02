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
// Build canonical links from published records, never from the current QR or visit URL.
function ShareLink({ mall, path }: { mall: string; path: string }) {
  const [state, report] = useState<'idle' | 'copied' | 'manual'>('idle');
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set('mall', mall);
  link.hash = path;
  const native = typeof navigator.share === 'function';
  async function share() {
    if (native) {
      try {
        await navigator.share({ url: link.href });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(link.href);
      report('copied');
    } catch {
      report('manual');
    }
  }
  return (
    <>
      <button className="geo-chip" data-share onClick={share}>
        {native ? t('مشاركة', 'Share') : t('نسخ الرابط', 'Copy link')}
      </button>
      {state === 'copied' && <span role="status">{t('تم نسخ الرابط', 'Link copied')}</span>}
      {state === 'manual' && (
        <label className="col">
          {t('انسخ الرابط', 'Copy this link')}
          <input
            className="inp"
            readOnly
            dir="ltr"
            value={link.href}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}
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
  const [result, set] = useState<{ url: string; page: Page }>();
  const [failure, fail] = useState('');
  const page = result?.url === url ? result.page : undefined;
  useEffect(() => {
    let controller: AbortController | undefined, timer: number;
    let ends = Infinity;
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
          const remaining = page.nextAt === null ? Infinity : page.nextAt - page.asOf;
          const received = performance.now();
          fail('');
          // The server sampled its clock between sending the request and receiving the page.
          // Hide at the earliest possible expiry. Refetch at the latest, so a fast reply
          // cannot briefly bring the same discount back on a slower mobile connection.
          ends = start + remaining;
          const due = ends - received;
          if (due > 0) set({ url, page });
          else set(undefined);
          if (due > 60000) {
            timer = window.setTimeout(() => update(), 60000);
          } else {
            timer = window.setTimeout(() => {
              set(undefined);
              timer = window.setTimeout(() => update(), Math.max(0, received + remaining + 10 - performance.now()));
            }, Math.max(0, due));
          }
        })
        .catch((e) => {
          if (signal.aborted) return;
          if (e instanceof ApiFault && e.status === 401) expired();
          else {
            // Keep what is on screen through a dropped connection, but never past the end of an offer.
            fail(errorText(e));
            const left = ends - performance.now();
            timer = window.setTimeout(() => update(left <= 15000), Math.max(1000, Math.min(15000, left)));
          }
        });
    }
    const resume = () => update(performance.now() >= ends);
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
  const grid = useRef<HTMLDivElement>(null);
  // The page looks again by itself. A card is reported once while it stays open.
  const told = useRef(new Set<string>());
  // Record visible cards only. Analytics delivery is best effort and never blocks shopping.
  useEffect(() => {
    if (!page || !grid.current || document.hidden || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.hidden) return;
        const items: string[] = [];
        for (const e of entries) {
          const id = e.target.getAttribute('data-item');
          if (id && !told.current.has(id) && e.isIntersecting && e.intersectionRatio >= 0.25) {
            told.current.add(id);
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
          <h1 dir="auto">
            {storeId && page?.items.length
              ? n(page.items[0].storeName)
              : t('المنتجات والعروض', 'Products & offers')}
          </h1>
          {storeId && (
            <div className="cat-actions">
              <a href="#v-catalog" className="geo-chip">
                {t('كل المحلات', 'All stores')}
              </a>
              {!!page?.items.length && (
                <ShareLink mall={base.split('/').at(-1)!} path={'v-store/' + storeId} />
              )}
            </div>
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
      {failure && (
        <div role="alert">
          {failure}{' '}
          <button className="btn" onClick={() => reload((v) => v + 1)}>
            {t('إعادة المحاولة', 'Retry')}
          </button>
        </div>
      )}
      {!page ? (
        !failure && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
      ) : (
        <>
          {!page.items.length && (
            <>
              <p role="status">{t('لا توجد نتائج متاحة حاليًا.', 'Nothing available right now.')}</p>
              {!featured && (
                <div className="cat-actions">
                  {!itemId && (q || kind) && (
                    <button
                      className="geo-chip"
                      onClick={() => {
                        search('');
                        filter('');
                        pick('');
                        move([]);
                      }}
                    >
                      {t('مسح الفلاتر', 'Clear filters')}
                    </button>
                  )}
                  <a className="geo-chip" href="#v-stores">
                    {t('تصفّح دليل المحلات', 'Browse directory')}
                  </a>
                </div>
              )}
            </>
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
                {!featured && !storeId && (
                  <a className="geo-chip" href={'#v-store/' + i.storeId}>
                    {t('صفحة المحل', 'Storefront')}
                  </a>
                )}
                {itemId && <ShareLink mall={base.split('/').at(-1)!} path={'v-' + i.kind + '/' + i.id} />}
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
