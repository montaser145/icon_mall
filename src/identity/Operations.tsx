import { useEffect, useRef, useState, type FormEvent } from 'react';
import { t, getLang } from '../i18n';
import { api, ApiFault, errorText, type Active, uuid } from './api';
import './catalog.css';
import './operations.css';

type Props = { s?: Active; base: string; portal: string; view: string; ticket?: string; sync: () => void };
type Case = {
  id: string;
  done: boolean;
  kind: string;
  source: string;
  revision: number;
  subject: string;
  body: string;
  mall: string;
  store?: string;
  updated: number;
  escalation?: string;
  replies?: { origin: string; revision: number; text: string; at: number }[];
};
type Notice = {
  id: string;
  at: number;
  read: boolean;
  event: string;
  perm: string;
  n: number;
  ticket?: string;
};
type Audit = {
  id: string;
  at: number;
  role: string;
  actor?: string;
  who?: string;
  reference?: string;
  action: string;
  change: Record<string, string | number | boolean>;
};
type List<T> = { items: T[]; after: string | null; unread?: number };
type Entry = Case | Notice | Audit;
const date = (ms: number) =>
  new Intl.DateTimeFormat(getLang() === 'ar' ? 'ar-u-nu-latn-ca-gregory' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ms);
function title(key: string) {
  const labels: Record<string, string> = {
    'support.support': t('طلب دعم جديد', 'Support requested'),
    'support.complaint': t('شكوى زائر', 'Visitor complaint'),
    'support.upgrade': t('طلب ترقية', 'Upgrade request'),
    'support.renewal': t('طلب تجديد', 'Renewal request'),
    'support.open': t('فتح تذكرة', 'Ticket opened'),
    'support.reply': t('رد جديد', 'New reply'),
    'support.reopen': t('إعادة فتح التذكرة', 'Ticket reopened'),
    'support.close': t('إغلاق التذكرة', 'Ticket closed'),
    'support.escalate': t('تحويل إلى المنصة', 'Sent to platform'),
    'campaign.approved': t('اعتماد حملة', 'Campaign approved'),
    'campaign.rejected': t('رفض حملة', 'Campaign rejected'),
    'admin/campaignPause': t('تغيير حالة الحملة', 'Campaign status changed'),
    'shop/campaign': t('طلب تمويل', 'Campaign request'),
    'shop/dropCampaign': t('سحب طلب تمويل', 'Campaign withdrawn'),
    'admin/visibility': t('تغيير ظهور المحل', 'Store visibility changed'),
    'admin/campaignReview': t('مراجعة حملة', 'Campaign review'),
    'admin/campaign': t('تعديل حملة', 'Campaign update'),
    'placement.platform': t('صلاحية التمويل', 'Sponsorship permission'),
    'placement.mall': t('خانة التمويل', 'Sponsored slot'),
    'catalog.submit': t('محتوى بانتظار المراجعة', 'Content awaiting review'),
    'catalog.approve': t('اعتماد المحتوى', 'Content approved'),
    'catalog.reject': t('رفض المحتوى', 'Content rejected'),
    'catalog.hold': t('تعليق النشر', 'Publication held'),
    'catalog.release': t('إعادة النشر', 'Publication restored'),
    'coupon.issue': t('إصدار كوبون', 'Coupon issued'),
    'coupon.cancel': t('إلغاء كوبون', 'Coupon cancelled'),
    'coupon.redeem': t('صرف كوبون', 'Coupon redeemed'),
    payment: t('تسجيل دفعة', 'Payment recorded'),
    invoice: t('فاتورة جديدة', 'New invoice'),
    reversal: t('عكس دفعة', 'Payment reversed'),
    void: t('إلغاء فاتورة', 'Invoice voided'),
    'subscription.active': t('تحديث اشتراك فعّال', 'Active subscription updated'),
    'subscription.suspended': t('تعليق الاشتراك', 'Subscription suspended'),
    'subscription.ending': t('الاشتراك ينتهي خلال أسبوع', 'Subscription ends within a week'),
    system: t('النظام', 'System'),
    'subscription.cancelled': t('إلغاء الاشتراك', 'Subscription cancelled'),
    visitor: t('زائر', 'Visitor'),
    mall: t('إدارة المول', 'Mall team'),
    shop: t('المحل', 'Store'),
    platform: t('المنصة', 'Platform'),
    admin: t('مدير المول', 'Mall admin'),
    owner: t('صاحب المحل', 'Owner'),
    cashier: t('كاشير', 'Cashier'),
    staff: t('موظف', 'Staff'),
    employee: t('موظف', 'Employee'),
    moderator: t('مشرف', 'Moderator'),
    finance: t('المالية', 'Finance'),
    revision: t('الإصدار', 'Revision'),
    rev: t('الإصدار السابق', 'Previous revision'),
    days: t('الأيام', 'Days'),
    kind: t('النوع', 'Type'),
    done: t('مغلقة', 'Closed'),
    hidden: t('مخفي', 'Hidden'),
    state: t('الحالة', 'Status'),
    enabled: t('مفعّل', 'Enabled'),
    from: t('سابقاً', 'Previously'),
    paused: t('متوقفة', 'Paused'),
    active: t('نشط', 'Active'),
    approved: t('معتمد', 'Approved'),
    rejected: t('مرفوض', 'Rejected'),
    pending: t('بانتظار الموافقة', 'Pending'),
    withdrawn: t('مسحوب', 'Withdrawn'),
    support: t('دعم', 'Support'),
    complaint: t('شكوى', 'Complaint'),
    upgrade: t('ترقية', 'Upgrade'),
    renewal: t('تجديد', 'Renewal'),
    login: t('تسجيل الدخول', 'Sign in'),
    mfa: t('التحقق بخطوتين', 'Two-factor verification'),
    profile: t('تعديل الحساب', 'Account update'),
    access: t('تعديل الصلاحيات', 'Access change'),
    preview: t('بدء المعاينة', 'Preview started'),
    'end-preview': t('إنهاء المعاينة', 'Preview ended'),
    'agent.mall': t('إعدادات المساعد', 'Agent settings'),
    'agent.platform': t('ميزانية المساعد', 'Agent budget'),
    'billing.invoice': t('إصدار فاتورة', 'Invoice issued'),
    'billing.admin/pay': t('تحصيل دفعة', 'Payment received'),
    'billing.admin/reverse': t('عكس دفعة', 'Payment reversed'),
    'billing.admin/subscribe': t('تفعيل الاشتراك', 'Subscription activated'),
  };
  if (key.startsWith('budget.')) {
    const [, period, n] = key.split('.');
    return t(
      'بلغ استهلاك ميزانية ' +
        (period === 'platform' ? 'المنصة' : period === 'month' ? 'الشهر' : 'اليوم') +
        ' ' +
        n +
        '٪',
      period + ' budget reached ' + n + '%',
    );
  }
  return labels[key] ?? key;
}
function link(n: Notice, portal: string) {
  const path = n.ticket
    ? 'support/' + n.ticket
    : n.event.startsWith('budget.')
      ? 'ai'
      : n.perm === 'platform' || n.perm.endsWith('billing') || n.perm === 'finance'
        ? 'billing'
        : n.perm === 'm.coupons'
          ? 'coupons'
          : n.perm === 'campaigns' || /campaign|visibility/i.test(n.event)
            ? 'campaigns'
            : 'catalog';
  return '#' + portal + '-' + path;
}
export default function Operations({ s, base, view, portal, ticket, sync }: Props) {
  const [filter, choose] = useState(''),
    [after, page] = useState(''),
    [data, set] = useState<List<Entry>>(),
    [version, reload] = useState(0),
    [error, fail] = useState(''),
    [message, say] = useState(''),
    [busy, lock] = useState(false),
    [compose, edit] = useState(false),
    [from, start] = useState(''),
    [until, end] = useState('');
  const last = useRef<{ payload: string; nonce: string } | undefined>(undefined);
  const guest = !s,
    admin = !!s?.permissions.includes('settings'),
    platform = s?.role === 'super',
    // A read-only mall can still write to the platform and read its messages.
    write = !s?.readOnly || admin;
  const full = !s?.readOnly;
  const href = '#' + portal + '-support';
  const params = new URLSearchParams();
  if (ticket) params.set('id', ticket);
  if (after) params.set('after', after);
  if (filter) params.set(view === 'audit' ? 'action' : view === 'support' ? 'status' : 'unread', filter);
  if (from) params.set('from', String(new Date(from + 'T00:00').getTime()));
  if (until) {
    const next = new Date(until + 'T00:00');
    next.setDate(next.getDate() + 1);
    params.set('until', String(next.getTime()));
  }
  const path = base + '/' + view + '?' + params;
  const refresh = () => reload((i) => i + 1);
  useEffect(() => {
    let c: AbortController | undefined;
    const load = async () => {
      if (document.hidden) return;
      c?.abort();
      const ctrl = new AbortController();
      c = ctrl;
      try {
        const d = await api<List<Entry>>(path, { context: s?.context, signal: ctrl.signal });
        if (!ctrl.signal.aborted) {
          set(d);
          fail('');
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        // Keep what is on the screen, and a reply being written, when only the connection is gone.
        if (e instanceof ApiFault && e.status < 500) set(undefined);
        fail(errorText(e));
        if (e instanceof ApiFault && (e.status === 401 || (!guest && [403, 409].includes(e.status)))) sync();
      }
    };
    void load();
    const timer = setInterval(load, 20000);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(timer);
      c?.abort();
      document.removeEventListener('visibilitychange', load);
    };
  }, [path, version, s?.context, sync, guest]);
  async function send(op: string, body: object, revision?: number) {
    if (busy || (!write && op !== 'system/read')) return;
    const payload = JSON.stringify([op, body, revision]);
    if (last.current?.payload !== payload) last.current = { payload, nonce: uuid() };
    lock(true);
    say('');
    try {
      const result = await api<{ id?: string }>(guest ? base + '/' + op : '/commands/' + op, {
        context: s?.context,
        nonce: last.current.nonce,
        revision: revision ? String(revision) : undefined,
        body,
      });
      last.current = undefined;
      edit(false);
      say(t('تم الحفظ', 'Saved'));
      window.dispatchEvent(new Event('icon-inbox'));
      refresh();
      return result;
    } catch (e) {
      if (e instanceof ApiFault && e.status === 409) {
        say(
          t(
            'تغيّرت التذكرة أو يوجد طلب مفتوح. راجع آخر تحديث.',
            'Ticket changed or request already open. Check the latest update.',
          ),
        );
        refresh();
      } else say(errorText(e));
      if (e instanceof ApiFault && [401, 403].includes(e.status)) sync();
    } finally {
      lock(false);
    }
  }
  const mark = (ids: string[]) => send(guest ? 'read' : 'system/read', { ids });
  const filterBy = (v: string) => {
    choose(v);
    page('');
    set(undefined);
    say('');
  };
  const details = ticket ? (data?.items[0] as Case | undefined) : undefined;
  const respond = !!details && (platform || (admin && details.source !== 'mall'));
  const answering = !!details && (respond || !details.done) && (full || (admin && details.source === 'mall'));
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const result = await send(guest ? 'complaint' : admin ? 'admin/askPlatform' : 'shop/request', {
      subject: f.get('subject'),
      body: f.get('body'),
      ...(s?.storeId ? { kind: f.get('kind') } : admin && ticket ? { parent: ticket } : {}),
    });
    if (result?.id) location.hash = href + '/' + result.id;
  }
  const unread = (view === 'inbox' ? (data?.items as Notice[]) : undefined)?.filter((n) => !n.read) ?? [];
  const options =
    view === 'support'
      ? [
          ['', t('الكل', 'All')],
          ['open', t('مفتوحة', 'Open')],
          ['done', t('مغلقة', 'Closed')],
        ]
      : [
          ['', t('الكل', 'All')],
          ['1', t('غير مقروءة', 'Unread')],
        ];
  return (
    <section className="catalog ops" aria-busy={busy}>
      {guest && (
        <h1>{view === 'inbox' ? t('شو الجديد؟', "What's new?") : t('محتاج مساعدة؟', 'Need help?')}</h1>
      )}
      {guest && (
        <div className="cat-actions">
          <a className="btn" href={href} aria-current={view === 'support' ? 'page' : undefined}>
            {t('الدعم', 'Support')}
          </a>
          <a className="btn" href="#v-inbox" aria-current={view === 'inbox' ? 'page' : undefined}>
            {t('الإشعارات', 'Notifications')}
          </a>
        </div>
      )}
      <div className="cat-actions">
        {ticket ? (
          <a href={href} className="btn">
            {t('رجوع للتذاكر', 'All tickets')}
          </a>
        ) : (
          view !== 'audit' &&
          options.map(([v, l]) => (
            <button className="btn" key={v} aria-pressed={filter === v} onClick={() => filterBy(v)}>
              {l}
            </button>
          ))
        )}
        <button className="btn" onClick={refresh}>
          {t('تحديث', 'Refresh')}
        </button>
      </div>
      {view === 'audit' && (
        <div className="cat-fields cat-panel">
          <label>
            {t('نوع العملية', 'Action')}
            <select value={filter} onChange={(e) => filterBy(e.target.value)}>
              {Object.entries({
                '': t('الكل', 'All'),
                'support.': t('الدعم', 'Support'),
                'billing.': t('الفوترة', 'Billing'),
                'catalog.': t('الكتالوج', 'Catalog'),
                'coupon.': t('الكوبونات', 'Coupons'),
                'admin/campaign': t('إدارة الحملات', 'Campaign management'),
                'shop/': t('طلبات الحملات', 'Campaign requests'),
                'placement.': t('التمويل', 'Placement'),
                'structure.': t('الخريطة', 'Map'),
                'agent.': t('المساعد', 'Agent'),
                access: t('الصلاحيات', 'Permissions'),
              }).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('من تاريخ', 'From')}
            <input
              type="date"
              value={from}
              max={until}
              onChange={(e) => {
                start(e.target.value);
                page('');
              }}
            />
          </label>
          <label>
            {t('حتى تاريخ', 'Through')}
            <input
              type="date"
              value={until}
              min={from}
              onChange={(e) => {
                end(e.target.value);
                page('');
              }}
            />
          </label>
        </div>
      )}
      {view === 'support' && !ticket && !platform && write && (
        <button className="btn main" onClick={() => edit(!compose)} aria-expanded={compose}>
          {guest
            ? t('تقديم شكوى', 'Submit a complaint')
            : admin
              ? t('طلب دعم المنصة', 'Contact platform')
              : t('طلب جديد', 'New request')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {details && (
        <article className="cat-panel">
          <div className="cat-actions">
            <span className={details.done ? 'badge' : 'badge warn'}>
              {details.done ? t('مغلقة', 'Closed') : t('مفتوحة', 'Open')}
            </span>
            {title('support.' + details.kind)} · {details.store || details.mall}
          </div>
          <h2 dir="auto">{details.subject}</h2>
          <p dir="auto">{details.body}</p>
          {details.replies?.map((r) => (
            <section className="ops-answer" key={r.revision}>
              <b>{title(r.origin)}</b> · <small>{date(r.at)}</small>
              <p dir="auto">{r.text}</p>
            </section>
          ))}
          {answering && (
            <form
              className="cat-info"
              key={details.id}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const form = e.currentTarget;
                void send(
                  guest
                    ? 'followUp'
                    : respond
                      ? 'admin/reply'
                      : s.storeId
                        ? 'shop/followUp'
                        : 'admin/followUp',
                  guest
                    ? { id: details.id, text: f.get('text'), revision: details.revision }
                    : { id: details.id, text: f.get('text'), done: f.has('done') },
                  guest ? undefined : details.revision,
                ).then((ok) => ok && form.reset());
              }}
            >
              <label>
                {t('ردّك', 'Your reply')}
                <textarea required name="text" maxLength={2000} rows={3} dir="auto" />
              </label>
              {respond && !details.done && (
                <label className="cat-check">
                  <input name="done" type="checkbox" />
                  {t('إغلاق بعد الرد', 'Close after reply')}
                </label>
              )}
              <button className="btn main" disabled={busy}>
                {details.done ? t('إعادة فتح وإرسال', 'Reopen and reply') : t('إرسال الرد', 'Send reply')}
              </button>
            </form>
          )}
          {admin &&
            details.source !== 'mall' &&
            (details.escalation ? (
              <a className="btn" href={href + '/' + details.escalation}>
                {t('متابعة تذكرة المنصة', 'View escalation')}
              </a>
            ) : (
              !details.done &&
              write && (
                <button className="btn" onClick={() => edit(true)}>
                  {t('تصعيد للمنصة', 'Escalate to platform')}
                </button>
              )
            ))}
        </article>
      )}
      {compose && (!ticket || (details && !details.done && !details.escalation)) && (
        <form className="cat-panel" onSubmit={create}>
          {s?.storeId && (
            <label>
              {t('نوع الطلب', 'Request type')}
              <select name="kind">
                {s.permissions.includes('m.settings') && (
                  <option value="support">{t('دعم فني', 'Technical support')}</option>
                )}
                {s.permissions.includes('m.billing') && (
                  <>
                    <option value="upgrade">{t('ترقية الباقة', 'Upgrade')}</option>
                    <option value="renewal">{t('تجديد الاشتراك', 'Renewal')}</option>
                  </>
                )}
              </select>
            </label>
          )}
          <p>
            {admin
              ? t(
                  'تصل للمنصة الرسالة أدناه فقط. لا تُدرج بيانات شخصية.',
                  'Only this message goes to the platform. Omit personal details.',
                )
              : t('لا تكتب كلمات مرور أو رموز دفع.', 'Leave out passwords and payment codes.')}
          </p>
          <label>
            {t('الموضوع', 'Subject')}
            <input name="subject" required minLength={2} maxLength={120} dir="auto" />
          </label>
          <label>
            {t('التفاصيل', 'Details')}
            <textarea required minLength={2} rows={4} maxLength={2000} name="body" dir="auto" />
          </label>
          <div className="cat-actions">
            <button className="btn main" disabled={busy}>
              {t('إرسال الطلب', 'Submit request')}
            </button>
            <button className="btn" type="button" onClick={() => edit(false)}>
              {t('إلغاء', 'Cancel')}
            </button>
          </div>
        </form>
      )}
      {view === 'inbox' && data && (
        <div className="cat-actions">
          <strong>
            {t('غير المقروء', 'Unread')} · {data.unread}
          </strong>
          {!!unread.length && (
            <button className="btn" disabled={busy} onClick={() => void mark(unread.map((n) => n.id))}>
              {t('تحديد الصفحة كمقروءة', 'Mark page read')}
            </button>
          )}
        </div>
      )}
      {!ticket && !!data?.items.length && (
        <div className="ops-list">
          {data.items.map((row) => {
            if ('event' in row)
              return (
                <article className="cat-panel" key={row.id}>
                  <strong>
                    {title(row.event)} {row.n > 1 && <bdi>×{row.n}</bdi>}
                  </strong>
                  <small>{date(row.at)}</small>
                  <div className="cat-actions">
                    <a href={link(row, portal)} className="btn">
                      {t('فتح', 'Open')}
                    </a>
                    {!row.read && (
                      <button disabled={busy} className="btn main" onClick={() => void mark([row.id])}>
                        {t('تحديد كمقروء', 'Mark read')}
                      </button>
                    )}
                  </div>
                </article>
              );
            if ('action' in row)
              return (
                <article className="cat-panel" key={row.id}>
                  <h3>{title(row.action)}</h3>
                  <small>
                    {date(row.at)} · {title(row.role)} ·{' '}
                    {row.who ? <bdi>{row.who}</bdi> : row.actor && <bdi>#{row.actor}</bdi>}
                  </small>
                  <div className="cat-actions">
                    <code dir="ltr">{row.action}</code>
                    {row.reference && <bdi>#{row.reference}</bdi>}
                  </div>
                  {!!Object.keys(row.change).length && (
                    <div>
                      {Object.entries(row.change)
                        .map(
                          ([k, v]) =>
                            title(k) +
                            ' · ' +
                            (typeof v === 'boolean'
                              ? v
                                ? t('نعم', 'Yes')
                                : t('لا', 'No')
                              : title(String(v))),
                        )
                        .join(' · ')}
                    </div>
                  )}
                </article>
              );
            return (
              <a href={href + '/' + row.id} key={row.id} className="cat-panel ops-ticket">
                <div className="cat-actions">
                  <span className={row.done ? 'badge' : 'badge warn'}>
                    {row.done ? t('مغلقة', 'Closed') : t('مفتوحة', 'Open')}
                  </span>
                  {title('support.' + row.kind)}
                </div>
                <strong dir="auto">{row.subject}</strong>
                <small>
                  {row.store || row.mall} · {date(row.updated)}
                </small>
              </a>
            );
          })}
        </div>
      )}
      {!data && !error && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {data && !data.items.length && (
        <div className="empty">
          <h2>{t('لا توجد نتائج هنا.', 'Nothing here yet.')}</h2>
        </div>
      )}
      {data?.after && (
        <button className="btn" onClick={() => page(data.after!)}>
          {t('الصفحة التالية', 'Next page')}
        </button>
      )}
      {after && (
        <button className="btn" onClick={() => page('')}>
          {t('العودة للأحدث', 'Back to latest')}
        </button>
      )}
    </section>
  );
}
