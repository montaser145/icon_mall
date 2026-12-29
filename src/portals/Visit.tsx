import {exclusionLabel} from '../domain/intent';
import {useEffect,useState,useRef} from 'react';
import {allocate,groupFloors,available,emptyVisit,labels,parseVisit,project,stopKeys,type Stop,type Visit,type Summary} from '../domain/visit';
import {constraints,priceText,validPrice} from '../domain/request';
import {t,n,getLang} from '../i18n';
import {route,replaceRouteValue,useRouteValue} from '../ui/nav';
import {go,ui} from '../ui/kit';
import {useV} from './visitorCards';
import {startAsk,legacy,readVisit,useJourney} from './journey';
import {slotFor} from '../ui/tour/tenants';
import {isOpen} from '../domain/rules';
import {Art} from '../ui/art';
import {openAgent} from './Agent';
import {getDB,now as currentTime} from '../data/store';
import {visitorOf,visitor} from '../data/visitorServices';

function saveVisit(v:ReturnType<typeof visitorOf>,plan:Visit){
  const {rows}=project(getDB(),v,currentTime(),plan);
  visitor.saveJourney(v.id,plan,rows.flatMap(r=>r.selected&&!r.done?[r.selected.store]:[]));
}

type Row=Summary['rows'][number];
type Token={revision:string;stop:Stop;item:string;store:string;price:number;wasOpen:boolean};
export function showRoute(plan:Visit,row:Row,stores:ReturnType<typeof useV>['stores']){
  const item=row.selected,store=stores.find(s=>s.id===item?.store);
  if(!item||!store||row.done)return;
  const visitToken:Token={revision:plan.revision,stop:row.id,item:item.id,store:store.id,price:item.price,wasOpen:isOpen(store,currentTime())};
  ui.close();
  const to=slotFor(store)?'v-tour-'+store.id+'-route':'v-way-'+store.id;
  if(route()===to)replaceRouteValue('visitToken',visitToken);
  else go(to,{fromAgent:true,visitToken});
}
export function useVisitRoute(store:string,scope?:string){
  const token=useRouteValue<Token>('visitToken',scope);
  const {db,v,now,stores}=useV(),plan=useJourney(v);
  const swipe=useRef<number|null>(null);
  if(!token||token.store!==store)return;
  const summary=project(db,v,now,plan??emptyVisit);
  const {rows,next,completed,delta,total,incomplete}=summary;
  const row=rows.find(r=>r.id===token.stop),item=row?.selected;
  const outdated=!plan||token.revision!==plan.revision;
  const visited=!!row?.done&&row.done.store===store;
  const destination=stores.find(s=>s.id===store);
  const closed=!!destination&&token.wasOpen&&!isOpen(destination,now);
  const blocked=closed||outdated||visited||!item||item.id!==token.item||item.store!==store||item.price!==token.price;
  const review=(skip=false)=>openAgent(skip?'skip:'+token.stop:'plan',t('خطة الزيارة','Visit plan'),startAsk);
  const arrive=()=>{
    if(blocked||!plan||!row||!item||readVisit(v)!==plan)return;
    const fresh=project(getDB(),visitorOf(),currentTime(),plan).rows.find(r=>r.id===token.stop)?.selected;
    if(!fresh||!destination||(token.wasOpen&&!isOpen(destination,currentTime()))||fresh.id!==item.id||fresh.price!==item.price||fresh.store!==store){review();return}
    visitor.locate({kind:'store',id:store});
    saveVisit(v,{...plan,done:{...plan.done,[row.id]:fresh}});
    go('v-chat');
  };
  const image=db.offers.find(o=>o.id===item?.id)?.image??db.products.find(p=>p.id===item?.product)?.image;
  const rail=<div className="live-visit">
    <div className="visit-legs" role="group" aria-label={t('محطات الزيارة','Visit stops')}>
      {plan&&rows.map((r,i)=><button key={r.id} disabled={!r.selected||!!r.done||row===r}
        aria-current={r===row?'step':undefined} onClick={()=>showRoute(plan,r,stores)}>
        {r.done?'✓':i+1} · {labels()[r.id]}
      </button>)}
    </div>
    {blocked?<div className="visit-interrupted">
      <b role="status">{visited?t('زرت هذه المحطة','Already visited'):outdated?t('تغيّرت خطتك','Your plan changed'):closed?t('انتهى دوام المحل','The store has closed'):t('تغيّر السعر أو لم يعد الخيار متاحًا','Price changed or option unavailable')}</b>
      {!outdated&&item&&item.price!==token.price&&<span><bdi>₪{token.price}</bdi> · {t('السعر الجديد','New price')} <bdi>₪{item.price}</bdi></span>}
      {visited&&plan&&next?.selected&&<button className="visit-continue" onClick={()=>showRoute(plan,next,stores)}>{t('تابع إلى ','Continue to ')}{labels()[next.id]}</button>}
      <button className="visit-review" onClick={()=>review()}>{blocked&&!visited&&!outdated?t('اختر بديلاً','Choose alternative'):t('راجع خطتك','Review plan')}</button>
    </div>:<div className="visit-pass">
      <button className="visit-review" aria-label={t('افتح الخطة','Open plan')+' · '+n(item.name)+' · '+n(item.floor)} onClick={()=>review()} onTouchStart={e=>{swipe.current=e.touches[0].clientY}}
        onTouchEnd={e=>{if(swipe.current!==null&&swipe.current-e.changedTouches[0].clientY>38)review();swipe.current=null}}>
        {image&&<span className="pass-art"><Art k={image} w={44}/></span>}
        <span><b>{n(item.name)} · {n(item.floor)}</b>
          <span><bdi>{completed}/{rows.length}</bdi> · {incomplete?t('تقدير جزئي','Partial'):plan.budget?(delta<0?t('تجاوز','Over'):t('متبقي','Left')):t('التقدير','Estimate')} <bdi>₪{plan.budget&&!incomplete?Math.abs(delta):total}</bdi> ⌃</span>
        </span>
      </button>
      {rows.length>1&&<button className="visit-skip" onClick={()=>review(true)}>{t('تخطَّ','Skip')}</button>}
    </div>}
  </div>;
  return {arrive,rail,blocked};
}

