import { useRef } from 'react';
import { balanceOf, DAY, dayKey, startOfMonth, dueOf, invState, paidOf } from '../domain/rules';
import type { Stat, StatType } from '../domain/types';
import { inboxOf, system } from '../data/services';
import { useApp } from '../data/store';
import { d, getLang, date, ils, n, t, when } from '../i18n';
import { Logo } from '../ui/art';
import { act, Badge, Btn, Empty, fromLocal, go, Page, printDoc, ui, useKept } from '../ui/kit';
import { InvBadge } from '../ui/labels';

export const sumStat = (l: Stat[], type: StatType, refs: string[], from: string, to: string) => { const s = new Set(refs); let a = 0; for (const x of l) if (x.type === type && s.has(x.ref) && x.d >= from && x.d <= to) a += x.n; return a; };
// Use local calendar boundaries, including the days when clocks change.
export function shiftDay(ts: number, delta: number) {
  const date = new Date(ts);
  date.setDate(date.getDate() + delta);
  return date.setHours(0, 0, 0, 0);
}
// Aggregate over the selected interval before bucketing partial months.
export function series(from:string,to:string,points:Iterable<[string,number]>):[string,number][] {
  const first=fromLocal(from), last=fromLocal(to);
  if(!Number.isFinite(first)||!Number.isFinite(last)||last<first)return [];
  const monthly=last>=shiftDay(first,120);
  const yearly=monthly && new Date(last).getFullYear()-new Date(first).getFullYear()>8;
  const key=(s:string)=>s.slice(0,yearly?4:monthly?7:10);
  const totals=new Map<string,number>();
  for(const [day,value] of points){
    if(day>=from && day<=to)totals.set(key(day),(totals.get(key(day))??0)+value);
  }
  const result:[string,number][]=[];
  const format=new Intl.DateTimeFormat(getLang()==='ar'?'ar-u-nu-latn-ca-gregory':'en-GB',{year:'numeric',month:'short'});
  for(let x=first;x<=last;){
    const dt=new Date(x),value=key(dayKey(x));
    result.push([monthly&&!yearly?format.format(dt):value,totals.get(value)??0]);
    if(!monthly)x=shiftDay(x,1);
    else if(yearly)x=dt.setFullYear(dt.getFullYear()+1,0,1);
    else x=dt.setMonth(dt.getMonth()+1,1);
  }
  return result;
}
export const daily = (l: Stat[], type: StatType, refs: string[], from: string, to: string) => {
  const ids=new Set(refs);
  return series(from,to,l.filter(x=>x.type===type&&ids.has(x.ref)).map(x=>[x.d,x.n]));
};

type Range = 1 | 7 | 30 | 'month' | 0;
export function usePeriod(now: number, initial: Range = 7) {
  const [d, setD] = useKept<Range>('period', initial);
  const [a, setA] = useKept('period-from', ''), [b, setB] = useKept('period-to', '');
  const from = d === 0 ? a : dayKey(d === 'month' ? startOfMonth(now) : shiftDay(now, 1 - d));
  const to = d === 0 ? b : dayKey(now);
  const ft = fromLocal(from), tt = shiftDay(fromLocal(to), 1);
  const valid = Number.isFinite(ft) && Number.isFinite(tt) && ft < tt;
  const len = Math.round((tt - ft) / DAY);
  return { d, setD, a, setA, b, setB, from, to, pf: dayKey(shiftDay(ft, -len)), pt: dayKey(shiftDay(ft, -1)),
    ft, tt, valid, len, now, monthly: initial === 'month' };
}

export function Period({ p }: { p: ReturnType<typeof usePeriod> }) {
  const options: [Range, string][] = [[1, t('اليوم', 'Today')], [7, t('7 أيام', '7 days')], [30, t('30 يومًا', '30 days')]];
  if (p.monthly) options.push(['month', t('هذا الشهر', 'This month')]);
  options.push([0, t('من وإلى', 'Custom')]);
  const select = (value: Range) => {
    if (value === 0 && !p.a && !p.b) {
      p.setA(dayKey(shiftDay(p.now, -13)));
      p.setB(dayKey(p.now));
    }
    p.setD(value);
  };
  return <div className="row">
    <div className="picks" role="group" aria-label={t('الفترة', 'Period')}>
      {options.map(([v, label]) => <button key={v} type="button" className="pick" aria-pressed={p.d === v} onClick={() => select(v)}>{label}</button>)}
    </div>
    {p.d === 0 && <>
      <label>{t('من', 'From')} <input type="date" className="inp" style={{ width: 160 }} aria-invalid={!p.valid} value={p.a} max={p.b} onChange={e => p.setA(e.target.value)} /></label>
      <label>{t('إلى', 'To')} <input type="date" className="inp" style={{ width: 160 }} aria-invalid={!p.valid} value={p.b} min={p.a} onChange={e => p.setB(e.target.value)} /></label>
      {!p.valid && <p className="err" role="alert">{!p.a || !p.b ? t('أدخل تاريخ البداية والنهاية.', 'Enter both dates.') : t('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.', 'The start date must be on or before the end date.')}</p>}
    </>}
  </div>;
}

