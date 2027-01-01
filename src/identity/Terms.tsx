import { useState } from 'react';
import { t, n } from '../i18n';
import { stamp } from './catalogView';
import { money, minor, numberOf, type BillingData, type Send, type Plan, type Term } from './billingTypes';

const labels = () =>
  ({
    product: t('المنتجات', 'Products'),
    offer: t('العروض', 'Offers'),
    profile: t('ملف المحل', 'Store profile'),
    coupons: t('الكوبونات', 'Coupons'),
    ai: t('اقتراحات المساعد', 'Recommendations'),
    analytics: t('التحليلات', 'Analytics'),
  }) as Record<string, string>;
function Editor({ plan, send, currency }: { plan?: Plan; send: Send; currency: string }) {
  const [invalid, fail] = useState(false);
  return (
    <details className="cat-panel">
      <summary>
        {plan
          ? t('تعديل الباقة', 'Edit plan') +
            ' · ' +
            n(plan.name) +
            (plan.active ? '' : t(' (متوقفة)', ' (disabled)'))
          : t('إنشاء باقة', 'New plan')}
      </summary>
      <form
        className="bill-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget),
            priceMinor = minor(String(form.get('price'))),
            features = form.getAll('features');
          if (!priceMinor || !features.length) return fail(true);
          const ar = String(form.get('ar')).trim(),
            en = String(form.get('en')).trim() || ar;
          send(
            'admin/plan',
            {
              id: plan?.id,
              name: { ar, en },
              priceMinor,
              features,
              months: numberOf(form, 'months'),
              trialDays: numberOf(form, 'trial'),
              remindDays: numberOf(form, 'remind'),
              active: form.has('enabled'),
            },
            plan?.revision,
          );
        }}
      >
        <div className="cat-fields">
          <label>
            {t('اسم الباقة', 'Plan name')}
            <input name="ar" required maxLength={70} defaultValue={plan?.name.ar} />
          </label>
          <label>
            {t('الاسم بالإنجليزية', 'English name')}
            <input name="en" dir="ltr" maxLength={70} defaultValue={plan?.name.en} />
          </label>
          <label>
            {t('السعر', 'Price')} · {currency}
            <input
              name="price"
              inputMode="decimal"
              required
              defaultValue={plan ? money(plan.priceMinor) : ''}
            />
          </label>
          <label>
            {t('المدة بالأشهر', 'Months')}
            <input type="number" name="months" min={1} max={36} required defaultValue={plan?.months ?? 1} />
          </label>
          <label>
            {t('أيام التجربة', 'Trial days')}
            <input
              type="number"
              name="trial"
              min={0}
              max={365}
              required
              defaultValue={plan?.trialDays ?? 0}
            />
          </label>
          <label>
            {t('التنبيه قبل الانتهاء بأيام', 'Days before expiry alert')}
            <input
              type="number"
              name="remind"
              min={0}
              max={90}
              required
              defaultValue={plan?.remindDays ?? 7}
            />
          </label>
        </div>
        <b>{t('المزايا المشمولة', 'Included features')}</b>
        <div className="cat-actions">
          {Object.entries(labels()).map(([k, label]) => (
            <label key={k} className="cat-check">
              <input
                type="checkbox"
                name="features"
                value={k}
                defaultChecked={(plan?.features ?? ['product', 'offer', 'profile']).includes(k)}
              />
              {label}
            </label>
          ))}
        </div>
        <label className="cat-check">
          <input name="enabled" type="checkbox" defaultChecked={plan?.active ?? true} />
          {t('متاحة للاشتراكات الجديدة', 'Available for new sales')}
        </label>
        {invalid && (
          <p role="alert">
            {t('أدخل سعرًا موجبًا واختر ميزة واحدة على الأقل.', 'Enter a positive price and choose a feature.')}
          </p>
        )}
        <button className="btn main" type="submit">
          {t('حفظ الباقة', 'Save plan')}
        </button>
      </form>
    </details>
  );
}
function Period({ term: i, data, send, edit }: { term: Term; data: BillingData; send: Send; edit: boolean }) {
  const [action, pick] = useState('');
  const plan = data.plans.find((x) => x.id === i.planId);
  const ended = i.end <= data.asOf,
    stopped = i.state === 'cancelled',
    paused = i.state === 'suspended';
  const actions: Record<string, string> = {};
  if (!stopped) {
    if (!paused && plan?.active && !i.renewed) actions.renew = t('تجديد', 'Renew');
    if (!ended) {
      if (paused) actions.resume = t('استئناف', 'Resume');
      else {
        actions.suspend = t('إيقاف مؤقت', 'Suspend');
        if (!i.renewed) actions.extend = t('تمديد', 'Extend');
      }
      actions.cancel = t('إلغاء الاشتراك', 'Cancel subscription');
    }
  }
  const zone = data.mall.timezone;
  return (
    <article className="cat-panel bill-term">
      <div className="cat-actions">
        <h3>{i.name ? n(i.name) : t('صلاحيات سابقة', 'Prior access')}</h3>
        <span className={'badge ' + (stopped || ended || paused ? 'bad' : i.effective ? 'good' : 'warn')}>
          {stopped
            ? t('ملغى', 'Cancelled')
            : ended
              ? t('منتهٍ', 'Expired')
              : paused
                ? t('موقوف', 'Suspended')
                : !i.effective
                  ? t('مجدول', 'Scheduled')
                  : i.trial
                    ? t('تجريبي', 'Trial')
                    : t('فعّال', 'Active')}
        </span>
      </div>
      <small>
        {stamp(i.start, zone)} – {stamp(i.end, zone)}
      </small>
      {plan && i.effective && i.end - data.asOf <= plan.remindDays * 86400000 && (
        <b>{t('اقترب انتهاء الاشتراك', 'Expiring soon')}</b>
      )}
      <p>{i.features.map((k) => labels()[k]).join(' · ')}</p>
      {i.reason && <p>{i.reason}</p>}
      {edit && Object.keys(actions).length > 0 && (
        <>
          <div className="cat-actions">
            {Object.entries(actions).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className="btn"
                aria-pressed={action === k}
                onClick={() => pick(action === k ? '' : k)}
              >
                {label}
              </button>
            ))}
          </div>
          {action && (
            <form
              key={action}
              className="bill-form"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                send(
                  'admin/sub',
                  {
                    id: i.id,
                    act: action,
                    ...(action === 'extend'
                      ? { days: numberOf(form, 'days') }
                      : action === 'renew'
                        ? { planRevision: plan?.revision }
                        : action === 'resume'
                          ? {}
                          : { reason: form.get('reason') }),
                  },
                  i.revision,
                );
              }}
            >
              {action === 'renew' && plan && (
                <p>
                  {t('يبدأ التجديد في', 'Renewal starts')} {stamp(Math.max(data.asOf, i.end), zone)} ·{' '}
                  {money(plan.priceMinor)} {data.mall.currency} · {plan.months} {t('شهر', 'months')}
                </p>
              )}
              {action === 'extend' && (
                <label>
                  {t('عدد الأيام الإضافية دون فاتورة', 'Additional days at no charge')}
                  <input type="number" name="days" min={1} max={180} required />
                </label>
              )}
              {['cancel', 'suspend'].includes(action) && (
                <label>
                  {t('السبب', 'Reason')}
                  <input name="reason" required maxLength={300} />
                </label>
              )}
              {['cancel', 'suspend'].includes(action) && (
                <small>
                  {i.renewed && t('يشمل ذلك التجديد المجدول. ', 'This includes the queued renewal. ')}
                  {action === 'cancel' &&
                    t(
                      'الفاتورة تبقى مفتوحة: حصّلها أو ألغها من الفواتير.',
                      'Its invoice stays open: collect it or void it under Invoices.',
                    )}
                </small>
              )}
              <button type="submit" className="btn main">
                {t('تأكيد', 'Confirm')} {actions[action]}
              </button>
            </form>
          )}
        </>
      )}
    </article>
  );
}
export function Terms({ data, edit, send }: { data: BillingData; edit: boolean; send: Send }) {
  const [choice, pick] = useState('');
  const { plans, terms, mall, storeId } = data;
  const plan = plans.find((p) => p.id === choice && p.active);
  const store = data.stores.find((s) => s.id === storeId);
  return (
    <>
      {store && (
        <>
          {!terms.some((i) => i.effective) && (
            <p className="bill-note">
              {t(
                'مجاني · يظهر اسم المحل وموقعه في الدليل عند إدراجه.',
                'Free · only the name and location appear when listed.',
              )}
            </p>
          )}
          {edit &&
            store.active &&
            !terms.some((i) => i.state !== 'cancelled' && i.end > data.asOf) &&
            plans.some((p) => p.active) && (
              <section className="cat-panel">
                <label>
                  {t('اختيار الباقة', 'Pick a plan')}
                  <select name="plan" value={choice} onChange={(e) => pick(e.target.value)}>
                    <option value="">{t('اختر باقة', 'Select plan')}</option>
                    {plans
                      .filter((p) => p.active)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {n(p.name)} · {money(p.priceMinor)} {mall.currency}
                        </option>
                      ))}
                  </select>
                </label>
                {plan && (
                  <>
                    <p>
                      {plan.months} {t('شهر', 'months')} · {plan.features.map((k) => labels()[k]).join(' · ')}
                    </p>
                    <button
                      type="button"
                      className="btn main"
                      onClick={() =>
                        send('admin/subscribe', {
                          storeId,
                          planId: plan.id,
                          planRevision: plan.revision,
                          trial: false,
                        })
                      }
                    >
                      {t('تفعيل وإصدار فاتورة', 'Activate and issue invoice')}
                    </button>
                    {!terms.length && mall.trialEnabled && plan.trialDays > 0 && (
                      <button
                        className="btn"
                        type="button"
                        onClick={() =>
                          send('admin/subscribe', {
                            storeId,
                            planId: plan.id,
                            planRevision: plan.revision,
                            trial: true,
                          })
                        }
                      >
                        {t('تجربة مجانية', 'Free trial')} · {plan.trialDays} {t('يوم', 'days')}
                      </button>
                    )}
                  </>
                )}
              </section>
            )}
          {terms.map((i) => (
            <Period key={i.id} term={i} data={data} send={send} edit={edit} />
          ))}
        </>
      )}
      {edit && (
        <>
          <h2>{t('باقات المول', 'Mall plans')}</h2>
          <Editor currency={mall.currency} send={send} />
          {plans.map((p) => (
            <Editor key={p.id} currency={mall.currency} send={send} plan={p} />
          ))}
        </>
      )}
    </>
  );
}
export function Annual({ data, send }: { data: BillingData; send: Send }) {
  const { mall: m } = data;
  return (
    <section className="cat-panel">
      <h2>{t('عقد المنصة السنوي', 'Annual platform contract')}</h2>
      <p>
        {m.active ? t('فعّال', 'Active') : t('غير فعّال', 'Inactive')} ·{' '}
        {m.saasEnd
          ? stamp(m.saasEnd, m.timezone)
          : t('عقد سابق بلا تاريخ مسجّل', 'Legacy term without end date')}
      </p>
      <form
        className="bill-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          send(
            'platform/contract',
            {
              mallId: m.id,
              annualMinor: minor(String(f.get('annual'))),
              trialEnabled: f.has('trial'),
            },
            m.revision,
          );
        }}
      >
        <label>
          {t('الرسوم السنوية بالدولار', 'Annual price in USD')}
          <input
            name="annual"
            inputMode="decimal"
            required
            defaultValue={m.annualMinor ? money(m.annualMinor) : ''}
          />
        </label>
        <label className="cat-check">
          <input name="trial" type="checkbox" defaultChecked={m.trialEnabled} />
          {t('السماح بتجربة الباقات', 'Allow store trials')}
        </label>
        <button className="btn">{t('حفظ إعدادات العقد', 'Save contract settings')}</button>
      </form>
      {m.annualMinor && (
        <details>
          <summary>{t('تجديد سنوي', 'Annual renewal')}</summary>
          <button className="btn main" onClick={() => send('platform/renew', { mallId: m.id }, m.revision)}>
            {t('تأكيد سنة وإصدار فاتورة', 'Confirm year and issue invoice')} · {money(m.annualMinor)} USD
          </button>
        </details>
      )}
    </section>
  );
}
