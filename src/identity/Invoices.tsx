import { toLocal, instant } from './mallTime';
import { useState } from 'react';
import { t } from '../i18n';
import { stamp } from './catalogView';
import { minor, money, code, type BillingData, type Invoice, type Send, type Receipt } from './billingTypes';

function print(target: HTMLElement) {
  target.setAttribute('data-print', '');
  try {
    window.print();
  } finally {
    target.removeAttribute('data-print');
  }
}
function Document({
  doc: d,
  data,
  platform,
  edit,
  send,
}: {
  doc: Invoice;
  data: BillingData;
  platform: boolean;
  edit: boolean;
  send: Send;
}) {
  const [method, pick] = useState('cash');
  const [value, change] = useState(money(d.amountMinor - d.paidMinor));
  const amount = minor(value),
    due = d.amountMinor - d.paidMinor;
  const currency = d.currency,
    zone = data.mall.timezone;
  const store = data.stores.find((s) => s.id === data.storeId)?.name;
  const name = platform ? 'ICON AI · ' + data.mall.name : data.mall.name + ' · ' + store;
  const price = (v: number) => (
    <bdi dir="ltr">
      {money(v)} {currency}
    </bdi>
  );
  const issue = (op: string, body: object) =>
    platform
      ? send('platform/' + op, { mallId: data.mall.id, data: body }, d.revision)
      : send('admin/' + op, body, d.revision);
  const reasonForm = (receipt?: Receipt) => (
    <details className="no-print">
      <summary>{receipt ? t('عكس الدفعة', 'Reverse payment') : t('إلغاء الفاتورة', 'Void invoice')}</summary>
      <form
        className="bill-form"
        onSubmit={(e) => {
          e.preventDefault();
          const reason = new FormData(e.currentTarget).get('reason');
          if (receipt) issue('reverse', { paymentId: receipt.id, reason });
          else issue('voidInvoice', { id: d.id, reason });
        }}
      >
        <label>
          {t('سبب التصحيح', 'Correction reason')}
          <input name="reason" required maxLength={300} />
        </label>
        <button className="btn" type="submit">
          {receipt ? t('تأكيد العكس', 'Confirm reversal') : t('تأكيد إلغاء الفاتورة', 'Confirm void')}
        </button>
      </form>
    </details>
  );
  return (
    <article className="cat-panel bill-invoice">
      <section className="bill-form">
        <div className="cat-actions">
          <b>
            {t('فاتورة', 'Invoice')} <bdi>INV-{code(d.number)}</bdi>
          </b>
          <span className="cat-tag">
            {d.voidReason
              ? t('ملغاة', 'Void')
              : !due
                ? t('مدفوعة', 'Paid')
                : d.paidMinor
                  ? t('مدفوعة جزئيًا', 'Partly paid')
                  : t('غير مدفوعة', 'Unpaid')}
          </span>
        </div>
        <small>{name}</small>
        <strong dir="auto">{d.description}</strong>
        <small>
          {t('الإصدار', 'Issued')} · {stamp(d.issued, zone)}
        </small>
        <small>
          {t('الاستحقاق', 'Due')} · {stamp(d.due, zone)}
        </small>
        <div className="bill-line">
          {t('الإجمالي', 'Total')}
          {price(d.amountMinor)}
        </div>
        <div className="bill-line">
          {t('صافي المدفوع', 'Net paid')}
          {price(d.paidMinor)}
        </div>
        {d.voidReason ? (
          <p>{d.voidReason}</p>
        ) : (
          <b className="bill-line">
            {t('المتبقي', 'Balance')}
            {price(due)}
          </b>
        )}
        <button className="btn no-print" onClick={(e) => print(e.currentTarget.parentElement!)}>
          {t('طباعة الفاتورة', 'Print invoice')}
        </button>
      </section>
      {edit && !d.voidReason && due > 0 && (
        <details className="bill-pay">
          <summary>{t('تسجيل دفعة', 'Record payment')}</summary>
          <form
            className="bill-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!amount || amount > due) return;
              const form = new FormData(e.currentTarget);
              issue('pay', {
                invoiceId: d.id,
                currency,
                amountMinor: amount,
                method,
                ...(method === 'bank' ? { ref: form.get('ref') } : {}),
              });
            }}
          >
            <label>
              {t('مبلغ القبض', 'Payment amount')} · {currency}
              <input
                name="amount"
                inputMode="decimal"
                value={value}
                required
                onChange={(e) => change(e.target.value)}
              />
            </label>
            {(!amount || amount > due) && (
              <p role="alert">
                {t('أدخل مبلغًا موجبًا لا يتجاوز المتبقي.', 'Enter a positive amount within the balance.')}
              </p>
            )}
            <label>
              {t('طريقة الدفع', 'Payment method')}
              <select name="method" value={method} onChange={(e) => pick(e.target.value)}>
                <option value="cash">{t('نقدًا', 'Cash')}</option>
                <option value="bank">{t('حوالة بنكية', 'Bank transfer')}</option>
              </select>
            </label>
            {method === 'bank' && (
              <label>
                {t('رقم الحوالة', 'Transfer reference')}
                <input name="ref" required minLength={3} maxLength={80} />
              </label>
            )}
            <small>
              {t(
                'تسجيل القبض لا يغيّر مدة الاشتراك.',
                'Posting a payment leaves subscription dates unchanged.',
              )}
            </small>
            <button className="btn main" type="submit" disabled={!amount || amount > due}>
              {t('تأكيد القبض وإصدار سند', 'Post and issue receipt')}
            </button>
          </form>
        </details>
      )}
      {d.receipts.map((r) => {
        const reversed = d.receipts.some((x) => x.reverses === r.id);
        const original = d.receipts.find((x) => x.id === r.reverses);
        return (
          <section key={r.id} className="bill-slip">
            <strong>
              {r.reverses ? t('سند عكس', 'Reversal') : t('سند قبض', 'Receipt')} <bdi>RC-{code(r.number)}</bdi>
            </strong>
            <small>
              {name} · <bdi>INV-{code(d.number)}</bdi>
            </small>
            <div className="bill-line">
              {r.method === 'bank' ? t('حوالة بنكية', 'Bank transfer') : t('نقدًا', 'Cash')}
              {price(r.amountMinor)}
            </div>
            {r.ref && (
              <span>
                {t('المرجع', 'Reference')} · <bdi>{r.ref}</bdi>
              </span>
            )}
            <small>
              {stamp(r.at, zone)} · {r.actor}
            </small>
            {original && (
              <p>
                {t('عكس السند', 'Reverses')} <bdi>RC-{code(original.number)}</bdi> · {r.reason}
              </p>
            )}
            {reversed && <b>{t('تم عكسه', 'Reversed')}</b>}
            <button className="btn no-print" onClick={(e) => print(e.currentTarget.parentElement!)}>
              {t('طباعة السند', 'Print receipt')}
            </button>
            {edit && !reversed && !r.reverses && reasonForm(r)}
          </section>
        );
      })}
      {edit && !d.paidMinor && !d.voidReason && reasonForm()}
    </article>
  );
}
export default function Invoices({
  data,
  send,
  edit,
  platform,
}: {
  data: BillingData;
  send: Send;
  edit: boolean;
  platform: boolean;
}) {
  const { mall, storeId } = data;
  return (
    <>
      {edit && !platform && storeId && data.stores.find((s) => s.id === storeId)?.active && (
        <details className="cat-panel">
          <summary>{t('فاتورة يدوية', 'Manual invoice')}</summary>
          <form
            className="bill-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              send('admin/invoice', {
                storeId,
                currency: mall.currency,
                amountMinor: minor(String(f.get('amount'))),
                description: f.get('description'),
                due: instant(String(f.get('due')) + 'T23:59', mall.timezone) + 59999,
              });
            }}
          >
            <label>
              {t('البيان', 'Description')}
              <input name="description" maxLength={300} required />
            </label>
            <label>
              {t('المبلغ', 'Amount')} · {mall.currency}
              <input name="amount" inputMode="decimal" required />
            </label>
            <label>
              {t('تاريخ الاستحقاق', 'Due date')}
              <input
                type="date"
                name="due"
                defaultValue={toLocal(data.asOf, mall.timezone).slice(0, 10)}
                required
              />
            </label>
            <button className="btn main" type="submit">
              {t('إصدار الفاتورة', 'Issue invoice')}
            </button>
          </form>
        </details>
      )}
      {!data.invoices.length && <p>{t('لا توجد فواتير.', 'No invoices.')}</p>}
      <div className="cat-grid">
        {data.invoices.map((doc) => (
          <Document key={doc.id + doc.revision} {...{ doc, data, edit, platform, send }} />
        ))}
      </div>
    </>
  );
}
