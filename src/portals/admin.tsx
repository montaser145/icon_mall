import { useEffect, useRef, useState } from 'react';
import { balanceOf, budgetOf, DAY, dayKey, dueOf, isPro, lifecycle, offerPrice, ROLE_PERMS, subOf, subState } from '../domain/rules';
import { visibleOffers } from '../domain/selectors';
import type { Category, Offer, Perm, Product, Store, Txt } from '../domain/types';
import { admin, queueOf, type ReviewKind, type StoreInput } from '../data/services';
import { getDB, useApp } from '../data/store';
import { d, date, ils, left, n, num, t, when } from '../i18n';
import { Art, ART_KEYS, litOf, MallModel, ShopFront } from '../ui/art';
import { moving } from '../ui/nav';
import { Bars, Days, Grid, Meter, Stat } from '../ui/reporting';
import { act, artName, ask, Badge, bi, blank, Btn, Empty, go, opts, Page, Tabs, ui, useMall, type V } from '../ui/kit';
import { Life, lifeName, LIFES, offerTag, StoreBadge, storeStName, SubBadge, subName } from '../ui/labels';
import { actName, AuditList, entName } from './audit';
import { Invoices, subAct, subForm, SubPanel } from './money';
import { daily, Statement, sumStat } from './shared';
import { OfferTile } from './visitorCards';
import { StorePeek } from './visitorPages';

export const useM = () => {
  const a = useApp(), mall = useMall(), db = a.db, in_ = <T extends { mallId: string | null }>(l: T[]) => l.filter((x) => x.mallId === mall.id), cfg = db.ai.find((x) => x.mallId === mall.id)!;
  return { ...a, mall, in_, cfg, stores: in_(db.stores), cats: in_(db.categories), floors: in_(db.floors).sort((x, y) => x.level - y.level), plans: in_(db.plans), budget: budgetOf(db, mall, cfg, a.now), q: queueOf(db, mall.id).sort((a,b)=>(a.at||Infinity)-(b.at||Infinity)), can: (p: Perm) => !!a.me && (a.me.perms ?? ROLE_PERMS[a.me.role]).includes(p) };
};
export const is = (id: string) => (id.startsWith('is-') ? id.slice(3) : '');
export const sName = (db: ReturnType<typeof useApp>['db'], id: string) => n(db.stores.find((s) => s.id === id)?.name);

