import { dollars, historicalPrice, units } from '../domain/pricing';

import { budgetOf, DAY, dayKey, isPro, mallLive, spentSince, startOfMonth } from '../domain/rules';
import { sponsorSlotOn, visibleOffers } from '../domain/selectors';
import type { AiLog, DB, Mall } from '../domain/types';
import { platform } from '../data/services';
import { useApp } from '../data/store';
import { d, date, getLang, n, num, t, usd, when } from '../i18n';
import { Bars, Days, Grid, Meter, Stat } from '../ui/reporting';
import { Badge, Btn, Empty, Form, go, opts, Page, Tabs, useKept } from '../ui/kit';
import { Period, shiftDay, usePeriod } from './shared';

export const Sim = () => <span className="sim">{t('تكلفة محاكاة', 'Simulated cost')}</span>;
const cents = (v: number) => t(`${num(v, 4)} دولار`, `$${num(v, 4)}`);
/** جمع استهلاك فترة. كل أرقام الصفحة من هنا */
export function usageIn(db: DB, from: number, to: number, mallId = '') {
  const people = new Set<string>(), chats = new Set<string>();
  let n = 0, inTok = 0, outTok = 0, cost = 0, blocked = 0, visitors = 0, convs = 0;
  let input = 0, output = 0, unknown = 0;
  for (const u of db.usage) {
    if (u.at < from || u.at >= to || (mallId && u.mallId !== mallId)) continue;
    blocked += u.blocked;
    if (!u.n) continue;
    n += u.n; inTok += u.inTok; outTok += u.outTok; cost += units(u.cost);
    // Historical daily aggregates have no individual IDs.
    if (u.visitorId) people.add(JSON.stringify([u.mallId, u.visitorId]));
    else visitors += u.visitors;
    if (u.conversationId) chats.add(JSON.stringify([u.mallId, u.conversationId]));
    else convs += u.convs;
    const charges = historicalPrice(db, u);
    input += units(charges.inputCost); output += units(charges.outputCost); unknown += units(charges.unknownCost);
  }
  return { n, inTok, outTok, blocked, cost: dollars(cost), convs: convs + chats.size, visitors: visitors + people.size,
    inputCost: dollars(input), outputCost: dollars(output), unknownCost: dollars(unknown) };
}
const per = (a: number, b: number) => (b ? a / b : 0);
type T = 'sum' | 'sim' | 'limits' | 'malls' | 'logs';
function MonthBudget({mall,open}:{mall:string;open:()=>void}){
  const {db,now}=useApp();
  const selected=db.malls.find(m=>m.id===mall),config=db.ai.find(a=>a.mallId===mall);
  const local=selected&&config?budgetOf(db,selected,config,now):undefined;
  const all=spentSince(db,startOfMonth(now));
  const cap=local?.mallCap??db.platform.ceiling,spent=local?.spent??all;
  const left=Math.max(0,Math.min(cap-spent,db.platform.ceiling-all));
  const today=new Date(now),days=new Date(today.getFullYear(),today.getMonth()+1,0).getDate();
  const forecast=spent*days/today.getDate(),ratio=cap?spent/cap:1;
  const blocked=local?local.state==='blocked':left<=0;
  const warning=blocked||local?.state==='warn'||ratio>=(config?.warnAt??80)/100||forecast>=cap;
  return <section className="month-budget" data-warn={warning}>
    <div className="row between"><b>{t('هذا الشهر','This month')} · {selected?n(selected.name):t('كل المولات','All malls')}</b>
      <button type="button" onClick={open}>{blocked?t('بلغت الحد','Limit reached'):warning?t('راجع الحدود','Check limits'):t('الحدود','Limits')}</button></div>
    <div className="budget-values">
      <div>{t('المصروف','Spent')}<bdi>{usd(spent)}</bdi></div>
      <div>{t('المتاح شهريًا','Monthly balance')}<bdi>{usd(left)}</bdi></div>
      <div>{t('توقع نهاية الشهر','Projected month end')}<bdi>{usd(forecast)}</bdi></div>
    </div>
    <Meter ratio={ratio} mark={config?.warnAt??80}/>
    <small>{num(ratio*100,1)}% {t('من سقف','of cap')} {usd(cap)} · {t('تقدير قبل تطبيق السقف','Before limits')}</small>
    <small className="vh">{num(ratio*100,1)}% · {t('توقع حسب المتوسط اليومي قبل تطبيق السقف','Daily average projection before limits')}</small>
    {local&&<p>{t('المتاح اليوم','Available today')} · {usd(Math.max(0,Math.min(left,local.daily-local.today)))}</p>}
  </section>;
}

