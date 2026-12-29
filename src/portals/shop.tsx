import { Calendar } from './Calendar';
import { Qr } from '../ui/Qr';
import { useEffect, useRef, useState } from 'react';
import { draft, useKept } from '../ui/nav';
import { checkCoupon, can, balanceOf, couponState, DAY, dayKey, entitled, invState, isPro, lifecycle, offerPrice, paidOf, quotaOf, remaining, claimed, subOf, subState } from '../domain/rules';
import { visibleOffers } from '../domain/selectors';
import type { Offer, OfferType, Product, RedeemResult, Role, Store, StoreProfile } from '../domain/types';
import { inboxOf, shop, type OfferInput, type ProductInput } from '../data/services';
import { getDB, getSession, me as currentUser, useApp } from '../data/store';
import { d, date, ils, left, n, num, t, when } from '../i18n';
import { Art, ShopFront } from '../ui/art';
import { Bars, Days, Grid, Stat, Trend } from '../ui/reporting';
import { act, ask, Badge, bi, blank, Btn, Empty, Form, fromLocal, go, opts, Page, toLocal, ui, useMall, type Field, type V } from '../ui/kit';
import { InvBadge, invName, Life, lifeName, LIFES, offerTag, offerTypes, redeemMsg, roleName, SubBadge } from '../ui/labels';
import { miss, Period, usePeriod, sumStat, daily, shiftDay, Statement, showReceipt, showInvoice } from './shared';
import { Impact } from './campaigns';
import { StorePeek } from './visitorPages';
import { StaffIcon } from '../ui/StaffIcon';

const useShop = () => { const a = useApp(), s = a.db.stores.find((x) => x.id === a.me?.storeId)!; return { ...a, s, sub: subOf(a.db, s.id), pro: isPro(a.db, s.id, a.now), offers: a.db.offers.filter((o) => o.storeId === s.id), prods: a.db.products.filter((p) => p.storeId === s.id), coupons: a.db.coupons.filter((c) => c.storeId === s.id) }; };
const noPro = () => t('العروض للمشتركين. جدّد اشتراكك أولًا.', 'Offers need an active subscription.');
const ProGate = ({ what }: { what: string }) => { const { pro, sub, now } = useShop(); return pro ? null : <div className="err row between"><span>{subState(sub, now) === 'none' ? t(`${what} للمشتركين.`, `${what} need a subscription.`) : t(`اشتراكك متوقف. ${what} لا تظهر للزوار، وبياناتك محفوظة.`, `Your subscription is inactive. ${what} are hidden from visitors; your data is safe.`)}</span><Btn sm kind="dark" onClick={() => go('shop-billing')}>{t('الاشتراك', 'Subscription')}</Btn></div>; };

export function ShopHome() {
  const { db, s, me, now, sub, pro, offers, prods, coupons } = useShop();
  const [days, setDays] = useKept<7 | 30>('shop-days', 7);
  const from = dayKey(shiftDay(now, 1 - days)), to = dayKey(now), mine = offers.map(o => o.id);
  const total = (k: Parameters<typeof sumStat>[1], ids: string[]) => num(sumStat(db.stats, k, ids, from, to));
  const pf = dayKey(shiftDay(now, 1 - 2 * days)), pt = dayKey(shiftDay(now, -days));
  const vs = (k: Parameters<typeof sumStat>[1], ids: string[]): [number, number] => [sumStat(db.stats, k, ids, from, to), sumStat(db.stats, k, ids, pf, pt)];
  const report = can(me, 'm.analytics') && entitled(db, s.id, 'analytics', now) ? () => go('shop-reports', { period: days }) : undefined;
  const trend = daily(db.stats, 'view', mine, from, to);
  const ranking=offers.map(o=>({o,views:sumStat(db.stats,'view',[o.id],from,to)})).sort((a,b)=>b.views-a.views);
  const views = sumStat(db.stats,'view',mine,from,to);
  const act2 = inboxOf(me).slice(0, 5), live = visibleOffers(db, s.mallId, now).filter((o) => o.storeId === s.id);
  const due=offers.filter(o=>o.pub!=='archived' && (o.mod==='rejected'||(o.reason&&!o.hold)||(live.includes(o)&&o.end-now<2*DAY)))
    .sort((a,b)=>a.end-b.end);
  return <Page title={t('كيف محلك اليوم؟', 'How is your store today?')} sub={n(s.name)} actions={<><Btn kind="main" disabled={!pro} why={noPro()} onClick={() => quick(prods, now)}>{t('انشر عرضًا بدقيقة', 'Quick offer')}</Btn><Btn onClick={() => go('shop-redeem')}>{t('أكّد كوبونًا', 'Redeem a coupon')}</Btn></>}>
    {s.status !== 'active' && <p className="err">{t('الإدارة أخفت محلك عن الزوار. تواصل معها من صفحة الدعم.', 'Management hid your store. Contact them from Support.')}</p>}<ProGate what={t('العروض والمنتجات', 'Offers and products')} />
    <div className="stats store-snapshot">
      <Stat v={live.length} label={t('عروض ظاهرة', 'Active offers')} to="shop-offers-is-active" />
      <Stat v={prods.filter(p => p.pub !== 'archived').length} label={t('منتجات', 'Products')} to="shop-products" />
      {can(me, 'm.billing') && <Stat hot={!pro} v={sub && pro ? Math.ceil((sub.end - now) / DAY) : 0}
        label={pro ? t('يومًا باقيًا في اشتراكك', 'days left in your plan') : t('اشتراكك غير فعّال', 'Subscription inactive')}
        to="shop-billing" />}
    </div>
    {pro && can(me,'m.offers') && due.length>0 && <div className="due-offers">
      <h2>{t('بحاجة لمتابعتك','Needs your attention')} · {due.length}</h2>
      {due.slice(0,3).map(o=><button key={o.id} type="button" className="row between" onClick={()=>go('shop-offer-'+o.id)}>
          <b>{n(o.title)}</b><span>{o.reason||o.mod==='rejected'?t('راجع سبب الرفض','Review feedback'):t('ينتهي قريبًا · ','Ending soon · ')+left(o.end,now)} ←</span></button>)}
    </div>}
    {report && <section className="offer-performance">
      <div className="row between">
        <h2>{t('تفاعل الزوار', 'Visitor activity')}</h2>
        <div className="period-switch" role="group" aria-label={t('فترة الإحصائيات', 'Reporting period')}>
          {([7, 30] as const).map(period => <button type="button" key={period}
            aria-pressed={period === days} onClick={() => setDays(period)}>
            {t(period === 7 ? 'آخر 7 أيام' : 'آخر 30 يومًا', `Last ${period} days`)}
          </button>)}
        </div>
      </div>
      <div className="performance-body">
        <div className="panel on-wine">
          <div className="row between">
            <div aria-live="polite">
              <span>{t('مشاهدات العروض', 'Offer views')}</span>
              <b className="views-total n">{num(views)}</b><Trend vs={vs('view', mine)} />
            </div>
            <Btn sm onClick={report}>{t('التقرير المفصّل', 'Full report')}</Btn>
          </div>
          {!!ranking[0]?.views&&<button className="lead-offer" onClick={()=>go('shop-offer-'+ranking[0].o.id)}>
            <span>{t('الأكثر مشاهدة','Most viewed')} · {num(ranking[0].views)}</span>
            <b>{n(ranking[0].o.title)} ↗</b>
          </button>}
          {views>0&&<p className="trend-key">{t('متوسط المشاهدات اليومي','Average daily views')} · <bdi>{num(views/days,1)}</bdi></p>}
          <Days data={trend} prev={daily(db.stats, 'view', mine, pf, pt)} label={t(`مشاهدات العروض في آخر ${days} أيام`, `Daily offer views over ${days} days`)} />
        </div>
        <div className="stats">
          <Stat v={total('ai', [s.id])} vs={vs('ai', [s.id])} label={t('مرة اقترحك المساعد', 'AI recommendations')} to={report} />
          <Stat v={total('visit', [s.id])} vs={vs('visit', [s.id])} label={t('زيارة لصفحة المحل', 'Profile visits')} to={report} />
          <Stat v={total('claim', mine)} vs={vs('claim', mine)} label={t('كوبونات استلمها الزوار', 'Coupons claimed')} to="shop-coupons" />
          <Stat v={total('redeem', mine)} vs={vs('redeem', mine)} label={t('كوبونات استُخدمت', 'Coupons redeemed')} to="shop-coupons-is-used" />
        </div>
      </div>
    </section>}
    {can(me,'m.store') && <ProfileProgress store={s}/>}
    <div className="cols"><div className="live-offers"><h2 style={{ marginBottom: 12 }}>{t('عروضك الظاهرة', 'Your live offers')}</h2>{live.length ? <div className="lines">{live.map((o) => <button type="button" className="li" key={o.id} onClick={() => go(`shop-offer-${o.id}`)}><span style={{ width: 72, flex: 'none' }}><Art k={o.image} w={72} /></span><span className="grow"><h3>{n(o.title)}</h3><span className="mute">{left(o.end, now)}{t('، بقي ', ', ')}{remaining(db, o)}{t(' كوبون', ' coupons left')}</span></span><b className="live-price n">{ils(o.after)}</b></button>)}</div> : <Empty title={t('لا عروض ظاهرة', 'No live offers')} body={t('تظهر عروضك هنا بعد الموافقة وبدء مدتها.', 'Approved offers appear here when they start.')} />}</div>
      <div className="activity-panel"><h2 style={{ marginBottom: 12 }}>{t('آخر ما صار', 'Recent activity')}</h2><div className="lines">{act2.map((x) => <button type="button" className="li" key={x.id} onClick={() => go(x.link)}><span className="grow">{n(x.text)}<br /><span className="mute">{when(x.at)}</span></span></button>)}{coupons.filter((c) => c.redeemedAt).sort((a, b) => b.redeemedAt! - a.redeemedAt!).slice(0, 3).map((c) => <div key={c.id}><span className="grow">{t('كوبون', 'Coupon')} <span className="ltr">{c.code}</span> {t('استُخدم', 'redeemed')}<br /><span className="mute">{when(c.redeemedAt!)}</span></span></div>)}</div></div></div></Page>;
}