export function AdminHome() {
  const { db, mall, stores, q, now, budget, in_, cats, floors, can } = useM();
  const shown = stores.filter((s) => s.status === 'active'), pro = shown.filter((s) => isPro(db, s.id, now)), offers = visibleOffers(db, mall.id, now), from = dayKey(now - 6 * DAY), to = dayKey(now), pf = dayKey(now - 13 * DAY), pt = dayKey(now - 7 * DAY), asked = (a: number, b: number) => in_(db.usage).filter((u) => u.at > now - a * DAY && u.at <= now - b * DAY).reduce((x, u) => x + u.n, 0), paid = (a: number, b: number) => in_(db.payments).filter((p) => p.at > now - a * DAY && p.at <= now - b * DAY).reduce((x, p) => x + p.amount, 0), kept = stores.filter((s) => s.status !== 'archived').length;
  const soon = pro.filter((s) => subOf(db, s.id)!.end - now < 10 * DAY), due = in_(db.invoices).reduce((a, i) => a + dueOf(db, i), 0), month = in_(db.payments).filter((p) => p.at > now - 30 * DAY).reduce((a, p) => a + p.amount, 0), qr = in_(db.qrs).map((x) => x.id), lvl = (id: string) => floors.find((f) => f.id === id)?.level ?? 0;
  const [selection, setSelection] = useState('');
  const index = Math.max(0, q.findIndex(item => `${item.kind}:${item.id}` === selection));
  const current = q[index];
  const advance = () => {
    const next = q[(index + 1) % q.length];
    setSelection(`${next.kind}:${next.id}`);
  };
  return <Page title={t('شو صاير بالمول؟', "What's happening?")} sub={`${n(mall.name)}${t('، ', ', ')}${date(now)}`}>
    {can('ai')&&budget.state!=='ok'&&<button type="button" className="li tint" onClick={()=>go('admin-ai')}>
      {budget.state==='blocked'?t('توقف المساعد عند حد الإنفاق','Assistant spending blocked'):t('اقترب الصرف من الحد','Spending near the limit')} · {t('راجع الآن','Review now')}</button>}
    <details className="fold task-center">
      <summary>{t('مركز المهام','Task centre')}{can('moderation')&&q.length>0&&<span className="queue-count">{q.length} {t('للمراجعة','to review')}</span>}</summary>
      <div className="lines">
        {can('moderation')&&<button className="li" type="button" onClick={()=>go('admin-moderation')}>{t('طلبات تحتاج مراجعة','Awaiting review')} · {q.length}</button>}
        {can('subs')&&<button className="li" type="button" onClick={()=>go('admin-subs-is-soon')}>{t('تجديدات قريبة','Upcoming renewals')} · {soon.length}</button>}
        {can('subs')&&<button className="li" type="button" onClick={()=>go('admin-subs-is-expired')}>{t('اشتراكات منتهية','Expired plans')} · {stores.filter(s=>subState(subOf(db,s.id),now)==='expired').length}</button>}
        {can('finance')&&<button className="li" type="button" onClick={()=>go('admin-finance-is-due')}>{t('فواتير مستحقة','Outstanding invoices')} · {ils(due)}</button>}
        {can('knowledge')&&<button className="li" type="button" onClick={()=>go('admin-knowledge')}>{t('أسئلة بلا إجابة','Unanswered questions')} · {in_(db.unanswered).filter(x=>x.status==='open').length}</button>}
        {can('ai')&&budget.state!=='ok'&&<button className="li" type="button" onClick={()=>go('admin-ai')}>{t('راجع حد الإنفاق','Check spending limit')}</button>}
      </div>
    </details>
    <div className="mall-overview">
      <div className="mall-summary">
        {can('moderation') && <section className="panel on-wine queue">
          {current ? <>
            <div className="row between">
              <h2>{t(`${q.length} بانتظارك`, `${q.length} awaiting you`)}</h2>
              <Btn sm onClick={() => go('admin-moderation')}>{t('كل الموافقات', 'All approvals')}</Btn>
            </div>
            <div className="queue-item row between" aria-live="polite">
              <div className="grow">
                <span className="mute">{kindName(current.kind)}{t('، ', ', ')}{sName(db, current.storeId)}</span>
                <h3>{n(current.title)}</h3>
                <span className="queue-age">{!current.at?t('وقت الطلب غير متاح','Request time unknown'):
                  now-current.at>=DAY?t('أولوية · يوم أو أكثر','Priority · 24h or more'):
                  now-current.at<36e5?t('أقل من ساعة','Under one hour'):
                  t('منذ '+Math.max(0,Math.floor((now-current.at)/36e5))+' س',Math.max(0,Math.floor((now-current.at)/36e5))+'h ago')}</span>
              </div>
              <Btn kind="main" onClick={() => review(current.kind, current.id,q)}>{t('راجع الآن', 'Review now')}</Btn>
            </div>
            {q.length > 1 && <div className="row between queue-controls">
              <button type="button" className="prev-review" onClick={()=>{
                const prev=q[(index+q.length-1)%q.length];setSelection(prev.kind+':'+prev.id);
              }}>{t('السابق','Previous')}</button>
              <span className="n">{t(`طلب ${index + 1} من ${q.length}`, `Request ${index + 1} of ${q.length}`)}</span>
              <button type="button" className="next-review" onClick={advance}>
                {index === q.length - 1 ? t('الطلب الأول', 'First request') : t('الطلب التالي', 'Next request')}
              </button>
            </div>}
          </> : <><h2>{t('لا شيء بانتظارك', 'Nothing is waiting')}</h2><p className="mute">{t('كل العروض والمنتجات تمت مراجعتها.', 'All offers and products are reviewed.')}</p></>}
        </section>}
      <div className="stats">
        {can('stores') && <Stat v={shown.length} label={t('محلًا ظاهرًا', 'visible stores')} small={t(`من ${kept}`, `of ${kept}`)} to="admin-stores-is-active" />}
        {can('stores') && <Stat v={pro.length} label={t('مشتركًا', 'subscribed')} small={t(`${shown.length - pro.length} مجاني`, `${shown.length - pro.length} free`)} to="admin-stores-is-pro" />}
        {can('subs') && <Stat hot={soon.length > 0} v={soon.length} label={t('ينتهي اشتراكهم قريبًا', 'expiring soon')} to="admin-subs-is-soon" />}
        {can('finance') && <Stat hot={due > 0} v={num(due)} label={t('شيكل غير مدفوعة', 'ILS outstanding')} to="admin-finance-is-due" />}
        {can('finance') && <Stat v={num(month)} vs={[month, paid(60, 30)]} label={t('شيكل قبضناها، 30 يومًا', 'ILS collected, 30 days')} to="admin-finance-payments" />}
        {can('content') && <Stat v={offers.length} label={t('عرضًا يراه الزوار', 'offers visitors can see')} to="admin-content-is-visible" />}
        {can('structure') && <Stat vs={[sumStat(db.stats, 'scan', qr, from, to), sumStat(db.stats, 'scan', qr, pf, pt)]} v={num(sumStat(db.stats, 'scan', qr, from, to))} label={t('مسحة رمز، 7 أيام', 'QR scans, 7 days')} to="admin-structure-qrs" />}
        {can('convs') && <Stat vs={[asked(7, 0), asked(14, 7)]} v={num(asked(7, 0))} label={t('سؤالًا للمساعد، 7 أيام', 'assistant questions, 7 days')} to="admin-convs" />}
      </div></div>
      {can('structure') && <section className="mall-figure">
        <h2>{t('المحلات في المول', 'Stores in the mall')}</h2>
        <MallModel lit={litOf(pro, lvl)} floor={2} />
        <p className="mute">{t('المحلات المضاءة مشتركة حاليًا', 'Lit stores have active plans')}</p>
        <Btn sm onClick={() => go('admin-structure')}>{t('افتح مخطط الطوابق', 'Open floor plan')}</Btn>
      </section>}
    </div>

    <div className="cols summary-sections">
      {can('reports') && <section><h2 style={{ marginBottom: 8 }}>{t('شو يطلبوا أكثر؟', 'Most requested')}</h2><Bars rows={cats.map((c) => [n(c.name), sumStat(db.stats, 'ask', [c.id], from, to)] as [string, number]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 6)} /></section>}
      {can('ai') && <section><h2 style={{ marginBottom: 8 }}>{t('صرف المساعد هذا الشهر', 'Assistant spending this month')}</h2><BudgetView b={budget} /><Btn sm onClick={() => go('admin-ai')}>{t('الحد والتنبيهات', 'Limits and alerts')}</Btn></section>}
      {can('audit') && <section><h2 style={{ marginBottom: 8 }}>{t('آخر التغييرات', 'Recent activity')}</h2><div className="lines">{in_(db.audit).slice(0, 5).map((a) => <div key={a.id}><span className="grow"><b>{d(a.by)}</b>: {actName(a.action)} {entName(a.entity)}<br /><span className="mute">{when(a.at)}</span></span></div>)}</div></section>}
    </div></Page>;
}
export const BudgetView = ({ b }: { b: ReturnType<typeof budgetOf> }) => <div className="col" style={{ marginBottom: 12 }}><div className="row" style={{ alignItems: 'baseline' }}><span className="price n">{num(b.spent, 2)}</span><span>{t(`من ${num(b.cap)} دولارًا`, `of $${num(b.cap)}`)}</span>{b.state !== 'ok' && <Badge tone={b.state === 'blocked' ? 'bad' : 'warn'}>{b.state === 'blocked' ? t('توقف الصرف', 'Spending stopped') : t('قريب من الحد', 'Near the limit')}</Badge>}</div><Meter ratio={b.cap ? b.spent / b.cap : 1} /><span className="mute">{t(`اليوم ${num(b.today, 3)} من ${num(b.daily, 2)} دولار`, `Today $${num(b.today, 3)} of $${num(b.daily, 2)}`)}</span></div>;

