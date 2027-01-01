import {describeCard} from '../domain/request';
import {cardState} from '../domain/selectors';
import {queryFor} from './requestSummary';
import {categoryFor,directory,matches as mapMatch,tourLink} from '../ui/tour/search';
import {demoServices,levelNames} from '../ui/tour/services';
import {slotFor} from '../ui/tour/tenants';
import { TourCover } from '../ui/TourCover';
import { Qr } from '../ui/Qr';
import { lazy, useContext, useEffect, useRef, useState } from 'react';
import { matchesText, searchStores, searchTerms } from '../domain/assistant';
import { couponState, DAY, discountOf, entitled, isOpen, productVisible, remaining } from '../domain/rules';
import { listedStores, todayOffers, visibleProducts } from '../domain/selectors';
import type { Coupon, Store } from '../domain/types';
import { d, date, daysAr, ils, left, n, norm, num, t, when } from '../i18n';
import { setSession } from '../data/store';
import { visitor } from '../data/visitorServices';
import { Art, Icon, isPhoto, litOf, MallModel, ShopFront } from '../ui/art';
import { act, ask, back, Badge, Btn, copy, Empty, go, saveFile, share, Tabs, ui, useKept } from '../ui/kit';
import { offerTag } from '../ui/labels';
import { Here, locate } from './places';
import { legsTo, WayPage } from './Way';
import { distance, defaultSpot, visitorSpot } from '../domain/selectors';
import { Peek, useV, Fav, OfferTile, zoom, StoreLine, ClaimBtn, justCut } from './visitorCards';

/* ---------- الدليل والمحل ---------- */
type Ask = (query: string) => void;
function Directory({ id, startAsk }: { id: string; startAsk: Ask }) {
  const { db, stores, mall, now, lvl } = useV(), [q, setQ] = useKept('q', ''), [cat, setCat] = useKept('cat', id.startsWith('cat-') ? id.slice(4) : ''), [open, setOpen] = useKept('open', false);
  const floors = db.floors.filter((f) => f.mallId === mall.id).sort((a, b) => a.level - b.level), [fl, setFl] = useKept('fl', '');
  const names=levelNames();
  const floorTabs=mall.id==='m1'?names.map((name,i)=>({id:floors.find(f=>f.level===i)?.id??'plan-'+i,name:t('الطابق '+name,name+' floor'),level:i})):floors.map(f=>({...f,name:n(f.name)}));
  const selectedLevel=floorTabs.find(f=>f.id===fl)?.level;
  const landmarks=mall.id==='m1'&&!open?[...directory,...demoServices()].filter(d=>(!fl||d.level===selectedLevel)&&(!cat||categoryFor(d)===cat)&&(!q||mapMatch(d,q))):[];
  const cats = db.categories.filter((c) => c.mallId === mall.id && c.active), kids = [cat, ...cats.filter((c) => c.parentId === cat).map((c) => c.id)];
  const list = (q ? searchStores(db, mall.id, q, now) : stores).filter((s) => (!cat || kids.includes(s.catId)) && (!fl || s.floorId === fl) && (!open || (entitled(db, s.id, 'profile', now) && isOpen(s, now)))).sort((a, b) => lvl(a.floorId) - lvl(b.floorId) || a.unit - b.unit), any = q || cat || fl || open;
  useEffect(() => { if (norm(q).length < 3) return; const x = setTimeout(() => visitor.search(q), 1200); return () => clearTimeout(x); }, [q]);
  return <div className="vw" style={{ paddingBottom: 40 }}><div className="row between" style={{ padding: '10px 0 16px' }}><h1>{t('وين بدك تروح؟', 'Where to?')}</h1>{mall.id === 'm1' && <Btn kind="dark" sm onClick={() => go('v-tour')}>{t('جولة ثلاثية الأبعاد', '3D tour')}</Btn>}</div><div className="two"><div><div className="say"><label className="vh" htmlFor="dq">{t('ابحث عن محل', 'Find a store')}</label><input id="dq" type="search" placeholder={t('اسم محل أو نوعه', 'Store name or type')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="floor-tabs" style={{ margin: '8px 0' }}><Tabs label={t('الطوابق', 'Floors')} value={fl} set={setFl} items={[['', t('كل الطوابق', 'All floors')], ...floorTabs.map((f) => [f.id, f.name] as [string, string])]} /></div>
    <details className="directory-filters"><summary>{t('تصفية المحلات','Filter stores')}{cat?' · '+n(cats.find(c=>c.id===cat)?.name):''}{open?' · '+t('مفتوح الآن','Open now'):''}</summary>
    <div className="picks" style={{ marginBottom: 14 }}>{cats.filter((c) => !c.parentId).map((c) => <button key={c.id} type="button" className="pick" aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? '' : c.id)}>{n(c.name)}</button>)}<button type="button" className="pick" aria-pressed={open} onClick={() => setOpen(!open)}>{t('مفتوح الآن', 'Open now')}</button>{any && <Btn sm kind="text" onClick={() => { setQ(''); setCat(''); setFl(''); setOpen(false); }}>{t('امسح التصفية', 'Clear filters')}</Btn>}</div>
    </details>
    {list.length ? <><p className="mute" role="status">{t(`عدد المحلات: ${list.length}`, `${list.length} stores`)}</p><div className="lines">{list.map((s) => <StoreLine key={s.id} s={s} />)}</div></> : landmarks.length ? null : <Empty title={t('ما لقينا محلًا بهذا الوصف', 'No matching stores')} body={t('جرّب كلمة أقصر، أو اسأل المساعد.', 'Try a shorter word, or ask the assistant.')} action={<Btn kind="dark" onClick={() => startAsk(q)}>{t('اسأل المساعد', 'Ask the assistant')}</Btn>} />}
    {landmarks.length>0&&<section className="lines" aria-label={t('وجهات الخريطة','Map locations')}><h3 style={{paddingBlock:14}}>{t('وجهات الخريطة','Map locations')} · {landmarks.length}</h3>
      {landmarks.map(d=><button key={tourLink(d.level,d.place)} className="row between" style={{width:'100%',paddingBlock:12,textAlign:'start',gap:10}} onClick={()=>go(tourLink(d.level,d.place))}><bdi>{d.title}</bdi><small>{names[d.level]} · {t('الخريطة','Map')}</small></button>)}
    </section>}</div>
    <div style={{ maxWidth: 480, justifySelf: 'center', width: '100%' }}>{mall.id==='m1'?<TourCover onOpen={() => go('v-tour')} floor={fl ? selectedLevel : list[0] && any ? lvl(list[0].floorId) : 1}/>: <MallModel lit={any ? litOf(list, lvl) : []} floor={fl ? lvl(fl) : list[0] && any ? lvl(list[0].floorId) : 1} />}</div></div></div>;
}
function Way({ s }: { s: Store }) {
  const { v, db, mall } = useV(), peek = useContext(Peek), spot = visitorSpot(db, v), from = spot ?? defaultSpot(db, mall.id);
  return <div className="col">{!peek && slotFor(s) && <Btn sm onClick={()=>go("v-tour-"+s.id)}>{t("شاهد الموقع على المجسّم","Show in 3D")}</Btn>}<ol className="steps">{from && legsTo(db, from, !!spot, s).map((l) => <li key={l.text}>{l.text}</li>)}</ol>{!peek && <div className="row"><Btn sm onClick={() => go(`v-way-${s.id}`)}>{t('شوف الطريق على المخطط', 'See the route on the plan')}</Btn><Here /></div>}</div>;
}
function StorePage({ id }: { id: string }) {
  const peek = useContext(Peek);
  const { db, stores, offers, v, now, flo, lvl, mall } = useV(), s = stores.find((x) => x.id === id);
  const seen = useRef(''); useEffect(() => { if (s && !peek && seen.current !== s.id) { seen.current = s.id; visitor.open('store', s.id); } }, [s, peek]);
  if (!s) return <div className="vw"><Empty title={t('هذا المحل غير موجود', 'Store not found')} action={<Btn onClick={() => go('v-stores')}>{t('كل المحلات', 'All stores')}</Btn>} /></div>;
  const pro = entitled(db, s.id, 'profile', now), mine = offers.filter((o) => o.storeId === s.id), prods = visibleProducts(db, mall.id, now).filter((p) => p.storeId === s.id), closed = s.closedUntil && s.closedUntil > now;
  return <><div className="vw" style={{ paddingBottom: 26 }}>{!peek && <Btn kind="text" sm onClick={() => back('v-stores')}>{t('كل المحلات', 'All stores')}</Btn>}<div className="two" style={{ alignItems: 'center' }}><div className="col"><h1>{n(s.name)}</h1>{pro && n(s.desc) && <p style={{ fontSize: 18, maxWidth: '44ch' }}>{n(s.desc)}</p>}<div className="row"><Badge tone="dark">{n(flo(s.floorId)?.name)}</Badge>{pro && <Badge tone={isOpen(s, now) ? 'good' : 'bad'}>{isOpen(s, now) ? t('مفتوح الآن', 'Open now') : closed ? t('مغلق مؤقتًا', 'Temporarily closed') : t('مغلق الآن', 'Closed now')}</Badge>}</div>{pro && <p className="mute">{closed ? d(s.closedNote) : <>{t('يوميًا', 'Daily')} <span className="ltr">{s.hours.open}–{s.hours.close}</span>{t('، الجمعة', ', Friday')} <span className="ltr">{s.hours.friOpen}–{s.hours.friClose}</span></>}{s.phone && <> · <span className="ltr">{s.phone}</span></>}</p>}
      <div className="row">{pro && mall.flags.favorites && <span style={{ background: 'var(--paper)' }}><Fav kind="favStores" id={s.id} on={v.favStores.includes(s.id)} /></span>}<Btn sm onClick={() => share(n(s.name), `v-store-${s.id}`)}>{t('شارك المحل', 'Share store')}</Btn></div></div>
      <div style={{ maxWidth: 460, justifySelf: 'center', width: '100%' }}>{pro ? s.cover ? <img src={s.cover} alt={n(s.name)} style={{ width: '100%', aspectRatio: '4/3', objectFit: 'cover' }} /> : <ShopFront name={n(s.name)} color={s.color} dim={!isOpen(s, now)} items={prods.map((p) => p.image)} /> : <MallModel lit={litOf([s], lvl)} floor={lvl(s.floorId)} />}</div></div></div>
    <section className="sec wine on-wine"><div className="vw cols"><div><h2 style={{ marginBottom: 14 }}>{t('كيف توصل', 'How to get there')}</h2><Way s={s} /></div>{pro ? <div style={{ gridColumn: prods.length + mine.length > 1 ? 'span 1' : undefined }}><h2 style={{ marginBottom: 14 }}>{t('عروضه الآن', 'Offers now')}</h2>{mine.length ? <div className="tiles">{mine.map((o) => <OfferTile key={o.id} o={o} db={db} />)}</div> : <p className="mute">{t('لا عروض الآن.', 'No offers right now.')}</p>}</div> : <p className="mute" style={{ alignSelf: 'center' }}>{t('هذا المحل مسجل في الدليل بالاسم والموقع فقط.', 'This store is listed by name and location only.')}</p>}</div></section>
    {pro && prods.length > 0 && <section className="sec paper"><div className="vw"><h2 style={{ marginBottom: 14 }}>{t('منتجاته', 'Products')}</h2><div className="lines">{prods.map((p) => <div key={p.id}><button type="button" className="grow row" style={{ flexWrap: 'nowrap' }} onClick={() => go(`v-product-${p.id}`)}><span style={{ width: 80, height: 56, overflow: 'hidden', flex: 'none' }}><Art k={p.image} w={80} /></span><span><h3>{n(p.name)}</h3>{p.stock === 'out' && <Badge>{t('خلص اليوم', 'Out of stock')}</Badge>}</span></button><b className="d n" style={{ fontSize: 26 }}>{num(p.price, 2)}</b>{mall.flags.favorites && <Fav kind="favProducts" id={p.id} on={v.favProducts.includes(p.id)} />}</div>)}</div></div></section>}</>;
}

