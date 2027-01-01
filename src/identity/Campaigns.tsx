import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { api, ApiFault, errorText, type Active, type Mall } from './api';
import { stamp } from './catalogView';
import { toLocal, instant } from './mallTime';
import './campaigns.css';

type Label = { ar: string; en: string };
type Gate = { enabled: boolean; revision: number | null };
type Shop = { id: string; name: Label; hidden: boolean; reason: string; revision: number | null };
type Offer = { id: string; name: Label; storeId: string; start: number; end: number; priceMinor: number };
type Row = {
  id: string;
  title: Label;
  offerId: string;
  storeId: string;
  start: number;
  end: number;
  priceMinor: number;
  state: string;
  status: string;
  blocker: string | null;
  revision: number;
  note: string;
  reason: string;
  today: number;
  total: number;
  paused: boolean;
};
type Board = {
  currency: string;
  activity: { id: string; at: number; target: string; event: string }[];
  platform: Gate;
  mall: Gate;
  timezone: string;
  stores: Shop[];
  offers: Offer[];
  campaigns: Row[];
};
type Save = (path: string, body: object, rev?: number | null) => void;
const label = (l: Label) => t(l.ar, l.en);
function explain(key: string) {
  const names: Record<string, string> = {
    allow: t('السماح بالتمويل', 'Sponsorship enabled'),
    disable: t('تعطيل التمويل', 'Sponsorship disabled'),
    on: t('تشغيل خانة المول', 'Slot enabled'),
    off: t('إيقاف خانة المول', 'Slot disabled'),
    hide: t('استبعاد المحل', 'Store excluded'),
    restore: t('إعادة المحل', 'Store restored'),
    request: t('طلب تمويل', 'Campaign requested'),
    withdraw: t('سحب طلب', 'Request withdrawn'),
    create: t('إنشاء حملة', 'Campaign created'),
    edit: t('تعديل الحملة', 'Campaign edited'),
    approve: t('اعتماد الحملة', 'Campaign approved'),
    reject: t('رفض الحملة', 'Campaign rejected'),
    pause: t('إيقاف الحملة', 'Campaign paused'),
    resume: t('استئناف الحملة', 'Campaign resumed'),
    pending: t('بانتظار الموافقة', 'Pending approval'),
    active: t('مؤهلة للظهور', 'Eligible'),
    paused: t('متوقفة مؤقتاً', 'Paused'),
    scheduled: t('مجدولة', 'Scheduled'),
    expired: t('منتهية', 'Expired'),
    blocked: t('غير مؤهلة', 'Ineligible'),
    withdrawn: t('مسحوبة', 'Withdrawn'),
    rejected: t('مرفوضة', 'Rejected'),
    platform: t('التمويل معطّل من المنصة', 'Disabled by platform'),
    slot: t('خانة المول متوقفة', 'Mall slot off'),
    hidden: t('المحل مستبعد من التوصيات', 'Excluded from recommendations'),
    closed: t('خارج ساعات الدوام', 'Outside opening hours'),
    agent: t('المساعد متوقف', 'Agent off'),
    changed: t('تغيّر العرض المعتمد، راجع النسخة الجديدة', 'Approved offer changed. Review the new version.'),
    offer: t('العرض غير متاح', 'Offer unavailable'),
    subscription: t('الاشتراك لا يسمح بالظهور', 'Plan not eligible'),
    listing: t('المحل غير مدرج', 'Store not listed'),
    product: t('المنتج غير متاح أو تغيّر سعره', 'Product unavailable or repriced'),
    quota: t('نفدت الكمية', 'Quantity exhausted'),
  };
  return names[key] ?? key;
}
export default function Campaigns({ s, sync }: { s: Active; sync: () => void }) {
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
    <section className="catalog promotions">
      {platform && (
        <label>
          {t('اختر المول', 'Choose mall')}
          <select name="campaignMall" value={mall} onChange={(e) => select(e.target.value)}>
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
  const platform = s.role === 'super',
    admin = !s.storeId && !platform;
  const [d, set] = useState<Board>(),
    [version, reload] = useState(0),
    [busy, lock] = useState(false),
    [err, fail] = useState(''),
    [notice, say] = useState(''),
    [filter, choose] = useState(''),
    [editing, edit] = useState<Row | null>(),
    [store, pick] = useState(''),
    [ending, end] = useState('');
  const refresh = () => reload((v) => v + 1);
  useEffect(() => {
    const c = new AbortController();
    let running = false;
    const load = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        const next = await api<Board>('/views/campaigns' + (platform ? '?mallId=' + mall : ''), {
          context: s.context,
          signal: c.signal,
        });
        if (!c.signal.aborted) {
          set(next);
          fail('');
        }
      } catch (e) {
        if (!c.signal.aborted) {
          fail(errorText(e));
          if (e instanceof ApiFault && [401, 403, 409].includes(e.status)) {
            set(undefined);
            sync();
          }
        }
      } finally {
        running = false;
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    document.addEventListener('visibilitychange', load);
    return () => {
      c.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [platform, s.context, mall, version, sync]);
  const save: Save = async (path, body, rev) => {
    if (busy || s.readOnly) return;
    lock(true);
    say('');
    try {
      await api('/commands/' + path, { context: s.context, body, revision: rev ? String(rev) : undefined });
      edit(undefined);
      say(t('تم الحفظ', 'Saved'));
    } catch (e) {
      say(
        e instanceof ApiFault && e.status === 409
          ? t(
              'راجع تداخل المواعيد وأهلية العرض وآخر تعديل.',
              'Check overlapping dates, eligibility and recent changes.',
            )
          : errorText(e),
      );
    } finally {
      refresh();
      lock(false);
    }
  };
  const action = (text: string, fn: () => void, main = false) => (
    <button type="button" className={main ? 'btn main' : 'btn'} onClick={fn} disabled={busy || s.readOnly}>
      {text}
    </button>
  );
  if (!d)
    return (
      <div role="status">
        {err || t('جارٍ التحميل…', 'Loading…')}{' '}
        <button className="btn" onClick={refresh}>
          {t('تحديث', 'Refresh')}
        </button>
      </div>
    );
  const g = platform ? d.platform : d.mall;
  const shops = new Map(d.stores.map((x) => [x.id, x]));
  const name = (id: string) => {
    const o = shops.get(id);
    return o ? label(o.name) : '';
  };
  const selected = shops.get(store) || d.stores[0];
  const active = d.campaigns
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.today - b.today || a.total - b.total || a.id.localeCompare(b.id));
  const pending = d.campaigns.filter((c) => c.status === 'pending');
  const counts = [
    { v: pending.length, k: t('طلبات', 'Pending') },
    { v: active.length, k: t('مؤهلة', 'Eligible') },
    { v: d.campaigns.reduce((sum, c) => sum + c.today, 0), k: t('ظهور اليوم', 'Shown today') },
  ];
  const visible = filter === 'active' ? active : filter === 'pending' ? pending : d.campaigns;
  return (
    <>
      <section className="cat-panel">
        <div className="cat-actions">
          <h2>{t('الحملات المموّلة', 'Sponsored campaigns')}</h2>
          <button type="button" className="btn" onClick={refresh}>
            {t('تحديث', 'Refresh')}
          </button>
        </div>
        <div className="cat-actions">
          <span className="cat-tag">
            {t('المنصة', 'Platform')} · {d.platform.enabled ? t('مفعّلة', 'On') : t('معطّلة', 'Off')}
          </span>
          <span className="cat-tag">
            {t('خانة المول', 'Mall slot')} · {d.mall.enabled ? t('مفعّلة', 'On') : t('معطّلة', 'Off')}
          </span>
        </div>
        <p>
          {t(
            'خانة واحدة للعروض المطابقة. الأولوية للمحل الأقل ظهوراً اليوم ثم إجمالاً، ولا يظهر محل مرتين متتاليتين ما دام غيره مؤهلاً. لا تتغيّر نتائج الدليل أو ترتيب الأقرب والأرخص.',
            'One matching offer, rotated between stores by fewest impressions today, then overall, never twice in a row while another is ready. Directory, nearest and cheapest remain unchanged.',
          )}
        </p>
        {!s.storeId &&
          action(
            platform
              ? g.enabled
                ? t('تعطيل التمويل', 'Disable sponsorship')
                : t('السماح بالتمويل', 'Allow sponsorship')
              : g.enabled
                ? t('إيقاف الخانة', 'Turn slot off')
                : t('تشغيل الخانة', 'Turn slot on'),
            () =>
              save(
                platform ? 'platform/placement' : 'admin/placement',
                { enabled: !g.enabled, ...(platform ? { mallId: mall } : {}) },
                g.revision,
              ),
            true,
          )}
        {err && <p role="alert">{err}</p>}
        {notice && <p role="status">{notice}</p>}
      </section>
      {!platform && (
        <>
          <div className="stats store-snapshot">
            {counts.map((x) => (
              <div className="stat" key={x.k}>
                <b className="n">{x.v}</b>
                <span>{x.k}</span>
              </div>
            ))}
          </div>
          {!admin && d.stores[0]?.hidden && (
            <p role="status">
              {t(
                'استبعدت إدارة المول محلك من التوصيات: ',
                'The mall excluded your store from recommendations: ',
              )}
              <span dir="auto">{d.stores[0].reason}</span>
            </p>
          )}
          {admin && selected && (
            <details className="cat-panel">
              <summary>{t('ظهور المحلات في التوصيات', 'Store visibility in recommendations')}</summary>
              <p>
                {t(
                  'يبقى المحل في الدليل والبحث بالاسم. يشمل الاستبعاد التوصيات العادية والمموّلة.',
                  'Exclusion affects organic and sponsored recommendations. Named search and directory remain available.',
                )}
              </p>
              <label>
                {t('المحل', 'Store')}
                <select name="visibilityStore" value={selected.id} onChange={(e) => pick(e.target.value)}>
                  {d.stores.map((x) => (
                    <option key={x.id} value={x.id}>
                      {label(x.name)}
                      {x.hidden ? ' · ' + t('مستبعد', 'Excluded') : ''}
                    </option>
                  ))}
                </select>
              </label>
              <form
                key={selected.id + selected.revision}
                onSubmit={(e) => {
                  e.preventDefault();
                  save(
                    'admin/visibility',
                    {
                      storeId: selected.id,
                      hidden: !selected.hidden,
                      reason: String(new FormData(e.currentTarget).get('reason') ?? ''),
                    },
                    selected.revision,
                  );
                }}
              >
                {selected.hidden ? (
                  <p>{selected.reason}</p>
                ) : (
                  <label>
                    {t('سبب الاستبعاد', 'Reason for exclusion')}
                    <input name="reason" required minLength={3} maxLength={300} />
                  </label>
                )}
                <button className="btn" disabled={busy || s.readOnly}>
                  {selected.hidden
                    ? t('إعادة للتوصيات', 'Restore recommendations')
                    : t('استبعاد من التوصيات', 'Exclude from recommendations')}
                </button>
              </form>
            </details>
          )}
          {admin && !!d.activity.length && (
            <details className="cat-panel">
              <summary>{t('سجل العمليات', 'Recent activity')}</summary>
              <ol className="promo-history" tabIndex={0} aria-label={t('آخر العمليات', 'Recent operations')}>
                {d.activity.map((e) => {
                  const c = d.campaigns.find((x) => x.id === e.target);
                  return (
                    <li key={e.id}>
                      <strong>{explain(e.event)}</strong>{' '}
                      <span dir="auto">{c ? name(c.storeId) + ' · ' + label(c.title) : name(e.target)}</span>
                      <small>{stamp(e.at, d.timezone)}</small>
                    </li>
                  );
                })}
              </ol>
            </details>
          )}
          {d.platform.enabled &&
            !s.readOnly &&
            (d.offers.length ? (
              action(
                admin ? t('إنشاء حملة', 'Create campaign') : t('طلب حملة', 'Request campaign'),
                () => edit(null),
                true,
              )
            ) : (
              <p>{t('لا توجد عروض معتمدة ومؤهلة حالياً.', 'No eligible approved offers right now.')}</p>
            ))}
          {editing === null && d.platform.enabled && !!d.offers.length && (
            <Editor {...{ d, name, admin, busy, save }} close={() => edit(undefined)} />
          )}
          <div className="cat-actions">
            {['', 'pending', 'active'].map((v, i) => (
              <button key={v} className="btn" aria-pressed={filter === v} onClick={() => choose(v)}>
                {[t('الكل', 'All'), t('المراجعة', 'Pending'), t('الدور', 'Rotation')][i]}
              </button>
            ))}
          </div>
          {!visible.length && <p>{t('لا توجد حملات هنا.', 'No campaigns here.')}</p>}
          <div className="cat-grid">
            {visible.map((c, i) => {
              const offer = d.offers.find((o) => o.id === c.offerId);
              return (
                <article className="cat-panel" key={c.id} data-campaign={c.id}>
                  <div className="cat-actions">
                    <span className="cat-tag">
                      {filter === 'active' ? i + 1 + ' · ' : ''}
                      {explain(c.status)}
                    </span>
                    <b dir="auto">{name(c.storeId)}</b>
                  </div>
                  <h3 dir="auto">
                    {label(c.title)} ·{' '}
                    <bdi dir="ltr">
                      {(c.priceMinor / 100).toFixed(2)} {d.currency}
                    </bdi>
                  </h3>
                  <div>
                    {stamp(c.start, d.timezone)} – {stamp(c.end, d.timezone)}
                  </div>
                  <strong>
                    {t('اليوم', 'Today')} {c.today} · {t('إجمالي الظهور', 'Total impressions')} {c.total}
                  </strong>
                  {c.note && <p dir="auto">{c.note}</p>}
                  {c.reason && <p dir="auto">{c.reason}</p>}
                  {c.blocker && ['pending', 'scheduled', 'blocked'].includes(c.status) && (
                    <p>{explain(c.blocker)}</p>
                  )}
                  {!admin &&
                    (c.state === 'rejected' || (c.status !== 'expired' && c.state !== 'withdrawn')) &&
                    action(
                      c.state === 'approved'
                        ? ending === c.id
                          ? t('تأكيد إنهاء الحملة', 'Confirm ending')
                          : t('إنهاء الحملة', 'End campaign')
                        : t('سحب الطلب', 'Withdraw request'),
                      () =>
                        c.state === 'approved' && ending !== c.id
                          ? end(c.id)
                          : save('shop/dropCampaign', { id: c.id }, c.revision),
                    )}
                  {admin && c.state === 'pending' && (
                    <div className="cat-actions">
                      {c.status === 'pending' &&
                        offer &&
                        d.platform.enabled &&
                        c.blocker !== 'changed' &&
                        action(
                          t('الموافقة', 'Approve'),
                          () =>
                            save(
                              'admin/campaignReview',
                              { id: c.id, ok: true, reason: '', slot: false },
                              c.revision,
                            ),
                          true,
                        )}
                      <form
                        key={c.revision}
                        onSubmit={(e) => {
                          e.preventDefault();
                          save(
                            'admin/campaignReview',
                            {
                              id: c.id,
                              ok: false,
                              reason: String(new FormData(e.currentTarget).get('reason')),
                              slot: false,
                            },
                            c.revision,
                          );
                        }}
                      >
                        <label>
                          {t('سبب الرفض', 'Rejection reason')}
                          <input required minLength={3} maxLength={300} name="reason" />
                        </label>
                        <button className="btn" disabled={busy || s.readOnly}>
                          {t('رفض الطلب', 'Reject request')}
                        </button>
                      </form>
                    </div>
                  )}
                  {admin && c.state === 'approved' && c.status !== 'expired' && (
                    <div className="cat-actions">
                      {action(c.paused ? t('استئناف', 'Resume') : t('إيقاف مؤقت', 'Pause'), () =>
                        save('admin/campaignPause', { id: c.id, paused: !c.paused }, c.revision),
                      )}
                      {offer &&
                        d.platform.enabled &&
                        action(t('تعديل الحملة', 'Edit campaign'), () => edit(c))}
                    </div>
                  )}
                  {editing?.id === c.id && offer && editing.revision === c.revision && (
                    <Editor {...{ d, name, admin, busy, save }} row={editing} close={() => edit(undefined)} />
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
function Editor({
  d,
  row,
  admin,
  name,
  busy,
  save,
  close,
}: {
  d: Board;
  row?: Row;
  admin: boolean;
  name: (id: string) => string;
  busy: boolean;
  save: Save;
  close: () => void;
}) {
  const [id, select] = useState(row?.offerId ?? d.offers[0].id),
    [err, fail] = useState('');
  const o = d.offers.find((x) => x.id === id);
  if (!o)
    return (
      <button className="btn" onClick={close}>
        {t('العرض لم يعد متاحاً، إغلاق', 'Offer unavailable, close')}
      </button>
    );
  const local = (ms: number) => toLocal(ms, d.timezone);
  return (
    <form
      key={id}
      className="cat-panel"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          const read = (key: string, ms: number) => {
            const s = String(f.get(key));
            return s === local(ms) ? ms : instant(s, d.timezone);
          };
          const start = read('start', row?.start ?? o.start),
            end = read('end', row?.end ?? o.end);
          if (end <= start || start < o.start || end > o.end) throw Error();
          save(
            admin ? 'admin/campaign' : 'shop/campaign',
            {
              offerId: o.id,
              start,
              end,
              note: String(f.get('note')),
              ...(admin ? { id: row?.id, slot: false } : {}),
            },
            row?.revision,
          );
        } catch {
          fail(t('اختر فترة ضمن مدة العرض.', 'Choose dates within the offer period.'));
        }
      }}
    >
      <label>
        {t('العرض المعتمد', 'Approved offer')}
        <select disabled={!!row} name="promotionOffer" value={id} onChange={(e) => select(e.target.value)}>
          {d.offers.map((x) => (
            <option value={x.id} key={x.id}>
              {label(x.name)} {admin ? ' · ' + name(x.storeId) : ''}
            </option>
          ))}
        </select>
      </label>
      <strong dir="auto">
        {name(o.storeId)} ·{' '}
        <bdi dir="ltr">
          {(o.priceMinor / 100).toFixed(2)} {d.currency}
        </bdi>
      </strong>
      <p>
        {stamp(o.start, d.timezone)} – {stamp(o.end, d.timezone)} · {d.timezone}
      </p>
      <div className="cat-fields">
        <label>
          {t('البداية', 'Start')}
          <input type="datetime-local" required name="start" defaultValue={local(row?.start ?? o.start)} />
        </label>
        <label>
          {t('النهاية', 'End')}
          <input type="datetime-local" required name="end" defaultValue={local(row?.end ?? o.end)} />
        </label>
      </div>
      <label>
        {admin
          ? t('ملاحظة (يراها المحل)', 'Note (the store sees it)')
          : t('ملاحظة للإدارة', 'Note to the mall')}
        <input maxLength={300} name="note" defaultValue={row?.note} />
      </label>
      {err && <p role="alert">{err}</p>}
      <div className="cat-actions">
        <button type="submit" className="btn main" disabled={busy}>
          {admin ? t('حفظ الحملة', 'Save campaign') : t('إرسال الطلب', 'Submit request')}
        </button>
        <button type="button" onClick={close} className="btn">
          {t('إلغاء', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