/* ---------- ملف المحل ---------- */
export function ShopProfile() {
  const { db, s, now } = useShop(), mall = useMall(), floors = db.floors.filter((f) => f.mallId === mall.id);
  const prof: StoreProfile = { name: s.name, desc: s.desc, phone: s.phone, color: s.color, logo: s.logo, cover: s.cover };
  const preview = () => ui.show(t('هيك بيشوفوك', 'How visitors see you'), <StorePeek id={s.id} />, { wide: true });
  return <Page title={t('هيك بيشوفوك', 'Your storefront')} sub={t('الاسم والوصف والصور تُراجع قبل ظهورها. الدوام والهاتف يتغيران فورًا.', 'Name, description and images are reviewed first. Hours and phone change instantly.')} actions={<Btn disabled={s.status !== 'active'} why={t('محلك غير ظاهر للزوار الآن', 'Your store is not visible to visitors now')} onClick={preview}>{t('شاهد كزائر', 'Preview as visitor')}</Btn>}>
    {s.patch && <div className="tint row between"><b>{t('تعديلك بانتظار موافقة الإدارة. الزوار يرون النسخة السابقة.', 'Your edit is awaiting approval. Visitors see the previous version.')}</b></div>}
    <div className="cols"><Form key={JSON.stringify([s.name, s.patch ? 1 : 0])} page spec={{ title: t('بيانات المحل', 'Store details'), initial: { ...prof, ...(s.patch ?? {}) } as unknown as V, fields: [...bi('name', 'الاسم', 'Name'), ...bi('desc', 'الوصف', 'Description', false, true), { k: 'phone', label: t('هاتف المحل', 'Store phone'), ltr: true }, { k: 'color', label: t('لون الواجهة', 'Storefront colour'), type: 'color' }, { k: 'logo', label: t('الشعار', 'Logo'), type: 'image' }, { k: 'cover', label: t('صورة الغلاف', 'Cover image'), type: 'image' }], done: '', run: (v) => { const sent = shop.profile(v as unknown as StoreProfile); ui.toast(sent ? t('أُرسل التعديل للموافقة', 'Edit sent for approval') : t('تم الحفظ', 'Saved')); }, aside: (v) => <ShopFront name={n(v.name as StoreProfile['name'])} color={String(v.color)} /> }} />
      <div className="col" style={{ gap: 22 }}><Form key={JSON.stringify(s.hours)} page spec={{ title: t('الدوام', 'Working hours'), initial: { ...s.hours }, fields: [{ k: 'open', label: t('يفتح', 'Opens'), type: 'time', req: true, half: true }, { k: 'close', label: t('يغلق', 'Closes'), type: 'time', req: true, half: true }, { k: 'friOpen', label: t('الجمعة يفتح', 'Friday opens'), type: 'time', req: true, half: true }, { k: 'friClose', label: t('الجمعة يغلق', 'Friday closes'), type: 'time', req: true, half: true }], run: (v) => shop.hours({ hours: v as unknown as Store['hours'] }) }} />
        <div className="card col"><h2>{t('إغلاق مؤقت', 'Temporary closure')}</h2>{s.closedUntil && s.closedUntil > now ? <><p>{t(`مغلق حتى ${when(s.closedUntil)}`, `Closed until ${when(s.closedUntil)}`)}{s.closedNote && `. ${d(s.closedNote)}`}</p><Btn kind="main" onClick={() => act(() => shop.hours({ closedUntil: null, closedNote: '' }), t('محلك مفتوح', 'Your store is open'))}>{t('افتح الآن', 'Reopen now')}</Btn></> : <><p className="mute">{t('المساعد لا يقترحك وأنت مغلق.', 'The assistant will not recommend you while closed.')}</p><Btn onClick={() => ui.form({ title: t('إغلاق مؤقت', 'Temporary closure'), initial: { until: toLocal(now + DAY) }, fields: [{ k: 'until', label: t('حتى', 'Until'), type: 'datetime', req: true, check: (x) => (fromLocal(x) > now ? '' : t('اختر وقتًا قادمًا', 'Choose a future time')) }, { k: 'note', label: t('السبب للزوار', 'Note for visitors'), req: true }], run: (v) => shop.hours({ closedUntil: fromLocal(v.until), closedNote: String(v.note) }) })}>{t('أغلق مؤقتًا', 'Close temporarily')}</Btn></>}</div>
        <div className="card col"><div className="row between"><h2>{t('العطل', 'Holidays')}</h2><Btn sm onClick={() => ui.form({ title: t('عطلة جديدة', 'New holiday'), fields: [{ k: 'date', label: t('اليوم', 'Date'), type: 'date', req: true }, { k: 'name', label: t('الاسم', 'Name'), req: true }], run: (v) => shop.hours({ holidays: [...s.holidays, { id: `h${Date.now()}`, date: String(v.date), name: String(v.name) }] }) })}>{t('أضف', 'Add')}</Btn></div>{s.holidays.length ? <div className="lines">{s.holidays.map((h) => <div key={h.id}><span className="grow">{h.name}<br /><span className="mute ltr">{h.date}</span></span><Btn sm onClick={() => act(() => shop.hours({ holidays: s.holidays.filter((x) => x.id !== h.id) }), t('حُذفت العطلة', 'Holiday removed'))}>{t('احذف', 'Remove')}</Btn></div>)}</div> : <p className="mute">{t('لا عطل مضافة.', 'No holidays added.')}</p>}</div>
        <div className="card col"><h2>{t('الموقع', 'Location')}</h2><p><b>{n(floors.find((f) => f.id === s.floorId)?.name)}{t('، محل ', ', unit ')}{s.unit}</b><br /><span className="mute">{n(s.way)}</span></p>{s.move ? <Badge tone="warn">{t('طلب النقل بانتظار الإدارة', 'Move request pending')}</Badge> : <Btn onClick={() => ui.form({ title: t('طلب تغيير الموقع', 'Request a new location'), initial: { floorId: s.floorId, unit: s.unit }, fields: [{ k: 'floorId', label: t('الطابق', 'Floor'), type: 'select', req: true, options: opts(floors, (f) => n(f.name)), half: true }, { k: 'unit', label: t('رقم المحل', 'Unit'), type: 'number', min: 1, max: 40, req: true, half: true }, { k: 'note', label: t('السبب', 'Reason'), type: 'area', req: true }], submit: t('أرسل الطلب', 'Send request'), done: t('وصل الطلب للإدارة', 'Request sent'), run: (v) => shop.move(String(v.floorId), Number(v.unit), String(v.note)) })}>{t('اطلب تغييره', 'Request a change')}</Btn>}</div></div></div></Page>;
}

/* ---------- المنتجات ---------- */
const productForm = (s: Store, cats: [string, string][], p?: Product) => {
  const src = p ? { ...p, ...(p.patch ?? {}) } : { name: blank, price: '', image: 'gift', keywords: '', catId: s.catId, stock: 'in' };
  const d_ = (v: V): ProductInput => ({ name: v.name as ProductInput['name'], price: Number(v.price), image: String(v.image || 'gift'), keywords: String(v.keywords ?? ''), catId: String(v.catId), stock: v.stock as 'in' | 'out' }), live = p?.mod === 'approved';
  ui.form({ id: p?.id, title: p ? t('عدّل المنتج', 'Edit product') : t('منتج جديد', 'New product'), wide: true, initial: src as V, note: p?.reason ? <p className="err">{t('سبب الرفض: ', 'Rejection reason: ')}{d(p.reason)}</p> : live ? t('السعر والاسم والصورة تحتاج موافقة. حتى ذلك الحين تبقى النسخة الحالية ظاهرة.', 'Name, price and image need approval. The current version stays visible until then.') : undefined, fields: [...bi('name', 'اسم المنتج', 'Product name'), { k: 'price', label: t('السعر بالشيكل', 'Price (ILS)'), type: 'number', min: 0.5, req: true, half: true }, { k: 'catId', label: t('التصنيف', 'Category'), type: 'select', req: true, options: cats, half: true }, { k: 'stock', label: t('التوفر', 'Availability'), type: 'select', req: true, options: [['in', t('متوفر', 'In stock')], ['out', t('خلص', 'Out of stock')]] }, { k: 'keywords', label: t('كلمات يطلبها الزبون', 'Words customers use'), hint: t('مثال: بيتزا، عشا، نباتي. تساعد المساعد في اقتراحه.', 'Example: pizza, dinner, vegetarian. Helps the assistant find it.') }, { k: 'image', label: t('الصورة', 'Image'), type: 'image', options: [] }], submit: t('أرسل للموافقة', 'Submit for approval'), done: t('أُرسل للموافقة', 'Submitted for approval'), run: (v) => shop.product(p?.id ?? null, d_(v), true), also: live ? undefined : { label: t('احفظ مسودة', 'Save draft'), done: t('حُفظت المسودة', 'Draft saved'), run: (v) => shop.product(p?.id ?? null, d_(v), false) } });
};
export function ShopProducts({ id }: { id: string }) {
  const { db, s, now, prods } = useShop(), cats = opts(db.categories.filter((c) => c.mallId === s.mallId && c.active), (c) => n(c.name)), st = (p: Product) => (p.patch && !p.reason ? 'pending' : lifecycle(p, now));
  return <Page title={t('شو عندك؟', 'Your products')} sub={t('المساعد يقترح الموجود هنا فقط، وبهذا السعر.', 'The assistant only suggests what is listed here, at these prices.')} actions={<Btn kind="main" onClick={() => productForm(s, cats)}>{t('أضف منتجًا', 'Add product')}</Btn>}><ProGate what={t('المنتجات', 'Products')} />
    <Grid rows={prods} file="products" onRow={(p) => go(`shop-product-${p.id}`)} start={id.startsWith('is-') ? { st: id.slice(3) } : undefined} filters={[{ k: 'st', label: t('الحالة', 'Status'), options: ['draft', 'pending', 'approved', 'rejected', 'paused', 'archived'].map((x) => [x, lifeName(x as 'draft')]), test: (p, v) => st(p) === v }, { k: 'stock', label: t('التوفر', 'Availability'), options: [['in', t('متوفر', 'In stock')], ['out', t('خلص', 'Out of stock')]], test: (p, v) => p.stock === v }]} empty={<Empty title={t('لا منتجات بعد', 'No products yet')} body={t('أضف أول منتج وسعره ليعرفه المساعد.', 'Add your first product so the assistant knows it.')} action={<Btn kind="main" onClick={() => productForm(s, cats)}>{t('أضف منتجًا', 'Add product')}</Btn>} />}
      cols={[{ k: 'n', label: t('المنتج', 'Product'), val: (p) => n(p.name), cell: (p) => <span className="row" style={{ flexWrap: 'nowrap' }}><span style={{ width: 58, height: 42, overflow: 'hidden', flex: 'none' }}><Art k={p.image} w={58} /></span>{n(p.name)}</span> }, { k: 'p', label: t('السعر', 'Price'), val: (p) => p.price, cell: (p) => <b className="n">{num(p.price, 2)}</b> }, { k: 's', label: t('الحالة', 'Status'), val: (p) => lifeName(st(p)), cell: (p) => <span><Life l={st(p)} />{p.reason && <><br /><span className="mute">{d(p.reason)}</span></>}</span> }, { k: 'k', label: t('التوفر', 'Stock'), val: (p) => p.stock, cell: (p) => <Btn sm kind={p.stock === 'out' ? 'dark' : ''} onClick={() => act(() => shop.stock(p.id, p.stock === 'in' ? 'out' : 'in'), t('تغيّر التوفر', 'Availability updated'))}>{p.stock === 'in' ? t('متوفر', 'In stock') : t('خلص', 'Out')}</Btn> }]}
      actions={(p) => p.pub === 'archived' ? <Btn sm onClick={() => act(() => shop.publication('products', p.id, 'active'), t('عاد المنتج', 'Product restored'))}>{t('أعده', 'Restore')}</Btn> : <><Btn sm onClick={() => productForm(s, cats, p)}>{p.reason ? t('أصلح وأرسل', 'Fix and resubmit') : t('عدّل', 'Edit')}</Btn><Btn sm onClick={() => act(() => shop.duplicate('products', p.id), t('نُسخ كمسودة', 'Copied as draft'))}>{t('انسخ', 'Duplicate')}</Btn><Btn sm onClick={() => ask({ title: t('تؤرشف المنتج؟', 'Archive this product?'), body: t('يختفي من الزوار وتقدر تعيده.', 'It is hidden from visitors. You can restore it.'), yes: t('أرشفه', 'Archive') }, () => shop.publication('products', p.id, 'archived'), t('أُرشف المنتج', 'Archived'))}>{t('أرشف', 'Archive')}</Btn></>} /></Page>;
}

