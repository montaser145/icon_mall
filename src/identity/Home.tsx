import { useEffect, useState, type ReactNode } from 'react';
import { MallModel } from '../ui/art';
import { left, n, num, t } from '../i18n';
import { api, type Active, type Mall } from './api';
import type { BillingData } from './billingTypes';
import { money, type Snapshot } from './catalogView';
import type { Summary } from './CouponActivity';
import { description } from './Coupon';
import { Badge } from './parts';
import { Picture } from './picture';

const DAY = 864e5;
type Totals = {
  shown: number;
  views: number;
  planned: number;
  done: number;
  issued: number;
  redeemed: number;
};
type Report = {
  locked?: boolean;
  demand?: { totals: Totals; searches?: number; misses?: number };
  usage?: { cost: number; visitors: number; conversations: number; questions: number };
};
type Ready = { map: number | null; shops: { visible: boolean; plan: boolean; offer: boolean }[] };
// Every figure on these pages is read from the server. One that did not load is left out, never guessed.
function useView<T>(s: Active, url: string | false) {
  const [data, set] = useState<T>();
  useEffect(() => {
    if (!url) return;
    const c = new AbortController();
    const load = () =>
      !document.hidden &&
      api<T>(url, { context: s.context, signal: c.signal })
        .then((x) => !c.signal.aborted && set(x))
        .catch(() => undefined);
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      c.abort();
      document.removeEventListener('visibilitychange', load);
    };
  }, [s.context, url]);
  return data;
}
function Stat({ v, label, to, hot }: { v: ReactNode; label: string; to?: string; hot?: boolean }) {
  const body = (
    <>
      <b className="n">{v}</b>
      <span>{label}</span>
    </>
  );
  const name = 'stat' + (hot ? ' hot' : '');
  return to ? (
    <a className={name} href={'#' + to}>
      {body}
    </a>
  ) : (
    <div className={name}>{body}</div>
  );
}
const many = (page?: { items: unknown[]; after: string | null }, count = page?.items.length) =>
  page && count !== undefined ? num(count) + (page.after ? '+' : '') : '…';
