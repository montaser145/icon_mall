import { useEffect, useState } from 'react';
import { t, n, num } from '../i18n';
import { api, ApiFault, errorText, type Active, type Mall } from './api';
import { stamp } from './catalogView';
import type { Label } from './directoryTypes';
import './catalog.css';
import './reports.css';

type Stats = {
  eligible: number;
  shown: number;
  planned: number;
  done: number;
  issued: number;
  redeemed: number;
  views: number;
  sponsored: number;
};
type Demand = {
  totals: Stats;
  searches?: number;
  misses?: number;
  wanted?: { word: string; n: number }[];
  categories: { name: Label; demand: number; misses: number | null }[];
  stores: { name: Label; stats: Stats }[];
  offers: ({ name: Label } & Pick<Stats, 'views' | 'sponsored' | 'issued' | 'redeemed'>)[];
};
type Meter = {
  input: number;
  output: number;
  inputCost: number;
  outputCost: number;
  cost: number;
  held: number;
  attempts: number;
  fallbacks: number;
};
type Usage = Meter & {
  visitors: number;
  conversations: number;
  questions: number;
  pending: number;
  unfinished: number;
  partial: boolean;
  perVisitor: number | null;
  perConversation: number | null;
  perQuestion: number | null;
  perAttempt: number | null;
  models: (Meter & { model: string; inputRate: number; outputRate: number })[];
  daily: { day: string; questions: number; cost: number }[];
  recent: {
    at: string;
    model: string;
    attempt: number;
    input: number | null;
    output: number | null;
    cost: number | null;
    ms: number | null;
  }[];
};
type Limits = { day: number; month: number; session: number; enabled: boolean };
type Report = {
  locked?: false;
  from: string;
  to: string;
  timezone: string;
  asOf: string;
  since: string;
  demand?: Demand;
  usage?: Usage;
  limits?: Limits;
};
const usd = (value: number | null) =>
  value === null ? '—' : value > 0 && value < 1 ? '< $0.000000001' : '$' + num(value / 1e9, 9);
