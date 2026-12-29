import { useState } from 'react';
import { budgetOf, DAY, mallLive, isPro, permsOf, spentSince, startOfMonth } from '../domain/rules';
import type { Mall, Provider, Role, Txt, User } from '../domain/types';
import { auth, platform } from '../data/services';
import { setSession, useApp } from '../data/store';
import { wait } from '../data/tx';
import { d, date, left, n, num, t, usd, when } from '../i18n';
import { Meter, Grid, Stat } from '../ui/reporting';
import { act, ask, Badge, bi, blank, Btn, Empty, Form, go, opts, Page, ui, type Field, type V } from '../ui/kit';
import { roleName } from '../ui/labels';
import { AuditList } from './audit';
import { Features, MallImpact, Sim } from './consumption';

const useP = () => { const a = useApp(), m0 = startOfMonth(a.now); return { ...a, all: spentSince(a.db, m0), of: (id: string) => spentSince(a.db, m0, id), asks: (id?: string) => a.db.usage.filter((u) => u.at >= m0 && (!id || u.mallId === id)).reduce((x, u) => x + u.n, 0) }; };
function mallForm(m?: Mall) {
  const extra: Field[] = m ? [] : [{ k: 'floors', label: t('عدد الطوابق', 'Floors'), type: 'number', min: 1, max: 8, req: true }, { k: 'adminName', label: t('اسم مدير المول', 'Administrator name'), req: true, half: true }, { k: 'adminPhone', label: t('جوال المدير، يدخل به', 'Administrator mobile'), type: 'phone', req: true, half: true }];
  ui.form({ id: m?.id, title: m ? t('عدّل المول', 'Edit mall') : t('مول جديد', 'New mall'), wide: true, initial: (m ?? { name: blank, city: blank, annualFee: 1500, platformCap: 60, color: '#8A2645', floors: 3 }) as unknown as V, fields: [...bi('name', 'اسم المول', 'Mall name'), ...bi('city', 'المدينة', 'City'), { k: 'annualFee', label: t('الاشتراك السنوي بالدولار', 'Annual fee ($)'), type: 'number', min: 0, req: true, half: true }, { k: 'platformCap', label: t('سقف الذكاء شهريًا بالدولار', 'Monthly AI cap ($)'), type: 'number', min: 0, req: true, half: true }, ...extra], note: m ? undefined : t('ننشئ له طوابقه وتصنيفاته وباقته ورمز QR وفاتورته السنوية. بياناته معزولة عن باقي المولات.', 'We create its floors, categories, plan, QR code and annual invoice. Its data is isolated from other malls.'), submit: m ? undefined : t('أنشئ المول', 'Create mall'), done: m ? undefined : t('صار المول جاهزًا', 'Mall is ready'), run: (v) => { const id = platform.mall(m?.id ?? null, { name: v.name as Txt, city: v.city as Txt, annualFee: Number(v.annualFee), platformCap: Number(v.platformCap), color: String(v.color), floors: Number(v.floors ?? 1), adminName: String(v.adminName ?? ''), adminPhone: String(v.adminPhone ?? '') }); if (!m) go(`platform-mall-${id}`); } });
}
/** لوحة المول كما يراها مديره، ولا يُحفظ منها شيء */
const preview = (m: Mall) => act(() => { auth.preview(m.id, `platform-mall-${m.id}`); go('admin-home'); });
export function PlatformHome() {
  const { db, now, all, of, asks } = useP(), c = db.platform.ceiling, unpaid = db.saas.filter((s) => !s.paidAt), live = db.malls.filter(m=>mallLive(m,now)&&m.saasStart<=now), model = db.models.find((m) => m.id === db.platform.primary), P = db.providers.find((p) => p.id === model?.providerId)!, up = db.platform.services.filter((s) => s.status === 'up').length;
  const costs = db.malls.map(mall => ({ mall, cost: of(mall.id) })).sort((a, b) => b.cost - a.cost);
  const maxCost = costs[0]?.cost ?? 0;
  const remaining = Math.max(0, c - all);
  const today=new Date(now);
  const projection=all*new Date(today.getFullYear(),today.getMonth()+1,0).getDate()/today.getDate();
  const warning=all>=c||all>=c*0.8||projection>=c;
  return <Page title={t('كيف منصتك اليوم؟', 'Your platform today')} sub={date(now)}
    actions={<Btn kind="main" onClick={() => mallForm()}>{t('أضف مولًا', 'Add mall')}</Btn>}>
    <div className="platform-overview">
      <section className="panel on-wine platform-budget">
        <div className="row between"><h2>{t('صرف الذكاء هذا الشهر', 'AI spend this month')}</h2><Sim /></div>
        <div className="budget-amount n">
          <bdi>{usd(all)}</bdi> <span>{t('من', 'of')} <bdi>{usd(c)}</bdi></span>
        </div>
        <Meter ratio={c > 0 ? Math.min(1, all / c) : 1} />
        <div className="row between">
          <span>{t('المتبقي', 'Remaining')} <bdi className="n">{usd(remaining)}</bdi></span>
          {all >= c && <Badge tone="warn">{t('بلغت الحد', 'Limit reached')}</Badge>}
        </div>
        <div className="spend-outlook" data-warning={warning}>
          <span>{t('تقدير نهاية الشهر قبل السقف','Month-end projection before cap')} · <bdi>{usd(projection)}</bdi></span>
          <b>{warning?t('راجع حدود الصرف','Review spending limits'):t('ضمن السقف','Within cap')}</b>
        </div>
        {maxCost>0&&all>0&&<a className="spend-lead" href={'#platform-mall-'+costs[0].mall.id}>
          <span>{t('الأعلى استهلاكًا','Highest spend')} · {n(costs[0].mall.name)}</span>
          <bdi>{Math.round(100*maxCost/all)}%</bdi>
        </a>}
        {projection>=c&&remaining>0&&all>0&&<p role="status">{t('بالوتيرة الحالية قد تبلغ السقف خلال','At this rate the cap may be reached in')} {Math.ceil(remaining*today.getDate()/all)} {t('يوم','day(s)')}</p>}
        <p className="capacity">{all>0&&asks()>0
          ?t(`حوالي ${num(Math.floor(remaining*asks()/all))} سؤال إضافي بمتوسط تكلفة هذا الشهر قبل حدود كل مول`,
            `About ${num(Math.floor(remaining*asks()/all))} more questions at this month’s average, before mall limits`)
          :t('لا توجد تكلفة كافية للتقدير','Insufficient usage to estimate capacity')}</p>
        <Btn sm onClick={() => go('platform-usage')}>{t('تفاصيل الاستهلاك', 'View usage')}</Btn>
      </section>
      <section className="mall-costs">
        <h2>{t('صرف الذكاء لكل مول', 'AI cost by mall')}</h2>
        {costs.map(({ mall, cost }) => <button type="button" key={mall.id} onClick={() => go(`platform-mall-${mall.id}`)}>
          <span className="row between"><b>{n(mall.name)}</b><bdi className="n">{usd(cost)}</bdi></span>
          <span className="cost-track" aria-hidden="true"><i style={{ width: `${maxCost ? 100 * cost / maxCost : 0}%` }} /></span>
        </button>)}
        {!costs.length && <p className="mute">{t('لا مولات بعد', 'No malls yet')}</p>}
      </section>
    </div>
    <div className="stats platform-summary">
      <Stat v={live.length} label={t('مولات فعّالة', 'active malls')} to="platform-malls" />
      <Stat v={num(live.reduce((a, m) => a + m.annualFee, 0))} label={t('دولار سنويًا من الاشتراكات', 'US dollars a year')} to="platform-billing" />
      <Stat hot={unpaid.length > 0} v={num(unpaid.reduce((a, s) => a + s.amount, 0))} label={t('دولار غير مدفوعة', 'US dollars unpaid')} to="platform-billing" />
      <Stat v={num(asks())} label={t('سؤالًا هذا الشهر', 'questions this month')} to="platform-usage" />
      <Stat hot={up < db.platform.services.length} v={<span className="ltr">{up}/{db.platform.services.length}</span>} label={t('خدمات سليمة', 'healthy services')} to="platform-health" />
    </div>
    <Portfolio/>
    <div className="cols summary-sections"><section><h2 style={{ marginBottom: 10 }}>{t('ربط الذكاء الاصطناعي', 'AI connection')}</h2><div className="panel on-wine col"><h3><span className="ltr">{P.name}</span> <span className="mute">{d(model?.name ?? '')}</span></h3><Conn p={P} /><Btn onClick={() => go('platform-ai')}>{t('المفتاح والنموذج', 'Key and model')}</Btn></div></section><section><h2 style={{ marginBottom: 10 }}>{t('تنتهي اشتراكاتهم', 'Renewals')}</h2><div className="lines">{[...db.malls].sort((a, b) => a.saasEnd - b.saasEnd).map((m) => <button type="button" className="li" key={m.id} onClick={() => go(`platform-mall-${m.id}`)}><span className="grow"><h3>{n(m.name)}</h3></span><span className="mute">{date(m.saasEnd)}</span></button>)}</div></section></div></Page>;
}
export function Malls() {
  const { db, now, of } = useP(), stN = (m: Mall) => (m.status === 'active' ? t('فعّال', 'Active') : t('موقوف', 'Suspended'));
  return <Page title={t('مين زبائنك؟', 'Malls')} actions={<Btn kind="main" onClick={() => mallForm()}>{t('أضف مولًا', 'Add mall')}</Btn>}><Grid rows={db.malls} file="malls" onRow={(m) => go(`platform-mall-${m.id}`)} empty={<Empty title={t('لا مولات', 'No malls')} />} cols={[{ k: 'n', label: t('المول', 'Mall'), val: (m) => n(m.name) }, { k: 'c', label: t('المدينة', 'City'), val: (m) => n(m.city) }, { k: 's', label: t('المحلات', 'Stores'), val: (m) => db.stores.filter((s) => s.mallId === m.id && s.status === 'active').length }, { k: 'p', label: t('المشتركون', 'Subscribed'), val: (m) => db.stores.filter((s) => s.mallId === m.id && isPro(db, s.id, now)).length }, { k: 'a', label: t('الذكاء هذا الشهر', 'AI this month'), val: (m) => Number(of(m.id).toFixed(2)), cell: (m) => <span>{usd(of(m.id))} / {num(m.platformCap)}</span> }, { k: 'e', label: t('ينتهي الاشتراك', 'Renews'), val: (m) => m.saasEnd, cell: (m) => <span>{date(m.saasEnd)}</span> }, { k: 't', label: t('الحالة', 'Status'), val: stN, cell: (m) => <Badge tone={m.status === 'active' ? 'good' : 'bad'}>{stN(m)}</Badge> }]} actions={(m) => <Btn sm onClick={() => mallForm(m)}>{t('عدّل', 'Edit')}</Btn>} /></Page>;
}
const flagNames = (): [string, string][] => [['events', t('الفعاليات', 'Events')], ['favorites', t('المفضلة', 'Favourites')], ['trials', t('الفترة التجريبية للتجار', 'Merchant trials')], ['sponsored', t('خانة "ممول"', 'Sponsored slot')], ['english', t('الإنجليزية', 'English')]];
export function MallPage({ id }: { id: string }) {
  const { db, now, of, asks } = useP(), m = db.malls.find((x) => x.id === id), crumbs: [string, string][] = [['platform-malls', t('المولات', 'Malls')]];
  if (!m) return <Page title={t('المول غير موجود', 'Mall not found')} crumbs={crumbs}><Btn onClick={() => go('platform-malls')}>{t('كل المولات', 'All malls')}</Btn></Page>;
  const adm = db.users.find((u) => u.mallId === id && u.role === 'admin' && u.active), sus = m.status === 'suspended';
  const power = () => (sus ? act(() => platform.status(id, 'active'), t('عاد المول', 'Mall reactivated')) : ask({ title: t('توقف المول كاملًا؟', 'Suspend the whole mall?'), body: t('تتوقف صفحة الزوار وكل لوحاته. لا يُحذف شيء.', 'Its visitor page and all panels stop. Nothing is deleted.'), reason: t('السبب', 'Reason'), yes: t('أوقفه', 'Suspend') }, (r) => platform.status(id, 'suspended', r), t('توقف المول', 'Mall suspended')));
  return <Page title={n(m.name)} crumbs={crumbs} sub={<span className="row"><Badge tone={sus ? 'bad' : 'good'}>{sus ? t('موقوف', 'Suspended') : t('فعّال', 'Active')}</Badge>{n(m.city)}{t('، المدير: ', ', administrator: ')}{d(adm?.name ?? '-')}</span>} actions={<><Btn onClick={() => mallForm(m)}>{t('عدّل', 'Edit')}</Btn><Btn disabled={!adm} why={t('لا يوجد مدير فعّال لهذا المول', 'This mall has no active administrator')} onClick={() => preview(m)}>{t('شاهد لوحته، قراءة فقط', 'View its panel, read only')}</Btn><Btn onClick={() => { setSession({ mallId: m.id }); go('v-home'); }}>{t('شاهد كزائر', 'View as visitor')}</Btn><Btn onClick={power}>{sus ? t('شغّله', 'Reactivate') : t('أوقفه', 'Suspend')}</Btn></>}>
    <div className="stats"><Stat v={db.stores.filter((s) => s.mallId === id && s.status === 'active').length} label={t('محلًا', 'stores')} /><Stat v={num(asks(id))} label={t('سؤالًا هذا الشهر', 'questions this month')} /><Stat v={num(of(id), 2)} label={t(`دولار من ${num(m.platformCap)}`, `dollars of ${num(m.platformCap)}`)} /><Stat v={num(m.annualFee)} label={t('دولار سنويًا', 'dollars a year')} small={left(m.saasEnd, now)} /></div>
    <Portfolio single={m}/>
    <div className="cols"><Form key={`c${m.platformCap}`} page spec={{ title: t('سقف الذكاء الشهري', 'Monthly AI cap'), initial: { c: m.platformCap }, fields: [{ k: 'c', label: t('دولار، لا يتجاوزه المول', 'Dollars, a hard limit'), type: 'number', min: 0, req: true }], run: (v) => platform.tune(id, { platformCap: Number(v.c) }) }} />
      <Form key={`w${JSON.stringify(m.whiteLabel)}${m.logo.length}`} page spec={{ title: t('هوية المول', 'White label'), initial: { ...m.whiteLabel, logo: m.logo }, fields: [{ k: 'appName', label: t('اسم التطبيق عند الزائر', 'App name for visitors'), req: true }, { k: 'logo', label: t('الشعار', 'Logo'), type: 'image' }], run: (v) => platform.tune(id, { whiteLabel: { appName: String(v.appName), hideBrand: m.whiteLabel.hideBrand }, logo: String(v.logo ?? '') }) }} />
      <Form key={`f${JSON.stringify(m.flags)}`} page spec={{ title: t('الميزات المفتوحة', 'Feature flags'), initial: { ...m.flags }, fields: flagNames().map(([k, label]) => ({ k, label, type: 'check' })), run: (v) => platform.tune(id, { flags: Object.fromEntries(flagNames().map(([k]) => [k, !!v[k]])) }) }} /></div>
    <div className="cols"><MallImpact m={m} /><Features m={m} /></div>
    <section><h2 style={{ marginBottom: 12 }}>{t('سجل المول', 'Mall audit log')}</h2><AuditList rows={db.audit.filter((a) => a.mallId === id)} /></section></Page>;
}
export function PlatformBilling() {
  const { db, now } = useP();
  const pay = (id: string, amount: number) => ui.form({ id, title: t(`سجّل ${usd(amount)}`, `Record ${usd(amount)}`), initial: { m: 'bank' }, fields: [{ k: 'm', label: t('الطريقة', 'Method'), type: 'select', req: true, options: [['bank', t('حوالة', 'Bank transfer')], ['cash', t('نقدًا', 'Cash')]] }, { k: 'r', label: t('رقم الحوالة', 'Reference'), req: true, ltr: true, show: (v) => v.m === 'bank' }], done: t('سُجّلت الدفعة', 'Payment recorded'), run: (v) => platform.pay(id, String(v.m), String(v.r ?? '')) });
  return <Page title={t('مين جدّد معك؟', 'Subscriptions and invoices')}><section><h2 style={{ marginBottom: 12 }}>{t('الاشتراكات السنوية', 'Annual subscriptions')}</h2><Grid search={false} rows={db.malls} empty={null} cols={[{ k: 'n', label: t('المول', 'Mall'), val: (m) => n(m.name) }, { k: 'f', label: t('سنويًا', 'Per year'), val: (m) => m.annualFee, cell: (m) => usd(m.annualFee) }, { k: 's', label: t('بدأ', 'Started'), val: (m) => m.saasStart, cell: (m) => <span>{date(m.saasStart)}</span> }, { k: 'e', label: t('ينتهي', 'Ends'), val: (m) => m.saasEnd, cell: (m) => <span>{date(m.saasEnd)}{t('، ', ', ')}{left(m.saasEnd, now)}</span> }]} actions={(m) => <Btn sm onClick={() => ask({ title: t(`تجدّد ${n(m.name)} سنة؟`, `Renew ${n(m.name)} for a year?`), body: t(`تصدر فاتورة بـ${usd(m.annualFee)}.`, `An invoice for ${usd(m.annualFee)} is issued.`), yes: t('جدّد', 'Renew') }, () => platform.renew(m.id), t('تجدّد الاشتراك', 'Renewed'))}>{t('جدّد سنة', 'Renew a year')}</Btn>} /></section>
    <section><h2 style={{ marginBottom: 12 }}>{t('الفواتير', 'Invoices')}</h2><Grid rows={db.saas} file="platform-invoices" sort={['i', -1]} empty={<Empty title={t('لا فواتير', 'No invoices')} />} filters={[{ k: 's', label: t('الحالة', 'Status'), options: [['p', t('مدفوعة', 'Paid')], ['u', t('غير مدفوعة', 'Unpaid')]], test: (x, v) => !!x.paidAt === (v === 'p') }]} cols={[{ k: 'n', label: t('الفاتورة', 'Invoice'), val: (x) => x.no, cell: (x) => <span className="ltr">{x.no}</span> }, { k: 'm', label: t('المول', 'Mall'), val: (x) => n(db.malls.find((m) => m.id === x.mallId)?.name) }, { k: 'a', label: t('المبلغ', 'Amount'), val: (x) => x.amount, cell: (x) => usd(x.amount) }, { k: 'i', label: t('صدرت', 'Issued'), val: (x) => x.issued, cell: (x) => <span>{date(x.issued)}</span> }, { k: 's', label: t('الحالة', 'Status'), val: (x) => (x.paidAt ? t('مدفوعة', 'Paid') : t('غير مدفوعة', 'Unpaid')), cell: (x) => <Badge tone={x.paidAt ? 'good' : x.due < now ? 'bad' : 'warn'}>{x.paidAt ? t(`مدفوعة ${date(x.paidAt)}`, `Paid ${date(x.paidAt)}`) : x.due < now ? t('متأخرة', 'Overdue') : t('غير مدفوعة', 'Unpaid')}</Badge> }]} actions={(x) => !x.paidAt && <Btn sm kind="main" onClick={() => pay(x.id, x.amount)}>{t('سجّل الدفع', 'Record payment')}</Btn>} /></section></Page>;
}
/* ---------- ربط الـAPI ---------- */
function Conn({ p }: { p: Provider }) {
  const m = ({ ok: [t('متصل', 'Connected'), 'good'], failed: [t('فشل الاتصال، المفتاح مرفوض', 'Failed, key rejected'), 'bad'], unavailable: [t('المزود لا يستجيب', 'Provider unavailable'), 'warn'], untested: [t('لم يُختبر', 'Not tested'), ''] } as Record<Provider['conn'], [string, '' | 'good' | 'bad' | 'warn']>)[p.conn];
  return <p><Badge tone={m[1]}>{m[0]}</Badge> {p.testedAt && <span className="mute">{when(p.testedAt)}</span>}</p>;
}
export function AiConnection() {
  const { db, session } = useP(), P = db.platform, pn = (id: string) => db.providers.find((p) => p.id === id)?.name, [busy, setBusy] = useState(''), models = db.models.map((m) => [m.id, `${d(m.name)} (${pn(m.providerId)})`] as [string, string]);
  const test = async (p: Provider) => { setBusy(p.id); await wait(700); const r = await act(() => platform.test(p.id)); setBusy(''); if (r) ui.toast(t('محاكاة · ', 'Simulation · ') + (r === 'ok' ? t(`${p.name}: الاتصال سليم`, `${p.name}: connection is good`) : r === 'failed' ? t(`${p.name}: المفتاح مرفوض`, `${p.name}: key rejected`) : t(`${p.name}: المزود لا يستجيب الآن`, `${p.name}: provider is not responding`)), r !== 'ok'); };
  const key = (p: Provider) => ask({ title: t(`مفتاح تجريبي لـ${p.name}`, `Mock key for ${p.name}`), body: t('لا نطلب مفتاحًا حقيقيًا في هذه النسخة، ولا يوجد حقل لكتابته. ننشئ قيمة وهمية. المفتاح الحقيقي يوضع لاحقًا في الخادم مشفّرًا ولا يصل المتصفح.', 'This build never asks for a real key and has no field for one. We generate a mock value. The real key will live encrypted on the server and never reach the browser.'), yes: p.keyMask ? t('بدّل المفتاح', 'Rotate') : t('أنشئ مفتاحًا وهميًا', 'Create mock key') }, () => platform.provider(p.id, { keyMask: `mock-••••-${Math.random().toString(16).slice(2, 6).toUpperCase()}`, conn: 'untested', testedAt: null }), t('تبدّل المفتاح التجريبي، اختبره الآن', 'Mock key replaced, test it now'));
  return <Page title={t('مين يشغّل المساعد؟', 'AI connection')} sub={t('محاكاة بدون اتصال خارجي. الربط عندك أنت فقط. مدير المول يرى الميزانية، ولا يرى المفتاح ولا النموذج.', 'Simulation with no external connection. Only you manage this. Mall managers see their budget, never the key or model.')}><div className="cols">{db.providers.map((p) => <div key={p.id} className="panel on-wine col"><div className="row between"><h2 className="ltr">{p.name}</h2><Badge tone={p.enabled ? 'good' : ''}>{p.enabled ? t('مفعّل', 'Enabled') : t('متوقف', 'Disabled')}</Badge></div><dl className="kv"><dt>{t('المفتاح', 'Key')}</dt><dd className="ltr">{p.keyMask || '-'}</dd></dl><Conn p={p} /><div className="row"><Btn kind="main" disabled={!p.keyMask || !!busy} why={busy ? undefined : t('أضف مفتاحًا تجريبيًا أولًا', 'Add a mock key first')} onClick={() => test(p)}>{busy === p.id ? t('يختبر...', 'Testing...') : t('اختبر الاتصال', 'Test connection')}</Btn><Btn onClick={() => key(p)}>{p.keyMask ? t('بدّل المفتاح', 'Rotate key') : t('أضف مفتاحًا', 'Add key')}</Btn><Btn onClick={() => act(() => platform.provider(p.id, { enabled: !p.enabled }), p.enabled ? t('توقف المزود', 'Provider disabled') : t('تفعّل المزود', 'Provider enabled'))}>{p.enabled ? t('أوقفه', 'Disable') : t('فعّله', 'Enable')}</Btn></div>{session.demo && <div className="f"><label htmlFor={`sim-${p.id}`}>{t('للتجربة: كيف يتصرف هذا المزود', 'Simulation: provider behaviour')}</label><select id={`sim-${p.id}`} className="inp" value={p.simulate} onChange={(e) => act(() => platform.provider(p.id, { simulate: e.target.value as Provider['simulate'] }), t('تغيّرت المحاكاة', 'Simulation changed'))}><option value="ok">{t('يعمل', 'Works')}</option><option value="failed">{t('يرفض المفتاح', 'Rejects the key')}</option><option value="unavailable">{t('لا يستجيب', 'Unavailable')}</option></select></div>}</div>)}</div>
    <div className="two"><section><h2 style={{ marginBottom: 12 }}>{t('قارن النماذج', 'Compare models')}</h2><div className="tw"><table><thead><tr><th>{t('النموذج', 'Model')}</th><th>{t('السرعة', 'Speed')}</th><th>{t('الإدخال', 'Input')}</th><th>{t('الإخراج', 'Output')}</th></tr></thead><tbody>{db.models.map((m) => <tr key={m.id}><td><b>{d(m.name)}</b><br /><span className="mute ltr">{pn(m.providerId)}</span></td><td className="n ltr">{m.speed}/5</td><td className="n">{m.inPrice}</td><td className="n">{m.outPrice}</td></tr>)}</tbody></table></div><p className="mute" style={{ marginTop: 8 }}>{t('أسماء وأسعار تجريبية، دولار لكل مليون وحدة. تُستبدل بالحقيقية عند الربط.', 'Sample names and prices, dollars per million tokens. Replaced with real ones on integration.')}</p></section>
      <Form key={`${P.primary}${P.fallback}${P.autoFallback}`} page spec={{ title: t('النموذج', 'Model'), initial: { primary: P.primary, fallback: P.fallback, autoFallback: P.autoFallback }, fields: [{ k: 'primary', label: t('الأساسي', 'Primary'), type: 'select', req: true, options: models }, { k: 'fallback', label: t('الاحتياطي', 'Fallback'), type: 'select', req: true, options: models, check: (x, v) => (x === v.primary ? t('اختر نموذجًا مختلفًا عن الأساسي', 'Choose a different model') : '') }, { k: 'autoFallback', label: t('انتقل للاحتياطي تلقائيًا إذا تعطل الأساسي', 'Switch automatically if the primary fails'), type: 'check' }], run: (v) => platform.config({ primary: String(v.primary), fallback: String(v.fallback), autoFallback: !!v.autoFallback }) }} /></div></Page>;
}
export function PlatformUsers() {
  const { db, me } = useP(), list = db.users.filter((u) => !u.storeId), mn = (u: User) => n(db.malls.find((m) => m.id === u.mallId)?.name) || '-', st = (u: User) => (u.active ? t('فعّال', 'Enabled') : t('موقوف', 'Disabled'));
  const f = (u?: User) => ui.form({ id: u?.id, title: u ? t('عدّل الحساب', 'Edit account') : t('حساب جديد', 'New account'), initial: (u ? { ...u, mallId: u.mallId ?? '' } : { role: 'admin', active: true, mallId: '' }) as unknown as V, fields: [{ k: 'name', label: t('الاسم', 'Name'), req: true }, { k: 'phone', label: t('الجوال', 'Mobile'), type: 'phone', req: true }, { k: 'role', label: t('الدور', 'Role'), type: 'select', req: true, options: (['super', 'admin', 'finance', 'moderator'] as const).map((r) => [r, roleName(r)]) }, { k: 'mallId', label: t('المول', 'Mall'), type: 'select', req: true, options: opts(db.malls, (m) => n(m.name)), show: (v) => v.role !== 'super' }, { k: 'active', label: t('فعّال', 'Enabled'), type: 'check' }], run: (v) => platform.user(u?.id ?? null, { name: String(v.name), phone: String(v.phone), role: v.role as Role, active: !!v.active, mallId: (v.mallId as string) || null }) });
  return <Page title={t('مين يدخل المنصة؟', 'Platform users')} actions={<Btn kind="main" onClick={() => f()}>{t('أضف حسابًا', 'Add account')}</Btn>}><Grid rows={list} empty={null} filters={[{ k: 'm', label: t('المول', 'Mall'), options: opts(db.malls, (m) => n(m.name)), test: (u, v) => u.mallId === v }]} cols={[{ k: 'n', label: t('الاسم', 'Name'), val: (u) => d(u.name) }, { k: 'r', label: t('الدور', 'Role'), val: (u) => roleName(u.role) }, { k: 'm', label: t('المول', 'Mall'), val: mn }, { k: 'p', label: t('الجوال', 'Mobile'), val: (u) => u.phone, cell: (u) => <span className="ltr">{u.phone}</span> }, { k: 'x', label: t('الصلاحيات', 'Permissions'), val: (u) => permsOf(u).length }, { k: 'a', label: t('الحالة', 'Status'), val: st, cell: (u) => <Badge tone={u.active ? 'good' : 'bad'}>{st(u)}</Badge> }]} actions={(u) => <><Btn sm onClick={() => f(u)}>{t('عدّل', 'Edit')}</Btn>{u.id !== me?.id && <Btn sm onClick={() => act(() => platform.user(u.id, { name: u.name, phone: u.phone, role: u.role, mallId: u.mallId, active: !u.active }), t('تغيّرت الحالة', 'Status changed'))}>{u.active ? t('أوقف', 'Disable') : t('فعّل', 'Enable')}</Btn>}</>} /></Page>;
}
export function Health() {
  const { db, session } = useP(), N: Record<string, [string, 'good' | 'warn' | 'bad']> = { up: [t('سليم', 'Healthy'), 'good'], slow: [t('بطيء', 'Slow'), 'warn'], down: [t('متوقف', 'Down'), 'bad'] };
  return <Page title={t('كل شيء شغّال؟', 'System health')} sub={session.demo ? t('محاكاة. غيّر الحالة لترى كيف يظهر التنبيه في صفحتك الأولى.', 'Simulated. Change a status to see the alert on your overview.') : t('أرقام محاكاة. شغّل وضع التجربة لتغيير الحالات.', 'Simulated figures. Turn on Demo mode to change states.')}><div className="lines">{db.platform.services.map((s) => <div key={s.id} style={{ flexWrap: 'wrap' }}><span className="grow" style={{ flexBasis: 180 }}><h3>{n(s.name)}</h3><span className="mute n">{s.status === 'down' ? t('لا يرد', 'No response') : t(`يرد خلال ${num(s.ms / 1000, 2)} ثانية`, `Responds in ${num(s.ms / 1000, 2)} s`)}</span></span><Badge tone={N[s.status][1]}>{N[s.status][0]}</Badge>{session.demo && <span className="picks">{(['up', 'slow', 'down'] as const).map((x) => <button key={x} type="button" className="pick" aria-pressed={s.status === x} onClick={() => act(() => platform.service(s.id, x), t('تغيّرت الحالة', 'Status changed'))}>{N[x][0]}</button>)}</span>}</div>)}</div></Page>;
}
export const PlatformAudit = () => { const { db } = useP(); return <Page title={t('مين غيّر شو؟', 'Platform audit log')}><AuditList rows={db.audit} /></Page>; };

