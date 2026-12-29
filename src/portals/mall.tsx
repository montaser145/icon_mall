import { Qr } from '../ui/Qr';
import { useState } from 'react';
import { DAY, dayKey, dueOf, isPro, ROLE_PERMS, subState } from '../domain/rules';
import type { Mall, Perm, Role, Store, Txt, User } from '../domain/types';
import { d, date, left, n, num, t, usd } from '../i18n';
import { MallModel } from '../ui/art';
import { Bars, Days, Grid, Stat } from '../ui/reporting';
import { act, ask, Badge, bi, blank, Btn, Empty, Form, go, opts, Page, printDoc, linkTo, saveFile, Tabs, ui, type Field, type V } from '../ui/kit';
import { FloorPlan, SLOTS } from '../ui/plan';
import { admin, visitor } from '../data/services';
import { permName, roleName } from '../ui/labels';
import { sName, useM } from './admin';
import { AuditList } from './audit';
import { miss, series, daily, Period, sumStat, usePeriod } from './shared';

/* ---------- هيكل المول ---------- */
type Part = 'qrs' | 'floors' | 'facilities' | 'entrances' | 'zones';
export function Structure({ id }: { id: string }) {
  const { db, in_, floors, now, mall, stores } = useM(), [tab, setTab] = useState<Part | 'map'>(id === 'qrs' ? 'qrs' : 'floors'), [pick, setFl] = useState(''), fl = pick || floors[0]?.id, fo = opts(floors, (f) => n(f.name)), fn = (x: string) => n(floors.find((f) => f.id === x)?.name), from = dayKey(now - 6 * DAY), to = dayKey(now), here = stores.filter((s) => s.floorId === fl && s.status !== 'archived').sort((a, b) => a.unit - b.unit);
  const kinds: [string, string][] = [['wc', t('حمامات', 'Restrooms')], ['prayer', t('مصلى', 'Prayer room')], ['atm', t('صراف آلي', 'ATM')], ['elevator', t('مصعد', 'Elevator')], ['parking', t('مواقف', 'Parking')], ['nursing', t('غرفة رضاعة', 'Nursing room')], ['service', t('خدمة الزبائن', 'Customer service')], ['wheelchair', t('كرسي متحرك', 'Wheelchair access')]];
  const nm = bi('name', 'الاسم', 'Name'), ff: Field = { k: 'floorId', label: t('الطابق', 'Floor'), type: 'select', req: true, options: fo }, chk = (k: string, label: string): Field => ({ k, label, type: 'check' }), f0 = floors[0]?.id;
  const SPEC: Record<Part, { add: string; fields: Field[]; init: V }> = {
    floors: { add: t('أضف طابقًا', 'Add floor'), fields: [...nm, { k: 'level', label: t('الترتيب، والأرضي 0', 'Level, ground is 0'), type: 'number', min: -3, max: 20, req: true }], init: { name: blank, level: floors.length } },
    zones: { add: t('أضف منطقة', 'Add zone'), fields: [...nm, ff], init: { name: blank, floorId: f0 } },
    entrances: { add: t('أضف مدخلًا', 'Add entrance'), fields: [...nm, ff, chk('open', t('مفتوح', 'Open'))], init: { name: blank, floorId: f0, open: true } },
    facilities: { add: t('أضف مرفقًا', 'Add facility'), fields: [{ k: 'type', label: t('النوع', 'Type'), type: 'select', req: true, options: kinds }, ...nm, ff, ...bi('note', 'كيف يوصله', 'How to find it', false), chk('active', t('شغّال', 'In service'))], init: { type: 'wc', name: blank, note: blank, floorId: f0, active: true } },
    qrs: { add: t('أضف رمز QR', 'Add QR code'), fields: [...nm, ff, { k: 'zone', label: t('رمز الموقع بالإنجليزي', 'Zone code'), req: true, ltr: true, ph: 'floor-2-gate-b', hint: t('أحرف صغيرة وأرقام و-', 'Lowercase letters, digits, dashes') }, chk('enabled', t('شغّال', 'Enabled'))], init: { name: blank, floorId: f0, zone: '', enabled: true } },
  };
  const form = (k: Part, row?: { id: string }) => ui.form({ id: row?.id ?? k, title: row ? t('تعديل', 'Edit') : SPEC[k].add, initial: (row ?? SPEC[k].init) as V, fields: SPEC[k].fields, run: (v) => { const d = Object.fromEntries(Object.keys(SPEC[k].init).map((x) => [x, v[x]])); if (k === 'floors') admin.floor(row?.id ?? null, { name: d.name as Txt, level: Number(d.level) }); else admin.place(k, row?.id ?? null, d); } });
  const ops = (k: Part, row: { id: string }) => <><Btn sm onClick={() => form(k, row)}>{t('عدّل', 'Edit')}</Btn><Btn sm onClick={() => ask({ title: t('تحذف هذا العنصر؟', 'Delete this item?'), body: t('يختفي عن الزوار فورًا.', 'It disappears for visitors now.'), yes: t('احذف', 'Delete') }, () => admin.dropPlace(k, row.id), t('حُذف', 'Deleted'))}>{t('احذف', 'Delete')}</Btn></>;
  const poster = (q: { name: Txt; zone: string; enabled: boolean }) => ui.show(n(q.name), <Poster mallId={mall.id} on={q.enabled} name={n(q.name)} zone={q.zone} />), on = (x: boolean, a: string, b: string) => <Badge tone={x ? 'good' : 'bad'}>{x ? a : b}</Badge>;
  return <Page title={t('وين الزائر بيسأل؟', 'Mall structure')} sub={t('رموز QR هي باب المساعد. كل رمز يعرف طابقه، فيقترح الأقرب.', 'QR codes open the assistant. Each knows its floor and suggests what is near.')} actions={tab !== 'map' && <Btn kind="main" onClick={() => form(tab)}>{SPEC[tab].add}</Btn>}>
    <Tabs label={t('الهيكل', 'Structure')} value={tab} set={setTab} items={[['floors', t('الطوابق', 'Floors')], ['map', t('مواقع المحلات', 'Store locations')], ['qrs', t('رموز QR', 'QR codes')], ['facilities', t('المرافق', 'Facilities')], ['entrances', t('المداخل', 'Entrances')], ['zones', t('المناطق', 'Zones')]]} />
    {tab === 'floors' && <Grid search={false} rows={floors} empty={<Empty title={t('لا طوابق', 'No floors')} />} cols={[{ k: 'n', label: t('الطابق', 'Floor'), val: (f) => n(f.name) }, { k: 'l', label: t('الترتيب', 'Level'), val: (f) => f.level }, { k: 's', label: t('المحلات', 'Stores'), val: (f) => stores.filter((s) => s.floorId === f.id && s.status === 'active').length }]} actions={(f) => ops('floors', f)} />}
    {tab === 'map' && <MapEditor fl={fl} setFl={setFl} here={here} />}
    {tab === 'qrs' && <Grid rows={in_(db.qrs)} empty={<Empty title={t('لا رموز بعد', 'No codes yet')} />} onRow={poster} cols={[{ k: 'n', label: t('المكان', 'Place'), val: (q) => n(q.name) }, { k: 'f', label: t('الطابق', 'Floor'), val: (q) => fn(q.floorId) }, { k: 'z', label: t('رمز الموقع', 'Zone'), val: (q) => q.zone, cell: (q) => <span className="ltr">{q.zone}</span> }, { k: 's', label: t('مسحات 7 أيام', 'Scans, 7 days'), val: (q) => sumStat(db.stats, 'scan', [q.id], from, to) }, { k: 'e', label: t('الحالة', 'Status'), val: (q) => (q.enabled ? t('شغّال', 'Enabled') : t('متوقف', 'Disabled')), cell: (q) => on(q.enabled, t('شغّال', 'Enabled'), t('متوقف', 'Disabled')) }]} actions={(q) => <><Btn sm onClick={() => poster(q)}>{t('اطبع', 'Print')}</Btn><Btn sm onClick={() => act(() => admin.place('qrs', q.id, { enabled: !q.enabled }), q.enabled ? t('توقف الرمز', 'Disabled') : t('عاد الرمز', 'Enabled'))}>{q.enabled ? t('أوقف', 'Disable') : t('شغّل', 'Enable')}</Btn>{ops('qrs', q)}</>} />}
    {tab === 'facilities' && <Grid rows={in_(db.facilities)} empty={<Empty title={t('لا مرافق', 'No facilities')} />} cols={[{ k: 'n', label: t('المرفق', 'Facility'), val: (f) => n(f.name) }, { k: 'f', label: t('الطابق', 'Floor'), val: (f) => fn(f.floorId) }, { k: 'o', label: t('الوصول', 'Directions'), val: (f) => n(f.note) || '-' }, { k: 'a', label: t('الحالة', 'Status'), val: (f) => (f.active ? t('شغّال', 'In service') : t('متوقف', 'Out of service')), cell: (f) => on(f.active, t('شغّال', 'In service'), t('متوقف', 'Out of service')) }]} actions={(f) => ops('facilities', f)} />}
    {tab === 'entrances' && <Grid search={false} rows={in_(db.entrances)} empty={<Empty title={t('لا مداخل', 'No entrances')} />} cols={[{ k: 'n', label: t('المدخل', 'Entrance'), val: (f) => n(f.name) }, { k: 'f', label: t('الطابق', 'Floor'), val: (f) => fn(f.floorId) }, { k: 'o', label: t('الحالة', 'Status'), val: (f) => (f.open ? t('مفتوح', 'Open') : t('مغلق', 'Closed')), cell: (f) => on(f.open, t('مفتوح', 'Open'), t('مغلق', 'Closed')) }]} actions={(f) => ops('entrances', f)} />}
    {tab === 'zones' && <Grid search={false} rows={in_(db.zones)} empty={<Empty title={t('لا مناطق', 'No zones')} />} cols={[{ k: 'n', label: t('المنطقة', 'Zone'), val: (f) => n(f.name) }, { k: 'f', label: t('الطابق', 'Floor'), val: (f) => fn(f.floorId) }]} actions={(f) => ops('zones', f)} />}</Page>;
}
/** يختار محلًا ثم مكانًا: فارغ يعني نقلًا، ومشغول يعني تبديلًا */
function MapEditor({ fl, setFl, here }: { fl: string; setFl: (x: string) => void; here: Store[] }) {
  const { db, floors, now, stores } = useM(), [mv, setMv] = useState(''), s = stores.find((x) => x.id === mv), floor = floors.find((f) => f.id === fl), out = here.filter((x) => !(x.unit in SLOTS));
  const put = (unit: number, other?: Store) => ask({ title: other ? t(`تبدّل ${n(s!.name)} مع ${n(other.name)}؟`, `Swap ${n(s!.name)} with ${n(other.name)}?`) : t(`تنقل ${n(s!.name)} إلى محل ${unit}؟`, `Move ${n(s!.name)} to unit ${unit}?`), body: <><p>{n(floors.find(x=>x.id===s!.floorId)?.name)} · {s!.unit} {t('إلى','to')} {n(floor?.name)} · {unit}</p><p>{t('يتغير الدليل والمجسم والطريق عند الزوار فورًا. راجع بعدها وصف الوصول.', 'The directory, model and routes change for visitors at once. Check the directions text afterwards.')}</p></>, yes: other ? t('بدّل', 'Swap') : t('انقل', 'Move') }, () => { admin.relocate(mv, fl, unit); setMv(''); }, t('تغيّر المكان', 'Location updated'));
  return <div className="two"><div><div className="picks" style={{ marginBottom: 12 }}>{floors.map((f) => <button key={f.id} type="button" className="pick" aria-pressed={fl === f.id} onClick={() => setFl(f.id)}>{n(f.name)}</button>)}</div><p role="status" style={{ marginBottom: 10, minHeight: 26 }}>{s ? <b>{t(`اختر مكانًا جديدًا لـ${n(s.name)}، في أي طابق`, `Pick a new place for ${n(s.name)}, on any floor`)}</b> : t('اضغط محلًا لتفتحه أو تنقله، أو مكانًا فارغًا لتضيف فيه.', 'Tap a store to open or move it, or an empty unit to add one.')} {s && <Btn sm onClick={() => setMv('')}>{t('ألغِ النقل', 'Cancel move')}</Btn>}</p>
    <FloorPlan label={t(`مخطط ${n(floor?.name)}`, `Plan of ${n(floor?.name)}`)} ground={floor?.level === 0} stores={here} active={mv} tone={(x) => (x.status !== 'active' ? '#D8CDD1' : isPro(db, x.id, now) ? '#FFD95A' : '#F5BECA')} onStore={(x) => { if (s && x.id !== mv) void put(x.unit, x); else ui.show(n(x.name), <div className="col"><p>{n(floor?.name)}{t('، محل ', ', unit ')}{x.unit}. {n(x.way)}</p><div className="row"><Btn kind="main" onClick={() => { ui.close(); setMv(x.id); }}>{t('انقله', 'Move it')}</Btn><Btn onClick={() => { ui.close(); go(`admin-store-${x.id}`); }}>{t('افتح صفحته', 'Open its page')}</Btn></div></div>); }} onSlot={(u) => (s ? put(u) : go(`admin-stores-new-${fl}-${u}`))} />
    <p className="mute" style={{ marginTop: 8 }}>{t('أصفر: مشترك. وردي: مجاني. رمادي: مخفي أو طلب جديد.', 'Yellow: subscribed. Pink: free. Grey: hidden or pending.')}</p>{out.length > 0 && <div className="lines" style={{ marginTop: 12 }}>{out.map((x) => <div key={x.id}><b className="n">{x.unit}</b><span className="grow">{n(x.name)}</span><Btn sm onClick={() => setMv(x.id)}>{t('انقله', 'Move it')}</Btn></div>)}</div>}</div><div style={{ maxWidth: 420 }}><MallModel floor={floor?.level ?? 0} lit={here.filter((x) => x.status === 'active' && x.unit <= 5).map((x) => `k${floor?.level}${x.unit}`)} /></div></div>;
}
function Poster({ mallId, name, zone, on }: { mallId: string; name: string; zone: string; on: boolean }) {
  const id = `poster-${zone}`, hash = `go-${mallId}-${zone}`, url = linkTo(hash), test = () => { ui.closeAll(); act(() => visitor.enter(mallId, zone), t('أنت الآن زائر عند هذا الرمز', 'You are now a visitor at this code')).then(() => go('v-home')); };
  return <div className="col"><div id={id}><div style={{ background: '#FFD95A', color: '#4B0D22', padding: 24, textAlign: 'center' }}><h1 style={{ marginBottom: 16 }}>{t('شو بدك اليوم؟', 'What do you need today?')}</h1><div style={{ display: 'inline-block' }}><Qr text={url} size={250} /></div><h2 style={{ marginTop: 14 }}>{t('امسح واسأل المساعد', 'Scan and ask')}</h2><p>{name}</p></div></div><p className="ltr" style={{ overflowWrap: 'anywhere' }}><a href={url}>{url}</a></p><p className="mute">{t('الرابط يعمل حيث يعمل هذا التطبيق الآن. يتغير تلقائيًا مع عنوانكم عند الإطلاق.', 'The link works wherever this app is running, and follows your domain at launch.')}</p><div className="row"><Btn kind="dark" disabled={!on} why={t('الرمز متوقف. شغّله أولًا.', 'This code is disabled. Enable it first.')} onClick={test}>{t('جرّبه كزائر', 'Test as visitor')}</Btn><Btn kind="main" onClick={() => printDoc(`QR-${zone}`, document.getElementById(id))}>{t('اطبع الملصق', 'Print poster')}</Btn><Btn onClick={() => { const s = document.querySelector(`#${id} svg`); if (s) void saveFile(`QR-${zone}.svg`, new XMLSerializer().serializeToString(s), 'image/svg+xml'); }}>{t('نزّل الرمز SVG', 'Download SVG')}</Btn></div></div>;
}