/* ---------- العروض ---------- */
const quotaTerms = (limit: number) => limit === 1
  ? { ar: 'كوبون واحد لكل زائر.', en: 'One coupon per visitor.' }
  : { ar: `الحد الأقصى لكل زائر هو ${limit} من الكوبونات.`, en: `Up to ${limit} coupons per visitor.` };

function syncQuota(v: V, previous: V) {
  const limit = Number(v.perVisitor);
  if (!Number.isSafeInteger(limit) || limit < 1) return v;
  const terms = { ...(v.terms as Offer['terms']) }, next = quotaTerms(limit);
  const old = quotaTerms(Number(previous.lastQuota ?? previous.perVisitor));
  for (const lang of ['ar', 'en'] as const) {
    // Keep the merchant's own conditions, including text after the generated sentence.
    if (terms[lang].startsWith(old[lang])) terms[lang] = next[lang] + terms[lang].slice(old[lang].length);
  }
  return { ...v, terms, lastQuota: limit };
}

type OfferMode = 'quick'|'full'|'season'|'daily';
function offerKey(mode:OfferMode, id?:string) {
  const u=currentUser();
  return JSON.stringify(['merchant-offer',getSession().ro?.back,u?.mallId,u?.storeId,u?.id,mode,id]);
}
function DraftCentre(){
  const {offers,prods,now}=useShop();
  const modes:Record<OfferMode,string>={quick:t('عرض بدقيقة','Quick offer'),full:t('عرض مفصّل','Detailed offer'),
    season:t('موسمي','Seasonal'),daily:t('خصم اليوم','Today')};
  const entries = (Object.keys(modes) as OfferMode[]).flatMap(mode=>{
    const value=draft.get(offerKey(mode));
    return value?[{mode,value}]:[];
  });
  const saved=offers.filter(o=>o.pub!=='archived' && (o.mod==='draft'||draft.get(offerKey('full',o.id))));
  if(!entries.length&&!saved.length)return <p>{t('ما عندك مسودات بعد.','No drafts yet.')}</p>;
  return <div className="lines">
    {entries.map(({mode,value})=><div key={mode}>
      <div className="grow"><b>{n(value.title as Offer['title'])||modes[mode]}</b><p>{modes[mode]} · {t('في هذا التبويب','In this tab')}</p></div>
      <Btn sm onClick={()=>{ui.closeAll();offerForm(prods,now,undefined,mode==='quick',mode==='daily'||mode==='season'?mode:undefined);}}>{t('كمّل','Resume')}</Btn>
    </div>)}
    {saved.map(o=><div key={o.id}><b className="grow">{n(o.title)}</b>
      <Btn sm onClick={()=>{ui.closeAll();offerForm(prods,now,o);}}>{t('كمّل','Resume')}</Btn></div>)}
  </div>;
}