/* ---------- العروض ---------- */
function OfferFilters({children,count,total,clear}:{children:React.ReactNode;count:number;total:number;clear:()=>void}) {
  const sheet=useRef<HTMLDialogElement>(null);
  const [mobile,setMobile]=useState(()=>matchMedia('(max-width:760px)').matches);
  useEffect(()=>{
    const media=matchMedia('(max-width:760px)');
    const resize=()=>setMobile(media.matches);
    media.addEventListener('change',resize);
    return ()=>media.removeEventListener('change',resize);
  },[]);
  if(!mobile)return children;
  return <>
    <button type="button" className="pick open-filters" aria-haspopup="dialog" aria-pressed={count>0}
      onClick={()=>sheet.current?.showModal()}>{t('تصفية','Filters')}{count>0?' · '+count:''}</button>
    <dialog className="offer-sheet" ref={sheet} aria-labelledby="filter-heading" onClick={e=>{
      if(e.target===sheet.current&&e.clientY<e.currentTarget.getBoundingClientRect().top)sheet.current.close();
    }}>
      <div className="row between"><h2 id="filter-heading">{t('تصفية وترتيب','Filter and sort')}</h2>
        <button type="button" className="ib" aria-label={t('أغلق','Close')} onClick={()=>sheet.current?.close()}>×</button>
      </div>
      {children}
      <div className="row sheet-actions">
        <Btn kind="main" onClick={()=>sheet.current?.close()}>{t(`عرض النتائج (${total})`,`Show results (${total})`)}</Btn>
        <Btn onClick={clear}>{t('مسح الفلاتر','Clear filters')}</Btn>
      </div>
    </dialog>
  </>;
}
type CompareKind='offer'|'product';
function Compare({kind,first,scope}:{kind:CompareKind;first?:string;scope?:string[]}){
  const {db,offers,mall,now,flo}=useV();
  const pool=kind==='offer'
    ? offers.filter(o=>!scope||scope.includes(o.id)).map(o=>({
      id:o.id,name:n(o.title),image:o.image,store:o.storeId,price:o.after,before:o.before,
      note:left(o.end,now),terms:n(o.terms)
    }))
    : visibleProducts(db,mall.id,now).map(p=>{
      const best=offers.filter(o=>o.productId===p.id).sort((a,b)=>a.after-b.after)[0];
      return {id:p.id,name:n(p.name),image:p.image,store:p.storeId,price:best?.after??p.price,before:p.price,
        note:p.stock!=='in'?t('غير متوفر','Out of stock'):best?t('يتطلب كوبونًا','Coupon required'):t('متوفر','In stock'),terms:n(best?.terms)};
    });
  const categories=new Map(db.stores.map(s=>[s.id,s.catId]));
  const category=(id?:string)=>categories.get(pool.find(r=>r.id===id)?.store??'');
  const groups=new Map<string,string[]>();
  for(const item of pool){
    const cat=categories.get(item.store);
    if(cat)groups.set(cat,[...(groups.get(cat)??[]),item.id]);
  }
  const rows=pool.filter(r=>{
    const cat=categories.get(r.store);
    return cat && (groups.get(cat)?.length??0)>1 && (!first || cat===category(first));
  });
  const partner=(id?:string)=>groups.get(category(id)??'')?.find(x=>x!==id);
  const [ids,setIds]=useState(()=>{const a=first??rows[0]?.id;return [a,partner(a)];});
  const select=(index:number,id:string)=>setIds(([a,b])=>index?[a,id]:[id,category(id)===category(b)?b:partner(id)]);
  if(rows.length<2)return <p role="status">{t('ما في خيارين متاحين للمقارنة حاليًا.','Two available items are needed to compare.')}</p>;
  const visit=(path:string)=>{ui.closeAll();go(path);};
  return <div className="compare-pair">{ids.map((id,i)=>{
    const row=rows.find(r=>r.id===id),store=db.stores.find(s=>s.id===row?.store);
    return <div key={i} className="compare-item">
      <label>{i?t('الخيار الثاني','Second item'):t('الخيار الأول','First item')}
        <select className="inp" value={row?id:''} onChange={e=>select(i,e.target.value)}>
          {!row&&<option value="">{t('اختر بديلًا','Pick another')}</option>}
          {rows.filter(r=>r.id!==ids[1-i] && (!i || category(r.id)===category(ids[0]))).map(r=><option key={r.id} value={r.id}>{r.name} · {n(db.stores.find(s=>s.id===r.store)?.name)}</option>)}
        </select>
      </label>
      {row&&store?<><div className="compare-art">{isPhoto(row.image)?<img src={row.image} alt=""/>:<Art k={row.image} w={180}/>}</div>
        <h3>{row.name}</h3><b>{n(store.name)}</b><span>{n(flo(store.floorId)?.name)}</span>
        <strong className="compare-price">{ils(row.price)}</strong>
        <span>{row.before>row.price?<><s>{ils(row.before)}</s> · {t('وفّر','Save')} {ils(row.before-row.price)}</>:t('سعر عادي','Regular price')}</span>
        <p>{row.note}</p><small>{row.terms}</small>
        <Btn sm kind="main" onClick={()=>visit('v-'+kind+'-'+row.id)}>{t('التفاصيل','Details')}</Btn>
        <Btn sm onClick={()=>visit('v-way-'+store.id)}>{t('الاتجاهات','Directions')}</Btn>
      </>:<p role="status">{t('لم يعد متاحًا','No longer available')}</p>}
    </div>;
  })}</div>;
}
function CompareButton(props:{kind:CompareKind;first?:string;scope?:string[]}){
  const label=props.kind==='offer'?t('قارن عرضين','Compare offers'):t('قارن منتجين','Compare products');
  return <Btn sm onClick={()=>ui.show(label,<Compare {...props}/>,{wide:true})}>{label}</Btn>;
}