/* ---------- المحلات ---------- */
const storeForm = (m: ReturnType<typeof useM>, s?: Store, at?: { floorId: string; unit: number }) => ui.form({
  id: s?.id, title: s ? t('عدّل المحل', 'Edit store') : t('محل جديد', 'New store'), wide: true,
  initial: (s ?? { name: blank, desc: blank, way: blank, phone: '', color: '#F0381B', catId: '', floorId: at?.floorId ?? m.floors[0]?.id, unit: at?.unit ?? '' }) as unknown as V,
  fields: [...bi('name', 'اسم المحل', 'Store name'), { k: 'catId', label: t('التصنيف', 'Category'), type: 'select', req: true, options: opts(m.cats.filter((c) => c.active), (c) => n(c.name)), half: true }, { k: 'phone', label: t('هاتف المحل', 'Store phone'), ltr: true, half: true }, { k: 'floorId', label: t('الطابق', 'Floor'), type: 'select', req: true, options: opts(m.floors, (f) => n(f.name)), half: true }, { k: 'unit', label: t('رقم المحل', 'Unit'), type: 'number', min: 1, max: 40, req: true, half: true, hint: t('من 1 إلى 5 يظهر على المجسم', 'Units 1 to 5 light up on the model') }, ...bi('way', 'كيف يوصل الزائر', 'Directions', false), ...bi('desc', 'الوصف', 'Description', false, true), { k: 'color', label: t('لون الواجهة', 'Colour'), type: 'color' }],
  run: (v) => { const { name, desc, way, phone, color, catId, floorId, unit } = v as unknown as StoreInput; const id = admin.store(s?.id ?? null, { name, desc, way, phone: phone ?? '', color, catId, floorId, unit: Number(unit) }); if (!s) go(`admin-store-${id}`); },
});
const ownerForm = (s: Store) => ui.form({ title: t('حساب صاحب المحل', 'Store owner account'), fields: [{ k: 'name', label: t('الاسم', 'Name'), req: true }, { k: 'phone', label: t('رقم الجوال، يدخل به', 'Mobile, used to sign in'), type: 'phone', req: true }], submit: t('أنشئ الحساب', 'Create account'), done: t('صار للمحل حساب', 'Account created'), run: (v) => admin.owner(s.id, { name: String(v.name), phone: String(v.phone) }) });
const setStatus = (s: Store, st: Store['status']) => (st === 'active' ? act(() => admin.storeStatus(s.id, 'active'), t('المحل ظاهر للزوار', 'Store is visible')) : ask({ title: st === 'archived' ? t('تؤرشف المحل؟', 'Archive this store?') : t('تخفي المحل؟', 'Hide this store?'), body: t('يختفي من الدليل كليًا. هذا غير إيقاف الاشتراك، الذي يبقي الاسم والموقع.', 'It disappears from the directory. This differs from suspending a subscription, which keeps name and location.'), reason: t('السبب', 'Reason'), yes: t('أكّد', 'Confirm') }, (r) => admin.storeStatus(s.id, st, r), t('تغيّرت حالة المحل', 'Store status changed')));

function StoreSelection(){
  const {stores}=useM();
  const [restore,setRestore]=useState(false),[query,setQuery]=useState(''),[items,setItems]=useState<Store[]>([]);
  const matches=stores.filter(s=>s.status===(restore?'suspended':'active') &&
    n(s.name).toLowerCase().includes(query.trim().toLowerCase()));
  const action=restore?t('إعادة الظهور','Restore visibility'):t('إيقاف الظهور','Hide stores');
  const submit=async()=>{
    const reason=await ui.confirm({title:action+' · '+items.length,
      body:<><p>{restore?t('ستعود المحلات إلى الدليل.','These stores will reappear in the directory.'):
        t('ستختفي من الدليل والتوصيات. الاشتراكات تبقى كما هي.','Hidden from the directory and recommendations. Plans stay unchanged.')}</p>
        <ul>{items.map(s=><li key={s.id}>{n(s.name)}</li>)}</ul></>,
      reason:t('السبب','Reason'),yes:action,danger:!restore});
    if(reason===null)return;
    if(await act(()=>{admin.changeStores(items,restore?'active':'suspended',reason);return true;},
      t('تم تحديث ظهور المحلات','Store visibility updated'))) ui.closeAll();
  };
  return <div className="col store-batch">
    <Tabs label={t('الإجراء','Action')} value={restore?'show':'hide'} items={[[ 'hide',t('إيقاف','Hide')],['show',t('إعادة','Restore')]]}
      set={v=>{setRestore(v==='show');setItems([]);setQuery('');}}/>
    <input className="inp" aria-label={t('ابحث عن محل','Find a store')} placeholder={t('ابحث عن محل','Find a store')} value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="lines">{matches.map(s=><label className="chk" key={s.id}><input type="checkbox" checked={items.some(x=>x.id===s.id)}
      onChange={e=>setItems(e.target.checked?[...items,s]:items.filter(x=>x.id!==s.id))}/>{n(s.name)}</label>)}
      {!matches.length&&<p>{t('لا توجد محلات مطابقة','No matching stores')}</p>}</div>
    <Btn kind="main" disabled={!items.length} onClick={submit}>{action} · {items.length}</Btn>
  </div>;
}