const time = (date: string, tz: string) => stamp(Date.parse(date), tz);
function Figures({ rows }: { rows: [string, string | number][] }) {
  return (
    <dl className="rp-figures">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd dir="ltr">{typeof value === 'number' ? num(value) : value}</dd>
        </div>
      ))}
    </dl>
  );
}
function ShopStats({ v }: { v: Stats }) {
  return (
    <Figures
      rows={[
        [t('فرص التأهّل', 'Eligible matches'), v.eligible],
        [t('ظهور في التوصيات', 'Recommended'), v.shown],
        [t('ظهور ممول', 'Sponsored placements'), v.sponsored],
        [t('مشاهدات الكتالوج', 'Catalog views'), v.views],
        [t('إضافات لخطة مؤكدة', 'Confirmed plan stops'), v.planned],
        [t('وصول مؤكّد', 'Confirmed arrivals'), v.done],
        [t('كوبونات صادرة', 'Issued coupons'), v.issued],
        [t('كوبونات مصروفة', 'Redeemed coupons'), v.redeemed],
      ]}
    />
  );
}
function DemandPanel({ d, since }: { d: Demand; since: string }) {
  const peak = Math.max(1, ...d.categories.map((c) => c.demand));
  return (
    <>
      <section className="cat-panel">
        <h2>{t('الطلب والظهور', 'Demand and visibility')}</h2>
        {d.searches !== undefined && (
          <Figures
            rows={[
              [t('طلبات توصية', 'Recommendation requests'), d.searches],
              [t('دون نتائج', 'No results'), d.misses ?? 0],
            ]}
          />
        )}
        <ShopStats v={d.totals} />
        <small>
          {t(
            'يُحسب المحل مرة في كل طلب ومرة في كل خطة مؤكدة. المشاهدة مرة لكل بطاقة في الجلسة. قد يُصرف كوبون صدر قبل الفترة.',
            'Each store counts once per request and per confirmed plan. Views count once per card per session. Redemptions can include older coupons.',
          )}
        </small>
        <small>
          {t('بدأ تتبّع الطلب والخطط والمشاهدات في ', 'Demand, plan and view tracking began ')}
          {since}
        </small>
      </section>
      <section className="cat-panel">
        <h2>{t('الطلب حسب الفئة', 'Category demand')}</h2>
        <small>
          {t(
            'قد يشمل السؤال أكثر من فئة. الأرقام تعبّر عن أسئلة، ولا تقيس خسارة زبائن.',
            'Each question can cover several categories. These counts measure interest only.',
          )}
        </small>
        {d.categories.length === 0 && (
          <p>{t('لا توجد فئات مطابقة خلال الفترة.', 'No matching categories in this period.')}</p>
        )}
        {d.categories.map((c, i) => (
          <div key={i}>
            <div className="rp-row">
              <span>{n(c.name)}</span>
              <b>{num(c.demand)}</b>
              {c.misses !== null && c.misses > 0 && (
                <small>
                  {t('منها دون نتائج', 'Without results')} · {num(c.misses)}
                </small>
              )}
            </div>
            <div className="rp-track">
              <div style={{ width: (100 * c.demand) / peak + '%' }} />
            </div>
          </div>
        ))}
      </section>
      {!!d.wanted?.length && (
        <section className="cat-panel" data-wanted>
          <h2>{t('مطلوب وغير متوفر في المول', 'Asked for, not sold here')}</h2>
          <small>
            {t(
              'منتجات بحث عنها الزوار ولا يعرضها أي محل حاليًا. لا يُحفظ نص السؤال.',
              'Products visitors looked for that no store offers now. Questions are not stored.',
            )}
          </small>
          {d.wanted.map((w) => (
            <div className="rp-row" key={w.word}>
              <span dir="auto">{w.word}</span>
              <b>{num(w.n)}</b>
            </div>
          ))}
        </section>
      )}
      {d.stores.length > 0 && (
        <section className="cat-panel">
          <h2>{t('أداء المحلات', 'Store performance')}</h2>
          {d.stores.map(({ name, stats }, i) => (
            <details key={i}>
              <summary>
                {n(name)} · {num(stats.shown)} {t('توصية', 'recommendations')}
              </summary>
              <ShopStats v={stats} />
            </details>
          ))}
        </section>
      )}
      {d.offers.length > 0 && (
        <section className="cat-panel">
          <h2>{t('أداء العروض', 'Offer performance')}</h2>
          {d.offers.map((o, i) => (
            <details key={i}>
              <summary>{n(o.name) || t('عرض سابق', 'Past offer')}</summary>
              <Figures
                rows={[
                  [t('مشاهدات', 'Views'), o.views],
                  [t('ظهور ممول', 'Sponsored'), o.sponsored],
                  [t('إصدار', 'Issued'), o.issued],
                  [t('صرف', 'Redeemed'), o.redeemed],
                ]}
              />
            </details>
          ))}
        </section>
      )}
    </>
  );
}
function Tokens({ u }: { u: Meter }) {
  return (
    <Figures
      rows={[
        [t('توكنز الإدخال', 'Input tokens'), u.input],
        [t('توكنز الإخراج', 'Output tokens'), u.output],
        [t('تكلفة الإدخال', 'Input cost'), usd(u.inputCost)],
        [t('تكلفة الإخراج', 'Output cost'), usd(u.outputCost)],
        [t('محاولات النموذج', 'Model attempts'), u.attempts],
        [t('منها احتياطية', 'Fallback attempts'), u.fallbacks],
      ]}
    />
  );
}
function UsagePanel({ u, limits, tz }: { u: Usage; limits: Limits; tz: string }) {
  const peak = Math.max(...u.daily.map((d) => d.questions), 1);
  return (
    <>
      <section className="cat-panel">
        <h2>{t('استهلاك المساعد', 'Assistant usage')}</h2>
        <div className="rp-cost">
          <span>{t('التكلفة المسوّاة بالدولار', 'Settled cost in USD')}</span>
          <strong dir="ltr">{usd(u.cost)}</strong>
        </div>
        <Figures
          rows={[
            [t('زوّار فريدون', 'Unique visitors'), u.visitors],
            [t('محادثات', 'Conversations'), u.conversations],
            [t('أسئلة', 'Questions'), u.questions],
            [t('محاولات معلّقة', 'Pending attempts'), u.pending],
            [t('مبلغ محجوز', 'Reserved funds'), usd(u.held)],
            [t('أسئلة غير مكتملة', 'Unfinished questions'), u.unfinished],
          ]}
        />
        <small>
          {t(
            'يُحسب الزائر مرة واحدة في الفترة. المبلغ المحجوز منفصل عن التكلفة.',
            'Visitors are counted once across the period. Reservations are separate from settled cost.',
          )}
        </small>
        <h3>{t('متوسط التكلفة', 'Average cost')}</h3>
        {u.partial && (
          <p role="note">
            {t(
              'المتوسط تقريبي: بعض الأسئلة لم تكتمل أو لم تُسوَّ تكلفتها بعد.',
              'Approximate: some questions are unfinished or not settled yet.',
            )}
          </p>
        )}
        <Figures
          rows={[
            [t('لكل زائر', 'Per visitor'), usd(u.perVisitor)],
            [t('للمحادثة', 'Per conversation'), usd(u.perConversation)],
            [t('للسؤال', 'Per question'), usd(u.perQuestion)],
            [t('للمحاولة', 'Per attempt'), usd(u.perAttempt)],
          ]}
        />
        <small>{t('تعني الشرطة أن العيّنة فارغة.', 'A dash means an empty sample.')}</small>
      </section>
      <section className="cat-panel">
        <h2>{t('تفاصيل التوكنز', 'Token breakdown')}</h2>
        <Tokens u={u} />
        {u.models.map((v, i) => (
          <details key={i}>
            <summary>
              <bdi>{v.model}</bdi> · <bdi>{usd(v.cost)}</bdi>
            </summary>
            <Figures
              rows={[
                [t('مليون إدخال', 'Per 1M input'), usd(v.inputRate * 1e6)],
                [t('مليون إخراج', 'Per 1M output'), usd(v.outputRate * 1e6)],
                [t('محجوز', 'Held'), usd(v.held)],
              ]}
            />
            <Tokens u={v} />
          </details>
        ))}
      </section>
      <section className="panel on-wine col">
        <h2>{t('الأسئلة يوميًا', 'Daily questions')}</h2>
        {u.questions === 0 && <p>{t('لا توجد أسئلة في هذه الفترة.', 'No questions in this period.')}</p>}
        <div className="rp-chart" dir="ltr" aria-hidden="true">
          {u.daily.map((d) => (
            <div key={d.day} style={{ height: (100 * d.questions) / peak + '%' }} />
          ))}
        </div>
        <div className="rp-row" dir="ltr">
          <small>{u.daily[0].day}</small>
          {u.daily.length > 1 && <small>{u.daily.at(-1)?.day}</small>}
        </div>
        <details>
          <summary>{t('تفاصيل الأيام والتكلفة', 'Daily totals and cost')}</summary>
          <div className="rp-days">
            {u.daily.map((d) => (
              <div key={d.day} className="rp-row">
                <bdi>{d.day}</bdi>
                <span>
                  {num(d.questions)} {t('سؤال', 'questions')}
                </span>
                <bdi>{usd(d.cost)}</bdi>
              </div>
            ))}
          </div>
        </details>
      </section>
      <section className="cat-panel">
        <h2>{t('حدود المول الحالية', 'Current mall limits')}</h2>
        <Figures
          rows={[
            [t('شهري', 'Monthly'), usd(limits.month)],
            [t('يومي', 'Daily'), usd(limits.day)],
            [t('لكل جلسة', 'Per session'), usd(limits.session)],
          ]}
        />
        {!limits.enabled && <small>{t('المساعد متوقف حاليًا', 'Assistant currently paused')}</small>}
      </section>
      {u.recent.length > 0 && (
        <section className="cat-panel">
          <h2>{t('أحدث المحاولات', 'Recent attempts')}</h2>
          {u.recent.map((r, i) => (
            <details key={i}>
              <summary>
                <bdi>{r.model}</bdi> · {time(r.at, tz)} ·{' '}
                <bdi>{r.cost === null ? t('معلّقة', 'Pending') : usd(r.cost)}</bdi>
              </summary>
              <p>{r.attempt === 2 ? t('احتياطي', 'Fallback') : t('أساسي', 'Primary')}</p>
              <Figures
                rows={[
                  [t('إدخال', 'Input'), r.input ?? '—'],
                  [t('إخراج', 'Output'), r.output ?? '—'],
                  [t('المدة بالملّي ثانية', 'Duration in ms'), r.ms ?? '—'],
                ]}
              />
            </details>
          ))}
        </section>
      )}
    </>
  );
}