const offerForm = (prods: Product[], now: number, o?: Offer, fast = false, template?: 'daily'|'season') => {
  const list = prods.filter((p) => p.pub !== 'archived' && p.mod === 'approved'), src = o ? { ...o, ...(o.patch ?? {}) } as Offer : null, live = o?.mod === 'approved';
  const init: V = src ? { ...src, start: toLocal(src.start), end: toLocal(src.end), productId: src.productId ?? '' } : { title: blank, productId: '', type: 'price', value: '', before: '', start: toLocal(now), end: toLocal(now + 3 * DAY), qty: 50, perVisitor: 1, terms: quotaTerms(1), image: 'gift' };
  const d_ = (v: V): OfferInput => ({ title: v.title as OfferInput['title'], productId: (v.productId as string) || null, type: v.type as OfferType, value: Number(v.value || 0), before: Number(v.before), start: fromLocal(v.start), end: fromLocal(v.end), terms: v.terms as OfferInput['terms'], qty: Number(v.qty), perVisitor: Number(v.perVisitor), image: String(v.image || 'gift') });
  const vl: Record<string, string> = { percent: t('نسبة الخصم %', 'Discount %'), amount: t('مبلغ الخصم', 'Amount off'), price: t('السعر الجديد', 'New price'), bundle: t('سعر الحزمة', 'Bundle price') };
  if(template) Object.assign(init,{type:'percent',value:template==='daily'?15:25,
    end:toLocal(template==='daily'?shiftDay(now,1):shiftDay(now,14))});
  init.lastQuota = init.perVisitor;
  const reason=o?.reason;
  const suggested=reason&&(/صور|image|photo/i.test(reason)?'image':/سعر|price/i.test(reason)?'before':/شرط|شروط|terms/i.test(reason)?'terms.ar':/اسم|title|name/i.test(reason)?'title.ar':'');
  const fields = (v: V): Field[] => { const base: Field[] = [{ k: 'productId', label: t('المنتج', 'Product'), type: 'select', options: opts(list, (p) => `${n(p.name)}${t('، ', ', ')}${ils(p.price)}`), hint: t('إذا خلص المنتج يختفي العرض تلقائيًا', 'If it runs out, the offer hides automatically') }, ...bi('title', 'اسم العرض', 'Offer title')], price: Field[] = [{ k: 'before', label: t('السعر قبل', 'Price before'), type: 'number', min: 0.5, req: true, half: true }, { k: 'value', label: vl[String(v.type)] ?? '', type: 'number', min: 0.5, req: true, half: true, show: (x) => x.type !== 'bogo' }], end: Field = { k: 'end', label: t('ينتهي', 'Ends'), type: 'datetime', req: true, half: !fast };
    const img: Field = { k: 'image', label: t('الصورة', 'Image'), type: 'image', options: [] };
    const inputs:Field[]=fast ? [base[0], base[1], ...price, end, img] : [...base, { k: 'type', label: t('نوع العرض', 'Offer type'), type: 'select', req: true, options: offerTypes() }, ...price, { k: 'start', label: t('يبدأ', 'Starts'), type: 'datetime', req: true, half: true }, end, { k: 'qty', integer: true, label: t('عدد الكوبونات', 'Coupon quantity'), type: 'number', min: 1, req: true, half: true }, { k: 'perVisitor', integer: true, label: t('لكل زائر', 'Per visitor'), type: 'number', min: 1, req: true, half: true }, ...bi('terms', 'الشروط', 'Terms', false, true), img];
    return inputs.map(f=>suggested===f.k?{...f,hint:t('ملاحظة المراجع · ','Reviewer note · ')+d(reason??'')}:f);
  };
  ui.form({ draftKey:offerKey(fast?'quick':template??'full',o?.id), id: o?.id??template, advancedFrom:fast?undefined:'qty', title: o ? t('عدّل العرض', 'Edit offer') : fast ? t('عرض بدقيقة', 'Quick offer') : t('عرض جديد', 'New offer'), wide: !fast, initial: init, fields, note: o?.reason ? <p className="err">{suggested?t('راجع ملاحظة الإدارة بجانب الحقل','See the reviewer note beside the field'):d(o.reason)} <button type="button" className="jump-field" onClick={e=>{
        const field=/صور|image|photo/i.test(o.reason)?'.shot, input[type=file]':/سعر|price/i.test(o.reason)?'input[type=number]':/شرط|شروط|terms/i.test(o.reason)?'textarea':'input[type=text], input:not([type])';
        const target=e.currentTarget.closest('form')?.querySelector<HTMLElement>(field);
        const details=target?.closest('details'); if(details) details.open=true;
        target?.scrollIntoView({block:'center'});target?.focus();
      }}>{t('راجع الحقل المقترح','Review suggested field')}</button></p> : live ? t('التعديل يُراجع أولًا. العرض الحالي يبقى ظاهرًا حتى الموافقة.', 'The edit is reviewed first. The current offer stays live until approved.') : undefined,
    onChange: (v, k, previous) => {
      if (k === 'perVisitor') return syncQuota(v, previous);
      if (k !== 'productId') return v;
      const old = prods.find(x => x.id === previous.productId), selected = list.find(x => x.id === v.productId);
      const title = { ...(v.title as Offer['title']) };
      for (const lang of ['ar', 'en'] as const) {
        if (!title[lang] || title[lang] === old?.name[lang]) title[lang] = selected?.name[lang] ?? '';
      }
      return { ...v, title, before: selected?.price ?? '', image: selected?.image ?? 'gift' };
    },
    aside: (v) => { const b = Number(v.before) || 0, x = d_(v), after = offerPrice(x.type, b, x.value); return <div className="tint"><p className="mute" style={{ marginBottom: 8 }}>{t('هيك يظهر للزائر، ويتغير وأنت تكتب', 'Live preview for visitors')}</p><div className="phone-shot"><LiveTile o={{ ...x, after }} />
      {b>0&&after>0&&after<b&&<p className="deal-saving">{t('التوفير','Savings')} · {ils(b-after)} · {Math.round(100*(b-after)/b)}%</p>}
      {Number.isFinite(x.end)&&<p>{t('ينتهي','Ends')} · {when(x.end)}</p>}
      <p>{t('الكوبونات','Coupons')} · {x.qty} · {n(x.terms)}</p></div></div>; },
    submit: t('أرسل للموافقة', 'Submit for approval'), done: t('أُرسل للموافقة', 'Submitted for approval'), run: (v) => shop.offer(o?.id ?? null, d_(v), true), also: live ? undefined : { partial:true, label: t('احفظ مسودة', 'Save draft'), done: t('حُفظت المسودة', 'Draft saved'), run: (v) => shop.offer(o?.id ?? null, d_(v), false) } });
};
const quick = (prods: Product[], now: number) => offerForm(prods, now, undefined, true);
function LiveTile({ o }: { o: Pick<Offer, 'title' | 'type' | 'before' | 'after' | 'image'> }) {
  const { s } = useShop(), full = { ...o, id: '', storeId: s.id } as Offer;
  return <div className="tile"><span className="tag">{o.before > 0 ? offerTag(full) : t('الخصم', 'Discount')}</span><span className="pic">{o.image.startsWith('data:') ? <img src={o.image} alt="" /> : <Art k={o.image} w={150} />}</span><span className="tx"><h3>{n(o.title) || t('اسم العرض', 'Offer title')}</h3><span className="mute">{n(s.name)}</span><span className="price n">{num(o.after, 2)}<small>{t('شيكل', 'ILS')} {o.before > o.after && <s>{num(o.before, 2)}</s>}</small></span></span></div>;
}
const Revisions = ({ x }: { x: Offer | Product }) => <section><h2 style={{ marginBottom: 12 }}>{t('سجل المراجعة', 'Revision history')}</h2>{x.versions.length ? <div className="lines">{x.versions.map((v) => <div key={v.at} style={{ alignItems: 'start' }}><span className="grow"><b>{v.note === 'approved' ? t('موافقة', 'Approved') : t(`رفض: ${v.note}`, `Rejected: ${d(v.note)}`)}</b><br /><span className="mute">{when(v.at)}{t('، ', ', ')}{d(v.by)}</span></span><span className="mute" style={{ maxWidth: '50%' }}>{Object.entries(v.data).map(([, y]) => (y && typeof y === 'object' ? n(y as Offer['title']) : typeof y === 'number' && y > 1e11 ? date(y) : String(y ?? ''))).filter(Boolean).slice(0, 4).join(' · ')}</span></div>)}</div> : <p className="mute">{t('لم تُراجع نسخة سابقة بعد.', 'No earlier revisions yet.')}</p>}</section>;
const Fix = ({ x, edit }: { x: Offer | Product; edit: () => void }) => x.reason ? <div className="err row between"><span>{x.hold ? t('أوقفته الإدارة: ', 'Suspended by management: ') : x.patch ? t('رُفض تعديلك، والنسخة السابقة ظاهرة: ', 'Your edit was rejected; the previous version is live: ') : t('رُفض: ', 'Rejected: ')}{d(x.reason)}</span>{!x.hold && <Btn sm kind="dark" onClick={edit}>{t('أصلح وأرسل', 'Fix and resubmit')}</Btn>}</div> : x.patch ? <div className="tint">{t('تعديلك بانتظار الموافقة. الزوار يرون النسخة الحالية.', 'Your edit is awaiting approval. Visitors see the current version.')}</div> : null;
export function ShopOfferPage({ id }: { id: string }) {
  const { db, now, offers, prods, s } = useShop(), o = offers.find((x) => x.id === id), crumbs: [string, string][] = [['shop-offers', t('عروضي', 'Offers')]], p = usePeriod(now);
  if (!o) return <Page title={t('العرض غير موجود', 'Offer not found')} crumbs={crumbs}><Btn onClick={() => go('shop-offers')}>{t('كل العروض', 'All offers')}</Btn></Page>;
  const g = (k: 'view' | 'claim' | 'redeem', old = false) => sumStat(db.stats, k, [id], old ? p.pf : p.from, old ? p.pt : p.to), v = g('view'), c = g('claim'), r = g('redeem'), l = lifecycle(o, now), seen = visibleOffers(db, s.mallId, now).some((x) => x.id === id), prod = prods.find((x) => x.id === o.productId), edit = () => offerForm(prods, now, o);
  const why = seen ? '' : l !== 'active' ? lifeName(l) : !isPro(db, s.id, now) ? t('اشتراكك متوقف', 'your subscription is inactive') : s.status !== 'active' ? t('محلك مخفي', 'your store is hidden') : prod?.stock === 'out' ? t('المنتج خلص', 'the product is out of stock') : t('غير متاح الآن', 'not available now');
  return <Page title={n(o.title)} crumbs={crumbs} sub={<span className="row"><Life l={l} /><b>{seen ? t('الزوار يرونه الآن', 'Visitors can see it now') : t(`الزوار لا يرونه: ${why}`, `Hidden from visitors: ${why}`)}</b></span>} actions={<OfferActions o={o} />}><Fix x={o} edit={edit} />
    <div className="two"><div className="col" style={{ gap: 24 }}><section><div className="row between" style={{ marginBottom: 12 }}><h2>{t('شو جاب هذا العرض؟', 'Performance')}</h2><Period p={p} /></div>{p.valid && <><details className="fold"><summary>{t('قارن بعروضك السابقة','Compare with earlier offers')}</summary>
          <p>{t('المشاهدات والاستخدام في الفترة نفسها','Views and redemptions for the same period')}</p>
          {[o,...offers.filter(x=>x.id!==id&&x.start<=o.start&&x.mod==='approved')].map(x=><div key={x.id} className="reading">
            <span>{n(x.title)}</span><b>{sumStat(db.stats,'view',[x.id],p.from,p.to)} · {sumStat(db.stats,'redeem',[x.id],p.from,p.to)}</b></div>)}
        </details><Bars rows={[[t('شافوه', 'Viewed'), v], [t('أخذوا كوبونًا', 'Claimed'), c], [t('استخدموه عندك', 'Redeemed'), r]]} /><p><Trend vs={[v, g('view', true)]} /></p><p className="mute">{t(`من كل 100 شافوه أخذ ${v ? Math.round((c / v) * 100) : 0}، ومن كل 100 أخذوه استخدمه ${c ? Math.round((r / c) * 100) : 0}. المشاهدات ليست مبيعات.`, `${v ? Math.round((c / v) * 100) : 0}% claimed, ${c ? Math.round((r / c) * 100) : 0}% of those redeemed. Views are not sales.`)}</p></>}</section>{p.valid && <section><h2 style={{ marginBottom: 12 }}>{p.len>120?t('المشاهدات خلال الفترة','Views over time'):t('المشاهدات كل يوم', 'Daily views')}</h2><Days label={t('المشاهدات', 'Views')} data={daily(db.stats, 'view', [id], p.from, p.to)} prev={daily(db.stats, 'view', [id], p.pf, p.pt)} /></section>}<Revisions x={o} /></div>
      <div className="col" style={{ gap: 18 }}><div className="tint"><p className="mute" style={{ marginBottom: 8 }}>{t('كما يراه الزائر', 'As visitors see it')}</p><div style={{ maxWidth: 220 }}><LiveTile o={o} /></div></div><dl className="kv card"><dt>{t('من', 'From')}</dt><dd>{when(o.start)}</dd><dt>{t('إلى', 'To')}</dt><dd>{when(o.end)}</dd><dt>{t('الكوبونات', 'Coupons')}</dt><dd className="n">{t(`أُخذ ${claimed(db, o.id)} من ${o.qty}، بقي ${remaining(db, o)}`, `${claimed(db, o.id)} of ${o.qty} claimed, ${remaining(db, o)} left`)}</dd><dt>{t('لكل زائر', 'Per visitor')}</dt><dd>{o.perVisitor}</dd><dt>{t('الشروط', 'Terms')}</dt><dd>{n(o.terms) || '-'}</dd>{prod && <><dt>{t('المنتج', 'Product')}</dt><dd><button type="button" style={{ textDecoration: 'underline', minHeight: 32 }} onClick={() => go(`shop-product-${prod.id}`)}>{n(prod.name)}</button></dd></>}</dl></div></div></Page>;
}
export function ShopProductPage({ id }: { id: string }) {
  const { db, now, offers, prods, s } = useShop(), p = prods.find((x) => x.id === id), crumbs: [string, string][] = [['shop-products', t('منتجاتي', 'Products')]], cats = opts(db.categories.filter((c) => c.mallId === s.mallId && c.active), (c) => n(c.name));
  if (!p) return <Page title={t('المنتج غير موجود', 'Product not found')} crumbs={crumbs}><Btn onClick={() => go('shop-products')}>{t('كل المنتجات', 'All products')}</Btn></Page>;
  const rel = offers.filter((o) => o.productId === id), ids = rel.map((o) => o.id), g = (k: 'view' | 'claim' | 'redeem') => sumStat(db.stats, k, ids, dayKey(now - 29 * DAY), dayKey(now)), edit = () => productForm(s, cats, p);
  return <Page title={n(p.name)} crumbs={crumbs} sub={<span className="row"><Life l={lifecycle(p, now)} /><Badge tone={p.stock === 'in' ? 'good' : 'bad'}>{p.stock === 'in' ? t('متوفر', 'In stock') : t('خلص', 'Out of stock')}</Badge></span>} actions={<><Btn kind="main" onClick={edit}>{t('عدّل', 'Edit')}</Btn><Btn onClick={() => act(() => shop.stock(p.id, p.stock === 'in' ? 'out' : 'in'), t('تغيّر التوفر', 'Availability updated'))}>{p.stock === 'in' ? t('علّمه: خلص', 'Mark out of stock') : t('علّمه: متوفر', 'Mark in stock')}</Btn></>}><Fix x={p} edit={edit} /><div className="two"><div className="col" style={{ gap: 24 }}><section><h2 style={{ marginBottom: 12 }}>{t('عروضه', 'Its offers')}</h2>{rel.length ? <div className="lines">{rel.map((o) => <button type="button" className="li" key={o.id} onClick={() => go(`shop-offer-${o.id}`)}><span className="grow"><h3>{n(o.title)}</h3></span><Life l={lifecycle(o, now)} /><b className="n">{ils(o.after)}</b></button>)}</div> : <p className="mute">{t('لا عروض على هذا المنتج.', 'No offers on this product.')}</p>}</section><section><h2>{t('عبر عروضه، 30 يومًا', 'Through its offers, 30 days')}</h2><Bars rows={[[t('شافوه', 'Viewed'), g('view')], [t('أخذوا كوبونًا', 'Claimed'), g('claim')], [t('استخدموه', 'Redeemed'), g('redeem')]]} /></section><Revisions x={p} /></div><div className="tint" style={{ textAlign: 'center' }}><Art k={p.image} w="100%" alt={n(p.name)} /><p className="price n">{num(p.price, 2)}<small>{t('شيكل', 'ILS')}</small></p><p className="mute">{t('يظهر لمن يطلب: ', 'Shown for: ')}<span data-user>{p.keywords || '-'}</span></p></div></div></Page>;
}
function OfferActions({ o, sm }: { o: Offer; sm?: boolean }) {
  const { now, prods } = useShop(), x = lifecycle(o, now), pub = (p: 'active' | 'paused' | 'ended' | 'archived', m: string) => act(() => shop.publication('offers', o.id, p), m);
  return <>{x !== 'archived' && x !== 'expired' && <Btn sm={sm} onClick={() => offerForm(prods, now, o)}>{o.reason && !o.hold ? t('أصلح وأرسل', 'Fix and resubmit') : t('عدّل', 'Edit')}</Btn>}{(o.patch || o.mod === 'pending') && <Btn sm={sm} onClick={() => act(() => shop.withdraw('offers', o.id), t('سُحب الطلب', 'Withdrawn'))}>{t('اسحب', 'Withdraw')}</Btn>}{(x === 'active' || x === 'scheduled') && <Btn sm={sm} onClick={() => pub('paused', t('توقف العرض', 'Offer paused'))}>{t('أوقف', 'Pause')}</Btn>}{x === 'paused' && <Btn sm={sm} disabled={o.hold} why={t('الإدارة أوقفته. تواصل معها من صفحة الدعم.', 'Management suspended it. Contact them from Support.')} onClick={() => pub('active', t('عاد العرض', 'Offer resumed'))}>{t('شغّل', 'Resume')}</Btn>}{(x === 'active' || x === 'paused') && <Btn sm={sm} onClick={() => ask({ title: t('تنهي العرض الآن؟', 'End this offer now?'), body: t('لا يعود. الكوبونات التي أخذها الزبائن تبقى صالحة حتى موعدها.', 'This cannot be undone. Claimed coupons stay valid until their date.'), yes: t('أنهِه', 'End it') }, () => shop.publication('offers', o.id, 'ended'), t('انتهى العرض', 'Offer ended'))}>{t('أنهِ', 'End')}</Btn>}<Btn sm={sm} onClick={async()=>{
    const id=await act(()=>shop.duplicate('offers',o.id),t('نُسخ كمسودة','Copied as draft'));
    const copy=getDB().offers.find(row=>row.id===id);
    if(copy) offerForm(prods,now,copy);
  }}>{t('كرّر العرض', 'Duplicate offer')}</Btn>{['draft', 'rejected', 'expired'].includes(x) && <Btn sm={sm} onClick={() => pub('archived', t('أُرشف العرض', 'Archived'))}>{t('أرشف', 'Archive')}</Btn>}</>;
}
export function ShopOffers({ id }: { id: string }) {
  const { db, now, offers, prods, pro } = useShop(), st = (o: Offer) => lifecycle(o, now);
  return <Page title={t('شو عرضك اليوم؟', 'Your offers')} actions={<><Btn kind="main" disabled={!pro} why={noPro()} onClick={() => quick(prods, now)}>{t('عرض بدقيقة', 'Quick offer')}</Btn><Btn disabled={!pro} why={noPro()} onClick={() => offerForm(prods, now)}>{t('عرض مفصّل', 'Detailed offer')}</Btn>
      {pro&&<Btn sm onClick={()=>ui.show(t('مسودات العروض','Offer drafts'),<DraftCentre/>)}>{t('المسودات','Drafts')}</Btn>}</>}><ProGate what={t('العروض', 'Offers')} />
    {pro&&<button type="button" className="float-offer" aria-label={t('أنشئ عرضًا سريعًا','Create quick offer')} onClick={()=>quick(prods,now)}>+</button>}
    {pro && <div className="row templates"><b>{t('ابدأ بقالب قابل للتعديل','Editable templates')}</b>
      <Btn sm onClick={()=>offerForm(prods,now,undefined,false,'daily')}>{t('خصم اليوم 15%','Today 15% off')}</Btn>
      <Btn sm onClick={()=>offerForm(prods,now,undefined,false,'season')}>{t('موسمي 25% · أسبوعان','Seasonal 25% · two weeks')}</Btn></div>}
    {offers.filter(o=>st(o)==='active'&&o.end-now<3*DAY).map(o=><button type="button" key={o.id} className="li tint" onClick={()=>go('shop-offer-'+o.id)}>
      {t('ينتهي قريبًا','Ending soon')} · {n(o.title)} · {left(o.end,now)}</button>)}
    <Calendar title={t('تقويم العروض','Offer calendar')} now={now} entries={offers.filter(o=>['active','scheduled','expired'].includes(st(o))).map(o=>({
      id:o.id,title:n(o.title),start:o.start,end:o.end-1,note:lifeName(st(o)),select:()=>go('shop-offer-'+o.id)}))}/>
    <Grid compact rows={offers} file="offers" start={id.startsWith('is-') ? { st: id.slice(3) } : undefined} filters={[{ k: 'st', label: t('الحالة', 'Status'), options: LIFES.filter((x) => x !== 'approved').map((x) => [x, lifeName(x)]), test: (o, v) => st(o) === v }, { k: 'ty', label: t('النوع', 'Type'), options: offerTypes(), test: (o, v) => o.type === v }]} onRow={(o) => go(`shop-offer-${o.id}`)} empty={<Empty title={t('لا عروض بعد', 'No offers yet')} body={t('أول عرض يأخذ دقيقة.', 'Your first offer takes a minute.')} />}
      cols={[{ k: 'n', label: t('العرض', 'Offer'), val: (o) => n(o.title) }, { k: 'p', label: t('السعر', 'Price'), val: (o) => o.after, cell: (o) => <span className="n"><b>{num(o.after, 2)}</b> {o.before > o.after && <s className="mute">{num(o.before, 2)}</s>} <Badge>{offerTag(o)}</Badge></span> }, { k: 's', label: t('الحالة', 'Status'), val: (o) => lifeName(st(o)), cell: (o) => <span><Life l={st(o)} />{o.patch && <> <Badge tone={o.reason ? 'bad' : 'warn'}>{o.reason ? t('تعديل مرفوض', 'Edit rejected') : t('تعديل معلّق', 'Edit pending')}</Badge></>}{o.reason && <><br /><span className="mute">{d(o.reason)}</span></>}</span> }, { k: 'e', label: t('المدة', 'Period'), val: (o) => o.end, cell: (o) => <span>{st(o) === 'scheduled' ? t(`يبدأ ${date(o.start)}`, `Starts ${date(o.start)}`) : left(o.end, now)}</span> }, { k: 'c', label: t('الكوبونات', 'Coupons'), val: (o) => claimed(db, o.id), cell: (o) => <span className="n">{claimed(db, o.id)} / {o.qty}</span> }]}
      actions={(o) => <OfferActions o={o} sm />} /></Page>;
}

