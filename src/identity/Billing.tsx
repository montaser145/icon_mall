import { useEffect, useState, useRef } from 'react';
import { t } from '../i18n';
import { api, ApiFault, errorText, type Active, type Mall } from './api';
import { Annual, Terms } from './Terms';
import Invoices from './Invoices';
import { type BillingData, type Send, code } from './billingTypes';
import './billing.css';

export default function Billing({ s, run }: { s: Active; run: (fn: () => Promise<void>) => void }) {
  const platform = s.role === 'super',
    subs = s.permissions.includes('subs'),
    finance = s.permissions.includes('finance');
  const [selected, select] = useState('');
  const [section, show] = useState(subs || s.storeId || platform ? 'terms' : 'docs');
  const [history, move] = useState<string[]>([]);
  const [view, set] = useState<{ data: BillingData; malls: Mall[] }>();
  const [version, reload] = useState(0),
    [error, fail] = useState(''),
    [notice, report] = useState('');
  const pending = useRef<{ summary: string; nonce: string } | null>(null);
  function reset(value: string, stack: string[] = []) {
    select(value);
    set(undefined);
    fail('');
    move(stack);
    report('');
    reload((v) => v + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    const opts = { context: s.context, signal: controller.signal };
    async function read() {
      const malls = platform ? await api<Mall[]>('/platform/malls', opts) : [];
      const mallId = selected || malls[0]?.id;
      if (platform && !mallId) throw new ApiFault(404);
      const url = new URLSearchParams({
        ...(platform ? { mallId } : selected ? { storeId: selected } : {}),
        ...(history.length ? { before: history.at(-1)! } : {}),
      });
      const data = await api<BillingData>('/views/billing?' + url, opts);
      if (!opts.signal.aborted) set({ data, malls });
    }
    read().catch((e) => {
      if (!opts.signal.aborted) fail(errorText(e));
    });
    return () => controller.abort();
  }, [selected, history, version, s.context, platform]);
  if (error)
    return (
      <div role="alert">
        {error}
        <button className="btn" onClick={() => reset(selected)}>
          {t('إعادة المحاولة', 'Retry')}
        </button>
      </div>
    );
  if (!view) return <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>;
  const { data, malls } = view;
  const choice = platform ? data.mall.id : (data.storeId ?? '');
  const send: Send = (op, body, revision) =>
    run(async () => {
      report('');
      const summary = JSON.stringify([op, body, revision]);
      const nonce = pending.current?.summary === summary ? pending.current.nonce : crypto.randomUUID();
      pending.current = { summary, nonce };
      const result = await api<{ number?: string; invoiceId?: string }>('/commands/' + op, {
        body,
        context: s.context,
        revision,
        nonce,
      });
      pending.current = null;
      reset(s.storeId ? '' : choice);
      report(
        result.number
          ? t('تم إصدار السند', 'Receipt issued') + ' RC-' + code(result.number)
          : result.invoiceId
            ? t('حُفظت العملية وصدرت الفاتورة.', 'Saved and invoiced.')
            : t('تم الحفظ.', 'Saved.'),
      );
    });
  const canSee = platform || finance || !!s.storeId;
  return (
    <section className="catalog billing">
      <div className="cat-actions bill-pick">
        {!s.storeId && (
          <label>
            {platform ? t('المول', 'Mall') : t('المحل', 'Store')}
            <select name="billingStore" value={choice} onChange={(e) => reset(e.target.value)}>
              {(platform ? malls : data.stores).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn" onClick={() => reset(selected)}>
          {t('تحديث البيانات', 'Refresh billing')}
        </button>
      </div>
      {(subs || platform || s.storeId) && canSee && (
        <div className="cat-actions">
          <button className="btn" aria-pressed={section === 'terms'} onClick={() => show('terms')}>
            {platform ? t('العقد', 'Contract') : t('الاشتراك', 'Subscription')}
          </button>
          <button className="btn" aria-pressed={section === 'docs'} onClick={() => show('docs')}>
            {t('الفواتير والسندات', 'Invoices & receipts')}
          </button>
        </div>
      )}
      {notice && (
        <p className="bill-note" role="status">
          {notice}
        </p>
      )}
      {section === 'terms' ? (
        platform ? (
          <Annual data={data} send={send} />
        ) : (
          <Terms data={data} edit={subs && !s.readOnly} send={send} />
        )
      ) : (
        <>
          <Invoices data={data} send={send} edit={(platform || finance) && !s.readOnly} platform={platform} />
          <div className="cat-actions">
            {!!history.length && (
              <button className="btn" onClick={() => reset(selected, history.slice(0, -1))}>
                {t('الأحدث', 'Newer')}
              </button>
            )}
            {data.before && (
              <button className="btn" onClick={() => reset(selected, [...history, data.before!])}>
                {t('الأقدم', 'Older')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