export function AdminStores({ id }: { id: string }) {
  const m = useM(), { db, stores, cats, floors, now } = m, f = is(id), start: Record<string, string> = f === 'pro' || f === 'free' ? { sub: f } : f ? { st: f } : {}, st = (s: Store) => subState(subOf(db, s.id), now), add = <Btn kind="main" onClick={() => storeForm(m)}>{t('أضف محلًا', 'Add store')}</Btn>, once = useRef('');
  // من مكان فارغ على المخطط
  useEffect(() => { const x = id.match(/^new-(.+)-(\d+)$/); if (x && once.current !== id) { once.current = id; storeForm(m, undefined, { floorId: x[1], unit: Number(x[2]) }); } }, [id, m]);
  return <Page title={t('مين عندنا؟', 'Stores')} actions={<>{add}<Btn sm onClick={()=>ui.show(t('ظهور المحلات','Store visibility'),<StoreSelection/>)}>{t('إدارة ظهور عدة محلات','Manage store visibility')}</Btn></>}><Grid presets cardSwitch rows={stores} file="stores" start={start} onRow={(s) => go(`admin-store-${s.id}`)} empty={<Empty title={t('لا محلات بعد', 'No stores yet')} body={t('أضف أول محل ليظهر في الدليل.', 'Add the first store to start the directory.')} action={add} />}
    filters={[{ k: 'st', label: t('الحالة', 'Status'), options: (['active', 'pending', 'suspended', 'archived'] as const).map((x) => [x, storeStName(x)]), test: (s, v) => s.status === v }, { k: 'sub', label: t('الاشتراك', 'Subscription'), options: [['pro', t('مشترك', 'Subscribed')], ['free', t('مجاني', 'Free')]], test: (s, v) => isPro(db, s.id, now) === (v === 'pro') }, { k: 'fl', label: t('الطابق', 'Floor'), options: opts(floors, (x) => n(x.name)), test: (s, v) => s.floorId === v }, { k: 'cat', label: t('التصنيف', 'Category'), options: opts(cats, (x) => n(x.name)), test: (s, v) => s.catId === v }]}
    cols={[{ k: 'n', label: t('المحل', 'Store'), val: (s) => n(s.name) }, { k: 'f', label: t('الموقع', 'Location'), val: (s) => `${n(floors.find((x) => x.id === s.floorId)?.name)} ${s.unit}` }, { k: 'c', label: t('التصنيف', 'Category'), val: (s) => n(cats.find((x) => x.id === s.catId)?.name) }, { k: 'u', label: t('الاشتراك', 'Subscription'), val: (s) => subName(st(s)), cell: (s) => <SubBadge s={st(s)} /> }, { k: 's', label: t('الحالة', 'Status'), val: (s) => storeStName(s.status), cell: (s) => <StoreBadge s={s.status} /> }, { k: 'b', label: t('عليه', 'Owes'), val: (s) => balanceOf(db, s.id), cell: (s) => <span className="n">{balanceOf(db, s.id) || '-'}</span> }]}
    actions={(s) => (s.status === 'pending' ? <Btn sm kind="main" onClick={() => review('registration', s.id)}>{t('راجع الطلب', 'Review')}</Btn> : <Btn sm onClick={() => storeForm(m, s)}>{t('عدّل', 'Edit')}</Btn>)} /></Page>;
}
export function AdminStore({ id }: { id: string }) {
  const m = useM(), { db, now, floors, plans, can } = m, s = m.stores.find((x) => x.id === id), [tab, setTab] = useState<'main' | 'money' | 'perf' | 'log'>('main'), crumbs: [string, string][] = [['admin-stores', t('المحلات', 'Stores')]];
  if (!s) return <Page title={t('المحل غير موجود', 'Store not found')} crumbs={crumbs}><Empty title={t('قد يكون من مول آخر', 'It may belong to another mall')} action={<Btn onClick={() => go('admin-stores')}>{t('كل المحلات', 'All stores')}</Btn>} /></Page>;
  const sub = subOf(db, id), st = subState(sub, now), pro = isPro(db, id, now), own = db.users.find((u) => u.id === s.ownerId), offers = db.offers.filter((o) => o.storeId === id), prods = db.products.filter((p) => p.storeId === id), ids = offers.map((o) => o.id), from = dayKey(now - 29 * DAY), to = dayKey(now), floor = n(floors.find((f) => f.id === s.floorId)?.name);
  const ent = new Set([id, sub?.id, ...ids, ...prods.map((p) => p.id), ...db.invoices.filter((i) => i.storeId === id).map((i) => i.id)]), S = (k: Parameters<typeof sumStat>[1], r: string[], l: string) => <Stat v={num(sumStat(db.stats, k, r, from, to))} vs={[sumStat(db.stats, k, r, from, to), sumStat(db.stats, k, r, dayKey(now - 59 * DAY), dayKey(now - 30 * DAY))]} label={l} />;
  return <Page title={n(s.name)} crumbs={crumbs} sub={<span className="row"><StoreBadge s={s.status} /><SubBadge s={st} />{floor}{t('، محل ', ', unit ')}{s.unit}</span>} actions={<><Btn disabled={s.status !== 'active'} why={t('المحل غير ظاهر للزوار الآن', 'This store is not visible to visitors now')} onClick={() => ui.show(t('كما يراه الزائر', 'As visitors see it'), <StorePeek id={id} />, { wide: true })}>{t('شاهد كزائر', 'View as visitor')}</Btn><Btn onClick={() => storeForm(m, s)}>{t('عدّل', 'Edit')}</Btn>{s.status === 'pending' ? <Btn kind="main" onClick={() => review('registration', id)}>{t('راجع الطلب', 'Review')}</Btn> : s.status === 'active' ? <><Btn onClick={() => setStatus(s, 'suspended')}>{t('أخفِه', 'Hide')}</Btn><Btn onClick={() => setStatus(s, 'archived')}>{t('أرشفه', 'Archive')}</Btn></> : <Btn kind="main" onClick={() => setStatus(s, 'active')}>{t('أظهره', 'Make visible')}</Btn>}</>}>
    <Tabs label={t('أقسام المحل', 'Store sections')} value={tab} set={setTab} items={[['main', t('البيانات', 'Details')], ['money', t('الاشتراك والمال', 'Subscription & money')], ['perf', t('الأداء', 'Performance')], ['log', t('السجل', 'History')]]} />
    {tab === 'main' && <div className="two"><div className="cols">
      <div className="card col"><h2>{t('صاحب المحل', 'Owner')}</h2>{own ? <><p><b>{d(own.name)}</b><br /><span className="ltr">{own.phone}</span></p><Btn sm onClick={() => ownerForm(s)}>{t('غيّر المالك', 'Change owner')}</Btn></> : <><p className="mute">{t('بلا حساب، فلا أحد يدير صفحته.', 'No account manages this store yet.')}</p><Btn kind="main" onClick={() => ownerForm(s)}>{t('أنشئ حسابًا', 'Create account')}</Btn></>}</div>
      <div className="card col"><h2>{t('الاشتراك', 'Subscription')}</h2><div><SubBadge s={st} /></div>{sub && <p>{t('حتى', 'Until')} {date(sub.end)}</p>}{!can('subs') ? null : pro ? <Btn sm onClick={() => setTab('money')}>{t('أدِر الاشتراك', 'Manage')}</Btn> : sub ? <Btn kind="main" onClick={() => subAct(sub.id, 'renew')}>{t('جدّد', 'Renew')}</Btn> : <Btn kind="main" onClick={() => subForm(id, plans)}>{t('فعّل اشتراكًا', 'Activate')}</Btn>}</div>
      <div className="card col"><h2>{t('المحتوى', 'Content')}</h2><p>{t(`${prods.length} منتجات، ${offers.length} عروض`, `${prods.length} products, ${offers.length} offers`)}</p><p className="mute">{n(s.desc) || t('بلا وصف', 'No description')}</p></div></div>
      <div className="tint"><p className="mute">{t('كما يراه الزائر الآن', 'As visitors see it now')}</p><h2>{n(s.name)}</h2>{pro ? <><p>{n(s.desc)}</p><ShopFront name={n(s.name)} color={s.color} items={prods.map((p) => p.image)} /></> : <p>{floor}. {t('الاسم والموقع فقط.', 'Name and location only.')}</p>}</div></div>}
    {tab === 'money' && <><SubPanel storeId={id} /><section><div className="row between" style={{ marginBottom: 12 }}><h2>{t('الفواتير', 'Invoices')}</h2><Btn sm onClick={() => ui.show(t('كشف الحساب', 'Statement'), <Statement storeId={id} />, { wide: true })}>{t('كشف الحساب', 'Account statement')}</Btn></div><Invoices storeId={id} /></section></>}
    {tab === 'perf' && <><div className="stats">{S('visit', [id], t('زيارة للصفحة، 30 يومًا', 'profile visits, 30 days'))}{S('ai', [id], t('اقتراحًا من المساعد', 'AI recommendations'))}{S('claim', ids, t('كوبونًا أُخذ', 'claimed'))}{S('redeem', ids, t('كوبونًا استُخدم', 'redeemed'))}</div><Days label={t('زيارات المحل', 'Store visits')} data={daily(db.stats, 'visit', [id], from, to)} prev={daily(db.stats, 'visit', [id], dayKey(now - 59 * DAY), dayKey(now - 30 * DAY))} /></>}
    {tab === 'log' && <AuditList rows={db.audit.filter((a) => ent.has(a.entityId))} />}</Page>;
}