function Period({ days, set }: { days: number; set: (d: number) => void }) {
  return (
    <div className="period-switch" role="group" aria-label={t('فترة الإحصائيات', 'Reporting period')}>
      {[7, 30].map((d) => (
        <button type="button" key={d} aria-pressed={d === days} onClick={() => set(d)}>
          {d === 7 ? t('آخر 7 أيام', 'Last 7 days') : t('آخر 30 يومًا', 'Last 30 days')}
        </button>
      ))}
    </div>
  );
}
const Dark = ({ rows }: { rows: [string, number][] }) => (
  <div className="figures-dark n">
    {rows.map(([label, v]) => (
      <div key={label}>
        <b>{num(v)}</b>
        {label}
      </div>
    ))}
  </div>
);
function ShopHome({ s }: { s: Active }) {
  const may = (...p: string[]) => s.permissions.some((x) => p.includes(x));
  const [days, period] = useState(7);
  const catalog = may('m.offers', 'm.products', 'm.store');
  const offers = useView<Snapshot>(s, catalog && '/views/catalog?kind=offer');
  const products = useView<Snapshot>(s, catalog && '/views/catalog?kind=product');
  const coupons = useView<Summary>(s, may('m.coupons') && '/views/coupons');
  const billing = useView<BillingData>(s, may('m.billing') && '/views/billing');
  const report = useView<Report>(s, !s.preview && may('m.analytics') && '/views/reports?days=' + days);
  const live = offers?.items.filter(
    (i) =>
      i.approved &&
      i.pub === 'active' &&
      !i.held &&
      !i.priceChanged &&
      (i.approved.start ?? 0) <= offers.asOf &&
      (i.approved.end ?? Infinity) > offers.asOf,
  );
  const fix = [...(offers?.items ?? []), ...(products?.items ?? [])].filter((i) => i.state === 'rejected');
  const terms = billing?.terms.filter((x) => x.effective) ?? [];
  const ends = Math.max(0, ...terms.map((x) => x.end));
  const rest = billing && ends > billing.asOf ? Math.ceil((ends - billing.asOf) / DAY) : 0;
  const d = report?.demand?.totals;
  return (
    <>
      <div className="stats store-snapshot">
        {catalog && (
          <>
            <Stat v={many(offers, live?.length)} label={t('عروض ظاهرة', 'Active offers')} to="shop-catalog" />
            <Stat v={many(products)} label={t('منتجات', 'Products')} to="shop-catalog" />
          </>
        )}
        {may('m.billing') && (
          <Stat
            hot={!!billing && !rest}
            v={billing ? num(rest) : '…'}
            label={
              billing && !rest
                ? t('اشتراكك غير فعّال', 'Subscription inactive')
                : t('يومًا باقيًا في اشتراكك', 'days left in your plan')
            }
            to="shop-billing"
          />
        )}
      </div>
      {fix.length > 0 && (
        <section className="home-list">
          <h2>
            {t('بحاجة لمتابعتك', 'Needs your attention')} · {fix.length}
          </h2>
          <div className="lines">
            {fix.slice(0, 3).map((i) => (
              <a className="li" key={i.id} href="#shop-catalog">
                <span className="grow">
                  <h3>{n(i.candidate.name)}</h3>
                  {i.history?.[0]?.reason && <span className="mute">{i.history[0].reason}</span>}
                </span>
                <Badge state="rejected">{t('مرفوض', 'Rejected')}</Badge>
              </a>
            ))}
          </div>
        </section>
      )}
      {d && (
        <section className="offer-performance">
          <div className="row between">
            <h2>{t('تفاعل الزوار', 'Visitor activity')}</h2>
            <Period days={days} set={period} />
          </div>
          <div className="performance-body">
            <div className="panel on-wine col">
              <div className="row between">
                <div>
                  {t('مشاهدات الكتالوج', 'Catalog views')}
                  <b className="views-total n">{num(d.views)}</b>
                </div>
                <a className="btn sm" href="#shop-reports">
                  {t('التقرير المفصّل', 'Full report')}
                </a>
              </div>
              <Dark
                rows={[
                  [t('ظهور في التوصيات', 'Recommended'), d.shown],
                  [t('إضافات لخطة زيارة', 'Added to visits'), d.planned],
                ]}
              />
            </div>
            <div className="stats">
              <Stat v={num(d.issued)} label={t('كوبونات استلمها الزوار', 'Coupons claimed')} />
              <Stat v={num(d.redeemed)} label={t('كوبونات استُخدمت', 'Coupons redeemed')} />
              <Stat v={num(d.done)} label={t('وصول مؤكّد', 'Confirmed arrivals')} />
            </div>
          </div>
        </section>
      )}
      <div className="cols">
        {!!live?.length && (
          <section className="home-list">
            <h2>{t('عروضك الظاهرة', 'Your live offers')}</h2>
            <div className="lines">
              {live.slice(0, 5).map((i) => (
                <a className="li home-offer" key={i.id} href="#shop-catalog">
                  <span className="cat-pic">
                    <Picture image={i.approved!.image} names={[i.approved!.name, i.productName]} w={64} />
                  </span>
                  <span className="grow">
                    <h3>{n(i.approved!.name)}</h3>
                    {i.approved!.end && <span className="mute">{left(i.approved!.end, offers!.asOf)}</span>}
                  </span>
                  <bdi className="live-price" dir="ltr">
                    {money(i.approved!.priceMinor)} ₪
                  </bdi>
                </a>
              ))}
            </div>
          </section>
        )}
        {coupons && (
          <section className="home-list">
            <div className="row between">
              <h2>{t('الكوبونات', 'Coupons')}</h2>
              <a className="btn sm" href="#shop-coupons">
                {t('كل العمليات', 'All activity')}
              </a>
            </div>
            <div className="stats">
              <Stat v={num(coupons.issued)} label={t('صدرت', 'Issued')} />
              <Stat v={num(coupons.redeemed)} label={t('صُرفت', 'Redeemed')} />
            </div>
            {!!coupons.recent.length && (
              <div className="lines">
                {coupons.recent.slice(0, 3).map((r, i) => (
                  <div key={i}>
                    <span className="grow">
                      <h3>{r.title ? n(r.title) : t('كوبون', 'Coupon')}</h3>
                      <span className="mute">{r.by}</span>
                    </span>
                    <Badge tone={r.outcome === 'valid' ? 'good' : ''}>
                      {r.outcome === 'valid' && r.operation === 'redeem'
                        ? t('تم الصرف', 'Redeemed')
                        : description(r.outcome)}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
function AdminHome({ s }: { s: Active }) {
  const may = (...p: string[]) => s.permissions.some((x) => p.includes(x));
  const [days, period] = useState(7);
  const review = may('moderation', 'content');
  const queue = useView<Snapshot>(s, review && '/views/catalog?state=pending');
  const report = useView<Report>(s, !s.preview && may('reports') && '/views/reports?days=' + days);
  const full = (['staff', 'structure', 'subs', 'moderation', 'ai'] as const).every((p) =>
    s.permissions.includes(p),
  );
  const ready = useView<Ready>(s, !s.preview && s.role === 'admin' && full && '/views/pilot');
  const billing = useView<BillingData>(s, may('subs', 'finance') && '/views/billing');
  const first = queue?.items[0];
  const shops = ready?.shops;
  const u = report?.usage,
    d = report?.demand;
  const until = billing?.mall.saasEnd;
  const rest = billing && until ? Math.max(0, Math.ceil((until - billing.asOf) / DAY)) : 0;
  return (
    <div className="mall-overview">
      <div className="mall-summary">
        {queue && (
          <section className="panel on-wine queue">
            <div className="row between">
              <h2>
                {first
                  ? t(many(queue) + ' بانتظارك', many(queue) + ' awaiting you')
                  : t('لا شيء بانتظارك', 'Nothing is waiting')}
              </h2>
              <a className="btn sm" href="#admin-catalog">
                {t('كل الموافقات', 'All approvals')}
              </a>
            </div>
            {first ? (
              <div className="row queue-item">
                <div className="grow">
                  <span className="mute">{first.storeName}</span>
                  <h3>{n(first.candidate.name)}</h3>
                </div>
                <a className="btn main" href="#admin-catalog">
                  {t('راجع الآن', 'Review now')}
                </a>
              </div>
            ) : (
              <p>{t('كل طلبات المحلات تمت مراجعتها.', 'Every store request has been reviewed.')}</p>
            )}
          </section>
        )}
        <div className="stats">
          {(shops || billing) && (
            <Stat
              v={num(shops ? shops.filter((x) => x.visible).length : billing!.stores.length)}
              label={shops ? t('محلًا ظاهرًا', 'Visible stores') : t('محلات المول', 'Stores')}
              to={shops ? 'admin-manage' : undefined}
            />
          )}
          {shops && (
            <>
              <Stat
                v={num(shops.filter((x) => x.plan).length)}
                label={t('مشتركًا', 'Subscribed')}
                to="admin-billing"
              />
              <Stat
                v={num(shops.filter((x) => x.offer).length)}
                label={t('محلات عندها عرض سارٍ', 'With a live offer')}
              />
            </>
          )}
          {!!until && (
            <Stat
              hot={rest < 30}
              v={num(rest)}
              label={t('يومًا باقيًا في عقد المول', 'days left in the contract')}
            />
          )}
        </div>
        {(u || d) && (
          <section className="panel on-wine col">
            <div className="row between">
              <h2>{t('حركة الزوار', 'Visitor activity')}</h2>
              <Period days={days} set={period} />
            </div>
            <Dark
              rows={[
                ...(u
                  ? ([
                      [t('زوار سألوا المساعد', 'Visitors who asked'), u.visitors],
                      [t('سؤالًا للمساعد', 'Questions'), u.questions],
                    ] as [string, number][])
                  : []),
                ...(d
                  ? ([
                      [t('كوبونات صادرة', 'Coupons issued'), d.totals.issued],
                      [t('كوبونات مصروفة', 'Coupons redeemed'), d.totals.redeemed],
                    ] as [string, number][])
                  : []),
              ]}
            />
            <a className="btn sm v-start" href="#admin-reports">
              {t('التقرير المفصّل', 'Full report')}
            </a>
          </section>
        )}
      </div>
      {may('structure') && (
        <a className="mall-figure" href="#admin-structure">
          <h2>{t('المحلات في المول', 'Stores in the mall')}</h2>
          <MallModel lit={[]} floor={2} />
          <span>{t('افتح الخريطة ورموز المواقع', 'Open the map and location codes')}</span>
        </a>
      )}
    </div>
  );
}
function PlatformHome({ s }: { s: Active }) {
  const malls = useView<Mall[]>(s, '/platform/malls');
  const [usage, set] = useState<{ mall: Mall; cost: number; questions: number }[]>();
  useEffect(() => {
    if (!malls) return;
    const c = new AbortController();
    // The first ten malls are compared. The usage page covers each one.
    void Promise.all(
      malls.slice(0, 10).map((mall) =>
        api<Report>('/views/reports?days=30&mallId=' + mall.id, { context: s.context, signal: c.signal })
          .then((r) => ({ mall, cost: r.usage?.cost ?? 0, questions: r.usage?.questions ?? 0 }))
          .catch(() => undefined),
      ),
    ).then((rows) => !c.signal.aborted && set(rows.filter((x) => !!x).sort((a, b) => b.cost - a.cost)));
    return () => c.abort();
  }, [malls, s.context]);
  const usd = (v: number) => '$' + num(v / 1e9, v && v < 1e7 ? 6 : 2);
  const total = usage?.reduce((a, x) => a + x.cost, 0) ?? 0;
  const top = Math.max(1, ...(usage ?? []).map((x) => x.cost));
  return (
    <>
      <div className="platform-overview">
        <section className="panel on-wine platform-budget">
          <h2>{t('صرف الذكاء، آخر 30 يومًا', 'AI spend, last 30 days')}</h2>
          <div className="budget-amount n">
            <bdi dir="ltr">{usage ? usd(total) : '…'}</bdi>
          </div>
          <p>
            {t(
              'مجموع ما سجّله الخادم لكل المولات المعروضة هنا.',
              'Recorded by the server for the malls shown here.',
            )}
          </p>
          <div className="row">
            <a className="btn sm" href="#platform-usage">
              {t('تفاصيل الاستهلاك', 'Usage details')}
            </a>
            <a className="btn sm" href="#platform-ai">
              {t('الحدود', 'Limits')}
            </a>
          </div>
        </section>
        <section className="mall-costs">
          <h2>{t('صرف الذكاء لكل مول', 'AI spend per mall')}</h2>
          {usage?.map((x) => (
            <div key={x.mall.id} className="col">
              <div className="row between">
                <b>{x.mall.name}</b>
                <bdi dir="ltr">{usd(x.cost)}</bdi>
              </div>
              <span className="cost-track">
                <i style={{ width: (100 * x.cost) / top + '%' }} />
              </span>
            </div>
          ))}
        </section>
      </div>
      <div className="stats">
        <Stat v={malls ? num(malls.length) : '…'} label={t('مولات', 'Malls')} to="platform-malls" />
        <Stat
          v={usage ? num(usage.reduce((a, x) => a + x.questions, 0)) : '…'}
          label={t('سؤالًا للمساعد، 30 يومًا', 'Questions, 30 days')}
          to="platform-usage"
        />
      </div>
    </>
  );
}
export default function Home({ s, portal }: { s: Active; portal: string }) {
  return portal === 'shop' ? (
    <ShopHome s={s} />
  ) : portal === 'admin' ? (
    <AdminHome s={s} />
  ) : (
    <PlatformHome s={s} />
  );
}
