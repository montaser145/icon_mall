import { useEffect, useState, useRef, type FormEvent } from 'react';
import { api, ApiFault, digits, errorText, type Active, type Mall, uuid } from './api';
import { getLang, n, t, when } from '../i18n';
import type { Label } from './directoryTypes';
import { HoursEditor } from './AgentSettings';
import './manage.css';

type Hours = { opens: number; closes: number; days: number[] };
type Unit = { number: number; floor: Label };
type Pending = {
  id: string;
  model: string;
  started: string;
  ready: boolean;
  inputMax: number;
  outputMax: number;
  reserved: number;
  inputRate: number;
  outputRate: number;
};
type View = {
  stores?: Mall[];
  requests?: (Unit & { storeId: string; name: string; revision: number; note: string })[];
  pending?: Pending[];
  configured?: boolean;
  units?: (Unit & { id: string })[];
  placed?: boolean;
  hours?: Hours;
  closedUntil?: number;
  status?: string;
  reason?: string;
  revision?: number;
  zone?: string;
};
type Run = (body: object, form?: HTMLFormElement) => void;
const usd = (v: number) => (v / 1e9).toFixed(9).replace(/\.?0+$/, '') + ' USD';
const read = (f: FormData, k: string) => String(f.get(k) ?? '');
function Create({ platform, stores, send }: { platform: boolean; stores: Mall[]; send: Run }) {
  const [existing, choose] = useState('');
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    send(
      {
        op: platform ? 'mall' : 'store',
        existing: existing || undefined,
        name: stores.find((x) => x.id === existing)?.name ?? read(f, 'name'),
        account: read(f, 'account'),
        phone: digits(read(f, 'phone')),
        password: read(f, 'password'),
      },
      e.currentTarget,
    );
  };
  return (
    <form data-create className="card col" onSubmit={submit}>
      <h2>
        {platform
          ? t('مول جديد وحساب مديره', 'New mall and admin')
          : t('تسجيل محل وصاحبه', 'Store and owner')}
      </h2>
      {!platform && (
        <label>
          {t('المحل', 'Store')}
          <select value={existing} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('إنشاء محل جديد', 'New store')}</option>
            {stores.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!existing && (
        <label>
          {platform ? t('اسم المول', 'Mall name') : t('اسم المحل', 'Store name')}
          <input name="name" required maxLength={120} />
        </label>
      )}
      <label>
        {platform ? t('اسم مدير المول', 'Admin name') : t('اسم صاحب المحل', 'Owner name')}
        <input name="account" required maxLength={120} />
      </label>
      <label>
        {t('رقم جوال جديد', 'New phone number')}
        <input
          name="phone"
          autoComplete="off"
          dir="ltr"
          inputMode="tel"
          placeholder="05XXXXXXXX"
          required
          maxLength={10}
        />
      </label>
      <label>
        {t('كلمة مرور من 12 حرفًا على الأقل', 'Password · 12 characters minimum')}
        <input
          name="password"
          autoComplete="new-password"
          type="password"
          minLength={12}
          maxLength={128}
          required
        />
      </label>
      <small>
        {platform
          ? t(
              'يبدأ المول بدليل فارغ وبالشيكل. يفعّل المدير التحقق بخطوتين عند الدخول.',
              'Starts with an empty ILS directory. Admin enrolls in two-factor login.',
            )
          : t(
              'بعد التسجيل حدّد الوحدة والفئة من الخريطة، والاشتراك من الفوترة.',
              'Next assign a unit and category in Map and a plan in Billing.',
            )}
      </small>
      <button className="btn main" type="submit">
        {t('إنشاء الحساب', 'Create account')}
      </button>
    </form>
  );
}
function Merchant({ v, send }: { v: View; send: Run }) {
  const [custom, override] = useState(!!v.hours);
  const [hours, change] = useState<Hours>(
    v.hours ?? { opens: 600, closes: 1320, days: [0, 1, 2, 3, 4, 5, 6] },
  );
  const closed = !!v.closedUntil;
  const revision = v.revision;
  const labels: Record<string, string> = {
    pending: t('بانتظار الإدارة', 'Pending'),
    rejected: t('مرفوض', 'Rejected'),
    approved: t('تم نقل المحل', 'Moved'),
    cancelled: t('ملغى', 'Cancelled'),
  };
  return (
    <>
      <form
        data-schedule
        className="card col"
        onSubmit={(e) => {
          e.preventDefault();
          const m = read(new FormData(e.currentTarget), 'minutes');
          send({
            op: 'schedule',
            hours: custom ? hours : null,
            minutes: m === '' ? null : Number(m),
            revision,
          });
        }}
      >
        <h2>{t('دوام المحل', 'Store hours')}</h2>
        <small>
          {t('بتوقيت المول · يؤثر على اقتراحات المساعد', 'Mall time · used in recommendations')} · {v.zone}
        </small>
        <label className="mg-check">
          <input
            name="custom"
            type="checkbox"
            checked={custom}
            onChange={(e) => override(e.target.checked)}
          />
          {t('تخصيص الدوام بدل دوام الإدارة', 'Override management hours')}
        </label>
        {custom && <HoursEditor h={hours} set={change} />}
        {custom && !hours.days.length && <p role="alert">{t('اختر أيام العمل.', 'Select working days.')}</p>}
        <label>
          {t('الإغلاق المؤقت', 'Temporary closure')}
          <select name="minutes" defaultValue="">
            <option value="">
              {closed
                ? t('مغلق حتى', 'Closed until') +
                  ' ' +
                  new Date(v.closedUntil!).toLocaleString(
                    getLang() === 'ar' ? 'ar-u-nu-latn-ca-gregory' : 'en-GB',
                    { timeZone: v.zone },
                  )
                : t('حسب الدوام', 'Follow hours')}
            </option>
            {closed ? <option value="0">{t('إلغاء الإغلاق الآن', 'End closure now')}</option> : null}
            {[30, 60, 120, 240, 1440].map((m) => (
              <option value={m} key={m}>
                {m < 60 ? t('نصف ساعة', '30 minutes') : m / 60 + t(' ساعة', ' h')}
              </option>
            ))}
          </select>
        </label>
        <small>
          {t(
            'يوقف الإغلاق العروض الجديدة ويحافظ على الكوبونات الصادرة.',
            'Closure hides offers. Issued coupons stay valid.',
          )}
        </small>
        <button
          className="btn main"
          disabled={custom && (!hours.days.length || hours.opens === hours.closes)}
        >
          {t('حفظ الدوام', 'Save hours')}
        </button>
      </form>
      <section className="card col">
        <h2>{t('طلب نقل المحل', 'Request relocation')}</h2>
        {v.status && (
          <p>
            {labels[v.status]} {v.reason}
          </p>
        )}
        {v.status === 'pending' ? (
          <button className="btn" onClick={() => send({ op: 'cancel', revision })}>
            {t('سحب الطلب', 'Withdraw request')}
          </button>
        ) : v.placed === false ? (
          <p>
            {t(
              'محلك بلا وحدة بعد. إدارة المول تحدد أول وحدة من الهيكل والدليل.',
              'Your store has no unit yet. Mall management assigns the first one.',
            )}
          </p>
        ) : !v.units?.length ? (
          <p>{t('لا توجد وحدة متاحة للنقل.', 'No available units.')}</p>
        ) : (
          <form
            className="col"
            data-relocate
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              send({ op: 'move', unit: read(f, 'unit'), note: read(f, 'note'), revision });
            }}
          >
            <label>
              {t('الوحدة الشاغرة', 'Vacant unit')}
              <select name="unit" required>
                {v.units.map((x) => (
                  <option key={x.id} value={x.id}>
                    {n(x.floor)} · {x.number}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('ملاحظة للإدارة', 'Note to management')}
              <textarea name="note" maxLength={240} />
            </label>
            <button className="btn">{t('إرسال للموافقة', 'Request approval')}</button>
          </form>
        )}
      </section>
    </>
  );
}
function Settle({ p, send }: { p: Pending; send: Run }) {
  const [input, setInput] = useState(''),
    [output, setOutput] = useState('');
  return (
    <details className="mg-item">
      <summary>
        {p.model} · {usd(p.reserved)} · {when(Date.parse(String(p.started)))}
      </summary>
      <small dir="ltr">{p.id}</small>
      {p.ready ? (
        <form
          data-settle
          className="col"
          onSubmit={(e) => {
            e.preventDefault();
            send({
              op: 'settle',
              id: p.id,
              input: Number(input),
              output: Number(output),
              reference: read(new FormData(e.currentTarget), 'reference'),
            });
          }}
        >
          <label>
            {t('توكنات الإدخال', 'Input tokens')}
            <input
              name="input"
              type="number"
              min="0"
              max={p.inputMax}
              required
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </label>
          <label>
            {t('توكنات الإخراج', 'Output tokens')}
            <input
              name="output"
              type="number"
              min="0"
              max={p.outputMax}
              required
              value={output}
              onChange={(e) => setOutput(e.target.value)}
            />
          </label>
          <label>
            {t('مرجع كشف المزوّد', 'Provider statement reference')}
            <input name="reference" required minLength={6} maxLength={120} />
          </label>
          <label className="mg-check">
            <input type="checkbox" required />
            {t('راجعت الكشف وأؤكد التكلفة', 'Verified against provider statement')} ·{' '}
            {usd(Number(input) * p.inputRate + Number(output) * p.outputRate)}
          </label>
          <button className="btn main">{t('تثبيت التسوية', 'Confirm settlement')}</button>
        </form>
      ) : (
        <p>{t('انتظر 15 دقيقة من وقت الطلب قبل التسوية.', 'Available 15 minutes after the request.')}</p>
      )}
    </details>
  );
}
export default function Manage({ s, sync }: { s: Active; sync: () => void }) {
  const platform = s.role === 'super';
  const [malls, list] = useState<Mall[]>([]),
    [mall, choose] = useState('');
  const [v, set] = useState<View>(),
    [count, refresh] = useState(0),
    [busy, wait] = useState(false),
    [error, warn] = useState(''),
    [notice, saved] = useState('');
  const [probe, result] = useState<{ model: string; ok: boolean }[]>();
  const key = useRef(uuid());
  const context = s.context;
  const update = () => refresh((x) => x + 1);
  useEffect(() => {
    const c = new AbortController();
    const opts = { context, signal: c.signal };
    async function load() {
      try {
        let selected = mall;
        if (platform) {
          const data = await api<Mall[]>('/platform/malls', opts);
          if (c.signal.aborted) return;
          list(data);
          selected = selected || data[0]?.id || '';
          if (selected !== mall) {
            choose(selected);
            return;
          }
        }
        const page = await api<View>('/views/manage' + (selected ? '?mallId=' + selected : ''), opts);
        if (!c.signal.aborted) {
          set(page);
          warn('');
        }
      } catch (e) {
        if (!c.signal.aborted) warn(errorText(e));
      }
    }
    void load();
    return () => c.abort();
  }, [context, count, platform, mall]);
  const send = async (body: object, form?: HTMLFormElement) => {
    if (busy) return;
    wait(true);
    warn('');
    saved('');
    const isProbe = 'op' in body && body.op === 'probe';
    if (isProbe) result(undefined);
    try {
      const r = await api<{ id?: string; models?: { model: string; ok: boolean }[] }>('/commands/manage', {
        context,
        body,
        nonce: key.current,
      });
      key.current = uuid();
      if (isProbe) {
        result(r.models ?? []);
        return;
      }
      form?.reset();
      saved(t('تم الحفظ', 'Saved'));
      if ('op' in body && body.op === 'mall' && r.id) choose(r.id);
      set(undefined);
      update();
    } catch (e) {
      warn(errorText(e));
      if (e instanceof ApiFault && e.status < 500) {
        key.current = uuid();
        if (e.status === 401 || e.status === 403) sync();
      }
    } finally {
      wait(false);
    }
  };
  return (
    <div className="mg col">
      <div className="row between">
        <button
          className="btn"
          disabled={busy}
          onClick={() => {
            set(undefined);
            saved('');
            update();
          }}
        >
          {t('تحديث البيانات', 'Refresh')}
        </button>
        {notice && <strong role="status">{notice}</strong>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!v && !error && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {v && (
        <fieldset disabled={busy || s.readOnly} className="mg-grid">
          {s.storeId ? (
            <Merchant v={v} send={send} />
          ) : (
            <>
              {(platform || s.permissions.includes('staff')) && (
                <Create platform={platform} stores={v.stores ?? []} send={send} />
              )}
              {platform ? (
                <div className="col">
                  <section className="card col">
                    <h2>{t('اتصال المساعد', 'AI connection')}</h2>
                    {v.configured ? (
                      <button data-probe className="btn" onClick={() => send({ op: 'probe' })}>
                        {t('فحص الوصول للنماذج', 'Check model access')}
                      </button>
                    ) : (
                      <p>{t('المزوّد غير مهيأ على الخادم.', 'Provider is not configured on the server.')}</p>
                    )}
                    <small>
                      {t(
                        'يفحص الوصول دون إرسال محادثة أو طلب توليد.',
                        'Checks access without sending a conversation or generating text.',
                      )}
                    </small>
                    {probe?.map((m) => (
                      <b data-model={m.ok} key={m.model}>
                        {m.model} · {m.ok ? t('متصل', 'Connected') : t('تعذّر الاتصال', 'Connection failed')}
                      </b>
                    ))}
                  </section>
                  <section className="card col">
                    <h2>{t('تسويات الاستهلاك المعلّقة', 'Pending AI usage')}</h2>
                    <select
                      aria-label={t('المول', 'Mall')}
                      value={mall}
                      onChange={(e) => {
                        set(undefined);
                        choose(e.target.value);
                      }}
                    >
                      {malls.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    {!v.pending?.length && <p>{t('لا توجد حجوزات معلّقة.', 'No pending reservations.')}</p>}
                    {v.pending?.map((p) => (
                      <Settle key={p.id} p={p} send={(body) => send({ ...body, mallId: mall })} />
                    ))}
                  </section>
                </div>
              ) : (
                s.permissions.includes('structure') && (
                  <section className="card col">
                    <h2>{t('طلبات نقل المحلات', 'Relocation requests')}</h2>
                    {!v.requests?.length && <p>{t('لا توجد طلبات معلّقة.', 'No pending requests.')}</p>}
                    {v.requests?.map((r) => (
                      <form
                        className="col mg-item"
                        data-decision
                        key={r.storeId}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const approve =
                            (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'approve';
                          send({
                            op: 'decision',
                            storeId: r.storeId,
                            revision: r.revision,
                            approve,
                            reason: read(new FormData(e.currentTarget), 'reason'),
                          });
                        }}
                      >
                        <strong>
                          {r.name} · {n(r.floor)} · {r.number}
                        </strong>
                        <p>{r.note}</p>
                        <label>
                          {t('السبب مطلوب عند الرفض', 'Reason required for rejection')}
                          <input name="reason" maxLength={240} />
                        </label>
                        <button className="btn main" value="approve">
                          {t('الموافقة وتنفيذ النقل', 'Approve and move')}
                        </button>
                        <button className="btn" value="reject">
                          {t('رفض الطلب', 'Reject')}
                        </button>
                      </form>
                    ))}
                  </section>
                )
              )}
            </>
          )}
        </fieldset>
      )}
    </div>
  );
}