function Offers() {
  const { db, offers, mall, now, v } = useV(), [query, setQuery] = useKept('query', ''), [tab, setTab] = useKept<'all' | 'today' | 'soon'>('tab', 'all'), [cat, setCat] = useKept('cat', ''), [max, setMax] = useKept('max', ''), [disc, setDisc] = useKept('disc', ''), [selection, setSort] = useKept('sort', 'new'), today = new Set(todayOffers(db, mall.id, now).map((o) => o.id));
  const [floor,setFloor] = useKept('floor',''), [open,setOpen] = useKept('open',false);
  const spot = visitorSpot(db,v);
  const sort = selection==='near' && !spot ? 'new' : selection;
  if (sort!==selection) setSort(sort);
  const terms = searchTerms(query);
  const stores = new Map(db.stores.filter(s => s.mallId === mall.id).map(s => [s.id, s]));
  const list = offers.filter(o => {
    const store = stores.get(o.storeId);
    if (!store || (floor && floor!==store.floorId) || (open && !isOpen(store,now))) return false;
    if (tab === 'today' && !today.has(o.id)) return false;
    if (tab === 'soon' && o.end - now >= 3 * DAY) return false;
    if (cat && store?.catId !== cat) return false;
    if ((max && o.after > Number(max)) || (disc && discountOf(o) < Number(disc))) return false;
    if (!terms.length) return true;
    const text = norm([o.title.ar, o.title.en, store?.name.ar, store?.name.en].join(' '));
    return terms.every(term => matchesText(text,term));
  });
  list.sort((a, b) => ({ new: b.start - a.start, price: a.after - b.after, disc: discountOf(b) - discountOf(a), end: a.end - b.end })[sort] ?? 0);
  if (sort==='near' && spot) list.sort((a,b)=>distance(db,spot,stores.get(a.storeId)!)-distance(db,spot,stores.get(b.storeId)!));
  const suggestion=!list.length && terms.length>1?offers.find(o=>terms.some(w=>matchesText(norm(o.title.ar+' '+o.title.en),w))):undefined;
  const count=[cat,max,disc,floor,sort!=='new'&&sort!=='near'].filter(Boolean).length;
  const any = floor || open || query || cat || max || disc || tab !== 'all' || sort !== 'new';
  const reset = () => { setFloor(''); setOpen(false); setQuery(''); setTab('all'); setCat(''); setMax(''); setDisc(''); setSort('new'); };
  const S = ({ id, l, v, set, o }: { id: string; l: string; v: string; set: (x: string) => void; o: [string, string][] }) => <div className="f" style={{ flex: '1 1 140px', maxWidth: 220 }}><label htmlFor={id} style={{ fontSize: 14 }}>{l}</label><select id={id} className="inp" value={v} onChange={(e) => set(e.target.value)}>{o.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></div>;
  return <div className="vw offer-browser" style={{ paddingBottom: 44 }}>
    <div className="offer-heading"><h1>{t('شو عليه خصم؟', "What's on offer?")}</h1>
      <div className="offer-search">
        <Icon k="search" s={20} />
        <input id="offer-search" type="search" autoComplete="off" value={query}
          aria-label={t('ابحث باسم العرض أو المحل', 'Search by offer or store')}
          placeholder={t('ابحث باسم العرض أو المحل', 'Search by offer or store')}
          onChange={e => setQuery(e.target.value)} />
        {query && <button type="button" className="ib" aria-label={t('مسح البحث', 'Clear search')}
          onClick={() => { setQuery(''); document.getElementById('offer-search')?.focus(); }}><Icon k="x" s={18} /></button>}
      </div>
    </div>
    <Tabs label={t('العروض', 'Offers')} value={tab} set={setTab} items={[['all', t('كل العروض', 'All offers')], ['today', t('اليوم', 'Today')], ['soon', t('تنتهي قريبًا', 'Ending soon')]]} />
    <div className="row nearby">
      <button className="pick" type="button" aria-pressed={open} onClick={()=>setOpen(!open)}>{t('مفتوح الآن','Open now')}</button>
      <button className="pick" type="button" aria-pressed={!!spot&&sort==='near'} onClick={()=>spot?setSort(sort==='near'?'new':'near'):locate(()=>setSort('near'))}>{t('بالقرب مني','Near me')}</button>
      <OfferFilters total={list.length} count={count} clear={()=>{setCat('');setMax('');setDisc('');setFloor('');setSort('new');}}>
      <div className="tools">{S({ id: 'oc', l: t('التصنيف', 'Category'), v: cat, set: setCat, o: [['', t('الكل', 'All')], ...db.categories.filter((c) => c.mallId === mall.id && c.active).map((c) => [c.id, n(c.name)] as [string, string])] })}{S({ id: 'op', l: t('السعر', 'Price'), v: max, set: setMax, o: [['', t('أي سعر', 'Any')], ['30', t('حتى 30', 'Up to 30')], ['80', t('حتى 80', 'Up to 80')], ['200', t('حتى 200', 'Up to 200')]] })}{S({ id: 'od', l: t('الخصم', 'Discount'), v: disc, set: setDisc, o: [['', t('أي خصم', 'Any')], ['20', t('20% أو أكثر', '20%+')], ['40', t('40% أو أكثر', '40%+')]] })}{S({ id: 'os', l: t('الترتيب', 'Sort'), v: sort, set: setSort, o: [['new', t('الأحدث', 'Newest')], ['price', t('الأرخص', 'Cheapest')], ['disc', t('أعلى خصم', 'Biggest discount')], ['end', t('ينتهي أولًا', 'Ending first')],...(spot ? [['near',t('بالقرب مني','Near me')] as [string,string]]:[])] })}
      {S({id:'floor-filter',l:t('الطابق','Floor'),v:floor,set:setFloor,o:[['',t('كل الطوابق','All floors')],...db.floors.filter(f=>f.mallId===mall.id).map(f=>[f.id,n(f.name)] as [string,string])]})}
      </div>
      </OfferFilters>
      {sort==='near' && spot && <Here/>}
    </div>
    <div className="row between offer-count">
      <span role="status">{t(`عدد العروض: ${list.length}`, `Offers: ${list.length}`)}</span>
      {list.length>1&&<CompareButton kind="offer" scope={list.map(o=>o.id)}/>}
      {any && <button type="button" className="reset-offers"  onClick={reset}>{t('مسح الكل', 'Reset all')}</button>}
    </div>
    {list.length ? <div className="tiles">{list.map((o) => <OfferTile key={o.id} o={o} db={db} saved={mall.flags.favorites ? v.favOffers.includes(o.id) : undefined} />)}</div> : <div className="offers-empty"><Empty
      title={any ? t('ما لقينا عروض مطابقة', 'No matching offers') : t('لا عروض الآن', 'No offers right now')}
      body={any ? t('جرّب اسمًا آخر أو غيّر التصفية.', 'Try a different name or change the filters.') : t('تظهر العروض الجديدة هنا عند نشرها.', 'New offers will appear here.')}
      action={<div className="row">{query && (floor||open||cat||max||disc||tab!=='all') && <Btn onClick={()=>{reset();setQuery(query);}}>{t('نفس البحث بدون فلاتر','Keep search, remove filters')}</Btn>}
      {suggestion&&<Btn onClick={()=>{reset();setQuery(n(suggestion.title));}}>
        {t('جرّب','Try')} {n(suggestion.title)}
      </Btn>}
      <Btn onClick={() => go('v-stores',{q:terms.join(' ')})}>{t('تصفّح الدليل', 'Browse directory')}</Btn></div>} /></div>}</div>;
}
function OfferPage({ id }: { id: string }) {
  const { db, offers, v, now, flo, mall } = useV(), o = offers.find((x) => x.id === id), seen = useRef('');
  useEffect(() => { if (o && seen.current !== o.id) { seen.current = o.id; visitor.open('offer', o.id); } }, [o]);
  if (!o) { const near = offers.slice(0, 4); return <div className="vw" style={{ paddingBottom: 40 }}><h1 style={{ padding: '20px 0' }}>{t('خلص العرض', 'This offer has ended')}</h1><p style={{ marginBottom: 18 }}>{t('لم يعد متاحًا. هذه عروض شغالة الآن:', 'It is no longer available. These are live now:')}</p><div className="tiles">{near.map((x) => <OfferTile key={x.id} o={x} db={db} />)}</div></div>; }
  const s = db.stores.find((x) => x.id === o.storeId)!, r = remaining(db, o), prod = visibleProducts(db, mall.id, now).find((p) => p.id === o.productId);
  return <><div className="vw" style={{ paddingBottom: 22 }}><Btn kind="text" sm onClick={() => back('v-offers')}>{t('كل العروض', 'All offers')}</Btn>{offers.length>1&&<CompareButton kind="offer" first={id}/>}<div className="two" style={{ alignItems: 'center' }}><div className="col"><Badge tone="bad">{offerTag(o)}</Badge><h1>{n(o.title)}</h1><button type="button" style={{ textDecoration: 'underline', textUnderlineOffset: 5, fontSize: 18, minHeight: 44 }} onClick={() => go(`v-store-${s.id}`)}>{n(s.name)}{t('، ', ', ')}{n(flo(s.floorId)?.name)}</button></div><div className="offer-visual" data-hero>{isPhoto(o.image) ? <img src={o.image} alt={n(o.title)} style={{ maxHeight: 270, maxWidth: '100%' }} /> : <Art k={o.image} w={360} />}</div></div></div>
    <section className="sec wine on-wine offer-actions" style={{ minHeight: '40vh' }}><div className="vw cols"><div className="col" style={{ gap: 18 }}><div className="row" style={{ alignItems: 'end' }}><span className="price n" style={{ fontSize: 88, color: 'var(--yellow)' }}>{num(o.after, 2)}</span><span>{o.before > o.after && <span className="was n">{num(o.before, 2)}</span>}<br />{t('شيكل', 'ILS')}</span></div><ClaimBtn id={o.id} /><div className="row">{mall.flags.favorites && <Fav kind="favOffers" id={o.id} on={v.favOffers.includes(o.id)} />}<Btn sm onClick={() => share(`${n(o.title)}${t('، ', ', ')}${ils(o.after)}`, `v-offer-${o.id}`)}>{t('شارك العرض', 'Share offer')}</Btn>{prod && <Btn sm onClick={() => go(`v-product-${prod.id}`)}>{t('تفاصيل المنتج', 'Product details')}</Btn>}</div></div>
      <div><dl className="kv"><dt>{t('ينتهي', 'Ends')}</dt><dd>{when(o.end)}{t('، ', ', ')}{left(o.end, now)}</dd><dt>{t('بقي من الكوبونات', 'Coupons left')}</dt><dd className="n">{r}</dd><dt>{t('لكل زائر', 'Per visitor')}</dt><dd className="n">{o.perVisitor}</dd>{n(o.terms) && <><dt>{t('الشروط', 'Terms')}</dt><dd>{n(o.terms)}</dd></>}</dl><h2 style={{ margin: '24px 0 12px' }}>{t('كيف توصل', 'How to get there')}</h2><Way s={s} /></div></div></section></>;
}

/* ---------- المنتج والفعالية ---------- */
function ProductPage({ id }: { id: string }) {
  const { db, mall, now, v, flo, offers } = useV(), p = visibleProducts(db, mall.id, now).find((x) => x.id === id), old = db.products.find((x) => x.id === id), s = db.stores.find((x) => x.id === (p ?? old)?.storeId), rel = offers.filter((o) => o.productId === id || o.storeId === p?.storeId);
  if (!p || !s) return <div className="vw"><Empty title={t('هذا المنتج غير معروض الآن', 'This product is not listed now')} body={t('قد يكون المحل أوقفه أو غيّره.', 'The store may have paused or changed it.')} action={<div className="row">{s && listedStores(db, mall.id).some((x) => x.id === s.id) && <Btn kind="dark" onClick={() => go(`v-store-${s.id}`)}>{n(s.name)}</Btn>}<Btn onClick={() => go('v-stores')}>{t('تصفّح الدليل', 'Browse directory')}</Btn></div>} /></div>;
  const best = offers.filter((o) => o.productId === id).sort((a, b) => a.after - b.after)[0];
  return <><div className="vw" style={{ paddingBottom: 24 }}><Btn kind="text" sm onClick={() => back(`v-store-${s.id}`)}>{t('رجوع','Back')}</Btn>
    <Btn sm kind="text" onClick={()=>go('v-store-'+s.id)}>{n(s.name)}</Btn>
    <Btn sm kind="text" onClick={()=>go('v-way-'+s.id)}>{t('الاتجاهات','Directions')}</Btn><div className="two" style={{ alignItems: 'center' }}><div className="col"><h1>{n(p.name)}</h1><div className="row"><Badge tone={p.stock === 'in' ? 'good' : 'bad'}>{p.stock === 'in' ? t('متوفر الآن', 'In stock') : t('خلص اليوم', 'Out of stock')}</Badge><Badge tone="dark">{n(db.categories.find((c) => c.id === p.catId)?.name)}</Badge></div><p className="price n" style={{ fontSize: 76 }}>{num(best?.after ?? p.price, 2)}<small>{t('شيكل', 'ILS')} {best && best.after < p.price && <s>{num(p.price, 2)}</s>}</small></p>{best && <p style={{ fontWeight: 600 }}>{t('بسعر العرض الحالي. تحتاج كوبونًا.', 'With the current offer. You need a coupon.')}</p>}<div className="row">{best && p.stock === 'in' && <Btn kind="main" onClick={() => go(`v-offer-${best.id}`)}>{t('شوف العرض', 'See the offer')}</Btn>}{mall.flags.favorites && <Fav kind="favProducts" id={p.id} on={v.favProducts.includes(p.id)} />}<Btn sm onClick={() => share(n(p.name), `v-product-${p.id}`)}>{t('شارك المنتج', 'Share product')}</Btn>{visibleProducts(db,mall.id,now).length>1&&<CompareButton kind="product" first={id}/>}</div></div><button type="button" data-hero style={{ minHeight: 240, display: 'grid', placeItems: 'center', overflow: 'hidden' }} aria-label={t('كبّر الصورة', 'Enlarge image')} onClick={() => zoom(p.image, n(p.name))}>{isPhoto(p.image) ? <img src={p.image} alt={n(p.name)} style={{ maxHeight: 300, maxWidth: '100%' }} /> : <Art k={p.image} w={340} alt={n(p.name)} />}</button></div></div>
    <section className="sec wine on-wine"><div className="vw cols"><div><h2 style={{ marginBottom: 12 }}>{t('عند مين؟', 'Sold by')}</h2><button type="button" className="li row between" style={{ width: '100%' }} onClick={() => go(`v-store-${s.id}`)}><span><h3>{n(s.name)}</h3><span className="mute">{n(flo(s.floorId)?.name)}</span></span><Badge tone={isOpen(s, now) ? 'good' : ''}>{isOpen(s, now) ? t('مفتوح', 'Open') : t('مغلق', 'Closed')}</Badge></button><h2 style={{ margin: '24px 0 12px' }}>{t('كيف توصل', 'How to get there')}</h2><Way s={s} /></div><div><h2 style={{ marginBottom: 12 }}>{t('عروض مرتبطة', 'Related offers')}</h2>{rel.length ? <div className="tiles">{rel.slice(0, 4).map((o) => <OfferTile key={o.id} o={o} db={db} />)}</div> : <p className="mute">{t('لا عروض الآن.', 'No offers right now.')}</p>}</div></div></section></>;
}
function EventPage({ id }: { id: string }) {
  const { db, mall, now, flo, stores } = useV(), e = db.events.find((x) => x.id === id && x.mallId === mall.id && x.active && mall.flags.events);
  if (!e) return <div className="vw"><Empty title={t('هذه الفعالية غير متاحة', 'This event is not available')} action={<Btn onClick={() => go('v-home')}>{t('الرئيسية', 'Home')}</Btn>} /></div>;
  const near = stores.filter((s) => s.floorId === e.floorId && entitled(db, s.id, 'profile', now)).slice(0, 4), st = e.end <= now ? t('انتهت', 'Ended') : e.start <= now ? t('شغّالة الآن', 'On now') : left(e.start, now).replace('باقي', 'بعد').replace(' left', ' to go');
  return <><div className="vw" style={{ paddingBottom: 26 }}><Btn kind="text" sm onClick={() => back('v-home')}>{t('الرئيسية', 'Home')}</Btn><div className="two" style={{ alignItems: 'center' }}><div className="col"><Badge tone={e.end <= now ? '' : 'dark'}>{st}</Badge><h1>{n(e.title)}</h1><p style={{ fontSize: 18 }}>{n(e.desc)}</p><dl className="kv"><dt>{t('تبدأ', 'Starts')}</dt><dd>{when(e.start)}</dd><dt>{t('تنتهي', 'Ends')}</dt><dd>{when(e.end)}</dd><dt>{t('المكان', 'Place')}</dt><dd>{n(flo(e.floorId)?.name)}</dd></dl><div className="row"><Btn sm onClick={() => share(n(e.title), `v-event-${e.id}`)}>{t('شارك الفعالية', 'Share event')}</Btn></div></div><div style={{ maxWidth: 400, justifySelf: 'center', width: '100%' }}><MallModel floor={flo(e.floorId)?.level ?? 0} lit={litOf(near, (x) => flo(x)?.level ?? 0)} /></div></div></div>{near.length > 0 && <section className="sec wine on-wine"><div className="vw"><h2 style={{ marginBottom: 12 }}>{t('محلات في نفس الطابق', 'Stores on the same floor')}</h2><div className="picks">{near.map((s) => <Btn key={s.id} sm onClick={() => go(`v-store-${s.id}`)}>{n(s.name)}</Btn>)}</div></div></section>}</>;
}
/* ---------- سجل المحادثات ---------- */
function History() {
  const {db,session,v,mall,now}=useV();
  const [term,search]=useState('');
  const rows=db.convs.filter(c=>c.visitorId===session.visitorId && c.mallId===mall.id && c.msgs.length)
    .filter(c=>c.msgs.some(m=>norm(m.text).includes(norm(term))) || (c.ctx && norm(queryFor(c.ctx)).includes(norm(term))))
    .sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||b.msgs.at(-1)!.at-a.msgs.at(-1)!.at);
  return <div className="vw history-page">
    <Btn kind="text" sm onClick={()=>back('v-chat')}>{t('المساعد','Assistant')}</Btn>
    <h1>{t('شو حكينا قبل؟','Your past chats')}</h1>
    <input type="search" className="inp history-search" value={term} onChange={e=>search(e.target.value)}
      aria-label={t('ابحث في المحادثات','Search chats')} placeholder={t('ابحث عن طلب أو محل…','Find a request or shop…')}/>
    {!rows.length&&<p>{term?t('ما لقيت محادثة مطابقة','No matching chats'):t('محادثاتك رح تظهر هون','Your chats will appear here')}</p>}
    {rows.map(c=>{
      const q=c.msgs.find(m=>m.me)?.text??'';
      const summary=c.ctx?queryFor(c.ctx):'';
      const changed=c.msgs.some(m=>m.cards.some(card=>{
        const price=describeCard(db,mall.id,card,now,c.visitorId)?.price;
        return cardState(db,card,now,c.visitorId)!=='ok'||(card.quoted!==undefined&&price!==card.quoted);
      }));
      return <section className="history-row" key={c.id}>
        <div className="row between">
          <small>{when(c.msgs.at(-1)!.at)} · {c.id===v.convId?t('مفتوحة الآن','Open now'):t(c.msgs.length+' رسائل',c.msgs.length+' messages')}</small>
          <button className="history-pin pick" aria-pressed={!!c.pinned} onClick={()=>visitor.pinChat(c.id)}>
            {c.pinned?t('إلغاء التثبيت','Unpin'):t('تثبيت','Pin')}
          </button>
        </div>
        <h3 dir="auto">{q}</h3>
        {summary && summary!==q && <p dir="auto">{summary}</p>}
        {changed&&<Badge>{t('تغيّر السعر أو التوفّر','Price or availability changed')}</Badge>}
        <div className="row">
          <Btn sm kind="dark" label={t('كمّل: '+q,'Resume: '+q)} onClick={()=>act(()=>{visitor.resume(c.id);go('v-chat')})}>{t('كمّل','Resume')}</Btn>
          <Btn sm label={t('احذف: '+q,'Delete: '+q)} onClick={()=>ask({title:t('تحذف هذه المحادثة؟','Delete this chat?'),body:t('لن تستطيع إرجاعها.','This cannot be undone.'),yes:t('احذف','Delete')},()=>visitor.dropChat(c.id),t('حُذفت المحادثة','Chat deleted'))}>{t('احذف','Delete')}</Btn>
        </div>
      </section>;
    })}
  </div>;
}
/** للتاجر والإدارة: صفحة المحل كما يراها الزائر الآن، بنفس القواعد */
export const StorePeek = ({ id }: { id: string }) => <Peek.Provider value><div className="peek" onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button,a')) { e.preventDefault(); e.stopPropagation(); ui.toast(t('هذه معاينة فقط', 'Preview only')); } }}><StorePage id={id} /></div></Peek.Provider>;