export function Consumption() {
  const [tab, setTab] = useKept<T>('tab', 'sum');
  const {db,now}=useApp(), p=usePeriod(now,'month'), [mall,setMall]=useKept('mall','');
  const scope={p,mall};
  const report=tab==='sum'||tab==='malls'||tab==='logs';
  return <Page title={t('كم يكلفك الذكاء؟', 'AI usage and cost')} sub={<span className="row"><Sim />{t('أرقام تجريبية ثابتة. لا يوجد مزود حقيقي موصول.', 'Deterministic sample figures. No real provider is connected.')}</span>}>{tab==='sum'&&<MonthBudget mall={mall} open={()=>setTab('limits')}/>}<Tabs label={t('الاستهلاك', 'Usage')} value={tab} set={setTab} items={[['sum', t('الخلاصة', 'Summary')], ['sim', t('محاكي التكلفة', 'Cost simulator')], ['limits', t('الحدود والتنبيهات', 'Limits & alerts')], ['malls', t('كل مول', 'By mall')], ['logs', t('سجل الطلبات', 'Request log')]]} />{report&&<div className="row"><Period p={p} /><div className="f" style={{ width: 200 }}><label htmlFor="cm" className="vh">{t('المول', 'Mall')}</label><select id="cm" className="inp" value={mall} onChange={(e) => setMall(e.target.value)}><option value="">{t('كل المولات', 'All malls')}</option>{db.malls.map((m) => <option key={m.id} value={m.id}>{n(m.name)}</option>)}</select></div></div>}{report&&!p.valid?null:tab === 'sum' ? <Summary {...scope} /> : tab === 'sim' ? <Simulator /> : tab === 'limits' ? <Limits /> : tab === 'malls' ? <ByMall {...scope} /> : <Logs {...scope} />}</Page>;
}
type Scope={p:ReturnType<typeof usePeriod>;mall:string};
function Summary({p,mall}:Scope) {
  const { db } = useApp(), x = usageIn(db, p.ft, p.tt, mall), [by, setBy] = useKept<'day' | 'month'>('by', 'day');
  if (!p.valid) return <Period p={p} />;
  const was = usageIn(db, shiftDay(p.ft, -p.len), p.ft, mall);
  const monthly = by === 'month' || p.len > 120;
  const data: [string, number][] = [];
  if (monthly) {
    // Filter before grouping so the partial months agree with the total.
    const months = new Map<number, number>();
    for (const u of db.usage) {
      if (u.at < p.ft || u.at >= p.tt || (mall && u.mallId !== mall) || !u.n) continue;
      const key = startOfMonth(u.at);
      months.set(key, (months.get(key) ?? 0) + units(u.cost));
    }
    const locale = getLang() === 'en' ? 'en-GB' : 'ar-u-nu-latn-ca-gregory';
    for (const [at, cost] of [...months].sort(([a], [b]) => a - b)) {
      data.push([new Date(at).toLocaleDateString(locale, { month: 'long', year: 'numeric' }), dollars(cost)]);
    }
  } else {
    for (let at = p.ft; at < p.tt; at = shiftDay(at, 1)) {
      data.push([dayKey(at), usageIn(db, at, shiftDay(at, 1), mall).cost]);
    }
  }
  return <>
    <div className="stats"><Stat vs={[x.cost, was.cost]} v={num(x.cost, 2)} label={t('دولار، التكلفة', 'US dollars, cost')} /><Stat vs={[x.n, was.n]} v={num(x.n)} label={t('سؤالًا', 'questions')} /><Stat v={num(x.inTok / 1000)} label={t('ألف رمز إدخال', 'thousand input tokens')} /><Stat v={num(x.outTok / 1000)} label={t('ألف رمز إخراج', 'thousand output tokens')} /></div>
    <div className="cols"><section><h2 style={{ marginBottom: 12 }}>{t('كم يكلفك الواحد؟', 'Unit cost')}</h2><dl className="kv" style={{ fontSize: 18 }}><dt>{t('السؤال', 'Per question')}</dt><dd>{cents(per(x.cost, x.n))}</dd><dt>{t('المحادثة', 'Per conversation')}</dt><dd>{cents(per(x.cost, x.convs))}</dd><dt>{t('الزائر', 'Per visitor')}</dt><dd>{cents(per(x.cost, x.visitors))}</dd><dt>{t('أسئلة في المحادثة', 'Questions per conversation')}</dt><dd className="n">{num(per(x.n, x.convs), 1)}</dd></dl></section>
      <section><h2 style={{ marginBottom: 12 }}>{t('أين يذهب المال؟', 'Where the money goes')}</h2><Bars rows={[[t('كتابة الجواب', 'Output'), x.outputCost, usd(x.outputCost)], [t('قراءة السؤال والسياق', 'Input'), x.inputCost, usd(x.inputCost)]]} />
      {x.unknownCost > 0 && <p>{t('تكلفة بلا تسعير محفوظ', 'Unallocated historical cost')} {usd(x.unknownCost)}</p>}<p className="mute">{t('الجواب الأقصر يوفّر أكثر من السؤال الأقصر.', 'Shorter answers save more than shorter questions.')}</p></section></div>
    <section><div className="row between">
      <h2>{monthly ? t('التكلفة كل شهر', 'Cost per month') : t('التكلفة كل يوم', 'Cost per day')}</h2>
      {p.len <= 120 && <div className="picks">
        <button type="button" className="pick" aria-pressed={!monthly} onClick={() => setBy('day')}>{t('يومي', 'Daily')}</button>
        <button type="button" className="pick" aria-pressed={monthly} onClick={() => setBy('month')}>{t('شهري', 'Monthly')}</button>
      </div>}
    </div>
      <p className="mute"><bdi>{p.from} – {p.to}</bdi></p>
      {monthly ? <Bars rows={data.map(([a, b]) => [a, b, usd(b)])} /> : <Days label={t('دولار كل يوم', 'Dollars per day')} data={data} />}
    </section></>;
}
export const estimate = (visitors: number, q: number, inTok: number, outTok: number, m: { inPrice: number; outPrice: number }) => (visitors * q * (inTok * m.inPrice + outTok * m.outPrice)) / 1e6;
function Simulator() {
  const { db } = useApp(), [pick, setPick] = useKept('pick', '100'), [own, setOwn] = useKept('own', '5000'), [q, setQ] = useKept('q', '4'), [model, setModel] = useKept('model', db.platform.primary), [out, setOut] = useKept('out', '620'), m = db.models.find((x) => x.id === model)!, v = Math.max(0, Number(pick === 'own' ? own : pick) || 0), day = estimate(v, Number(q) || 0, 900, Number(out) || 0, m), month = day * 30, cap = db.platform.ceiling;
  const invalid=(x:string)=>x===''||!Number.isSafeInteger(Number(x))||Number(x)<0;
  const inp = (id: string, l: string, x: string, set: (s: string) => void) => <div className="f"><label htmlFor={id}>{l}</label><input id={id} className="inp" type="number" min={0} aria-invalid={invalid(x)} value={x} onChange={(e) => set(e.target.value)} /></div>;
  return <div className="two"><div className="card col" style={{ gap: 18 }}><h2>{t('كم زائرًا يسأل في اليوم؟', 'Visitors asking per day')}</h2><div className="picks" role="group" aria-label={t('عدد الزوار', 'Visitors')}>{['20', '100', '1000'].map((x) => <button key={x} type="button" className="pick" aria-pressed={pick === x} onClick={() => setPick(x)}>{num(Number(x))}</button>)}<button type="button" className="pick" aria-pressed={pick === 'own'} onClick={() => setPick('own')}>{t('رقم آخر', 'Custom')}</button></div>{pick === 'own' && inp('sv', t('عدد الزوار', 'Visitors'), own, setOwn)}{inp('sq', t('أسئلة كل زائر', 'Questions per visitor'), q, setQ)}{inp('so', t('طول الجواب بالرموز', 'Answer length in tokens'), out, setOut)}<div className="f"><label htmlFor="sm">{t('النموذج', 'Model')}</label><select id="sm" className="inp" value={model} onChange={(e) => setModel(e.target.value)}>{db.models.map((x) => <option key={x.id} value={x.id}>{d(x.name)}</option>)}</select></div></div>
    {(invalid(q)||invalid(out)||(pick==='own'&&invalid(own)))?<p role="alert" className="err">{t('استخدم أعدادًا صحيحة غير سالبة.','Enter non-negative whole numbers.')}</p>:
    <div className="col" style={{ gap: 22 }}><div className="panel on-wine" role="status"><Sim /><p className="price n" style={{ color: 'var(--yellow)', fontSize: 72, margin: '14px 0 4px' }}>{num(month, 2)}<small>{t('دولار في الشهر', 'dollars a month')}</small></p><p className="mute">{t(`${num(day, 3)} دولار في اليوم، و${num(v * (Number(q) || 0))} سؤالًا يوميًا`, `$${num(day, 3)} a day for ${num(v * (Number(q) || 0))} questions`)}</p><div style={{ margin: '14px 0 8px' }}><Meter ratio={cap ? month / cap : 1} /></div><p>{month > cap ? t(`يتجاوز سقف المنصة (${num(cap)} دولارًا). يتوقف المساعد بعد نحو ${Math.max(1, Math.floor(cap / (day || 1)))} يومًا.`, `Over the $${num(cap)} platform ceiling. The assistant would stop after about ${Math.max(1, Math.floor(cap / (day || 1)))} days.`) : t(`${cap ? Math.round((month / cap) * 100) : 0}% من سقف المنصة`, `${cap ? Math.round((month / cap) * 100) : 0}% of the platform ceiling`)}</p></div><section className="projection"><h2>{t('التكلفة التراكمية المتوقعة','Projected cumulative cost')}</h2>
      <Days cumulative label={t('التكلفة المتوقعة بالدولار قبل السقف','Projected USD before cap')} data={Array.from({length:30},(_,i)=>[t('يوم ','Day ')+(i+1),Number((day*(i+1)).toFixed(4))])}/>
    </section><section><h2 style={{ marginBottom: 8 }}>{t('نفس الاستخدام بكل نموذج، شهريًا', 'Same usage on each model, monthly')}</h2><Bars rows={db.models.map((x) => { const c = estimate(v, Number(q) || 0, 900, Number(out) || 0, x) * 30; return [d(x.name), c, usd(c)]; })} /></section></div>}</div>;
}
function Limits() {
  const { db, now } = useApp(), c = db.platform.ceiling, all = spentSince(db, startOfMonth(now)), [at, setAt] = useKept<50 | 80 | 100>('at', 80), over = at === 100;
  return <><div className="two"><div className="panel on-wine"><h2>{t('صرف هذا الشهر، كل المولات', 'This month, all malls')}</h2><p className="price n" style={{ color: 'var(--yellow)', fontSize: 72, margin: '14px 0' }}>{num(all, 2)}<small>{t(`من ${num(c)} دولارًا`, `of $${num(c)}`)}</small></p><Meter ratio={c ? all / c : 1} mark={80} /></div><Form key={c} page spec={{ title: t('السقف الكلي', 'Global ceiling'), initial: { c }, fields: [{ k: 'c', label: t('دولار شهريًا لكل المنصة', 'Dollars a month for the platform'), type: 'number', min: 0, req: true, hint: t('عنده يتوقف المساعد في كل المولات، ويبقى الدليل والبحث.', 'At this point the assistant stops in all malls; directory and search continue.') }], run: (v) => platform.config({ ceiling: Number(v.c) }) }} /></div>
    <section><h2 style={{ marginBottom: 4 }}>{t('شو يصير عند كل حد؟', 'What happens at each threshold?')}</h2><p className="mute" style={{ marginBottom: 12 }}>{t('معاينة فقط، لا تغيّر الصرف الحقيقي.', 'Preview only. It does not change actual spending.')}</p><div className="picks" role="group" aria-label={t('الحد', 'Threshold')} style={{ marginBottom: 14 }}>{([50, 80, 100] as const).map((x) => <button key={x} type="button" className="pick" aria-pressed={at === x} onClick={() => setAt(x)}>{x}%</button>)}</div>
      <div className="cols" role="status"><div className={over ? 'err' : 'tint'}><h3>{t('أنت', 'You')}</h3><p style={{ margin: '8px 0' }}><b className="n">{usd((c * at) / 100)}</b> {t(`من ${num(c)}`, `of ${num(c)}`)}</p><Meter ratio={at / 100} mark={80} />
        <p>{t('المتبقي في المحاكاة','Simulated headroom')} <bdi>{usd(c*(100-at)/100)}</bdi></p><p style={{ marginTop: 8 }}>{at === 50 ? t('لا تنبيه، يظهر في صفحة الاستهلاك فقط.', 'No alert, only shown on the usage page.') : at === 80 ? t('تنبيه: اقترب السقف.', 'Alert: near the ceiling.') : t('توقف الصرف على كل المولات.', 'Spending stops for all malls.')}</p></div><div className="tint"><h3>{t('مدير المول', 'Mall administrator')}</h3><p style={{ marginTop: 8 }}>{at === 50 ? t('لا شيء. المساعد شغّال.', 'Nothing. The assistant is on.') : at === 80 ? t('إشعار: "صرف المساعد وصل 80% من الحد".', 'Notification: "Assistant spending reached 80% of the limit".') : t('إشعار: "توقف المساعد. الدليل والبحث شغالان".', 'Notification: "Assistant paused. Directory and search still work".')}</p></div><div className="tint"><h3>{t('الزائر', 'Visitor')}</h3><p style={{ marginTop: 8 }}>{over ? t('"المساعد بيرتاح شوي"، ويرى نتائج البحث العادي وزر الدليل.', '"The assistant is resting", with normal search results and a directory button.') : t('لا يلاحظ شيئًا.', 'Notices nothing.')}</p></div></div></section></>;
}
function ByMall({p,mall}:Scope) {
  const { db, now } = useApp(), rows=db.malls.filter(m=>!mall||m.id===mall),
    totals=new Map(rows.map(m=>[m.id,usageIn(db,p.ft,p.tt,m.id)])),
    of=(m:Mall)=>totals.get(m.id)!, st = (m: Mall) => budgetOf(db, m, db.ai.find((x) => x.mallId === m.id)!, now).state;
  return <>
    <h2>{t('مقارنة تكلفة الفترة','Period cost comparison')}</h2>
    <p className="mute"><bdi>{p.from} – {p.to}</bdi> · {t('حالة الحد تخص الشهر الحالي','Limit status is current')}</p>
    <Bars rows={[...rows].sort((a,b)=>of(b).cost-of(a).cost).map(m=>[n(m.name),of(m).cost,usd(of(m).cost)])}/>
    {rows.filter(m=>st(m)!=='ok').map(m=><button className="li tint" type="button" key={m.id} onClick={()=>go('platform-mall-'+m.id)}>
      {n(m.name)} · {st(m)==='blocked'?t('بلغ حد الصرف','Limit reached'):t('اقترب من حد الصرف','Approaching limit')} · {t('التفاصيل','Details')}</button>)}
    <Grid search={false} rows={rows} empty={null} file="ai-usage" cols={[{ k: 'n', label: t('المول', 'Mall'), val: (m) => n(m.name) }, { k: 'q', label: t('الأسئلة', 'Questions'), val: (m) => of(m).n }, { k: 'i', label: t('رموز الإدخال', 'Input tokens'), val: (m) => of(m).inTok, cell: (m) => <span className="n">{num(of(m).inTok)}</span> }, { k: 'o', label: t('رموز الإخراج', 'Output tokens'), val: (m) => of(m).outTok, cell: (m) => <span className="n">{num(of(m).outTok)}</span> }, { k: 'c', label: t('التكلفة', 'Cost'), val: (m) => Number(of(m).cost.toFixed(3)), cell: (m) => <span>{usd(of(m).cost)}</span> }, { k: 'v', label: t('لكل زائر', 'Per visitor'), val: (m) => per(of(m).cost, of(m).visitors), cell: (m) => <span>{cents(per(of(m).cost, of(m).visitors))}</span> }, { k: 'b', label: t('منعها الحد', 'Blocked'), val: (m) => of(m).blocked }, { k: 's', label: t('الحالة', 'Status'), val: st, cell: (m) => <Badge tone={{ ok: 'good', warn: 'warn', blocked: 'bad' }[st(m)] as 'good'}>{{ ok: t('ضمن الحد', 'Within limit'), warn: t('قريب من الحد', 'Near limit'), blocked: t('توقف', 'Stopped') }[st(m)]}</Badge> }]} actions={(m) => <Btn sm onClick={() => go(`platform-mall-${m.id}`)}>{t('غيّر السقف', 'Change cap')}</Btn>} /></>;
}
function Logs({p,mall}:Scope) {
  const { db } = useApp(), S: Record<AiLog['status'], [string, 'good' | 'warn' | 'bad']> = { ok: [t('نجح', 'OK'), 'good'], fallback: [t('نجح بالاحتياطي', 'OK via fallback'), 'warn'], blocked: [t('منعه الحد', 'Blocked by limit'), 'bad'], failed: [t('فشل المزود', 'Provider failed'), 'bad'] }, mn = (l: AiLog) => d(db.models.find((m) => m.id === l.model)?.name ?? '') || '-';
  return <><p className="mute">{t('آخر الطلبات، محاكاة. لا نحفظ نص السؤال هنا.', 'Latest requests, simulated. Question text is not stored here.')}</p><Grid rows={db.logs.filter(l=>l.at>=p.ft&&l.at<p.tt&&(!mall||l.mallId===mall))} file="ai-log" sort={['a', -1]} empty={<Empty title={t('لا طلبات بعد', 'No requests yet')} />} filters={[{ k: 's', label: t('الحالة', 'Status'), options: Object.entries(S).map(([k, x]) => [k, x[0]]), test: (l, v) => l.status === v }, { k: 'o', label: t('النموذج', 'Model'), options: opts(db.models, (m) => d(m.name)), test: (l, v) => l.model === v }]} cols={[{ k: 'a', label: t('الوقت', 'Time'), val: (l) => l.at, cell: (l) => <span>{when(l.at)}</span> }, { k: 'm', label: t('المول', 'Mall'), val: (l) => n(db.malls.find((m) => m.id === l.mallId)?.name) }, { k: 'o', label: t('النموذج', 'Model'), val: mn }, { k: 'i', label: t('إدخال', 'Input'), val: (l) => l.inTok }, { k: 'u', label: t('إخراج', 'Output'), val: (l) => l.outTok }, { k: 'c', label: t('التكلفة', 'Cost'), val: (l) => Number(l.cost.toFixed(5)), cell: (l) => <span>{cents(l.cost)}</span> }, { k: 't', label: t('الزمن', 'Time taken'), val: (l) => l.ms, cell: (l) => <span>{l.ms ? t(`${num(l.ms / 1000, 2)} ثانية`, `${num(l.ms / 1000, 2)} s`) : '-'}</span> }, { k: 's', label: t('الحالة', 'Status'), val: (l) => S[l.status][0], cell: (l) => <Badge tone={S[l.status][1]}>{S[l.status][0]}</Badge> }]} /></>;
}