/* ---------- التقارير ---------- */
type Rep = 'vis' | 'dem' | 'mer' | 'cou' | 'mon' | 'ai';
export function AdminReports() {
  const { db, in_, now, stores, cats, mall } = useM(), p = usePeriod(now), [tab, setTab] = useState<Rep>('vis'), st = in_(db.stats), g = (k: Parameters<typeof sumStat>[1], r: string[], prev = false) => sumStat(st, k, r, prev ? p.pf : p.from, prev ? p.pt : p.to), qrs = in_(db.qrs), qi = qrs.map((q) => q.id), offers = in_(db.offers), oi = offers.map((o) => o.id), us = in_(db.usage).filter((u) => u.at >= p.ft && u.at < p.tt), was = in_(db.usage).filter((u) => dayKey(u.at) >= p.pf && dayKey(u.at) <= p.pt), pays = in_(db.payments).filter((x) => x.at >= p.ft && x.at < p.tt), subs = in_(db.subs);
  const R = <T extends { id: string }>(l: T[], nm: (x: T) => string, k: Parameters<typeof sumStat>[1]) => l.map((x) => [nm(x), g(k, [x.id])] as [string, number]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 10), rate = g('claim', oi) ? Math.round((g('redeem', oi) / g('claim', oi)) * 100) : 0;
  const tables: Record<Rep, [string, number][]> = { vis: R(qrs, (x) => n(x.name), 'scan'), dem: R(cats, (x) => n(x.name), 'ask'), mer: R(stores, (x) => n(x.name), 'visit'), cou: R(offers, (o) => `${n(o.title)} (${sName(db, o.storeId)})`, 'redeem'), mon: stores.map((s) => [n(s.name), pays.filter((x) => x.storeId === s.id).reduce((a, x) => a + x.amount, 0)] as [string, number]).filter((x) => x[1]), ai: series(p.from, p.to, us.map(u=>[dayKey(u.at),u.n])) };
  if (!p.valid) return <Page title={t('شو تقول الأرقام؟', 'Reports')} actions={<Period p={p} />}>{null}</Page>;
  const comparisons=([['view',oi,t('المشاهدات','Views')],['claim',oi,t('أخذ الكوبون','Claims')],
    ['redeem',oi,t('الاستخدام','Redemptions')],['scan',qi,t('المسح','Scans')]] as const)
    .map(([k,ids,label])=>({label,value:g(k,ids),prior:g(k,ids,true)}));
  type Metric={label:string;value:number;prior?:number;current?:boolean;trend?:[string,number][]};
  const metric=(k:Parameters<typeof sumStat>[1],ids:string[],label:string):Metric=>({label,value:g(k,ids),prior:g(k,ids,true),trend:daily(st,k,ids,p.from,p.to)});
  type Section={title:string;rows:[string,number][];prev?:[string,number][];hint?:string};
  const metrics:Record<Rep,Metric[]>={
    vis:[metric('scan',qi,t('مسحة QR','QR scans')),metric('search',['all'],t('بحثًا في الدليل','directory searches')),
      metric('visit',stores.map(s=>s.id),t('زيارة لصفحات المحلات','store page visits')),metric('view',oi,t('مشاهدة للعروض','offer views'))],
    dem:[],mer:[],
    cou:[metric('claim',oi,t('كوبونًا أُخذ','claimed')),metric('redeem',oi,t('كوبونًا استُخدم','redeemed')),
      {value:rate,label:t('نسبة الاستخدام %','redemption rate %')}],
    mon:[{value:pays.reduce((a,x)=>a+x.amount,0),label:t('شيكل صافي المقبوض','ILS net collected')},
      {value:in_(db.invoices).reduce((a,i)=>a+dueOf(db,i),0),label:t('شيكل باقية الآن','ILS outstanding now'),current:true},
      {value:subs.filter(s=>['active','trial'].includes(subState(s,now))).length,label:t('اشتراكًا فعّالًا','active subscriptions'),current:true},
      {value:subs.filter(s=>subState(s,now)==='expired').length,label:t('منتهيًا','expired'),current:true}],
    ai:[{value:us.reduce((a,u)=>a+u.n,0),label:t('سؤالًا','questions'),prior:was.reduce((a,u)=>a+u.n,0)},
      {value:Number(us.reduce((a,u)=>a+u.cost,0).toFixed(2)),label:t('دولار','US dollars')},
      {value:us.reduce((a,u)=>a+u.blocked,0),label:t('سؤالًا وصل بعد الحد','blocked by the limit')}]
  };
  const panels:Record<Rep,Section[]>={
    vis:[{title:p.len>120?t('المسحات خلال الفترة','Scans over time'):t('المسحات كل يوم','Scans per day'),
      rows:daily(st,'scan',qi,p.from,p.to),prev:daily(st,'scan',qi,p.pf,p.pt)},
      {title:t('أقوى مواقع QR','Best QR locations'),rows:tables.vis}],
    dem:[{title:t('شو يطلبوا؟','What they ask for'),rows:tables.dem},
      {title:t('طلبوه وما لقوه','Asked for, not found'),hint:t('مفيد عند تأجير محل جديد.','Useful when leasing a new unit.'),
        rows:miss(st.filter(x=>x.type==='miss'&&x.d>=p.from&&x.d<=p.to))}],
    mer:[{title:t('زيارات المحلات','Store visits'),rows:tables.mer},
      {title:t('أكثر عرض مشاهدة','Most viewed offers'),rows:R(offers,o=>n(o.title),'view')},
      {title:t('اقترحهم المساعد','AI recommendations'),rows:R(stores,s=>n(s.name),'ai')}],
    cou:[{title:t('أكثر عرض استخدمه الزوار','Most redeemed offers'),rows:tables.cou}],
    mon:[{title:t('مين دفع في هذه الفترة؟','Paid in this period'),rows:tables.mon}],
    ai:[{title:p.len>120?t('الأسئلة خلال الفترة','Questions over time'):t('الأسئلة كل يوم','Questions per day'),
      rows:tables.ai,prev:series(p.pf,p.pt,was.map(u=>[dayKey(u.at),u.n]))}]
  };
  const period=p.from+' – '+p.to, previous=p.pf+' – '+p.pt;
  const exportReport=()=>{
    const rows:(string|number)[][]=[[t('المول','Mall'),t('الفترة','Period'),t('القسم','Section'),t('المؤشر','Metric'),t('القيمة','Value'),t('الفترة السابقة','Prior period'),t('القيمة السابقة','Prior value')]];
    for(const m of metrics[tab])rows.push([mall.id,m.current?dayKey(now):period,t('ملخص','Summary'),m.label,m.value,m.prior===undefined?'':previous,m.prior??'']);
    for(const m of comparisons)rows.push([mall.id,period,t('مقارنة','Comparison'),m.label,m.value,previous,m.prior]);
    for(const panel of panels[tab]){
      if(!panel.rows.length) rows.push([mall.id,period,panel.title,t('لا بيانات','No data'),'','','']);
      panel.rows.forEach(([label,value])=>rows.push([mall.id,period,panel.title,label,value,'','']));
      panel.prev?.forEach(([label,value])=>rows.push([mall.id,previous,panel.title,label,'',previous,value]));
    }
    const quote=(v:string|number)=>typeof v==='number'?String(v):'"'+v.replace(/^(?=\s*[=+@-])/,"'").replaceAll('"','""')+'"';
    return saveFile(`report-${tab}-${p.from}-${p.to}.csv`, '\ufeff'+rows.map(row=>row.map(quote).join(',')).join('\r\n'),'text/csv');
  };
  const details=(m:Metric)=>ui.show(m.label,<div className="col">
    <bdi>{m.current?dayKey(now):period}</bdi><h2>{num(m.value,2)}</h2>
    {m.prior!==undefined&&<><bdi>{previous}</bdi><p>{t('القيمة السابقة','Previous')} · {num(m.prior,2)}</p>
      <p>{t('التغير','Change')} · <bdi>{num(m.value-m.prior,2)}</bdi></p></>}
    {m.trend?<section><h3>{t('خلال الفترة','Over time')}</h3><Bars rows={m.trend}/></section>:
      !m.current&&panels[tab].map(panel=><section key={panel.title}><h3>{panel.title}</h3><Bars rows={panel.rows}/></section>)}
    <Btn onClick={()=>ui.close()}>{t('ارجع للتقرير','Back to report')}</Btn>
  </div>);
  return <Page title={t('شو تقول الأرقام؟','Reports')} sub={<bdi>{period}</bdi>} actions={<Period p={p}/>}>
    <div className="row between report-controls"><Tabs label={t('التقارير', 'Reports')} value={tab} set={setTab} items={[['vis', t('الزوار وQR', 'Visitors & QR')], ['dem', t('الطلب', 'Demand')], ['mer', t('المحلات والعروض', 'Stores & offers')], ['cou', t('الكوبونات', 'Coupons')], ['mon', t('المال والاشتراكات', 'Money')], ['ai', t('المساعد', 'Assistant')]]} />
      <Btn sm onClick={exportReport}>{t('نزّل هذا التقرير','Export this report')}</Btn>
    </div>
    {!!metrics[tab].length&&<div className="stats">{metrics[tab].map(m=>
      <Stat key={m.label} v={num(m.value,2)} label={m.label} vs={m.prior===undefined?undefined:[m.value,m.prior]} to={()=>details(m)}/>)}</div>}
    <details className="fold comparison"><summary>{t('قارن بالفترة السابقة','Compare to the previous period')}</summary>
      <p><bdi>{previous}</bdi> · <bdi>{period}</bdi></p>
      {comparisons.map(m=><div className="reading" key={m.label}><span>{m.label}</span><b>{t('سابقًا','Prior')} {m.prior} · {t('الآن','Now')} {m.value}</b></div>)}
    </details>
    <div className={tab==='dem'||tab==='mer'?'cols':'col'}>{panels[tab].map(panel=>
      <section key={panel.title}><h2 style={{marginBottom:10}}>{panel.title}</h2>
      {panel.hint&&<p className="mute">{panel.hint}</p>}
      {panel.prev?<Days label={panel.title} data={panel.rows} prev={panel.prev}/>:<Bars rows={panel.rows}/>}</section>)}</div>
  </Page>;
}