/* ---------- الكوبونات ---------- */
function Coupons({ id }: { id: string }) {
  const { db, session, now, mall } = useV(), [tab, setTab] = useKept<'ready' | 'used' | 'expired'>('tab', 'ready');
  const all = db.coupons.filter((c) => c.visitorId === session.visitorId && c.mallId === mall.id), one = all.find((c) => c.id === id);
  if (one) return <CouponPage c={one} />;
  const list = all.filter((c) => { const s = couponState(c, now); return tab === 'expired' ? s === 'expired' || s === 'cancelled' : s === tab; });
  return <div className="vw" style={{ paddingBottom: 44, maxWidth: 860 }}><h1 style={{ padding: '10px 0 8px' }}>{t('كوبوناتي', 'My coupons')}</h1><Tabs label={t('الكوبونات', 'Coupons')} value={tab} set={setTab} items={[['ready', t('جاهزة', 'Ready')], ['used', t('استخدمتها', 'Used')], ['expired', t('انتهت', 'Expired')]]} />{list.length ? <div className="lines" style={{ marginTop: 12 }}>{list.map((c) => { const o = db.offers.find((x) => x.id === c.offerId); return <button type="button" className="li" key={c.id} onClick={() => go(`v-coupons-${c.id}`)}><span style={{ width: 80, flex: 'none' }}><Art k={o?.image ?? 'gift'} w={80} /></span><span className="grow"><h3>{n(o?.title)}</h3><span className="mute">{n(db.stores.find((s) => s.id === c.storeId)?.name)}{t('، ', ', ')}{tab === 'ready' ? left(c.expiresAt, now) : tab === 'used' ? when(c.redeemedAt!) : date(c.expiresAt)}</span></span><b className="d ltr" style={{ fontSize: 24 }}>{c.code}</b></button>; })}</div> : <Empty title={tab === 'ready' ? t('ما معك كوبونات بعد', 'No coupons yet') : t('لا شيء هنا', 'Nothing here')} body={tab === 'ready' ? t('خذ كوبونًا من أي عرض، وتلاقيه هون.', 'Claim one from any offer and find it here.') : undefined} action={<Btn kind="dark" onClick={() => go('v-offers')}>{t('شوف العروض', 'See offers')}</Btn>} />}</div>;
}
function LargeCode({id}:{id:string}) {
  const {db,session,mall,now}=useV();
  const c=db.coupons.find(x=>x.id===id&&x.visitorId===session.visitorId&&x.mallId===mall.id);
  if(!c||couponState(c,now)!=='ready') return <p role="status">{t('الكوبون لم يعد متاحًا','Coupon no longer available')}</p>;
  return <div className="qr-big"><Qr text={`ICON:${c.mallId}:${c.code}`} size={340}/><bdi dir="ltr">{c.code}</bdi><span>{ils(c.price)}</span></div>;
}
function CouponPage({ c }: { c: Coupon }) {
  const { db, now, flo } = useV(), [, tick] = useState(0), [born] = useState(() => justCut(c.id)), [first] = useState(() => couponState(c, now)), o = db.offers.find((x) => x.id === c.offerId), s = db.stores.find((x) => x.id === c.storeId)!, st = couponState(c, now), ms = Math.max(0, c.expiresAt - now);
  useEffect(() => { const x = setInterval(() => tick((k) => k + 1), 1000); return () => clearInterval(x); }, []);
  const d = Math.floor(ms / DAY), p = (x: number) => String(Math.floor(x)).padStart(2, '0'), clock = `${p((ms / 36e5) % 24)}:${p((ms / 6e4) % 60)}:${p((ms / 1e3) % 60)}`;
  const head = { ready: t('فرجيه للكاشير', 'Show the cashier'), used: t('صحتين! استخدمته', 'Used. Enjoy!'), expired: t('خلص العرض', 'Expired'), cancelled: t('ألغيته', 'Cancelled') }[st];
  return <div style={{ background: st === 'ready' ? 'var(--red)' : 'var(--mint)', color: 'var(--ink)', minHeight: 'calc(100dvh - 134px)' }}><div className="vw" style={{ maxWidth: 620, paddingBlock: '8px 40px' }}><Btn kind="text" sm onClick={() => back('v-coupons')}>{t('كوبوناتي', 'My coupons')}</Btn><h1 style={{ margin: '4px 0 18px' }}>{head}</h1><div className={born ? 'cut' : undefined} style={{ position: 'relative' }}><div className="ticket"><div className="row between"><div><span className="mute">{t('رقم الكوبون', 'Coupon code')}</span><div className="d ltr" style={{ fontSize: 'clamp(40px,12vw,64px)', textDecoration: st === 'ready' ? undefined : 'line-through' }}>{c.code}</div></div>{st==='ready' && <button className="qr-zoom" type="button" onClick={()=>ui.show(head,<LargeCode id={c.id}/>)}><Qr text={`ICON:${c.mallId}:${c.code}`} size={150}/>{t('كبّر الرمز','Enlarge QR')}</button>}</div>{st === 'used' && <span className={`stamp ${first === 'used' ? '' : 'hit'}`} aria-hidden="true">{t('استُخدم', 'USED')}</span>}</div>
    <div className="ticket" style={{ borderBottom: 0 }}><div className="row between" style={{ alignItems: 'end' }}><div className="grow"><h2>{n(o?.title)}</h2><p className="mute">{n(s.name)}{t('، ', ', ')}{n(flo(s.floorId)?.name)}</p></div><span className="price n" style={{ fontSize: 62 }}>{num(c.price, 2)}<small>{t('شيكل', 'ILS')}</small></span></div></div></div>
    <p style={{ margin: '16px 0', fontWeight: 600 }} className="n">{st === 'ready' ? <>{t('ينتهي بعد', 'Ends in')} {d > 0 && t(`${daysAr(d)} و`, `${d}d `)}<span className="ltr">{clock}</span></> : st === 'used' ? when(c.redeemedAt!) : date(c.expiresAt)}</p>{n(o?.terms) && <p style={{ marginBottom: 16 }}>{n(o?.terms)}</p>}
    <div className="row">{st === 'ready' && <Btn kind="dark" onClick={() => copy(c.code)}>{t('انسخ الرقم', 'Copy code')}</Btn>}<Btn onClick={() => go(`v-way-${s.id}`)}>{t('كيف أوصل؟', 'Get directions')}</Btn>{st === 'ready' && <Btn kind="text" onClick={() => ask({ title: t('تلغي الكوبون؟', 'Cancel this coupon?'), body: t('يرجع لغيرك، وتقدر تأخذ واحدًا جديدًا إذا بقي.', 'It goes back to others. You may claim a new one if any remain.'), yes: t('ألغِه', 'Cancel it') }, () => visitor.cancelCoupon(c.id), t('أُلغي الكوبون', 'Coupon cancelled'))}>{t('ألغِ الكوبون', 'Cancel coupon')}</Btn>}{st !== 'ready' && <Btn kind="dark" onClick={() => go('v-offers')}>{t('عروض ثانية', 'More offers')}</Btn>}</div></div></div>;
}