/* ---------- الكوبونات والكاشير ---------- */
export function ShopCoupons({ id }: { id: string }) {
  const { db, now, coupons, offers } = useShop(), stN = { ready: t('مع الزبون', 'Issued'), used: t('مستخدم', 'Redeemed'), expired: t('انتهى', 'Expired'), cancelled: t('ملغى', 'Cancelled') }, c = (s: string) => coupons.filter((x) => couponState(x, now) === s).length;
  return <Page title={t('مين أخذ كوبونًا؟', 'Coupons')} actions={<Btn kind="main" onClick={() => go('shop-redeem')}>{t('أكّد كوبونًا', 'Redeem a coupon')}</Btn>}><div className="stats"><Stat v={coupons.length} label={t('صدر', 'Issued')} to="shop-coupons" /><Stat v={c('ready')} label={t('لم يُستخدم بعد', 'Not used yet')} to="shop-coupons-is-ready" /><Stat v={c('used')} label={t('مستخدم', 'Redeemed')} to="shop-coupons-is-used" /><Stat v={c('expired')} label={t('انتهى بلا استخدام', 'Expired unused')} to="shop-coupons-is-expired" /></div>
    <Grid rows={coupons} file="coupons" sort={['d', -1]} start={id.startsWith('is-') ? { st: id.slice(3) } : undefined} filters={[{ k: 'st', label: t('الحالة', 'Status'), options: Object.entries(stN), test: (x, v) => couponState(x, now) === v }, { k: 'o', label: t('العرض', 'Offer'), options: opts(offers, (o) => n(o.title)), test: (x, v) => x.offerId === v }]} empty={<Empty title={t('لا كوبونات بعد', 'No coupons yet')} />} cols={[{ k: 'c', label: t('الرقم', 'Code'), val: (x) => x.code, cell: (x) => <span className="ltr">{x.code}</span> }, { k: 'o', label: t('العرض', 'Offer'), val: (x) => n(db.offers.find((o) => o.id === x.offerId)?.title) }, { k: 's', label: t('الحالة', 'Status'), val: (x) => stN[couponState(x, now)], cell: (x) => <Badge tone={{ ready: 'warn', used: 'good', expired: '', cancelled: '' }[couponState(x, now)] as 'good'}>{stN[couponState(x, now)]}</Badge> }, { k: 'd', label: t('أُخذ', 'Claimed'), val: (x) => x.issuedAt, cell: (x) => <span>{when(x.issuedAt)}</span> }, { k: 'r', label: t('استُخدم', 'Redeemed'), val: (x) => x.redeemedAt ?? 0, cell: (x) => <span>{x.redeemedAt ? when(x.redeemedAt) : '-'}</span> }]} /></Page>;
}
const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ'.split('');
function CameraSimulation({children}:{children:React.ReactNode}) {
  const [state,setState]=useState('ok');
  return <div className="col">
    <label>{t('حالة الكاميرا التجريبية','Demo camera state')}
      <select className="inp" value={state} onChange={e=>setState(e.target.value)}>
        <option value="ok">{t('جاهزة','Ready')}</option><option value="denied">{t('الإذن مرفوض','Permission denied')}</option>
        <option value="failed">{t('الكاميرا معطلة','Unavailable')}</option>
      </select></label>
    {state==='ok'?children:<div className="col">
      <p role="alert">{state==='denied'?t('لم تسمح باستخدام الكاميرا','Camera permission denied'):t('تعذّر تشغيل الكاميرا','Camera unavailable')}</p>
      <Btn onClick={()=>setState('ok')}>{t('جرّب مرة ثانية','Retry')}</Btn>
      <Btn kind="main" onClick={()=>{ui.close();requestAnimationFrame(()=>document.getElementById('rc')?.focus());}}>{t('أدخل الرمز يدويًا','Enter manually')}</Btn>
    </div>}
  </div>;
}