/* ---------- لو انتهى الاشتراك السنوي للمول ---------- */
export function MallImpact({ m }: { m: Mall }) {
  const { db, now } = useApp(), row = (l: string, v: string, bad: boolean) => <div key={l}><span className="grow">{l}</span><Badge tone={bad ? 'bad' : 'good'}>{v}</Badge></div>, live = mallLive(m, now), pro = db.stores.filter((s) => s.mallId === m.id && isPro(db, s.id, now)).length, q = usageIn(db, now - 7 * DAY, now, m.id);
  return <section><h2 style={{ marginBottom: 4 }}>{t('لو انتهى اشتراكه السنوي؟', 'If the annual subscription expires?')}</h2><p className="mute" style={{ marginBottom: 12 }}>{live ? t(`محسوب من بياناته الآن. الموعد ${date(m.saasEnd)}.`, `Calculated from its data now. Date: ${date(m.saasEnd)}.`) : t('الاشتراك متوقف الآن، وهذا ما حدث:', 'The subscription is inactive now. This is in effect:')}</p><div className="lines">{row(t(`صفحة الزوار: ${visibleOffers(db, m.id, now).length} عرضًا`, `Visitor pages: ${visibleOffers(db, m.id, now).length} offers`), t('تتوقف', 'Stops'), true)}{row(t(`المساعد: ${num(q.n)} سؤالًا في الأسبوع`, `Assistant: ${num(q.n)} questions a week`), t('يتوقف', 'Stops'), true)}{row(t(`لوحات ${pro} محلًا مشتركًا والإدارة`, `Panels of ${pro} subscribed stores and management`), t('قراءة فقط', 'Read only'), true)}{row(t('كل البيانات والسندات', 'All data and receipts'), t('تبقى', 'Stay'), false)}</div></section>;
}
/* ---------- الميزات: هل تعمل فعلًا، وعلى ماذا تعتمد ---------- */
export function Features({ m }: { m: Mall }) {
  const { db, now } = useApp(), cfg = db.ai.find((a) => a.mallId === m.id)!, plans = db.plans.filter((p) => p.mallId === m.id && p.active), camp = db.campaigns.filter((c) => c.mallId === m.id && c.mod === 'approved' && c.end > now).length;
  const F: [string, string, [string, boolean][], string][] = [
    ['events', t('الفعاليات', 'Events'), [], t(`${db.events.filter((e) => e.mallId === m.id && e.end > now).length} فعالية قادمة`, `${db.events.filter((e) => e.mallId === m.id && e.end > now).length} upcoming events`)], ['favorites', t('المفضلة', 'Favourites'), [], t('أيقونة القلب عند الزائر', 'The heart icon for visitors')],
    ['trials', t('الفترة التجريبية للتجار', 'Merchant trials'), [[t('باقة فيها أيام تجربة', 'A plan with trial days'), plans.some((p) => p.trialDays > 0)]], t('خيار التجربة عند تفعيل اشتراك', 'The trial option when activating a subscription')],
    ['sponsored', t('خانة "ممول"', 'Sponsored slot'), [[t('المساعد شغّال', 'Assistant is on'), cfg.enabled], [t('الإدارة شغّلت الخانة', 'Management turned the slot on'), cfg.sponsored]], t(`${camp} حملات معتمدة`, `${camp} approved campaigns`)], ['english', t('الإنجليزية', 'English'), [[t('الإنجليزية ضمن لغات المول', 'English is among the mall languages'), m.langs.includes('en')]], t('زر EN عند الزائر', 'The EN button for visitors')]];
  return <section><h2 style={{ marginBottom: 12 }}>{t('هل تعمل الميزات فعلًا؟', 'Are features effective?')}</h2><div className="lines">{F.map(([k, l, deps, who]) => { const ok = m.flags[k] && deps.every((x) => x[1]) && (k !== 'sponsored' || sponsorSlotOn(db, m.id)); return <div key={k} style={{ flexWrap: 'wrap' }}><span className="grow" style={{ flexBasis: 220 }}><h3>{l}</h3><span className="mute">{who}</span></span>{deps.map(([x, y]) => <Badge key={x} tone={y ? 'good' : 'warn'}>{y ? t('جاهز: ', 'Ready: ') : t('ينقص: ', 'Missing: ')}{x}</Badge>)}<Badge tone={ok ? 'good' : 'bad'}>{ok ? t('تعمل', 'Working') : m.flags[k] ? t('مفتوحة ولا تعمل بعد', 'On, not effective yet') : t('مغلقة', 'Off')}</Badge></div>; })}</div></section>;
}