function Portfolio({single}:{single?:Mall}) {
  const {db,now,of,asks}=useP();
  const malls=single?[single]:db.malls;
  const today=new Date(now);
  const factor=new Date(today.getFullYear(),today.getMonth()+1,0).getDate()/today.getDate();
  const rows=malls.map(m=>{
    const config=db.ai.find(x=>x.mallId===m.id);
    const budget=config&&budgetOf(db,m,config,now);
    const cost=of(m.id), questions=asks(m.id);
    const annual=mallLive(m,now)&&m.saasStart<=now?m.annualFee:0;
    return {m,budget,cost,questions,annual,forecast:cost*factor,
      outstanding:db.saas.filter(x=>x.mallId===m.id&&!x.paidAt).reduce((s,x)=>s+x.amount,0)};
  });
  const revenue=rows.reduce((s,x)=>s+x.annual,0)/12, spend=rows.reduce((s,x)=>s+x.cost,0);
  const warnings=rows.filter(x=>x.outstanding>0||!mallLive(x.m,now)||x.budget?.state!=='ok'||x.forecast>=(x.budget?.cap??Infinity)||x.m.saasEnd<=now+30*DAY);
  return <section className="portfolio">
    <div className="row between"><h2>{single?t('اشتراك المول وتكاليفه','Mall subscription and costs'):t('مقارنة المولات','Compare malls')}</h2><Sim/></div>
    <div className="summary-strip">
      <div>{t('قيمة العقود النشطة شهريًا','Active contract value per month')}<b>{usd(revenue)}</b></div>
      <div>{t('الاستهلاك حتى اليوم','AI spend to date')}<b>{usd(spend)}</b></div>
      <div>{t('توقع نهاية الشهر','Projected month end')}<b>{usd(spend*factor)}</b></div>
    </div>
    <p className="mute">{t('القيمة الشهرية تساوي العقود السنوية النشطة مقسومة على 12. التوقع يمتد بمتوسط الصرف اليومي حتى اليوم قبل تطبيق السقوف.','Monthly value is active annual fees divided by 12. Projection uses average daily spend through today, before limits.')}</p>
    {!single&&<Btn sm onClick={()=>ui.show(t('مولات تحتاج متابعة','Malls needing attention'),
      <div className="lines attention-list">
        {!warnings.length&&<p>{t('لا توجد متابعة مطلوبة','No action needed')}</p>}
        {warnings.map(({m,outstanding,budget,forecast})=><button type="button" className="li" key={m.id} onClick={()=>go('platform-mall-'+m.id)}>
          <span className="grow"><b>{n(m.name)}</b>
            {m.status!=='active'&&<span> · {t('موقوف','Suspended')}</span>}
            {m.saasEnd<=now+30*DAY&&<span> · {t('نهاية العقد','Plan end')} {date(m.saasEnd)}</span>}
            {outstanding>0&&<span> · {t('مستحق','Unpaid')} {usd(outstanding)}</span>}
            {(!budget||budget.state!=='ok'||forecast>=budget.cap)&&<span> · {t('راجع حد الإنفاق','Check spending limit')}</span>}
          </span>{t('التفاصيل','Details')}
        </button>)}
      </div>)}>{t('مولات تحتاج متابعة','Malls needing attention')} ({warnings.length})</Btn>}
    <details className="fold alerts" open={warnings.length>0}><summary>{t('تنبيهات الميزانية والتجديد','Budget and renewal alerts')} · {warnings.length}</summary>
      {!warnings.length&&<p>{t('لا تنبيهات حاليًا','No current alerts')}</p>}
      {warnings.map(({m,budget,forecast,outstanding})=><div key={m.id} className="reading">
        <b>{n(m.name)}</b>
        {m.status!=='active'&&<span>{t('موقوف','Suspended')}</span>}
        {outstanding>0&&<span>{t('مستحق','Unpaid')} {usd(outstanding)}</span>}
        {budget&&budget.state!=='ok'&&<span>{budget.state==='blocked'?t('الإنفاق متوقف','Spending blocked'):t('اقترب حد الإنفاق','Approaching a limit')}</span>}
        {budget&&forecast>=budget.cap&&<span>{t('متوقع بلوغ السقف','Projected to reach limit')}</span>}
        {m.saasEnd<=now+30*DAY&&<span>{m.saasEnd<=now?t('منتهي','Expired'):t('تجديد قريب','Renewal due')} · {date(m.saasEnd)}</span>}
        {!single&&<Btn sm onClick={()=>go('platform-mall-'+m.id)}>{t('التفاصيل','Details')}</Btn>}
      </div>)}
    </details>
    <div className="record-cards">
      {rows.map(({m,questions,cost,budget,forecast,outstanding})=><article key={m.id} className="card">
        <h3>{n(m.name)}</h3>
        <div className="reading">{t('الاشتراك السنوي','Annual fee')}<b>{usd(m.annualFee)}</b></div>
        <div className="reading">{t('نهاية الاشتراك','Plan ends')}<b>{date(m.saasEnd)}</b></div>
        <div className="reading">{t('فواتير غير مدفوعة','Unpaid invoices')}<b>{usd(outstanding)}</b></div>
        <div className="reading">{t('الأسئلة','Questions')}<b>{num(questions)}</b></div>
        <div className="reading">{t('متوسط السؤال','Per question')}<b>{questions?num(cost/questions,5)+' USD':'—'}</b></div>
        <div className="reading">{t('التكلفة والسقف','Cost and cap')}<bdi>{usd(cost)} / {usd(budget?.cap??m.platformCap)}</bdi></div>
        <Meter ratio={cost/(budget?.cap||m.platformCap||1)}/>
        {budget&&<div className="reading">{t('المتبقي من حد الشهر','Monthly headroom')}<b>{usd(Math.max(0,Math.min(budget.cap-cost,budget.platformLeft)))}</b></div>}
        <div className="reading">{t('المتوقع','Forecast')}<b>{usd(forecast)}</b></div>
        <Btn sm onClick={()=>go('platform-usage',{mall:m.id,period:'month'})}>{t('استهلاك المول','Mall usage')}</Btn>
      </article>)}
    </div>
  </section>;
}