const PrintFoot = ({ title, get }: { title: string; get: () => HTMLElement | null }) => <div className="row" style={{ marginTop: 18 }}><Btn onClick={() => printDoc(title, get())}>{t('اطبع أو احفظ', 'Print or save')}</Btn></div>;
function Doc({ title, children }: { title: string; children: React.ReactNode }) { const r = useRef<HTMLDivElement>(null); return <><div ref={r} style={{ background: '#fff', padding: 22 }}>{children}</div><PrintFoot title={title} get={() => r.current} /></>; }
export const showReceipt = (id: string) => ui.show(t('سند', 'Receipt'), <Receipt id={id} />);
function Receipt({ id }: { id: string }) {
  const { db } = useApp(), r = db.receipts.find((x) => x.id === id)!, s = db.stores.find((x) => x.id === r.storeId), m = db.malls.find((x) => x.id === r.mallId), p = db.payments.find((x) => x.id === r.paymentId);
  return <Doc title={r.no}><div className="row between"><Logo eye="#fff" /><b>{n(m?.name)}</b></div><h2 style={{ margin: '16px 0 4px' }}>{r.kind === 'receipt' ? t('سند قبض', 'Receipt voucher') : t('سند عكس دفعة', 'Payment reversal voucher')}</h2><p className="ltr">{r.no}</p><p className="price n" style={{ margin: '18px 0', fontSize: 60 }}>{ils(r.amount)}</p><dl className="kv"><dt>{t('من', 'From')}</dt><dd>{n(s?.name)}</dd><dt>{t('عن فاتورة', 'Invoice')}</dt><dd className="ltr">{r.invoiceNo}</dd><dt>{t('الطريقة', 'Method')}</dt><dd>{r.method === 'cash' ? t('نقدًا', 'Cash') : t('حوالة', 'Bank transfer')} {r.ref && <span className="ltr">{r.ref}</span>}</dd><dt>{t('التاريخ', 'Date')}</dt><dd>{when(r.at)}</dd><dt>{t('استلمها', 'Received by')}</dt><dd>{d(r.by)}</dd>{p?.reason && <><dt>{t('السبب', 'Reason')}</dt><dd>{d(p.reason)}</dd></>}</dl>{p?.reversedBy && <p style={{ marginTop: 14 }}><Badge tone="bad">{t('عُكست هذه الدفعة بسند منفصل', 'Reversed by a separate voucher')}</Badge></p>}<p className="mute" style={{ marginTop: 14 }}>{t('سند تجريبي. لا يُعدّل بعد إصداره.', 'Sample voucher. It cannot be edited once issued.')}</p></Doc>;
}
export const showInvoice = (id: string, foot?: React.ReactNode) => ui.show(t('فاتورة', 'Invoice'), <Invoice id={id} />, { foot });
function Invoice({ id }: { id: string }) {
  const { db, now } = useApp(), i = db.invoices.find((x) => x.id === id)!, s = db.stores.find((x) => x.id === i.storeId), m = db.malls.find((x) => x.id === i.mallId), ps = db.payments.filter((p) => p.invoiceId === id);
  return <Doc title={i.no}><div className="row between"><Logo eye="#fff" /><b>{n(m?.name)}</b></div><h2 style={{ margin: '16px 0 4px' }}>{t('فاتورة', 'Invoice')} <span className="ltr">{i.no}</span></h2><InvBadge s={invState(db, i, now)} /><p className="price n" style={{ margin: '18px 0', fontSize: 60 }}>{ils(i.amount)}</p><dl className="kv"><dt>{t('على', 'To')}</dt><dd>{n(s?.name)}</dd><dt>{t('عن', 'For')}</dt><dd>{d(i.desc)}</dd><dt>{t('صدرت', 'Issued')}</dt><dd>{date(i.issued)}</dd><dt>{t('تستحق', 'Due')}</dt><dd>{date(i.due)}</dd><dt>{t('مدفوع', 'Paid')}</dt><dd>{ils(paidOf(db, id))}</dd><dt>{t('باقٍ', 'Balance')}</dt><dd>{ils(dueOf(db, i))}</dd></dl>{ps.length > 0 && <><h3 style={{ marginTop: 16 }}>{t('الدفعات', 'Payments')}</h3>{ps.map((p) => <p key={p.id}>{date(p.at)}: {ils(p.amount)} {p.reverses && t('(عكس)', '(reversal)')}</p>)}</>}</Doc>;
}
export function Statement({ storeId }: { storeId: string }) {
  const { db, now } = useApp(), s = db.stores.find((x) => x.id === storeId);
  const rows = [...db.invoices.filter((i) => i.storeId === storeId && !i.void).map((i) => ({ k: i.id, at: i.issued, no: i.no, what: d(i.desc), d: i.amount, c: 0 })), ...db.payments.filter((p) => p.storeId === storeId).map((p) => ({ k: p.id, at: p.at, no: db.receipts.find((r) => r.paymentId === p.id)?.no ?? '', what: p.reverses ? t('عكس دفعة', 'Payment reversal') : t('دفعة', 'Payment'), d: p.amount < 0 ? -p.amount : 0, c: p.amount > 0 ? p.amount : 0 }))].sort((a, b) => a.at - b.at);
  let bal = 0;
  return <Doc title={`statement-${storeId}`}><div style={{borderBottom:'2px solid #4B0D22',paddingBottom:12,marginBottom:16}}>
    <b>{n(db.malls.find(m=>m.id===s?.mallId)?.name)} · {date(now)}</b>
    <h2>{t('كشف حساب المحل','Store statement')}</h2>
    <p>{t('إجمالي المدين','Total debits')} {ils(rows.reduce((sum,r)=>sum+r.d,0))} · {t('إجمالي الدائن','Total credits')} {ils(rows.reduce((sum,r)=>sum+r.c,0))}</p>
    </div><h2>{n(s?.name)}</h2><p style={{ margin: '6px 0 14px' }}>{t('الرصيد المطلوب:', 'Balance due:')} <b>{ils(balanceOf(db, storeId))}</b></p><div className="tw"><table><thead><tr>{[t('التاريخ', 'Date'), t('المستند', 'Document'), t('البيان', 'Details'), t('عليه', 'Debit'), t('دفع', 'Credit'), t('الرصيد', 'Balance')].map((x) => <th key={x}>{x}</th>)}</tr></thead><tbody>{rows.map((r) => { bal += r.d - r.c; return <tr key={r.k}><td>{date(r.at)}</td><td className="ltr">{r.no}</td><td>{r.what}</td><td className="n">{r.d || ''}</td><td className="n">{r.c || ''}</td><td className="n"><b>{bal}</b></td></tr>; })}</tbody></table></div></Doc>;
}
export function Inbox() {
  const { me } = useApp(), l = inboxOf(me), un = l.filter((x) => !x.read);
  return <Page title={t('شو الجديد؟', "What's new?")} sub={un.length ? t(`غير مقروء: ${un.length}`, `${un.length} unread`) : t('قرأت كل شيء', 'All read')} actions={un.length > 0 && <Btn onClick={() => act(() => system.read(un.map((x) => x.id)), t('صارت كلها مقروءة', 'All marked as read'))}>{t('علّم الكل كمقروء', 'Mark all as read')}</Btn>}>{l.length ? <div className="lines">{l.map((x) => <button type="button" className="li" key={x.id} onClick={() => { void act(() => system.read([x.id])); go(x.link); }}><span style={{ width: 12, height: 12, background: x.read ? 'transparent' : 'var(--red)', flex: 'none' }} /><span className="grow"><span style={{ fontWeight: x.read ? 400 : 600 }}>{n(x.text)}</span><br /><span className="mute">{when(x.at)}</span></span></button>)}</div> : <Empty title={t('لا إشعارات بعد', 'No notifications yet')} />}</Page>;
}

export const miss = (l: { ref: string; n: number }[]): [string, number][] => Object.entries(l.reduce<Record<string, number>>((a, x) => ({ ...a, [x.ref]: (a[x.ref] ?? 0) + x.n }), {})).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [d(k), v]);