export function Redeem() {
  const { db, me, s, now, coupons } = useShop(), [code, setCode] = useState(''), [abc, setAbc] = useState<boolean | null>(null), [checked, setRes] = useState<{ r: RedeemResult; code: string; done: boolean } | null>(null), letters = abc ?? !code;
  // A successful check is not a reservation. Recompute on clock and shared data updates.
  const res=checked?.r==='valid' && !checked.done
    ? {...checked,r:checkCoupon(db,checked.code,me,now).result} : checked;
  const [hand,setHand]=useKept<'left'|'right'|''>('hand','');
  const [haptic,setHaptic]=useState(false);
  const [fast,setFast]=useState(false),[sound,setSound]=useState(false);
  const shiftKey='since-'+s.id+'-'+me?.id;
  const [shift,changeShift]=useState(()=>Math.min(now,Number(draft.get(shiftKey)?.at??shiftDay(now,0))));
  const setShift=(at:number)=>{changeShift(at);draft.set(shiftKey,{at});};
  const audio=useRef<AudioContext|null>(null);
  const locked=useRef(false);
  const result=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(checked){
      result.current?.focus({preventScroll:true});
      const panel=result.current?.closest('.fast-register');
      if(panel) panel.scrollTop=0;
      else result.current?.scrollIntoView({block:'nearest'});
    }
  },[checked]);
  const focus=()=>requestAnimationFrame(()=>{
    if (!matchMedia('(pointer:coarse)').matches) document.getElementById('rc')?.focus();
  });
  const used=coupons.filter(c=>c.redeemedBy===me?.id&&c.status==='redeemed'&&c.redeemedAt!>=shift&&c.redeemedAt!<=now);
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('[role=dialog]'))setFast(false);};
    window.addEventListener('keydown',escape);
    return ()=>{window.removeEventListener('keydown',escape);void audio.current?.close();};
  },[]);
  useEffect(()=>{
    if(!fast)return;
    const root=document.querySelector<HTMLElement>('.fast-register');
    if(!root)return;
    const trap=(event:KeyboardEvent)=>{
      if(event.key!=='Tab'||document.querySelector('dialog[open],[role=dialog]'))return;
      const targets=[...root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')].filter(e=>e.getClientRects().length);
      const current=targets.indexOf(document.activeElement as HTMLElement);
      if(current<0 || (event.shiftKey?current===0:current===targets.length-1)){
        event.preventDefault();
        (event.shiftKey?targets.at(-1):targets[0])?.focus();
      }
    };
    document.addEventListener('keydown',trap);
    return ()=>document.removeEventListener('keydown',trap);
  },[fast]);
  const tone=(success:boolean)=>{
    const ctx=audio.current;if(!ctx)return;
    const osc=ctx.createOscillator(), gain=ctx.createGain();
    osc.frequency.value=success?880:220;gain.gain.value=.07;
    gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.19);
    osc.connect(gain).connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.2);
  };
  const feedback=(ok:boolean)=>{
    if(sound)tone(ok);
    if(haptic)navigator.vibrate?.(ok?60:[70,60,70]);
  };
  const toggle=async()=>{
    if(sound){setSound(false);return;}
    try {audio.current??=new AudioContext();await audio.current.resume();tone(true);setSound(true);}
    catch{ui.toast(t('الصوت غير متاح','Audio unavailable'),true);}
  };
  const log = db.attempts.filter((a) => a.storeId === s.id).slice(0, 8), cp = db.coupons.find((c) => c.code === res?.code && c.storeId === s.id), o = db.offers.find((x) => x.id === cp?.offerId), quota = cp && o ? quotaOf(db, o, cp.visitorId) : null;
  const clean = (x: string) => x.trim().toUpperCase().replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632));
  const ready = /^[A-Z]\d{5}$/.test(code);
  const malformed = !!code && !/^[A-Z]\d{0,5}$/.test(code);
  const look = async (x:string) => {
    const c=clean(x);
    if(locked.current||!/^[A-Z]\d{5}$/.test(c))return;
    locked.current=true;
    try {
      const result=await act(()=>{
        const r=shop.check(c);
        if(r.result!=='valid')shop.redeem(c);
        return r.result;
      });
      if(result){setRes({r:result,code:c,done:false});if(result!=='valid')feedback(false);}
    } finally {locked.current=false;}
  };
  const confirm = async () => {
    if(locked.current||!res||res.done||res.r!=='valid')return;
    locked.current=true;
    try{
      const r=await act(()=>shop.redeem(res.code));
      if(r){setRes({r,code:res.code,done:r==='valid'}); feedback(r==='valid');}
    }finally{locked.current=false;}
  };
  const next=()=>{setRes(null);setCode('');setAbc(null);focus();};
  const nextScan=()=>{setRes(null);setCode('');setAbc(null);scan();};
  const paste=async()=>{
    try{
      const text=clean(await navigator.clipboard.readText());
      setCode(text);setAbc(null);
    }catch{ui.toast(t('اضغط مطولًا في الحقل واختر لصق','Press and hold the field to paste'));}
    focus();
  };
  const scan = () => { const name = { ready: t('مع الزبون', 'Issued'), used: t('مستخدم', 'Redeemed'), expired: t('انتهى', 'Expired'), cancelled: t('ملغى', 'Cancelled') }, by = (k: string) => coupons.filter((c) => couponState(c, now) === k).sort((a, b) => b.issuedAt - a.issuedAt), l = [...by('ready').slice(0, 4), ...by('used').slice(0, 1), ...by('expired').slice(0, 1), ...by('cancelled').slice(0, 1)]; ui.show(t('ماسح QR (محاكاة)', 'QR scanner (simulated)'), <CameraSimulation><div className="col"><p className="mute">{t(`كوبونات ${n(s.name)} فقط. اضغط على كوبون كأنك مسحته:`, `Coupons of ${n(s.name)} only. Tap one as if you scanned it:`)}</p>{l.length ? <div className="tiles">{l.map((c) => <button type="button" key={c.id} className="tile" style={{ alignItems: 'center', padding: 10 }} onClick={() => { ui.close(); look(c.code); }}><Qr text={`ICON:${c.mallId}:${c.code}`} size={110} /><b className="ltr">{c.code}</b><Badge tone={couponState(c, now) === 'ready' ? 'good' : ''}>{name[couponState(c, now)]}</Badge></button>)}</div> : <p>{t('لم يأخذ أحد كوبونًا من محلك بعد.', 'Nobody has claimed a coupon from your store yet.')}</p>}</div></CameraSimulation>, { wide: true }); };
  const m = res ? redeemMsg(res.done ? 'valid' : res.r) : null, key = (k: string) => { setCode(c => c.length < 6 ? clean(c + k) : c); setAbc(null); };
  return <Page title={t('رقم الكوبون؟', 'Coupon code?')} sub={n(s.name)}><div className={fast?'fast-register':''}>
    <div className="row register-tools">
      <button type="button" className="pick" aria-pressed={fast} aria-label={fast?t('اخرج من وضع الكاشير','Exit quick mode'):t('وضع الكاشير السريع','Quick mode')} onClick={()=>{setFast(!fast);focus();}}>
        {fast?t('خروج','Exit'):t('وضع سريع','Quick mode')}
      </button>
      {!res && <button className="pick" onClick={paste} aria-label={t('الصق الرمز','Paste code')}><StaffIcon name="paste"/>{t('لصق','Paste')}</button>}
      <button type="button" className="pick tool-icon" aria-pressed={sound} title={sound?t('أوقف الصوت','Mute'):t('فعّل الصوت','Enable sound')} onClick={toggle}>
        <StaffIcon name="sound"/><span>{sound?t('أوقف الصوت','Mute'):t('فعّل الصوت','Enable sound')}</span>
      </button>
      <button type="button" className="pick tool-icon" aria-pressed={!!hand} title={hand==='right'?t('يد يمنى','Right hand'):hand?t('يد يسرى','Left hand'):t('يد واحدة','One hand')} onClick={()=>setHand(hand==='right'?'left':hand?'':'right')}>
        <StaffIcon name="hand"/><span>{hand==='right'?t('يد يمنى','Right hand'):hand?t('يد يسرى','Left hand'):t('يد واحدة','One hand')}</span>
      </button>
      {typeof navigator.vibrate==='function' && <button type="button" className="pick tool-icon" aria-pressed={haptic} title={t('اهتزاز','Vibrate')} onClick={()=>setHaptic(!haptic)}>
        <StaffIcon name="haptic"/><span>{t('اهتزاز','Vibrate')}</span>
      </button>}
      <b>{n(s.name)}</b>
    </div>
    <div className="two checkout" data-hand={hand}><div className="panel on-wine register">{!res ? <form className="col" onSubmit={(e) => { e.preventDefault(); look(code); }}><div className="f"><label htmlFor="rc">{t('حرف إنجليزي ثم 5 أرقام', 'One letter then 5 digits')}</label><input id="rc" className="inp ltr" autoComplete="off" autoCapitalize="characters" autoFocus={!matchMedia('(pointer:coarse)').matches} dir="ltr" placeholder="A12345" enterKeyHint="done" aria-invalid={malformed} aria-describedby="code-help" value={code} onChange={(e) => { setCode(clean(e.target.value)); setAbc(null); }} />
        <span className="code-steps" dir="ltr" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <i key={i} className={i < code.length ? 'filled' : ''} />)}
        </span>
        <span id="code-help" className={malformed ? 'code-error' : 'vh'} role="status">{malformed
          ? code.length > 6 ? t('الرمز أطول من ست خانات. راجعه قبل التحقق.', 'The code has more than six characters. Check it first.')
            : t('ابدأ بحرف إنجليزي ثم أدخل خمسة أرقام.', 'Start with a letter followed by five digits.')
          : t(`أدخلت ${code.length} من 6`, `${code.length} of 6 entered`)}</span>
      </div>
      <div className="row between"><div className="picks" role="group" aria-label={t('نوع اللوحة', 'Keypad type')}><button type="button" className="pick" aria-pressed={letters} onClick={() => setAbc(true)}>{t('أحرف', 'Letters')}</button><button type="button" className="pick" aria-pressed={!letters} onClick={() => setAbc(false)}>{t('أرقام', 'Digits')}</button></div><div className="row keypad-erase"><Btn sm label={t('احذف آخر خانة', 'Backspace')} disabled={!code} onClick={() => { setCode(code.slice(0, -1)); setAbc(null); }}>⌫</Btn><Btn sm disabled={!code} onClick={next}>{t('امسح', 'Clear')}</Btn></div></div>
      <div className={`pad ${letters ? 'abc' : ''}`} dir="ltr">{(letters ? LETTERS : ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']).map((k) => <button key={k} type="button" onClick={() => key(k)}>{k}</button>)}</div>
      <div className="row register-actions"><span className="grow" style={{ display: 'grid' }}><Btn type="submit" kind="main" disabled={!ready} why={code ? t('أكمل الرقم: حرف ثم 5 أرقام', 'Complete the code: one letter then 5 digits') : t('اكتب رقم الكوبون أولًا', 'Enter a coupon code first')}>{t('تحقق', 'Check')}</Btn></span><Btn onClick={scan}><StaffIcon name="redeem" />{t('امسح QR', 'Scan QR')}</Btn></div></form>
    : <div className="col check-result" tabIndex={-1} ref={result} data-result={res.done ? 'done' : res.r} role="status"><div className="result-message">{res.done && <span className="stamp hit" aria-hidden="true">{t('استُخدم', 'USED')}</span>}<span className="outcome" aria-hidden="true">{res.r==='valid'?(res.done?'✓':'◉'):'!'}</span><h1>{res.done ? t('تم. صحتين!', 'Done!') : m![0]}</h1><p style={{ marginTop: 8, fontWeight: 600 }}>{res.done ? t('استُخدم الكوبون ولا يعمل مرة ثانية.', 'The coupon is redeemed and cannot be used again.') : m![1]}</p>{res.r === 'used' && cp?.redeemedAt && <p>{t('استُخدم ', 'Used ')}{when(cp.redeemedAt)}</p>}{res.r === 'expired' && cp && <p>{t('انتهى ', 'Expired ')}{when(cp.expiresAt)}</p>}</div>{cp && o && <div className="row between"><div><h2>{n(o.title)}</h2><span className="mute ltr">{res.code}</span></div><span className="price n">{num(cp.price, 2)} <small>{t('شيكل', 'ILS')}</small></span></div>}
    {cp && o && res.r==='valid' && o.before>cp.price && <b className="saving">{t('التوفير','Savings')} · {ils(o.before-cp.price)}</b>}
    {quota && o && <p className="mute">{t(`هذا الزبون أخذ ${quota.taken} من ${quota.limit} مسموحة${quota.left ? `، ويقدر يأخذ ${quota.left}` : '، ولا يقدر يأخذ غيرها'}. بقي من العرض ${remaining(db, o)} كوبون.`, `This customer claimed ${quota.taken} of ${quota.limit} allowed${quota.left ? `, ${quota.left} more available` : ', no more available'}. ${remaining(db, o)} coupons left in the offer.`)}</p>}<div className="row result-actions" data-hand={hand}>
    {fast && (res.done||res.r!=='valid') && <Btn kind="main" onClick={nextScan}>{t('امسح التالي','Scan next')}</Btn>}
    {res.r === 'valid' && !res.done && <Btn kind="main" onClick={confirm}>{t('أكّد الاستخدام', 'Confirm redemption')}</Btn>}<Btn onClick={next}>{res.r === 'valid' && !res.done ? t('إلغاء', 'Cancel') : t('الزبون التالي', 'Next customer')}</Btn></div></div>}</div>
    <div className="attempt-log"><section className="shift-summary">
      <b>{t('استخدمت خلال ورديتك','Your redemptions')} · {used.length}</b>
      <p>{t('منذ','Since')} {when(shift)}</p>
      <Btn sm onClick={()=>ask({title:t('تبدأ وردية جديدة؟','Start new shift?'),body:t('يتصفّر عدّادك فقط، والسجل محفوظ.','Only your counter resets. History stays intact.')},()=>setShift(now))}>{t('وردية جديدة','New shift')}</Btn>
    </section><h2 style={{ marginBottom: 12 }}>{t('آخر المحاولات', 'Recent attempts')}</h2>{log.length ? <div className="lines">{log.map((a) => <div key={a.id}><span className="grow"><b className="ltr">{a.code}</b><br /><span className="mute">{when(a.at)}{t('، ', ', ')}{d(db.users.find((u) => u.id === a.by)?.name ?? '')}</span></span><Badge tone={a.result === 'valid' ? 'good' : 'bad'}>{a.result === 'valid' ? t('استُخدم', 'Redeemed') : redeemMsg(a.result)[0]}</Badge></div>)}</div> : <p className="mute">{t('لا محاولات بعد.', 'No attempts yet.')}</p>}</div></div></div>{me!.role !== 'cashier' && <p className="mute">{t('الكاشير يرى هذه الصفحة والدعم فقط.', 'Cashiers only see this page and Support.')}</p>}</Page>;
}