/* ---------- التصنيفات ---------- */
export function Categories() {
  const { cats, stores } = useM(), roots = cats.filter((c) => !c.parentId).sort((a, b) => a.order - b.order);
  const f = (c?: Category) => ui.form({ id: c?.id, title: c ? t('عدّل التصنيف', 'Edit category') : t('تصنيف جديد', 'New category'), initial: (c ?? { name: blank, icon: 'gift', parentId: '', keywords: '', active: true }) as unknown as V, fields: [...bi('name', 'الاسم', 'Name'), { k: 'parentId', label: t('يتبع تصنيفًا', 'Parent category'), type: 'select', options: opts(roots.filter((r) => r.id !== c?.id), (r) => n(r.name)) }, { k: 'keywords', label: t('كلمات يفهمها المساعد', 'Words the assistant understands'), type: 'area', hint: t('افصلها بمسافة', 'Separate with spaces') }, { k: 'icon', label: t('الرسمة', 'Artwork'), type: 'select', req: true, options: ART_KEYS.map((k) => [k, artName(k)]) }, { k: 'active', label: t('ظاهر للزوار', 'Visible'), type: 'check' }], aside: (v) => <Art k={String(v.icon)} w={120} />, run: (v) => admin.category(c?.id ?? null, { name: v.name as Txt, icon: String(v.icon), parentId: (v.parentId as string) || null, keywords: String(v.keywords ?? ''), active: !!v.active }) });
  const row = (c: Category, i: number, len: number, sub = false) => { const l = stores.filter((s) => s.catId === c.id && s.status !== 'archived'); return <div key={c.id} style={{ paddingInlineStart: sub ? 34 : 0, opacity: c.active ? 1 : 0.6, flexWrap: 'wrap' }}><span style={{ width: 62 }}><Art k={c.icon} w={62} /></span><span className="grow" style={{ flexBasis: 150 }}><h3>{n(c.name)}</h3><span className="mute">{t(`عدد المحلات: ${l.length}`, `${l.length} stores`)}{!c.active && t('، مخفي', ', hidden')}</span></span><span className="row"><Btn sm label={t(`ارفع ${n(c.name)}`, `Move ${n(c.name)} up`)} disabled={i === 0} why={t('هو أول تصنيف', 'Already first')} onClick={() => act(() => admin.moveCategory(c.id, -1))}>↑</Btn><Btn sm label={t(`أنزل ${n(c.name)}`, `Move ${n(c.name)} down`)} disabled={i === len - 1} why={t('هو آخر تصنيف', 'Already last')} onClick={() => act(() => admin.moveCategory(c.id, 1))}>↓</Btn><Btn sm onClick={() => ui.show(n(c.name), l.length ? <div className="lines">{l.map((s) => <button type="button" className="li" key={s.id} onClick={() => { ui.close(); go(`admin-store-${s.id}`); }}><h3>{n(s.name)}</h3></button>)}</div> : <p>{t('لا محلات هنا.', 'No stores here.')}</p>)}>{t('المحلات', 'Stores')}</Btn><Btn sm onClick={() => f(c)}>{t('عدّل', 'Edit')}</Btn></span></div>; };
  return <Page title={t('كيف نرتبهم؟', 'Categories')} sub={t('الترتيب هنا هو ترتيب الصفحة الأولى عند الزائر.', 'This order is used on the visitor home page.')} actions={<Btn kind="main" onClick={() => f()}>{t('أضف تصنيفًا', 'Add category')}</Btn>}><div className="lines">{roots.flatMap((c, i) => { const k = cats.filter((x) => x.parentId === c.id).sort((a, b) => a.order - b.order); return [row(c, i, roots.length), ...k.map((x, j) => row(x, j, k.length, true))]; })}</div></Page>;
}

