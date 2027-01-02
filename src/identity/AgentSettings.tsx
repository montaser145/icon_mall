import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { api, digits, errorText, type Active, type Mall } from './api';
import { toLocal, instant } from './mallTime';
import './catalog.css';
import './billing.css';

type Hours = { opens: number; closes: number; days: number[] };
type Config = {
  averages: Record<'visitors' | 'conversations' | 'questions', number | null>;
  counts: { visitors: number; conversations: number; questions: number };
  zone: string;
  configured: boolean;
  revision: string;
  enabled: boolean;
  allocation: number;
  monthly: number;
  daily: number;
  perSession: number;
  ceiling: number;
  stores: Mall[];
  settings: {
    keepDays?: number;
    hours: Hours;
    exceptions: { storeId: string; hours: Hours }[];
    faq: { question: string; answer: string }[];
    events: { name: string; from: number; until: number; location: string }[];
  };
  usage: {
    model: string;
    inputRate: number;
    outputRate: number;
    input: number;
    output: number;
    pending: number;
    cost: number;
  }[];
  totals: { period: string; spent: number; held: number; blocked: boolean; alerts: number[] }[];
  models?: { model: string; input: number; output: number }[];
};
const dollars = (n: number) => (n / 1e9).toFixed(9).replace(/\.?0+$/, '') || '0';
function readNano(s: string) {
  const value = digits(s).trim().replace(/[٫,]/, '.');
  if (!/^\d{1,7}(\.\d{1,9})?$/.test(value)) throw Error();
  const [a, b = ''] = value.split('.');
  const amount = Number(a) * 1e9 + Number(b.padEnd(9, '0'));
  if (amount > 1e15) throw Error();
  return amount;
}
export function HoursEditor({ h, set }: { h: Hours; set: (v: Hours) => void }) {
  const time = (n: number) =>
    String(Math.floor((n % 1440) / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  const days = t('الأحد الإثنين الثلاثاء الأربعاء الخميس الجمعة السبت', 'Sun Mon Tue Wed Thu Fri Sat').split(
    ' ',
  );
  return (
    <>
      <div className="cat-fields">
        {(['opens', 'closes'] as const).map((k) => (
          <label key={k}>
            {k === 'opens' ? t('يفتح', 'Opens') : t('يغلق', 'Closes')}
            <input
              type="time"
              required
              className="inp"
              value={time(h[k])}
              onChange={(e) => {
                const [hh, mm] = e.target.value.split(':').map(Number);
                if (!Number.isFinite(mm)) return;
                set({ ...h, [k]: hh * 60 + mm || (k === 'opens' ? 0 : 1440) });
              }}
            />
          </label>
        ))}
      </div>
      <div className="cat-actions">
        {days.map((d, i) => (
          <label className="cat-check" key={d}>
            <input
              type="checkbox"
              name="day"
              checked={h.days.includes(i)}
              onChange={(e) =>
                set({ ...h, days: e.target.checked ? [...h.days, i] : h.days.filter((n) => n !== i) })
              }
            />
            {d}
          </label>
        ))}
      </div>
    </>
  );
}
export default function AgentSettings({ s, run }: { s: Active; run: (task: () => Promise<void>) => void }) {
  const platform = s.role === 'super';
  const [selected, pick] = useState(''),
    [malls, list] = useState<Mall[]>([]),
    [data, set] = useState<Config>(),
    [error, fail] = useState(''),
    [version, refresh] = useState(0),
    [saved, success] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    const options = { signal: c.signal, context: s.context };
    async function load() {
      if (platform && !selected) {
        const results = await api<Mall[]>('/platform/malls', options);
        if (c.signal.aborted) return;
        list(results);
        if (!results.length) throw Error();
        pick(results[0].id);
        return;
      }
      const snap = await api<Config>('/views/agent' + (platform ? '?mallId=' + selected : ''), options);
      if (!c.signal.aborted) set(snap);
    }
    load().catch((e) => {
      if (!c.signal.aborted) fail(errorText(e));
    });
    return () => c.abort();
  }, [s.context, platform, selected, version]);
  const reset = () => {
    set(undefined);
    fail('');
    refresh((v) => v + 1);
  };
  const periods: Record<string, string> = {
    platform: t('المنصة هذا الشهر', 'Platform this month'),
    month: t('المول هذا الشهر', 'Mall this month'),
    day: t('المول اليوم', 'Mall today'),
  };
  function panel(d: Config) {
    const { settings: v } = d;
    const change = (patch: Partial<Config['settings']>) => {
      set({ ...d, settings: { ...v, ...patch } });
      success(false);
    };
    const money = (k: 'allocation' | 'monthly' | 'daily' | 'perSession', label: string) => (
      <label>
        {label} · USD
        <input required dir="ltr" className="inp" name={k} inputMode="decimal" defaultValue={dollars(d[k])} />
      </label>
    );
    return (
      <>
        <p className="bill-note">
          {d.configured
            ? t('المزوّد مُعدّ على الخادم.', 'Provider configured on server.')
            : t(
                'البحث المحلي متاح. لم يُضبط مزوّد خارجي.',
                'Local search available. No external provider configured.',
              )}
        </p>
        <div className="cat-panel">
          <b>{t('الاستهلاك الحالي', 'Current usage')}</b>
          {platform && (
            <span>
              {t('سقف المنصة الشهري', 'Platform monthly limit')} · {dollars(d.ceiling)} USD
            </span>
          )}
          {d.models?.map((m) => (
            <small key={m.model}>
              {m.model} · {t('إدخال وإخراج لكل مليون', 'Input and output per million')} · {m.input / 1000} /{' '}
              {m.output / 1000} USD
            </small>
          ))}
          <span>
            {t('مخصص المول الشهري', 'Monthly allocation')} · {dollars(d.allocation)} USD
          </span>
          {!d.totals.length && <small>{t('لا استهلاك مسجّل', 'No usage yet')}</small>}
          {d.totals.map((r) => (
            <div key={r.period}>
              <b>{periods[r.period]}</b>
              <p>
                {t('مستهلك', 'Spent')} {dollars(r.spent)} USD · {t('محجوز', 'Held')} {dollars(r.held)} USD
              </p>
              {r.blocked && (
                <small>
                  {t(
                    'الرصيد المتاح لم يكفِ لحجز تكلفة آخر طلب.',
                    'The last request cost more than the available balance.',
                  )}
                </small>
              )}
              {r.alerts.length > 0 && (
                <strong>
                  {t('تنبيهات تشمل الحجوزات', 'Alerts including holds')} · {r.alerts.join('% · ')}%
                </strong>
              )}
            </div>
          ))}
          <b>{t('هذا الشهر · متوسط التكلفة', 'This month · average cost')}</b>
          {(
            [
              ['visitors', t('الزوار', 'Visitors')],
              ['conversations', t('المحادثات', 'Conversations')],
              ['questions', t('الأسئلة', 'Questions')],
            ] as const
          ).map(([k, label]) => {
            const count = d.counts[k],
              average = d.averages[k];
            return (
              <div key={k} className="bill-line">
                <span>
                  {label} · {count}
                </span>
                <bdi>
                  {average === null
                    ? '—'
                    : (average > 0 && average < 1 ? '< 0.000000001' : dollars(average)) + ' USD'}
                </bdi>
              </div>
            );
          })}
          {d.usage.map((r) => (
            <div key={[r.model, r.inputRate, r.outputRate].join(':')}>
              <b>{r.model}</b>
              <p>
                {t('توكنز الإدخال والإخراج', 'Input and output tokens')} · {r.input ?? 0} / {r.output ?? 0}
              </p>
              <p>
                {dollars(r.cost)} USD · {t('بانتظار التسوية', 'Pending')} {r.pending}
              </p>
            </div>
          ))}
        </div>
        <form
          className="cat-panel"
          onChange={() => success(false)}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const amount = (k: string) => readNano(String(f.get(k)));
            fail('');
            success(false);
            let body;
            try {
              body = platform
                ? { scope: 'platform', mallId: selected, allocation: amount('allocation') }
                : {
                    scope: 'mall',
                    enabled: f.has('enabled'),
                    monthly: amount('monthly'),
                    daily: amount('daily'),
                    perSession: amount('perSession'),
                    settings: v,
                  };
            } catch {
              fail(t('تحقق من المبالغ.', 'Check the amounts.'));
              return;
            }
            run(async () => {
              await api('/commands/agent/settings', { body, revision: d.revision, context: s.context });
              success(true);
              reset();
            });
          }}
        >
          {platform ? (
            money('allocation', t('تخصيص شهري للمول', 'Allocate per month'))
          ) : (
            <>
              <label className="cat-check">
                <input type="checkbox" name="enabled" defaultChecked={d.enabled} />
                {t('تشغيل توصيات المساعد', 'Enable recommendations')}
              </label>
              <small>
                {t(
                  'الصفر يمنع الطلبات المدفوعة. تظل خدمات الدليل متاحة.',
                  'Zero blocks paid requests. The directory remains available.',
                )}
              </small>
              {money('monthly', t('الحد الشهري', 'Monthly limit'))}
              {money('daily', t('الحد اليومي', 'Daily limit'))}
              {money('perSession', t('حد جلسة الزائر', 'Visitor session cap'))}
              <label>
                {t(
                  'الاحتفاظ بذاكرة المساعد بالأيام (٠ للجلسة فقط)',
                  'Assistant retention in days (0 for session only)',
                )}
                <input
                  className="inp"
                  name="keepDays"
                  type="number"
                  min="0"
                  max="90"
                  required
                  value={v.keepDays ?? 0}
                  onChange={(e) => change({ keepDays: Number(e.target.value) })}
                />
              </label>
              <b>
                {t('دوام المحلات الافتراضي', 'Default store hours')} · {d.zone}
              </b>
              <small>
                {t('حدّد أيام العمل حتى تظهر التوصيات.', 'Select operating days to show recommendations.')}
              </small>
              <HoursEditor h={v.hours} set={(hours) => change({ hours })} />
              {v.exceptions.map((x, i) => (
                <div className="cat-panel" key={i}>
                  <label>
                    {t('دوام خاص للمحل', 'Store schedule')}
                    <select
                      className="inp"
                      value={x.storeId}
                      onChange={(e) =>
                        change({
                          exceptions: v.exceptions.map((val, j) =>
                            i === j ? { ...val, storeId: e.target.value } : val,
                          ),
                        })
                      }
                    >
                      {d.stores.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <HoursEditor
                    h={x.hours}
                    set={(hours) =>
                      change({
                        exceptions: v.exceptions.map((val, j) => (i === j ? { ...val, hours } : val)),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => change({ exceptions: v.exceptions.filter((_, j) => j !== i) })}
                  >
                    {t('إزالة الاستثناء', 'Remove override')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn"
                disabled={d.stores.length === v.exceptions.length}
                onClick={() => {
                  const st = d.stores.find((st) => !v.exceptions.some((x) => x.storeId === st.id));
                  if (st) change({ exceptions: [...v.exceptions, { storeId: st.id, hours: v.hours }] });
                }}
              >
                {t('تخصيص دوام محل', 'Override store hours')}
              </button>
              {v.faq.map((x, i) => (
                <div className="cat-panel" key={i}>
                  {(['question', 'answer'] as const).map((k) => (
                    <label key={k}>
                      {k === 'question' ? t('السؤال', 'Question') : t('الإجابة', 'Answer')}
                      <input
                        className="inp"
                        required
                        maxLength={250}
                        value={x[k]}
                        onChange={(e) =>
                          change({
                            faq: v.faq.map((val, j) => (j === i ? { ...val, [k]: e.target.value } : val)),
                          })
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => change({ faq: v.faq.filter((_, j) => j !== i) })}
                  >
                    {t('إزالة السؤال', 'Remove FAQ')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn"
                disabled={v.faq.length >= 20}
                onClick={() => change({ faq: [...v.faq, { question: '', answer: '' }] })}
              >
                {t('إضافة سؤال شائع', 'Add FAQ')}
              </button>
              {v.events.map((x, i) => (
                <div className="cat-panel" key={i}>
                  {(['name', 'location', 'from', 'until'] as const).map((k, l) => {
                    const value = x[k];
                    return (
                      <label key={k}>
                        {
                          [
                            t('الفعالية', 'Event'),
                            t('المكان', 'Venue'),
                            t('البداية', 'Start'),
                            t('النهاية', 'End'),
                          ][l]
                        }
                        <input
                          className="inp"
                          type={typeof value === 'number' ? 'datetime-local' : 'text'}
                          required
                          maxLength={250}
                          value={typeof value === 'number' ? toLocal(value, d.zone) : value}
                          onChange={(e) => {
                            try {
                              const next =
                                typeof value === 'number' ? instant(e.target.value, d.zone) : e.target.value;
                              change({
                                events: v.events.map((val, j) => (j === i ? { ...val, [k]: next } : val)),
                              });
                            } catch {
                              fail(t('تحقق من الوقت', 'Check the time'));
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => change({ events: v.events.filter((_, j) => j !== i) })}
                  >
                    {t('إزالة الفعالية', 'Remove event')}
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn"
                disabled={v.events.length >= 20}
                onClick={() =>
                  change({
                    events: [
                      ...v.events,
                      { name: '', location: '', from: Date.now(), until: Date.now() + 3600000 },
                    ],
                  })
                }
              >
                {t('إضافة فعالية', 'Add event')}
              </button>
            </>
          )}
          {!s.readOnly && (
            <button className="btn main" type="submit">
              {t('حفظ الإعدادات', 'Save settings')}
            </button>
          )}
        </form>
      </>
    );
  }
  return (
    <section className="catalog billing">
      {platform && (
        <label>
          {t('المول', 'Mall')}
          <select
            name="agentMall"
            className="inp"
            value={selected}
            onChange={(e) => {
              pick(e.target.value);
              reset();
              success(false);
            }}
          >
            {malls.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        className="btn"
        onClick={() => {
          success(false);
          reset();
        }}
      >
        {t('تحديث الاستهلاك', 'Refresh usage')}
      </button>
      {saved && <p role="status">{t('تم حفظ إعدادات المساعد.', 'Agent settings saved.')}</p>}
      {error && <p role="alert">{error}</p>}
      {data ? panel(data) : !error && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
    </section>
  );
}