/* ---------- الاشتراك ---------- */
export function ShopBilling() {
  const { db, s, now, sub, pro } = useShop(), plans = db.plans.filter((p) => p.mallId === s.mallId && p.active), plan = db.plans.find((p) => p.id === sub?.planId), invs = db.invoices.filter((i) => i.storeId === s.id), recs = db.receipts.filter((r) => r.storeId === s.id), open = db.tickets.find((k) => k.storeId === s.id && k.status === 'open' && (k.kind === 'renewal' || k.kind === 'upgrade')), st = subState(sub, now), days = sub ? Math.ceil((sub.end - now) / DAY) : 0;
  const req = (k: 'renewal' | 'upgrade', name = '') => ask({ title: k === 'renewal' ? t('تطلب تجديد اشتراكك؟', 'Request renewal?') : t(`تطلب باقة ${name}؟`, `Request the ${name} plan?`), body: t('تصل للإدارة، وتدفع نقدًا أو بحوالة عندها.', 'Management will contact you. Pay by cash or bank transfer.'), yes: t('أرسل الطلب', 'Send request') }, () => shop.request(k, k === 'renewal' ? 'طلب تجديد الاشتراك' : `طلب اشتراك ${name}`, ''), t('وصل طلبك للإدارة', 'Request sent'));
  const F: [string, 'profile' | 'products' | 'offers' | 'coupons' | 'ai' | 'analytics'][] = [[t('صفحة كاملة بصورك ودوامك', 'Full profile'), 'profile'], [t('منتجات بأسعارها', 'Products with prices'), 'products'], [t('عروض', 'Offers'), 'offers'], [t('كوبونات', 'Coupons'), 'coupons'], [t('اقتراح المساعد', 'AI recommendations'), 'ai'], [t('تقارير', 'Analytics'), 'analytics']];
  return <Page title={pro ? t('اشتراكك شغّال', 'Your subscription') : t('اشتراكك متوقف', 'Subscription inactive')} actions={sub && <Btn kind="main" disabled={!!open} why={t('طلبك السابق ما زال عند الإدارة', 'Your previous request is still open')} onClick={() => req('renewal')}>{open ? t('طلبك عند الإدارة', 'Request pending') : t('اطلب التجديد', 'Request renewal')}</Btn>}>
    {pro && plan && days <= plan.remindDays && <p className="err">{t(`اشتراكك ينتهي ${date(sub!.end)}. بعدها تتوقف العروض ويبقى اسمك في الدليل.`, `Your plan ends ${date(sub!.end)}. Offers will pause; your name stays in the directory.`)}</p>}
    <div className="stats"><Stat v={Math.max(0, days)} label={t('يومًا باقيًا', 'days left')} small={sub ? date(sub.end) : ''} /><Stat v={plan ? n(plan.name) : t('مجاني', 'Free')} label={t('باقتك', 'Your plan')} /><Stat hot={balanceOf(db, s.id) > 0} v={num(balanceOf(db, s.id))} label={t('شيكل عليك', 'ILS outstanding')} /><Stat v={<SubBadge s={st} />} label={t('حالة الاشتراك', 'Status')} /></div>
    <section><h2 style={{ marginBottom: 12 }}>{t('شو الفرق بين الباقات؟', 'Compare plans')}</h2><div className="tw"><table><thead><tr><th>{t('الميزة', 'Feature')}</th><th>{t('مجاني', 'Free')}</th>{plans.map((p) => <th key={p.id}>{n(p.name)}</th>)}</tr></thead><tbody><tr><td>{t('السعر', 'Price')}</td><td className="n">0</td>{plans.map((p) => <td key={p.id}><b className="n">{ils(p.price)}</b> / {t(`${p.months} أشهر`, `${p.months} months`)}</td>)}</tr><tr><td>{t('الاسم والموقع في الدليل', 'Name and location')}</td><td>{t('نعم', 'Yes')}</td>{plans.map((p) => <td key={p.id}>{t('نعم', 'Yes')}</td>)}</tr>{F.map(([l, k]) => <tr key={k}><td>{l}</td><td className="mute">{t('لا', 'No')}</td>{plans.map((p) => <td key={p.id}>{p.features.includes(k) ? t('نعم', 'Yes') : <span className="mute">{t('لا', 'No')}</span>}</td>)}</tr>)}<tr><td /><td />{plans.map((p) => <td key={p.id}>{plan?.id === p.id && pro ? <Badge tone="good">{t('باقتك', 'Current')}</Badge> : <Btn sm disabled={!!open} why={t('طلبك السابق ما زال عند الإدارة', 'Your previous request is still open')} onClick={() => req('upgrade', n(p.name))}>{t('اطلبها', 'Request')}</Btn>}</td>)}</tr></tbody></table></div></section>
    {pro && <section><h2 style={{ marginBottom: 4 }}>{t('شو يصير لو انتهى اشتراكك؟', 'What happens if it expires?')}</h2><p className="mute" style={{ marginBottom: 12 }}>{t(`محسوب على بياناتك الآن. الموعد ${date(sub!.end)}.`, `Calculated from your data now. Date: ${date(sub!.end)}.`)}</p><Impact storeId={s.id} /></section>}
    <section><h2 style={{ marginBottom: 12 }}>{t('الفواتير', 'Invoices')}</h2><Grid rows={invs} search={false} empty={<p className="mute">{t('لا فواتير.', 'No invoices.')}</p>} onRow={(i) => showInvoice(i.id)} cols={[{ k: 'n', label: t('الرقم', 'Number'), val: (i) => i.no, cell: (i) => <span className="ltr">{i.no}</span> }, { k: 'd', label: t('الوصف', 'Description'), val: (i) => d(i.desc) }, { k: 'a', label: t('المبلغ', 'Amount'), val: (i) => i.amount, cell: (i) => ils(i.amount) }, { k: 'p', label: t('مدفوع', 'Paid'), val: (i) => paidOf(db, i.id), cell: (i) => ils(paidOf(db, i.id)) }, { k: 's', label: t('الحالة', 'Status'), val: (i) => invName(invState(db, i, now)), cell: (i) => <InvBadge s={invState(db, i, now)} /> }, { k: 'u', label: t('الاستحقاق', 'Due'), val: (i) => i.due, cell: (i) => date(i.due) }]} /></section>
    <div className="cols"><section><h2 style={{ marginBottom: 12 }}>{t('سندات القبض', 'Receipts')}</h2>{recs.length ? <div className="lines">{recs.map((r) => <button type="button" className="li" key={r.id} onClick={() => showReceipt(r.id)}><span className="grow"><b className="ltr">{r.no}</b><br /><span className="mute">{when(r.at)}</span></span>{r.kind === 'reversal' && <Badge tone="bad">{t('عكس دفعة', 'Reversal')}</Badge>}<b className="n">{ils(r.amount)}</b></button>)}</div> : <p className="mute">{t('لا دفعات بعد.', 'No payments yet.')}</p>}</section><section><div className="row between" style={{ marginBottom: 12 }}><h2>{t('سجل الاشتراك', 'Subscription history')}</h2><Btn sm onClick={() => ui.show(t('كشف الحساب', 'Account statement'), <Statement storeId={s.id} />, { wide: true })}>{t('كشف الحساب', 'Account statement')}</Btn></div><div className="lines">{db.subs.filter((x) => x.storeId === s.id).flatMap((x) => x.log).sort((a, b) => b.at - a.at).map((l, i) => <div key={i}><span className="grow">{d(l.what)}</span><span className="mute">{when(l.at)}</span></div>)}</div></section></div></Page>;
}