/* ---------- الموافقات ---------- */
const kindName = (k: ReviewKind) => ({ offers: t('عرض', 'Offer'), products: t('منتج', 'Product'), profile: t('بيانات محل', 'Store profile'), move: t('نقل محل', 'Relocation'), registration: t('طلب انضمام', 'Registration') })[k];
type ReviewOrder={id:string;kind:ReviewKind}[];
const review = (kind: ReviewKind, id: string, order?:ReviewOrder) => ui.show(t('مراجعة', 'Review'), <Review kind={kind} id={id} order={order} />, { wide: true });
function Review({ kind, id, order }: { kind: ReviewKind; id: string; order?:ReviewOrder }) {
  const { db, now, floors, mall, q } = useM(), x = (kind === 'offers' ? db.offers : kind === 'products' ? db.products : db.stores).find((r) => r.id === id);
  if (!x || !q.some(r=>r.id===id && r.kind===kind)) return <div role="status">
    <h3>{t('تمت مراجعة هذا الطلب أو سحبه','Request already reviewed or withdrawn')}</h3>
    <Btn onClick={()=>ui.closeAll()}>{t('ارجع للقائمة','Return to list')}</Btn>
  </div>;
  const store = db.stores.find((s) => s.id === ('storeId' in x ? x.storeId : id))!, patch = (kind === 'move' || kind === 'registration' ? null : (x as Offer).patch) as Record<string, unknown> | null, cur = x as unknown as Record<string, unknown>, next = { ...cur, ...(patch ?? {}) } as unknown as Offer & Product & Store, fl = (f?: string) => n(floors.find((y) => y.id === f)?.name);
  const show = (k: string, v: unknown): string => (v && typeof v === 'object' && 'ar' in v ? n(v as Txt) : k === 'start' || k === 'end' ? when(Number(v)) : k === 'productId' ? n(db.products.find((p) => p.id === v)?.name) : ['image', 'logo', 'cover'].includes(k) ? (v ? t('صورة', 'Image') : '-') : k === 'color' ? '■' : String(v ?? '-'));
  const fn: Record<string, string> = { title: t('الاسم', 'Title'), name: t('الاسم', 'Name'), price: t('السعر', 'Price'), value: t('قيمة العرض', 'Offer value'), before: t('السعر قبل', 'Price before'), type: t('النوع', 'Type'), start: t('يبدأ', 'Starts'), end: t('ينتهي', 'Ends'), terms: t('الشروط', 'Terms'), image: t('الصورة', 'Image'), desc: t('الوصف', 'Description'), color: t('اللون', 'Colour'), logo: t('الشعار', 'Logo'), cover: t('الغلاف', 'Cover'), productId: t('المنتج', 'Product'), keywords: t('الكلمات', 'Keywords') };
  const sequence=order??q;
  const index=sequence.findIndex(item=>item.id===id&&item.kind===kind);
  const upcoming=sequence.slice(index+1);
  const hist = 'versions' in x ? x.versions : [], prod = kind === 'offers' ? db.products.find((p) => p.id === next.productId) : null, close = () => ui.closeAll();
  const face = (y: typeof next) => kind === 'offers' ? <div style={{ maxWidth: 200, margin: '0 auto' }}><OfferTile o={{ ...y, after: offerPrice(y.type, y.before, y.value) }} db={db} /></div> : kind === 'products' ? <><Art k={y.image} w="100%" alt={n(y.name)} /><h3>{n(y.name)}</h3><p className="price n">{num(y.price, 2)}<small>{t('شيكل', 'ILS')}</small></p></> : <>{y.cover ? <Art k={y.cover} w="100%" alt={t('الغلاف', 'Cover')} /> : <ShopFront name={n(y.name)} color={y.color ?? '#F0381B'} />}<h3>{n(y.name)}</h3><p style={{ fontSize: 14 }}>{n(y.desc)}</p></>;
  const reasons = [t('الصورة غير واضحة', 'The photo is unclear'), t('السعر لا يطابق القائمة', 'The price does not match the menu'), t('الاسم أو الوصف ناقص', 'Name or description is incomplete')];
  return <div className="col" style={{ gap: 18 }}>
    {index>=0&&<b className="progress-review">{t(`الطلب ${index+1} من ${sequence.length}`,`Request ${index+1} of ${sequence.length}`)}</b>}
    <div className="cols">
    {patch ? <div className="vs">{[[t('الآن عند الزوار', 'Live now'), cur], [t('بعد الموافقة', 'After approval'), next]].map(([l, y]) => <div key={String(l)}><p style={{ fontWeight: 600, marginBottom: 8 }}>{String(l)}</p>{face(y as unknown as typeof next)}</div>)}</div> : <div className="tint" style={{ textAlign: 'center' }}><p className="mute" style={{ marginBottom: 8 }}>{t('كما سيظهر للزائر', 'As visitors will see it')}</p>{kind === 'move' ? <h2>{n(store.name)}</h2> : face(next)}</div>}
    <div className="col"><div><Badge tone="dark">{patch ? t('تعديل على منشور', 'Edit to published') : kindName(kind)}</Badge></div><p><b>{n(store.name)}</b></p>
      {patch ? <div className="tw"><table><thead><tr><th>{t('الحقل', 'Field')}</th><th>{t('الآن', 'Current')}</th><th>{t('بعد', 'New')}</th></tr></thead><tbody>{Object.keys(patch).map((k) => <tr key={k}><td>{fn[k] ?? k}</td><td className="mute" style={k === 'color' ? { color: String(cur[k]) } : undefined}>{show(k, cur[k])}</td><td style={k === 'color' ? { color: String(patch[k]) } : undefined}><b>{show(k, patch[k])}</b></td></tr>)}</tbody></table></div>
        : kind === 'offers' ? <dl className="kv"><dt>{t('من', 'From')}</dt><dd>{when(next.start)}</dd><dt>{t('إلى', 'To')}</dt><dd>{when(next.end)}</dd><dt>{t('الكوبونات', 'Coupons')}</dt><dd>{next.qty}</dd><dt>{t('الشروط', 'Terms')}</dt><dd>{n(next.terms) || '-'}</dd></dl>
          : kind === 'move' ? <dl className="kv"><dt>{t('من', 'From')}</dt><dd>{fl(store.floorId)} {store.unit}</dd><dt>{t('إلى', 'To')}</dt><dd>{fl(store.move?.floorId)} {store.move?.unit}</dd><dt>{t('السبب', 'Reason')}</dt><dd>{d(store.move?.note ?? '')}</dd></dl>
            : kind === 'registration' ? <dl className="kv"><dt>{t('الهاتف', 'Phone')}</dt><dd className="ltr">{store.phone}</dd><dt>{t('الموقع', 'Location')}</dt><dd>{fl(store.floorId)} {store.unit}</dd><dt>{t('الوصف', 'Description')}</dt><dd>{n(store.desc)}</dd></dl> : null}
      {prod && prod.price !== next.before && <p className="err">{t(`انتبه: سعر المنتج في القائمة ${ils(prod.price)}، والمكتوب ${ils(next.before)}`, `Note: the menu price is ${ils(prod.price)}, but the offer says ${ils(next.before)}`)}</p>}{kind === 'offers' && next.end < now && <p className="err">{t('انتهى موعد هذا العرض.', 'This offer already ended.')}</p>}
      {hist.length > 0 && <details><summary style={{ minHeight: 44 }}>{t('المراجعات السابقة', 'Previous reviews')}</summary>{hist.map((h) => <div key={h.at} className="mute" style={{ marginBottom: 8 }}>{when(h.at)}{t('، ', ', ')}{d(h.by)}: {h.note === 'approved' ? t('موافقة', 'Approved') : d(h.note)}<br />{Object.entries(h.data).map(([k, v]) => `${fn[k] ?? k}: ${show(k, v)}`).join(' · ')}</div>)}</details>}</div></div>
    <div className="row">
      {index>=0&&upcoming.length>0&&<Btn onClick={async()=>{
        if(index<0)return;
        if(await act(()=>{admin.review(kind,id,true);return true;},t('تمت الموافقة، ووصل التاجر إشعار','Approved. The merchant was notified.'))){
          close();
          const remaining=queueOf(getDB(),mall.id);
          const next=upcoming.find(x=>remaining.some(y=>x.id===y.id&&x.kind===y.kind));
          if(next)review(next.kind,next.id,sequence);
        }
      }}>{t('وافق وانتقل للتالي','Approve and review next')}</Btn>}
<Btn kind="main" onClick={() => moving(async () => { if (await act(() => { admin.review(kind, id, true); return true; }, t('تمت الموافقة، ووصل التاجر إشعار', 'Approved. The merchant was notified.'))) close(); })}>{t('وافق وانشر', 'Approve and publish')}</Btn>
      <Btn onClick={() => ui.form({ title: t('اطلب تعديلًا', 'Request changes'), initial: { pick: '' }, fields: [{ k: 'pick', label: t('سبب جاهز', 'Common reason'), type: 'select', options: reasons.map((r) => [r, r]) }, { k: 'r', label: t('شو لازم يصلح؟', 'What should be fixed?'), type: 'area', req: true }], onChange: (v, k) => (k === 'pick' && v.pick ? { ...v, r: v.pick } : v), submit: t('أرجعه للتاجر', 'Return to merchant'), done: t('رجع للتاجر مع السبب', 'Returned with your reason'), run: (v) => { admin.review(kind, id, false, String(v.r)); setTimeout(close, 0); } })}>{t('اطلب تعديلًا', 'Request changes')}</Btn>
      <Btn onClick={async () => { if (await ask({ title: t('ترفضه؟', 'Reject?'), reason: t('السبب، يصل للتاجر كما تكتبه', 'Reason, sent to the merchant as written'), yes: t('ارفض', 'Reject') }, (r) => { admin.review(kind, id, false, r); return true; }, t('رُفض، ووصل السبب للتاجر', 'Rejected with your reason'))) close(); }}>{t('ارفض', 'Reject')}</Btn></div></div>;
}
export function Moderation() {
  const { q, db, in_ } = useM(), [tab, setTab] = useState<'wait' | 'done'>('wait');
  type Item={rid:string;kind:ReviewKind};
  const open=(r:Item,list:Item[])=>review(r.kind,r.rid,list.map(x=>({id:x.rid,kind:x.kind})));
  return <Page title={t('شو بدها موافقتك؟', 'Approvals')} sub={t('لا يظهر شيء للزوار قبل موافقتك.', 'Nothing reaches visitors before you approve it.')}><Tabs label={t('الموافقات', 'Approvals')} value={tab} set={setTab} items={[['wait', t(`بانتظارك ${q.length}`, `Waiting ${q.length}`)], ['done', t('ما قررته سابقًا', 'Decisions')]]} />
    {tab === 'wait' ? <Grid presets rows={q.map((x) => ({ ...x, id: `${x.kind}:${x.id}`, rid: x.id }))} onRow={(r,list)=>open(r,list)} empty={<Empty title={t('كل شيء تمت مراجعته', 'All caught up')} body={t('يصلك إشعار عند أي طلب جديد.', 'You will be notified of new requests.')} />} filters={[{ k: 'k', label: t('النوع', 'Type'), options: (['offers', 'products', 'profile', 'move', 'registration'] as const).map((k) => [k, kindName(k)]), test: (r, v) => r.kind === v }]} cols={[{ k: 't', label: t('الطلب', 'Request'), val: (r) => n(r.title) }, { k: 'k', label: t('النوع', 'Type'), val: (r) => kindName(r.kind), cell: (r) => <Badge>{kindName(r.kind)}</Badge> }, { k: 's', label: t('المحل', 'Store'), val: (r) => sName(db, r.storeId) }, { k: 'a', label: t('وصل', 'Received'), val: (r) => r.at, cell: (r) => <span>{r.at?when(r.at):'—'}</span> }]} actions={(r,list) => <Btn sm kind="main" onClick={() => open(r,list)}>{t('راجع', 'Review')}</Btn>} />
      : <AuditList rows={in_(db.audit).filter((a) => ['approve', 'reject', 'suspend', 'restore'].includes(a.action))} />}</Page>;
}
function BulkReview({kind,items}:{kind:'offers'|'products';items:(Offer|Product)[]}) {
  const {db}=useM();
  const [ids,select]=useState<string[]>([]);
  const selected=items.filter(x=>ids.includes(x.id));
  const label=(x:Offer|Product)=>n('title' in x?x.title:x.name)+' · '+sName(db,x.storeId);
  const confirm=async()=>{
    const reason=await ui.confirm({
      title:t(`إيقاف ${selected.length} من العناصر؟`,`Suspend ${selected.length} items?`),
      body:<><p>{t('ستختفي عن الزوار وسيصل السبب لأصحاب المحلات.','Items will be hidden. Merchants will receive the reason.')}</p>
        <ul>{selected.map(x=><li key={x.id}>{label(x)}</li>)}</ul></>,
      reason:t('سبب الإيقاف','Reason for suspension'),yes:t('أكّد الإيقاف','Confirm suspension'),danger:true
    });
    if(reason===null)return;
    if(await act(()=>{admin.suspendSelected(kind,selected,reason);return true;},t('تم الإيقاف. يمكنك إعادة كل عنصر من قائمة المحتوى.','Suspended. Restore individual items from Content.')))ui.close();
  };
  return <div className="col">
    {items.map(x=><label className="chk" key={x.id}><input type="checkbox" checked={ids.includes(x.id)}
      onChange={e=>select(e.target.checked?[...ids,x.id]:ids.filter(id=>id!==x.id))}/>{label(x)}</label>)}
    <Btn kind="main" disabled={!selected.length} onClick={confirm}>{t('راجع المحدد','Review selection')} ({selected.length})</Btn>
  </div>;
}
function bulkActions(kind:'offers'|'products',list:(Offer|Product)[]){
  const items=list.filter(x=>x.pub==='active'&&!x.hold);
  const label=t('إيقاف عدة عناصر','Suspend multiple items');
  return items.length>1&&<Btn sm onClick={()=>ui.show(label,<BulkReview kind={kind} items={items}/>)}>{label}</Btn>;
}
export function Content({ id }: { id: string }) {
  const { db, in_, now, stores, mall } = useM(), [tab, setTab] = useState<'offers' | 'products'>('offers'), offers = in_(db.offers).filter((o) => o.mod === 'approved'), seen = new Set(visibleOffers(db, mall.id, now).map((o) => o.id)), prods = in_(db.products).filter((p) => p.mod === 'approved');
  const hold = (k: 'offers' | 'products', x: Offer | Product) => (x.hold ? <Btn sm onClick={() => act(() => admin.hold(k, x.id, false), t('عاد للزوار', 'Restored'))}>{t('أعده', 'Restore')}</Btn> : x.pub === 'active' && <Btn sm onClick={() => ask({ title: t('توقف هذا المحتوى؟', 'Suspend this content?'), body: t('يختفي فورًا، والتاجر لا يستطيع إعادته.', 'It disappears now and the merchant cannot restore it.'), reason: t('السبب', 'Reason'), yes: t('أوقفه', 'Suspend') }, (r) => admin.hold(k, x.id, true, r), t('أُوقف المحتوى', 'Suspended'))}>{t('أوقفه', 'Suspend')}</Btn>);
  const sf = { k: 's', label: t('المحل', 'Store'), options: opts(stores.filter((s) => s.ownerId), (s) => n(s.name)), test: (x: Offer | Product, v: string) => x.storeId === v }, v = (o: Offer, k: 'view' | 'redeem') => sumStat(db.stats, k, [o.id], '0', '9'), link = (sid: string) => <button type="button" style={{ textDecoration: 'underline', minHeight: 32 }} onClick={() => go(`admin-store-${sid}`)}>{sName(db, sid)}</button>;
  return <Page title={t('شو ظاهر للناس؟', 'Published content')}><Tabs label={t('النوع', 'Type')} value={tab} set={setTab} items={[['offers', t(`العروض المعتمدة ${offers.length}`, `Approved offers ${offers.length}`)], ['products', t(`المنتجات ${prods.length}`, `Products ${prods.length}`)]]} />
    {tab === 'offers' ? <Grid presets bulk={list=>bulkActions('offers',list)} rows={offers} file="published-offers"  start={is(id) ? { l: is(id) } : undefined} filters={[{ k: 'l', label: t('الحالة', 'Status'), options: [['visible', t('يراه الزوار الآن', 'Visible to visitors')], ...LIFES.filter((l) => ['active', 'scheduled', 'paused', 'expired', 'archived'].includes(l)).map((l) => [l, lifeName(l)] as [string, string])], test: (o, x) => (x === 'visible' ? seen.has(o.id) : lifecycle(o, now) === x) }, sf]} empty={<Empty title={t('لا عروض منشورة', 'No published offers')} />} cols={[{ k: 'n', label: t('العرض', 'Offer'), val: (o) => n(o.title) }, { k: 's', label: t('المحل', 'Store'), val: (o) => sName(db, o.storeId), cell: (o) => link(o.storeId) }, { k: 'p', label: t('السعر', 'Price'), val: (o) => o.after, cell: (o) => <span className="n"><b>{num(o.after, 2)}</b> <Badge>{offerTag(o)}</Badge></span> }, { k: 'l', label: t('الحالة', 'Status'), val: (o) => lifeName(lifecycle(o, now)), cell: (o) => <span><Life l={lifecycle(o, now)} />{lifecycle(o, now) === 'active' && !seen.has(o.id) && <><br /><span className="mute">{!isPro(db, o.storeId, now) ? t('لا يراه الزوار: اشتراك المحل متوقف', 'Hidden: store subscription inactive') : t('لا يراه الزوار: المحل أو المنتج غير متاح', 'Hidden: store or product unavailable')}</span></>}</span> }, { k: 'e', label: t('ينتهي', 'Ends'), val: (o) => o.end, cell: (o) => <span>{left(o.end, now)}</span> }, { k: 'v', label: t('شافوه / استخدموه', 'Views / used'), val: (o) => v(o, 'view'), cell: (o) => <span className="n">{num(v(o, 'view'))} / {v(o, 'redeem')}</span> }]} actions={(o) => hold('offers', o)} />
      : <Grid presets bulk={list=>bulkActions('products',list)} rows={prods} file="published-products"  filters={[sf]} empty={<Empty title={t('لا منتجات منشورة', 'No published products')} />} cols={[{ k: 'n', label: t('المنتج', 'Product'), val: (p) => n(p.name) }, { k: 's', label: t('المحل', 'Store'), val: (p) => sName(db, p.storeId), cell: (p) => link(p.storeId) }, { k: 'p', label: t('السعر', 'Price'), val: (p) => p.price }, { k: 'k', label: t('التوفر', 'Stock'), val: (p) => (p.stock === 'in' ? t('متوفر', 'In stock') : t('خلص', 'Out')) }, { k: 'l', label: t('الحالة', 'Status'), val: (p) => lifeName(lifecycle(p, now)), cell: (p) => <Life l={lifecycle(p, now)} /> }]} actions={(p) => hold('products', p)} />}</Page>;
}