/* ---------- المفضلة والمعلومات والإعدادات ---------- */
function Saved() {
  const { db, v, offers, stores, now, mall } = useV(), [tab, setTab] = useKept<'offers' | 'stores' | 'products'>('tab', 'offers');
  if (!mall.flags.favorites) return <div className="vw"><Empty title={t('المفضلة متوقفة في هذا المول', 'Favourites are off in this mall')} /></div>;
  const fo = db.offers.filter((o) => v.favOffers.includes(o.id)), fs = stores.filter((s) => v.favStores.includes(s.id)), fp = db.products.filter((p) => v.favProducts.includes(p.id));
  const Row = ({ k, id, title, sub, to }: { k: 'favStores' | 'favProducts' | 'favOffers'; id: string; title: string; sub: string; to: string }) => <div><button type="button" className="grow" style={{ minHeight: 46 }} onClick={() => go(to)}><h3>{title}</h3><span className="mute">{sub}</span></button><Btn sm onClick={() => act(() => visitor.favorite(k, id), t('أُزيل', 'Removed'))}>{t('أزل', 'Remove')}</Btn></div>;
  const rows = tab === 'offers' ? fo.map((o) => <Row key={o.id} k="favOffers" id={o.id} title={n(o.title)} sub={offers.some((x) => x.id === o.id) ? `${ils(o.after)} · ${o.end-now<3*DAY?t('ينتهي قريبًا · ', 'Ending soon · '):''}${left(o.end, now)}` : o.end<=now?t('انتهى العرض','Expired'):t('لم يعد متاحًا', 'No longer available')} to={`v-offer-${o.id}`} />) : tab === 'stores' ? fs.map((s) => <Row key={s.id} k="favStores" id={s.id} title={n(s.name)} sub={n(db.floors.find((f) => f.id === s.floorId)?.name)} to={`v-store-${s.id}`} />) : fp.map((p) => <Row key={p.id} k="favProducts" id={p.id} title={n(p.name)} sub={productVisible(db, p, now) ? ils(p.price) : t('غير معروض الآن', 'Not listed now')} to={productVisible(db, p, now) ? `v-product-${p.id}` : `v-store-${p.storeId}`} />);
  return <div className="vw" style={{ maxWidth: 860, paddingBottom: 44 }}><h1 style={{ padding: '10px 0 8px' }}>{t('المفضلة', 'Favourites')}</h1><Tabs label={t('المفضلة', 'Favourites')} value={tab} set={setTab} items={[['offers', `${t('عروض', 'Offers')} ${fo.length}`], ['stores', `${t('محلات', 'Stores')} ${fs.length}`], ['products', `${t('منتجات', 'Products')} ${fp.length}`]]} />{rows.length ? <div className="lines" style={{ marginTop: 12 }}>{rows}</div> : <Empty title={t('ما حفظت شيئًا بعد', 'Nothing saved yet')} body={t('اضغط القلب على أي عرض أو محل.', 'Tap the heart on any offer or store.')} />}</div>;
}
function Info() {
  const { db, mall, flo, now } = useV(), L = ({ ti, rows }: { ti: string; rows: [string, string, string][] }) => <div><h2 style={{ marginBottom: 12 }}>{ti}</h2>{rows.length ? <div className="lines">{rows.map(([a, b, c]) => <div key={a}><span className="grow"><h3>{b}</h3></span><span className="mute">{c}</span></div>)}</div> : <p className="mute">{t('لا معلومات بعد.', 'Nothing yet.')}</p>}</div>;
  return <><div className="vw" style={{ paddingBottom: 26 }}><h1 style={{ padding: '10px 0 16px' }}>{t('كل شي عن المول', 'About the mall')}</h1><dl className="kv" style={{ fontSize: 18 }}><dt>{t('كل يوم', 'Daily')}</dt><dd className="ltr">{mall.hours.open}–{mall.hours.close}</dd><dt>{t('الجمعة', 'Friday')}</dt><dd className="ltr">{mall.hours.friOpen}–{mall.hours.friClose}</dd><dt>{t('المواقف', 'Parking')}</dt><dd>{n(mall.parking) || t('اسأل خدمة الزبائن', 'Ask customer service')}</dd><dt>{t('هاتف', 'Phone')}</dt><dd className="ltr">{mall.phone}</dd></dl></div>
    <section className="sec paper"><div className="vw cols"><L ti={t('المرافق', 'Facilities')} rows={db.facilities.filter((f) => f.mallId === mall.id && f.active).map((f) => [f.id, n(f.name), [n(flo(f.floorId)?.name), n(f.note)].filter(Boolean).join(t('، ', ', '))])} /><L ti={t('المداخل', 'Entrances')} rows={db.entrances.filter((f) => f.mallId === mall.id).map((f) => [f.id, n(f.name), f.open ? t('مفتوح', 'Open') : t('مغلق', 'Closed')])} />{mall.flags.events && <L ti={t('الفعاليات', 'Events')} rows={db.events.filter((e) => e.mallId === mall.id && e.active && e.end > now).map((e) => [e.id, n(e.title), when(e.start)])} />}</div></section></>;
}
function Settings() {
  const { mall, session, db, now } = useV(), mine = db.coupons.filter((c) => c.visitorId === session.visitorId), cp = mine.length;
  const download = () => {
    const mineId = session.visitorId;
    const coupons = mine.map(c => ({mallId:c.mallId,code:c.code,offer:n(db.offers.find(o=>o.id===c.offerId)?.title),
      price:c.price,expiresAt:c.expiresAt,issuedAt:c.issuedAt,redeemedAt:c.redeemedAt,status:couponState(c,now)}));
    const conversations = db.convs.filter(c=>c.visitorId===mineId).map(c=>({
      mallId:c.mallId,at:c.at,messages:c.msgs.map(m=>({at:m.at,from:m.me?'visitor':'assistant',text:m.text,cards:m.cards,steps:m.steps}))
    }));
    const favourites = db.visitors.filter(v=>v.id===mineId+'.'+v.mallId).map(v=>({
      mallId:v.mallId,stores:v.favStores,products:v.favProducts,offers:v.favOffers
    }));
    saveFile('icon-visitor.json',JSON.stringify({coupons,conversations,favourites},null,2),'application/json');
  };
  return <div className="vw" style={{ maxWidth: 860, paddingBottom: 44 }}><h1 style={{ padding: '10px 0 16px' }}>{t('إعداداتك', 'Your settings')}</h1><div className="lines"><div><span className="grow"><h3>{t('اللغة', 'Language')}</h3></span><div className="picks"><button type="button" className="pick" aria-pressed={session.lang === 'ar'} onClick={() => setSession({ lang: 'ar' })}>العربية</button><button type="button" className="pick" disabled={!mall.langs.includes('en') || !mall.flags.english} aria-pressed={session.lang === 'en'} onClick={() => setSession({ lang: 'en' })}>English</button></div></div>
    <div><span className="grow"><h3>{t('الخصوصية', 'Privacy')}</h3><p className="mute">{t(`لا نطلب اسمك ولا رقمك. تحفظ الإدارة أسئلتك بلا هوية لمدة ${mall.privacy.keepDays} يومًا لتحسين الأجوبة، وكوبوناتك محفوظة على هذا الجهاز.`, `We never ask for your name or number. Questions are kept anonymously for ${mall.privacy.keepDays} days to improve answers, and coupons are stored on this device.`)}</p></span></div>
    <div><span className="grow"><h3>{t('ملاحظة أو شكوى', 'Feedback or complaint')}</h3><p className="mute">{t('تصل لإدارة المول مباشرة.', 'Goes straight to mall management.')}</p></span><Btn sm onClick={() => ui.form({ title: t('شو صار معك؟', 'What happened?'), fields: [{ k: 's', label: t('العنوان', 'Subject'), req: true }, { k: 'b', label: t('التفاصيل', 'Details'), type: 'area', req: true }], submit: t('أرسل', 'Send'), done: t('وصلت ملاحظتك للإدارة', 'Sent to management'), run: (x) => visitor.complaint(String(x.s), String(x.b)) })}>{t('اكتب', 'Write')}</Btn></div>
    <div><span className="grow"><h3>{t('بياناتي على هذا الجهاز', 'My data on this device')}</h3><p className="mute">{t(`${cp} كوبونات، والمحادثات والمفضلة وخطة الزيارة.`, `${cp} coupons, chats, favourites and visit plan.`)}</p></span><Btn sm onClick={download}>{t('نزّل نسخة', 'Download')}</Btn><Btn sm kind="dark" onClick={() => ask({ title: t('تمسح كل بياناتك؟', 'Clear all your data?'), body: t('تضيع كوبوناتك والمحادثات والمفضلة وخطة الزيارة من هذا الجهاز.', 'Coupons, chats, favourites and the visit plan on this device will be lost.'), yes: t('امسح', 'Clear'), danger: true }, () => visitor.wipe(), t('مُسحت بياناتك', 'Your data was cleared'))}>{t('امسح', 'Clear')}</Btn></div>
    <div><span className="grow"><h3>{t('وضع التجربة', 'Demo mode')}</h3><p className="mute">{t('يُظهر أدوات المحاكاة: تبديل الدور والوقت والنت. ليس جزءًا من النظام النهائي.', 'Shows simulation tools: roles, clock and network. Not part of the final product.')}</p></span><label className="chk"><input type="checkbox" aria-label={t('وضع التجربة', 'Demo mode')} checked={session.demo} onChange={(e) => setSession({ demo: e.target.checked })} /></label></div>
    <div><span className="grow"><h3>{t('للتجار والإدارة', 'Merchants and management')}</h3></span><Btn sm onClick={() => go('login')}>{t('تسجيل الدخول', 'Sign in')}</Btn></div></div></div>;
}

const Tour = lazy(() => import('../ui/tour/MallTour'));
const pages = { offers: Offers, offer: OfferPage, stores: Directory, store: StorePage, coupons: Coupons, saved: Saved, info: Info, product: ProductPage, event: EventPage, way: WayPage, history: History, settings: Settings };
export default function VisitorPages({ page, id, startAsk, fallback }: { page: string; id: string; startAsk: Ask; fallback: React.ReactNode }) {
  const { mall } = useV();
  if (page === 'tour' && mall.id === 'm1') return <div className="vw"><Tour key={id} id={id} exit={() => back('v-stores')} /></div>;
  if (!Object.hasOwn(pages, page)) return fallback;
  const Page = pages[page as keyof typeof pages];
  return <Page id={id} startAsk={startAsk} />;
}