/* ---------- التقارير ---------- */
export function ShopReports() {
  const { db, s, now, offers, prods } = useShop(), p = usePeriod(now), ids = offers.map((o) => o.id), g = (k: Parameters<typeof sumStat>[1], r: string[], prev = false) => sumStat(db.stats, k, r, prev ? p.pf : p.from, prev ? p.pt : p.to);
  if (!entitled(db, s.id, 'analytics', now)) return <Page title={t('شو جاب عرضك؟', 'Analytics')}><Empty title={t('التقارير ضمن الاشتراك', 'Analytics need a subscription')} body={t('أرقامك محفوظة وترجع مع التجديد.', 'Your numbers are saved and return when you renew.')} action={<Btn kind="main" onClick={() => go('shop-billing')}>{t('الاشتراك', 'Subscription')}</Btn>} /></Page>;
  if (!p.valid) return <Page title={t('شو جاب عرضك؟', 'What did your offers bring?')} actions={<Period p={p} />}>{null}</Page>;
  const v = g('view', ids), c = g('claim', ids), r = g('redeem', ids), cat = db.categories.filter((x) => x.mallId === s.mallId), rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
  return <Page title={t('شو جاب عرضك؟', 'What did your offers bring?')} sub={t('المشاهدات والاقتراحات ليست مبيعات. المؤكد هو الكوبونات المستخدمة فقط.', 'Views and recommendations are not sales. Only redeemed coupons are confirmed.')} actions={<Period p={p} />}><div className="stats"><Stat v={num(v)} label={t('مشاهدة للعروض', 'Offer views')} vs={[v, g('view', ids, true)]} /><Stat v={num(g('ai', [s.id]))} label={t('مرة اقترحك المساعد', 'AI recommendations')} vs={[g('ai', [s.id]), g('ai', [s.id], true)]} /><Stat v={rate(c, v)} label={t('أخذوا كوبونًا ممن شاهد', 'Claim rate')} /><Stat v={rate(r, c)} label={t('استخدموا الكوبون', 'Redemption rate')} /></div>
    <details className="fold demand"><summary>{t('فرص الظهور والطلب على فئتك','Category demand and opportunities')}</summary>
      <div className="stats">
        <Stat label={t('أسئلة عن الفئة','Category questions')} v={g('ask',[s.catId])}/>
        <Stat label={t('خطط زيارة تضمنت محلك','Included in visit plans')} v={g('planned',[s.id])}/>
        <Stat label={t('طلبات تأهلت لها','Eligible requests')} v={g('eligible',[s.id])}/>
        <Stat label={t('ظهرت فيها','Included')} v={g('selected',[s.id])}/>
        <Stat label={t('تأهلت ولم تظهر','Eligible but not shown')} v={Math.max(0,g('eligible',[s.id])-g('selected',[s.id]))}/>
      </div>
      <p>{t('نعدّ ظهور محلك مرة لكل طلب، ومرة لكل خطة أكّدها الزائر، حتى لو فتحها أكثر من مرة. هذه طلبات وليست مبيعات أو زبائن مفقودين.','Each request and confirmed plan counts once, even when reopened. These are not sales or lost visitors.')}</p>
    </details>
    <section><h2 style={{ marginBottom: 12 }}>{p.len>120?t('الزيارات خلال الفترة','Profile visits over time'):t('الزيارات كل يوم', 'Daily profile visits')}</h2><Days label={t('زيارات صفحة المحل', 'Profile visits')} data={daily(db.stats, 'visit', [s.id], p.from, p.to)} prev={daily(db.stats, 'visit', [s.id], p.pf, p.pt)} /></section>
    <div className="cols"><section><h2>{t('كل عرض', 'By offer')}</h2><Bars rows={offers.map((o) => [n(o.title), g('view', [o.id]), t(`${num(g('view', [o.id]))} شافوه، ${g('redeem', [o.id])} استخدموه`, `${num(g('view', [o.id]))} views, ${g('redeem', [o.id])} used`)] as [string, number, string]).filter((x) => x[1]).sort((a, b) => b[1] - a[1])} /></section><section><h2>{t('كل منتج: كوبونات مستخدمة', 'By product: redeemed coupons')}</h2><Bars rows={prods.map((x) => [n(x.name), g('redeem', offers.filter((o) => o.productId === x.id).map((o) => o.id))] as [string, number]).filter((x) => x[1])} /></section><section><h2>{t('شو يطلب زوار المول؟', 'Category demand')}</h2><Bars rows={cat.map((x) => [n(x.name), g('ask', [x.id])] as [string, number]).filter((x) => x[1]).sort((a, b) => b[1] - a[1])} /></section><section><h2>{t('أكثر كلمات البحث', 'Popular search terms')}</h2><p className="mute">{t('مما يكتبه الزوار، بلا هوية.', 'What visitors type, anonymously.')}</p><Bars rows={miss(db.stats.filter((x) => x.mallId === s.mallId && x.type === 'term' && x.d >= p.from && x.d <= p.to))} /></section><section><h2>{t('طلبوه وما لقوه', 'Unmet demand')}</h2><p className="mute">{t('فرص ممكن تضيفها.', 'Opportunities you could fill.')}</p><Bars rows={miss(db.stats.filter((x) => x.mallId === s.mallId && x.type === 'miss' && x.d >= p.from && x.d <= p.to))} /></section></div></Page>;
}

/* ---------- الموظفون والدعم ---------- */
export function ShopStaff() {
  const { db, s, me } = useShop(), list = db.users.filter((u) => u.storeId === s.id && u.role !== 'owner');
  const f = (u?: (typeof list)[number]) => ui.form({ title: u ? t('عدّل الموظف', 'Edit employee') : t('موظف جديد', 'New employee'), initial: u ? { name: u.name, phone: u.phone, role: u.role, active: u.active } : { role: 'cashier', active: true }, fields: [{ k: 'name', label: t('الاسم', 'Name'), req: true }, { k: 'phone', label: t('رقم الجوال، يدخل به', 'Mobile, used to sign in'), type: 'phone', req: true }, { k: 'role', label: t('الدور', 'Role'), type: 'select', req: true, options: [['cashier', roleName('cashier')], ['employee', roleName('employee')]], hint: t('الكاشير يؤكد الكوبونات فقط. الموظف يدير المنتجات والعروض أيضًا.', 'Cashiers only redeem coupons. Employees also manage products and offers.') }, { k: 'active', label: t('الحساب فعّال', 'Account enabled'), type: 'check' }], run: (v) => shop.staff(u?.id ?? null, { name: String(v.name), phone: String(v.phone), role: v.role as Role, active: !!v.active }) });
  return <Page title={t('مين يشتغل معك؟', 'Your team')} actions={<Btn kind="main" onClick={() => f()}>{t('أضف موظفًا', 'Add employee')}</Btn>}><p className="mute">{t(`صاحب المحل: ${me!.name}`, `Owner: ${d(me!.name)}`)}</p><Grid rows={list} empty={<Empty title={t('أنت وحدك الآن', 'Just you for now')} body={t('أضف كاشيرًا ليؤكد الكوبونات بلا أن يرى حسابك.', 'Add a cashier to redeem coupons without seeing your account.')} />} cols={[{ k: 'n', label: t('الاسم', 'Name'), val: (u) => d(u.name) }, { k: 'p', label: t('الجوال', 'Mobile'), val: (u) => u.phone, cell: (u) => <span className="ltr">{u.phone}</span> }, { k: 'r', label: t('الدور', 'Role'), val: (u) => roleName(u.role) }, { k: 'a', label: t('الحالة', 'Status'), val: (u) => (u.active ? t('فعّال', 'Enabled') : t('موقوف', 'Disabled')), cell: (u) => <Badge tone={u.active ? 'good' : 'bad'}>{u.active ? t('فعّال', 'Enabled') : t('موقوف', 'Disabled')}</Badge> }]} actions={(u) => <><Btn sm onClick={() => f(u)}>{t('عدّل', 'Edit')}</Btn><Btn sm onClick={() => act(() => shop.staff(u.id, { name: u.name, phone: u.phone, role: u.role, active: !u.active }), u.active ? t('أُوقف الحساب', 'Account disabled') : t('فُعّل الحساب', 'Account enabled'))}>{u.active ? t('أوقف', 'Disable') : t('فعّل', 'Enable')}</Btn></>} /></Page>;
}
export function ShopSupport() {
  const { db, s } = useShop(), l = db.tickets.filter((k) => k.storeId === s.id);
  return <Page title={t('محتاج مساعدة؟', 'Need help?')} actions={<Btn kind="main" onClick={() => ui.form({ title: t('طلب جديد', 'New request'), fields: [{ k: 's', label: t('الموضوع', 'Subject'), req: true }, { k: 'b', label: t('التفاصيل', 'Details'), type: 'area', req: true }], submit: t('أرسل للإدارة', 'Send'), done: t('وصل طلبك', 'Request sent'), run: (v) => shop.request('support', String(v.s), String(v.b)) })}>{t('اكتب للإدارة', 'Write to management')}</Btn>}>{l.length ? <div className="lines">{l.map((k) => <div key={k.id} style={{ alignItems: 'start' }}><span className="grow"><h3>{d(k.subject)}</h3><p>{d(k.body)}</p>{k.replies.map((r) => <p key={r.at} className="tint" style={{ marginTop: 8, padding: 12 }}><b>{d(r.by)}:</b> {d(r.text)}</p>)}<span className="mute">{when(k.at)}</span></span><Badge tone={k.status === 'open' ? 'warn' : 'good'}>{k.status === 'open' ? t('مفتوح', 'Open') : t('انتهى', 'Closed')}</Badge></div>)}</div> : <Empty title={t('لا طلبات سابقة', 'No previous requests')} />}</Page>;
}

function ProfileProgress({store:s}:{store:Store}){
  const steps:[string,boolean][]=[
    [t('الاسم','Name'),!!s.name.ar.trim()],[t('الوصف','Description'),!!s.desc.ar.trim()],
    [t('الهاتف','Phone'),!!s.phone],[t('الدوام','Hours'),!!s.hours.open&&!!s.hours.close],
    [t('الشعار','Logo'),!!s.logo],[t('الغلاف','Cover'),!!s.cover]
  ];
  const todo=steps.filter(x=>!x[1]), percent=Math.round(100*(steps.length-todo.length)/steps.length);
  const title=t('اكتمال بيانات المحل','Store profile completeness');
  return <section className="card"><div className="row between"><b>{title} · {percent}%</b>
    <Btn sm onClick={()=>go('shop-store')}>{t('راجع بياناتي','Review profile')}</Btn></div>
    <progress className="progress-profile" aria-label={title} value={percent} max="100"/>
    {todo.length>0&&<p>{t('ينقصك','Missing')} · {todo.map(x=>x[0]).join(' · ')}</p>}</section>;
}