export function VisitBar({open}:{open:()=>void}){
  const {db,v,now,stores}=useV(),plan=useJourney(v);
  if(!plan?.stops.length)return null;
  const {next,completed,incomplete,delta,total}=project(db,v,now,plan);
  return <div className="visit-strip">
    <button className="visit-resume" onClick={open}>
      <b>{next?t('كمّل زيارتك','Resume visit')+' · '+labels()[next.id]:t('اكتملت الزيارة','Visit complete')}</b>
      <span><bdi>{completed}/{plan.stops.length}</bdi> · {incomplete?t('اختر بديلاً','Choose an alternative'):
        (plan.budget?(delta<0?t('تجاوز','Over'):t('متبقي','Left')):t('التقدير','Estimate'))+' ₪'+(plan.budget?Math.abs(delta):total)}</span>
      <i aria-hidden="true"><i style={{width:100*completed/plan.stops.length+'%'}}/></i>
    </button>
    {next?.selected&&<button className="visit-go" onClick={()=>showRoute(plan,next,stores)}>{t('المسار','Route')} <span aria-hidden="true">↗</span></button>}
  </div>;
}

export default function Plan({run,prompt,origin,limit,change}:{run:(q:string)=>void;prompt:string;origin:string;limit?:string;change?:string}){
  const {db,v,now,stores}=useV(),saved=useJourney(v);
  const [old]=useState(()=>{
    const {stops,trip}=legacy(v);
    if(saved||!stops?.length||!trip)return emptyVisit;
    const migrated=allocate(db,v,now,{...emptyVisit,stops,budget:trip.budget,choices:trip.choices,revision:'legacy'});
    for(const r of project(db,v,now,migrated).rows)
      if(r.selected&&trip.done[r.id]===r.selected.id)migrated.done={...migrated.done,[r.id]:r.selected};
    return migrated;
  });
  useEffect(()=>{if(!saved&&old.stops.length)saveVisit(v,old)},[saved,old,v]);
  const plan=saved??old;
  const [fresh,setFresh]=useState(!!prompt&&plan.origin!==origin);
  const seed=parseVisit(prompt);
  const chat=db.convs.find(c=>c.mallId===v.mallId&&c.id===v.convId);
  const source=chat?.msgs.slice(chat.memorySince??0).find(m=>m.id===origin);
  const sameParty=fresh&&!constraints(prompt).people?source?.requestPeople:undefined;
  const carry=fresh&&!seed.budget?source?.requestBudget:undefined;
  const [draft,edit]=useState<Stop[]>(()=>fresh?seed.stops:change?.startsWith('skip:')?
    plan.stops.filter(id=>id!==change.slice(5)):change?change.split(':')[1].split(',').filter((id):id is Stop=>stopKeys.includes(id as Stop)):plan.stops);
  const [floor,setFloor]=useState(fresh?seed.floor:plan.floor);
  const [excluded,setExcluded]=useState(fresh?seed.excluded:plan.excluded??[]);
  const floorName=db.floors.find(f=>f.mallId===v.mallId&&f.level===floor)?.name;
  const [budget,setBudget]=useState(limit??(fresh?seed.budget||String(carry||''):plan.budget));
  const [people,group]=useState(fresh?sameParty??seed.people:plan.people);
  const [ready,review]=useState(!limit&&!fresh&&!change&&plan.stops.length>0);
  const [clearing,clear]=useState(false);
  const [undo,setUndo]=useState<Visit>();
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    const body=panel.current?.closest<HTMLElement>('.in');
    if(body){body.scrollTop=0;body.focus({preventScroll:true})}
  },[ready]);
  const summary=project(db,v,now,plan);
  const {rows,next,total,paid,delta,incomplete,completed}=summary;
  const sorted=groupFloors(db,v,summary);
  const update=(change:Partial<Visit>)=>{setUndo(undefined);saveVisit(v,{...plan,...change})};
  const valid=validPrice(budget)&&people>=1&&people<=8;
  function proposed(){
    const choices:Visit['choices']={},done:Visit['done']={};
    if(!fresh)for(const id of draft){
      if(plan.done[id])done[id]=plan.done[id];
      if(done[id]||(plan.floor===floor&&(plan.people===people||!['coffee','food','pizza','burger'].includes(id))))choices[id]=plan.choices[id];
    }
    return allocate(db,v,now,{stops:draft,floor,excluded,budget,people,choices,done,paid:fresh?{}:plan.paid,origin:fresh?origin:plan.origin,revision:''});
  }
  const proposal=!ready&&draft.length&&valid?proposed():undefined;
  const preview=proposal?project(db,v,now,proposal):undefined;
  function confirm(){
    if(!proposal)return;
    if(plan.stops.length)setUndo(plan);
    saveVisit(v,proposal);
    setFresh(false);review(true);clear(false);
  }
  function stage(order:Stop[]){
    edit(order);setFloor(plan.floor);setExcluded(plan.excluded??[]);setBudget(plan.budget);group(plan.people);review(false);clear(false);
  }
  function move(i:number,step:number){
    const copy=[...draft],j=i+step;
    [copy[i],copy[j]]=[copy[j],copy[i]];
    edit(copy);
  }
  const over=!!plan.budget&&delta<0;
  const trim=over&&!incomplete&&rows.length>1?[...rows].reverse().find(r=>!r.done&&r.selected!.price>=-delta):undefined;
  const itinerary=(s:Summary)=>s.rows.map(r=>labels()[r.id]+(r.selected?' · '+n(r.selected.floor):'')).join(getLang()==='ar'?' ← ':' → ');
  return <section ref={panel} className="agent-panel col trip">
    {!ready?<><p>{t('اختار لحدّ ٣ محطات بترتيب زيارتك','Choose up to three stops in order')}</p>
      {fresh&&seed.more&&<small>{t('اخترت أول ثلاث محطات. تقدر تبدّلها.','Showing the first three stops. You can change them.')}</small>}
      <div className="agent-choices">{stopKeys.map(id=>{
        const i=draft.indexOf(id);
        return <button type="button" key={id} data-stop={id} aria-pressed={i>=0}
          disabled={(i<0&&draft.length>=3)||(!fresh&&!!plan.done[id])}
          onClick={()=>edit(i<0?[...draft,id]:draft.filter(k=>k!==id))}>
          {i>=0&&(i+1)+' · '}{labels()[id]}{!fresh&&plan.done[id]?' ✓':''}
        </button>
      })}</div>
      {floorName&&<button className="pick" onClick={()=>setFloor(undefined)}>{n(floorName)} · {t('ابحث في كل الطوابق','Search all floors')}</button>}
      {excluded.map(word=><button key={word} className="pick" onClick={()=>setExcluded(excluded.filter(w=>w!==word))}>{exclusionLabel(word)} ×</button>)}
      {sameParty&&<small>{t('عدد الأشخاص من طلبك السابق','Group from previous request')} · {sameParty}</small>}
      {!!carry&&<small className="visit-carry">{t('من طلبك السابق','From your last request')} · ₪{carry} <button onClick={()=>setBudget('')}>{t('مسح المبلغ','Clear amount')}</button></small>}
      {fresh&&preview?.incomplete&&<small role="status">{t('تعذّر اختيار محطة ضمن طلبك','No match within your request')} · {preview.rows.filter(r=>!r.selected).map(r=>labels()[r.id]).join('، ')}</small>}
      {draft.length>1&&<div className="visit-order">
        {draft.map((id,i)=><div key={id}><span>{i+1} · {labels()[id]}</span>
          {[-1,1].map(step=><button key={step} disabled={!draft[i+step]||(!fresh&&(!!plan.done[id]||!!plan.done[draft[i+step]]))}
            aria-label={labels()[id]+' '+(step<0?t('للأعلى','move up'):t('للأسفل','move down'))}
            onClick={()=>move(i,step)}>{step<0?'↑':'↓'}</button>)}
        </div>)}
      </div>}
      <div className="trip-fields">
        <label>{t('ميزانية الزيارة بالشيكل','Visit budget in ILS')}
          <input className="inp" inputMode="decimal" placeholder={t('اختياري','Optional')} value={budget}
            aria-invalid={!validPrice(budget)} onChange={e=>setBudget(priceText(e.target.value))}/>
        </label>
        <label>{t('الأشخاص','People')}
          <select className="inp" value={people} onChange={e=>group(Number(e.target.value))}>
            {![1,2,3,4,5,6,7,8].includes(people)&&<option value={people}>—</option>}
            {[1,2,3,4,5,6,7,8].map(x=><option key={x}>{x}</option>)}
          </select>
        </label>
      </div>
      {!valid&&<small role="alert">{t('اكتب مبلغًا موجبًا حتى منزلتين عشريتين واختر من ١ إلى ٨ أشخاص.','Use a positive amount with up to two decimals and 1–8 people.')}</small>}
      {plan.stops.length>0&&preview&&<div className="visit-diff" aria-live="polite">
        <b>{t('قبل','Before')} · ₪{total}</b><span>{itinerary(summary)}</span>
        <b>{t('بعد','After')} · ₪{preview.total}</b><span>{itinerary(preview)}</span>
        {preview.incomplete?<strong>{t('التقدير جزئي، في محطة بدون خيار متاح','Incomplete estimate · an option is unavailable')}</strong>:
          !!budget&&preview.delta<0&&<strong>{t('فوق الميزانية','Over budget')} · ₪{-preview.delta}</strong>}
      </div>}
      {fresh&&!!plan.stops.length&&<p>{t('الاستبدال يمسح تقدّم الزيارة الحالية. أغلق للاحتفاظ بها.','Replacing resets progress. Close to keep your visit.')}</p>}
      <button className="agent-run" disabled={!proposal} onClick={confirm}>
        {fresh&&plan.stops.length?t('استبدل خطة الزيارة','Replace visit plan'):plan.stops.length?t('احفظ التعديلات','Save edits'):t('راجع ترتيب الزيارة','Review visit')}
      </button>
    </>:<>
      {undo&&<button className="visit-undo pick" onClick={()=>{saveVisit(v,undo);edit(undo.stops);setUndo(undefined);panel.current?.closest<HTMLElement>('.in')?.focus()}}>{t('تراجع عن تعديل الخطة','Undo plan change')}</button>}
      <div className="trip-summary" data-over={over}>
        <strong>{incomplete?t('مجموع جزئي','Partial total'):t('مجموع الزيارة','Visit total')} · <bdi>₪{total}</bdi></strong>
        {plan.budget&&!incomplete&&<span>{over?t('فوق الميزانية','Over budget'):t('المتبقي','Left')} · <bdi>₪{Math.abs(delta)}</bdi></span>}
        <small>{t('تقدير للزيارة','Visit estimate')} · {plan.people} {t('شخص','guest(s)')} · <bdi>{completed}/{rows.length}</bdi> {t('مكتمل','done')}</small>
        <small>{t('المصروف المؤكد','Confirmed spending')} · <bdi>₪{paid}</bdi></small>
        <progress max={rows.length} value={completed} aria-label={t('تقدّم الزيارة','Visit progress')}/>
      </div>
      {!!plan.excluded?.length&&<small>{plan.excluded.map(exclusionLabel).join(' · ')}</small>}
      {plan.floor!==undefined&&<small>{n(db.floors.find(f=>f.mallId===v.mallId&&f.level===plan.floor)?.name)} · {t('هذا الطابق فقط','This floor only')}</small>}
      {sorted&&<button className="visit-sort pick" onClick={()=>stage(sorted)}>{t('قلّل التنقل بين الطوابق','Reduce floor changes')}</button>}
      {trim&&<button className="pick visit-trim" onClick={()=>stage(plan.stops.filter(id=>id!==trim.id))}>{t('راجع الخطة بدون ','Review without ')}{labels()[trim.id]} · ₪{(total-trim.selected!.price).toFixed(2)}</button>}
      <p role="status">{next?t('المحطة التالية','Next stop')+' · '+labels()[next.id]:t('أنهيت زيارتك!','Visit completed!')}</p>
      {rows.map((row,i)=>{
        const {id,selected:item,done}=row,options=available(row,rows);
        const mapped=item&&stores.some(s=>s.id===item.store&&slotFor(s));
        const cheaper=over&&item&&options.find(x=>x.price<item.price);
        const pick=(value:string)=>update({choices:{...plan.choices,[id]:value}});
        return <div key={id} className="trip-stop" data-current={next===row} data-done={!!done}>
          <div className="agent-rows"><button data-stop={id} onClick={()=>run(id==='gift'&&item?n(item.title):labels()[id])}>
            <strong>{i+1} · {labels()[id]}</strong><small>{t('استكشف','Explore')}</small>
          </button></div>
          {done?<b>{n(done.title)} · <bdi>₪{done.price}</bdi></b>:
            <select className="inp" aria-label={labels()[id]} value={item?.id??''} disabled={!options.length} onChange={e=>pick(e.target.value)}>
              {!item&&<option disabled value="">{t('غير متاح، اختر بديلاً','Unavailable, choose another')}</option>}
              {options.map(o=><option key={o.id} value={o.id}>{o.qty>1?o.qty+' × ':''}{n(o.title)} · ₪{o.price}</option>)}
            </select>}
          {!item&&!options.length&&<small>{t('ما في خيار متاح الآن ضمن طلبك. عدّل شروط الزيارة أو تصفّح الدليل.','No available match. Edit your visit or browse the directory.')}</small>}
          {!item&&<button className="pick" onClick={()=>{ui.close();go('v-stores')}}>{t('تصفّح الدليل','Browse directory')}</button>}
          {item&&<>
            <small>{n(item.name)} · {n(item.floor)}{done?t(' · تقدير عند الزيارة',' · Estimate at visit'):''}</small>
            {cheaper&&<button className="pick" onClick={()=>pick(cheaper.id)}>{t('وفّر','Save')} ₪{(item.price-cheaper.price).toFixed(2)} · {n(cheaper.title)}</button>}
            {done&&<button className="visit-paid pick" aria-pressed={plan.paid?.[id]!==undefined}
              onClick={()=>update({paid:{...plan.paid,[id]:plan.paid?.[id]===undefined?done.price:undefined}})}>
              {plan.paid?.[id]!==undefined?t('ألغِ تأكيد الدفع','Undo payment confirmation'):t('دفعت هذا المبلغ','I paid this amount')} · ₪{done.price}
            </button>}
            <div className="trip-buttons">
              {!done&&<button className="visit-route" onClick={()=>showRoute(plan,row,stores)}>
                {next===row?t('ابدأ المسار','Start route'):t('الخريطة','Map')} · <bdi>{mapped?'3D':'2D'}</bdi>
              </button>}
              <button aria-pressed={!!done} onClick={()=>{
                if(!done)visitor.locate({kind:'store',id:item.store});
                update({done:{...plan.done,[id]:done?undefined:item},paid:{...plan.paid,[id]:undefined}});
              }}>
                {done?t('✓ تمت الزيارة · تراجع','✓ Visited · Undo'):t('أنهيت المحطة · أنا هنا','Visited · I’m here')}
              </button>
            </div>
          </>}
        </div>
      })}
      <button className="agent-run" onClick={()=>stage(plan.stops)}>{t('عدّل المحطات','Edit stops')}</button>
    </>}
    {!!draft.length&&(!clearing?<button onClick={()=>{if(ready)clear(true);else edit(fresh?[]:draft.filter(id=>plan.done[id]))}}>
      {t('مسح المحطات','Clear stops')}</button>:<div className="trip-buttons">
      <button onClick={()=>{saveVisit(v,emptyVisit);ui.close()}}>{t('تأكيد المسح','Confirm clear')}</button>
      <button onClick={()=>clear(false)}>{t('إلغاء','Cancel')}</button>
    </div>)}
  </section>
}
