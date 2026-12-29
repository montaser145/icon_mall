import {useEffect,useState,useRef} from 'react';
import {allocate,available,emptyVisit,labels,parseVisit,project,stopKeys,type Stop,type Visit,type Summary} from '../domain/visit';
import {priceText,validPrice} from '../domain/request';
import {t,n} from '../i18n';
import {go,ui,useKept} from '../ui/kit';
import {useV} from './visitorCards';
import {legacy,readVisit,saveVisit,useJourney} from './journey';
import {slotFor} from '../ui/tour/tenants';
import {visitor} from '../data/visitorServices';

type Row=Summary['rows'][number];
type Token={revision:string;stop:Stop;item:string;store:string;price:number};
export function showRoute(plan:Visit,row:Row,stores:ReturnType<typeof useV>['stores']){
  const item=row.selected,store=stores.find(s=>s.id===item?.store);
  if(!item||!store||row.done)return;
  const visitToken:Token={revision:plan.revision,stop:row.id,item:item.id,store:store.id,price:item.price};
  ui.close();
  go((slotFor(store)?'v-tour-'+store.id+'-route':'v-way-'+store.id),{fromAgent:true,visitToken});
}
export function useVisitRoute(store:string){
  const [token]=useKept<Token|null>('visitToken',null);
  const {db,v,now,stores}=useV(),plan=useJourney(v);
  if(!token||token.store!==store||!plan||token.revision!==plan.revision)return;
  const {rows}=project(db,v,now,plan);
  const row=rows.find(r=>r.id===token.stop);
  const arrive=()=>{
    const current=readVisit(v);
    if(current!==plan)return;
    const selected=row?.selected;
    if(!row||row.done||!selected||selected.id!==token.item||selected.store!==store||selected.price!==token.price){
      ui.toast(t('تغيّر الخيار، راجع خطتك','Option changed. Review your plan.'));
    }else{
      visitor.locate({kind:'store',id:store});
      saveVisit(v,{...plan,done:{...plan.done,[row.id]:selected}});
    }
    go('v-chat');
  };
  const rail=<div className="visit-legs" role="group" aria-label={t('محطات الزيارة','Visit stops')}>
    {rows.map((r,i)=><button key={r.id} disabled={!r.selected||!!r.done||row===r}
      aria-current={r===row?'step':undefined} onClick={()=>showRoute(plan,r,stores)}>
      {r.done?'✓':i+1} · {labels()[r.id]}
    </button>)}
  </div>;
  return {arrive,rail};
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

export default function Plan({run,prompt,origin,limit}:{run:(q:string)=>void;prompt:string;origin:string;limit?:string}){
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
  const [draft,edit]=useState(fresh?seed.stops:plan.stops);
  const [budget,setBudget]=useState(limit??(fresh?seed.budget:plan.budget));
  const [people,group]=useState(fresh?seed.people:plan.people);
  const [ready,review]=useState(!limit&&!fresh&&plan.stops.length>0);
  const [clearing,clear]=useState(false);
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    const body=panel.current?.closest<HTMLElement>('.in');
    if(body){body.scrollTop=0;body.focus({preventScroll:true})}
  },[ready]);
  const {rows,next,total,delta,incomplete,completed}=project(db,v,now,plan);
  const update=(change:Partial<Visit>)=>saveVisit(v,{...plan,...change});
  const valid=validPrice(budget)&&people>=1&&people<=8;
  function confirm(){
    if(!draft.length||!valid)return;
    const choices:Visit['choices']={},done:Visit['done']={};
    if(!fresh)for(const id of draft){
      if(plan.done[id])done[id]=plan.done[id];
      if(plan.people===people||!['coffee','food'].includes(id)||done[id])choices[id]=plan.choices[id];
    }
    saveVisit(v,allocate(db,v,now,{stops:draft,budget,people,choices,done,origin:fresh?origin:plan.origin,revision:crypto.randomUUID?.()??String(Date.now())}));
    setFresh(false);review(true);clear(false);
  }
  const over=!!plan.budget&&delta<0;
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
      {fresh&&!!plan.stops.length&&<p>{t('الاستبدال يمسح تقدّم الزيارة الحالية. أغلق للاحتفاظ بها.','Replacing resets progress. Close to keep your visit.')}</p>}
      <button className="agent-run" disabled={!draft.length||!valid} onClick={confirm}>
        {fresh&&plan.stops.length?t('استبدل خطة الزيارة','Replace visit plan'):plan.stops.length?t('احفظ التعديلات','Save edits'):t('راجع ترتيب الزيارة','Review visit')}
      </button>
    </>:<>
      <div className="trip-summary" data-over={over}>
        <strong>{incomplete?t('مجموع جزئي','Partial total'):t('مجموع الزيارة','Visit total')} · <bdi>₪{total}</bdi></strong>
        {plan.budget&&!incomplete&&<span>{over?t('فوق الميزانية','Over budget'):t('المتبقي','Left')} · <bdi>₪{Math.abs(delta)}</bdi></span>}
        <small>{t('تقدير للزيارة','Visit estimate')} · {plan.people} {t('شخص','guest(s)')} · <bdi>{completed}/{rows.length}</bdi> {t('مكتمل','done')}</small>
        <progress max={rows.length} value={completed} aria-label={t('تقدّم الزيارة','Visit progress')}/>
      </div>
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
          {!item&&!options.length&&<small>{t('ما في خيار مختلف ومؤكد. عدّل المحطات أو العدد.','No distinct eligible match. Edit stops or group size.')}</small>}
          {item&&<>
            <small>{n(item.name)} · {n(item.floor)}{done?t(' · تقدير عند الزيارة',' · Estimate at visit'):''}</small>
            {cheaper&&<button className="pick" onClick={()=>pick(cheaper.id)}>{t('وفّر','Save')} ₪{(item.price-cheaper.price).toFixed(2)} · {n(cheaper.title)}</button>}
            <div className="trip-buttons">
              {!done&&<button className="visit-route" onClick={()=>showRoute(plan,row,stores)}>
                {next===row?t('ابدأ المسار','Start route'):t('الخريطة','Map')} · <bdi>{mapped?'3D':'2D'}</bdi>
              </button>}
              <button aria-pressed={!!done} onClick={()=>update({done:{...plan.done,[id]:done?undefined:item}})}>
                {done?t('✓ تمت الزيارة · تراجع','✓ Visited · Undo'):t('أنهيت المحطة','Mark visited')}
              </button>
            </div>
          </>}
        </div>
      })}
      <button className="agent-run" onClick={()=>{review(false);clear(false)}}>{t('عدّل المحطات','Edit stops')}</button>
    </>}
    {!!draft.length&&(!clearing?<button onClick={()=>{if(ready)clear(true);else edit(fresh?[]:draft.filter(id=>plan.done[id]))}}>
      {t('مسح المحطات','Clear stops')}</button>:<div className="trip-buttons">
      <button onClick={()=>{saveVisit(v,emptyVisit);ui.close()}}>{t('تأكيد المسح','Confirm clear')}</button>
      <button onClick={()=>clear(false)}>{t('إلغاء','Cancel')}</button>
    </div>)}
  </section>
}