export default function Reports({ s, sync }: { s: Active; sync: () => void }) {
  const platform = s.role === 'super';
  const [malls, list] = useState<Mall[]>([]),
    [mall, select] = useState(s.mallId ?? ''),
    [error, fail] = useState('');
  useEffect(() => {
    if (!platform) return;
    const c = new AbortController();
    api<Mall[]>('/platform/malls', { context: s.context, signal: c.signal })
      .then((rows) => {
        list(rows);
        select(rows[0]?.id ?? '');
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(errorText(e));
      });
    return () => c.abort();
  }, [platform, s.context]);
  return (
    <section className="catalog rp">
      {platform && (
        <label>
          {t('اختر المول', 'Choose mall')}
          <select name="reportMall" value={mall} onChange={(e) => select(e.target.value)}>
            {malls.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {mall && <Panel key={mall} mall={mall} s={s} sync={sync} />}
    </section>
  );
}

function Panel({ mall, s, sync }: { mall: string; s: Active; sync: () => void }) {
  const platform = s.role === 'super';
  const [period, choose] = useState('days=7'),
    [version, refresh] = useState(0),
    [custom, toggle] = useState(false);
  const [usage, switchTab] = useState(platform);
  const [error, fail] = useState(''),
    [invalid, warn] = useState(false);
  const [result, set] = useState<{ path: string; data: Report | { locked: true } }>();
  const path = '/views/reports?' + period + (platform ? '&mallId=' + mall : '');
  const key = path + '#' + version;
  useEffect(() => {
    const c = new AbortController();
    const load = () => {
      if (document.hidden) return;
      api<Report | { locked: true }>(path, { signal: c.signal, context: s.context })
        .then((data) => {
          if (c.signal.aborted) return;
          set({ path, data });
          fail('');
        })
        .catch((e) => {
          if (c.signal.aborted) return;
          // Keep the figures on the screen, with their time, when only the connection is gone.
          if (e instanceof ApiFault && e.status < 500) set(undefined);
          fail(errorText(e));
          if (e instanceof ApiFault && [401, 403, 409].includes(e.status)) sync();
        });
    };
    load();
    const resume = () => {
      if (!document.hidden) refresh((v) => v + 1);
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      c.abort();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [key, path, s.context, sync]);
  const report = result?.path === path ? result.data : undefined;
  return (
    <>
      <div className="rp-row">
        <h2>
          {platform
            ? t('استهلاك المساعد', 'Assistant usage')
            : s.storeId
              ? t('أداء محلي', 'Store analytics')
              : t('تقارير المول', 'Mall reports')}
        </h2>
        <button
          className="btn"
          onClick={() => {
            fail('');
            refresh((v) => v + 1);
          }}
        >
          {t('تحديث', 'Refresh')}
        </button>
      </div>
      {!report?.locked && (
        <>
          <div className="cat-actions rp-options">
            {['1', '7', '30', '90'].map((d) => (
              <button
                key={d}
                className="btn"
                aria-pressed={!custom && period === 'days=' + d}
                onClick={() => {
                  toggle(false);
                  choose('days=' + d);
                  warn(false);
                  fail('');
                  refresh((v) => v + 1);
                }}
              >
                {d === '1' ? t('اليوم', 'Today') : d + t(d === '7' ? ' أيام' : ' يومًا', ' days')}
              </button>
            ))}
            <button className="btn" aria-pressed={custom} onClick={() => toggle(true)}>
              {t('فترة محددة', 'Date range')}
            </button>
          </div>
          {custom && (
            <form
              className="cat-panel"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  from = String(f.get('from')),
                  to = String(f.get('to'));
                const diff = Date.parse(to) - Date.parse(from);
                if (!Number.isFinite(diff) || diff < 0 || diff > 365 * 86400000) {
                  warn(true);
                  return;
                }
                warn(false);
                fail('');
                choose('from=' + from + '&to=' + to);
                refresh((v) => v + 1);
              }}
            >
              <div className="cat-fields">
                <label>
                  {t('من', 'From')}
                  <input name="from" type="date" required defaultValue={report?.from} />
                </label>
                <label>
                  {t('إلى', 'To')}
                  <input name="to" type="date" required defaultValue={report?.to} />
                </label>
              </div>
              {invalid && (
                <p role="alert">
                  {t('اختر فترة صحيحة حتى 366 يومًا.', 'Select a valid range of up to 366 days.')}
                </p>
              )}
              <button className="btn main">{t('تطبيق الفترة', 'Apply dates')}</button>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!report ? (
        !error && <p role="status">{t('جارٍ تحميل التقرير…', 'Loading report…')}</p>
      ) : report.locked ? (
        <p className="cat-panel" role="status">
          {t(
            'التقارير تحتاج اشتراكًا فعّالًا يشمل التحليلات.',
            'Reports require an active plan with analytics.',
          )}
        </p>
      ) : (
        <>
          <small data-report-period>
            <bdi>
              {report.from} – {report.to}
            </bdi>{' '}
            · <bdi>{report.timezone}</bdi> · {t('آخر تحديث ', 'Updated ')}
            {time(report.asOf, report.timezone)}
          </small>
          {!platform && !s.storeId && (
            <div className="cat-actions rp-options">
              <button className="btn" aria-pressed={!usage} onClick={() => switchTab(false)}>
                {t('الطلب والمحلات', 'Demand and stores')}
              </button>
              <button className="btn" aria-pressed={usage} onClick={() => switchTab(true)}>
                {t('استهلاك المساعد', 'Assistant usage')}
              </button>
            </div>
          )}
          {usage && report.usage && report.limits ? (
            <UsagePanel key={path} u={report.usage} limits={report.limits} tz={report.timezone} />
          ) : (
            report.demand && (
              <DemandPanel key={path} d={report.demand} since={time(report.since, report.timezone)} />
            )
          )}
        </>
      )}
    </>
  );
}