/* ---------- الموظفون والسجل والإعدادات ---------- */
export function AdminStaff() {
  const { db, in_, me } = useM(), list = in_(db.users).filter((u) => !u.storeId);
  const f = (u?: User) => { const self = u?.id === me?.id; ui.form({ id: u?.id, title: u ? t('عدّل الموظف', 'Edit staff') : t('موظف جديد', 'New staff member'), initial: (u ? { ...u, custom: !!u.perms, perms: u.perms ?? ROLE_PERMS[u.role] } : { role: 'moderator', active: true, custom: false, perms: ROLE_PERMS.moderator }) as unknown as V, fields: [{ k: 'name', label: t('الاسم', 'Name'), req: true, half: true }, { k: 'phone', label: t('الجوال', 'Mobile'), type: 'phone', req: true, half: true }, { k: 'role', label: t('الدور', 'Role'), type: 'select', req: true, options: (['admin', 'finance', 'moderator'] as const).map((r) => [r, roleName(r)]) }, { k: 'custom', label: t('صلاحيات خاصة', 'Custom permissions'), type: 'check', show: () => !self }, { k: 'perms', label: t('يقدر يفتح', 'Can access'), type: 'checks', req: true, options: ROLE_PERMS.admin.map((p) => [p, permName(p)]), show: (v) => !!v.custom && !self }, { k: 'active', label: t('الحساب فعّال', 'Account enabled'), type: 'check' }], onChange: (v, k) => (k === 'role' ? { ...v, perms: ROLE_PERMS[v.role as Role] } : v), run: (v) => admin.staff(u?.id ?? null, { name: String(v.name), phone: String(v.phone), role: v.role as Role, active: !!v.active, ...(self ? {} : { perms: v.custom ? (v.perms as Perm[]) : null }) }) }); };
  return <Page title={t('مين يدير معك؟', 'Staff')} actions={<Btn kind="main" onClick={() => f()}>{t('أضف موظفًا', 'Add staff')}</Btn>}><Grid rows={list} empty={<Empty title={t('لا موظفين', 'No staff')} />} cols={[{ k: 'n', label: t('الاسم', 'Name'), val: (u) => d(u.name) }, { k: 'p', label: t('الجوال', 'Mobile'), val: (u) => u.phone, cell: (u) => <span className="ltr">{u.phone}</span> }, { k: 'r', label: t('الدور', 'Role'), val: (u) => roleName(u.role), cell: (u) => <span>{roleName(u.role)}{u.perms && <><br /><span className="mute">{t(`صلاحيات خاصة: ${u.perms.length}`, `${u.perms.length} custom permissions`)}</span></>}</span> }, { k: 'a', label: t('الحالة', 'Status'), val: (u) => (u.active ? t('فعّال', 'Enabled') : t('موقوف', 'Disabled')), cell: (u) => <Badge tone={u.active ? 'good' : 'bad'}>{u.active ? t('فعّال', 'Enabled') : t('موقوف', 'Disabled')}</Badge> }]} actions={(u) => <><Btn sm onClick={() => f(u)}>{t('عدّل', 'Edit')}</Btn><Btn sm onClick={() => ui.show(t(`سجل ${u.name}`, `${d(u.name)}'s activity`), <AuditList rows={in_(db.audit).filter((a) => a.by === u.name)} />, { wide: true })}>{t('سجله', 'Activity')}</Btn>{u.id !== me?.id && <Btn sm onClick={() => act(() => admin.staff(u.id, { name: u.name, phone: u.phone, role: u.role, active: !u.active }), u.active ? t('أُوقف الحساب', 'Disabled') : t('فُعّل', 'Enabled'))}>{u.active ? t('أوقف', 'Disable') : t('فعّل', 'Enable')}</Btn>}</>} /></Page>;
}
export const AuditPage = () => { const { db, in_ } = useM(); return <Page title={t('مين غيّر شو؟', 'Audit log')} sub={t('كل تغيير محفوظ مع القيمة قبله وبعده.', 'Every change is kept with its before and after values.')}><AuditList rows={in_(db.audit)} /></Page>; };
export function AdminSettings() {
  const { mall, db, now } = useM(), m = mall as unknown as V, bill = db.saas.filter((s) => s.mallId === mall.id), tm = (k: string, l: string): Field => ({ k: `hours.${k}`, label: l, type: 'time', req: true, half: true });
  const P = (title: string, keys: (keyof Mall)[], fields: Field[]) => <Form key={title + JSON.stringify(keys.map((k) => (k === 'logo' ? mall.logo.length : mall[k])))} page spec={{ title, initial: m, fields, run: (v) => admin.mall(Object.fromEntries(keys.map((k) => [k, v[k]])) as Partial<Mall>) }} />;
  return <Page title={t('إعدادات المول', 'Mall settings')}><div className="cols">
    {P(t('معلومات المول', 'Mall information'), ['name', 'city', 'phone', 'email', 'parking'], [...bi('name', 'اسم المول', 'Mall name'), ...bi('city', 'المدينة', 'City'), { k: 'phone', label: t('الهاتف', 'Phone'), ltr: true }, { k: 'email', label: t('البريد', 'Email'), type: 'email' }, ...bi('parking', 'المواقف', 'Parking', false)])}
    <div className="col" style={{ gap: 22 }}>{P(t('الدوام', 'Hours'), ['hours'], [tm('open', t('يفتح', 'Opens')), tm('close', t('يغلق', 'Closes')), tm('friOpen', t('الجمعة يفتح', 'Friday opens')), tm('friClose', t('الجمعة يغلق', 'Friday closes'))])}{P(t('الشعار واللغات', 'Logo and languages'), ['logo', 'langs', 'currency', 'timezone'], [{ k: 'logo', label: t('شعار المول', 'Mall logo'), type: 'image' }, { k: 'langs', label: t('لغات صفحة الزائر', 'Visitor languages'), type: 'checks', req: true, options: [['ar', 'العربية'], ['en', 'English']] }, { k: 'currency', label: t('العملة', 'Currency'), type: 'select', req: true, half: true, options: [['ILS', t('شيكل', 'ILS')]] }, { k: 'timezone', label: t('المنطقة الزمنية', 'Time zone'), type: 'select', req: true, half: true, options: ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'].map((x) => [x, x]) }])}</div>
    <div className="col" style={{ gap: 22 }}>{P(t('نبّهني عن', 'Notify me about'), ['notify'], ([['approvals', t('طلبات الموافقة', 'Approval requests')], ['payments', t('الدفعات', 'Payments')], ['budget', t('ميزانية المساعد', 'Assistant budget')], ['complaints', t('الشكاوى والبلاغات', 'Complaints and reports')]] as [string, string][]).map(([k, l]) => ({ k: `notify.${k}`, label: l, type: 'check' })))}{P(t('الخصوصية', 'Privacy'), ['privacy'], [{ k: 'privacy.keepDays', label: t('كم يومًا نحفظ المحادثات؟', 'Keep conversations for (days)'), type: 'number', min: 7, max: 365, req: true }])}
      <div className="card col"><h2>{t('اشتراك المول في المنصة', 'Platform subscription')}</h2><p>{t('حتى', 'Until')} {date(mall.saasEnd)}{t('، ', ', ')}{left(mall.saasEnd, now)}</p>{bill.map((b) => <p key={b.id} className="row between"><span className="ltr">{b.no}</span>{usd(b.amount)}<Badge tone={b.paidAt ? 'good' : 'warn'}>{b.paidAt ? t('مدفوعة', 'Paid') : t('غير مدفوعة', 'Unpaid')}</Badge></p>)}</div></div></div></Page>;
}
