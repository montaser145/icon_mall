import {defaultSpot,visitorSpot} from './selectors';
import {floorIn,floors,preferences} from './intent';
import {answer} from './assistant';
import {constraints,describeCard,priceText,validPrice} from './request';
import type {DB,Txt,VisitorState} from './types';
import {norm,t,n} from '../i18n';

export const labels = () => ({
  food:t('أكل','Food'), burger:t('برجر','Burger'), pizza:t('بيتزا','Pizza'), cinema:t('سينما','Cinema'), coffee:t('قهوة','Coffee'), shoes:t('حذاء رياضي','Running shoes'),
  kids:t('أطفال','Kids'), perfume:t('عطر','Perfume'), deal:t('عروض اليوم','Today’s offers'),
  gift:t('هدية','Gift'), dessert:t('كنافة','Kunafa')
});
export type Stop = keyof ReturnType<typeof labels>;
const patterns:Record<Stop,RegExp>={
  food:/غد|اكل|مطعم|غدا|غداء|عشا|food|lunch|dinner|meal/i,
  burger:/برجر|برغر|بركر|burger/i, pizza:/بيتزا|بيتسا|بتزا|pizza/i, cinema:/سينما|cinema|movie/i, coffee:/قهو|coffee|كافيه/i, gift:/هدي|gift/i, shoes:/حذاء|احذي|shoe|sneaker/i,
  kids:/طفل|اطفال|اولاد|kids|children/i, perfume:/عطر|عطور|perfume|fragrance/i,
  deal:/عروض|تخفيض|offers|deals/i, dessert:/كنافه|حلوي|dessert|knafeh|kunafa/i,
};
export const stopKeys=Object.keys(patterns) as Stop[];
export function parseVisit(text:string){
  const {q,excluded}=preferences(text),limits=constraints(q);
  const matches=stopKeys.map(id=>({id,pos:q.search(patterns[id])})).filter(({pos})=>pos>=0 &&
    !/(?:بدون|بلا(?:ش)?|مش|ما بدي|غير|احذف|without|exclude|no|not|skip)\s+(?:ال|the )?$/.test(q.slice(0,pos))).sort((a,b)=>a.pos-b.pos);
  const specific=matches.some(x=>x.id==='pizza'||x.id==='burger')?matches.filter(x=>x.id!=='food'):matches;
  return {floor:floorIn(q),excluded,stops:specific.slice(0,3).map(x=>x.id),more:specific.length>3,budget:String(limits.budget||''),people:limits.people??1};
}
type Picked = {id:string;store:string;name:Txt;title:Txt;floor?:Txt;price:number;qty:number;product:string};
type ByStop<T> = Partial<Record<Stop,T>>;
export type Visit = {
  floor?:number; excluded?:string[]; counted?:string[];
  stops:Stop[]; budget:string; people:number; choices:ByStop<string>; done:ByStop<Picked>;
  paid?:ByStop<number>; origin?:string; revision:string;
};
export const emptyVisit:Visit={stops:[],budget:'',people:1,choices:{},done:{},revision:''};
export const cents=(value:number)=>Math.round(value*100)/100;
export function project(db:DB,v:VisitorState,now:number,plan:Visit) {
  const rows=plan.stops.map(id=>{
    const done=plan.done[id];
    const options:Picked[]=[];
    if(!done){
      const queries:Stop[]=id==='gift'?['perfume','kids','dessert']:[id];
      for(const key of queries){
        // A fixed query language keeps a chosen stop stable across language switches.
        const terms={burger:'برجر',food:'أكل',pizza:'بيتزا',cinema:'سينما',coffee:'قهوة',perfume:'عطر',kids:'أطفال',dessert:'كنافة',deal:'عروض اليوم',shoes:'حذاء رياضي',gift:'هدية'};
        const group=['food','pizza','burger','coffee'].includes(key)&&plan.people>1?' '+plan.people+' أشخاص':'';
        const floor=floors.find(([level])=>level===plan.floor)?.[1][0]??'';
        const exclusions=plan.excluded?.map(word=>'بدون '+word).join(' ')??'';
        const visitorId=v.id.endsWith('.'+v.mallId)?v.id.slice(0,-(v.mallId.length+1)):v.id;
        const q=[terms[key]+group,floor,exclusions,'الأرخص'].join(' ');
        const cards=answer(db,{visitorId,mallId:v.mallId,lang:'ar',loc:v.loc,q},now).cards;
        for(const card of cards){
          const x=describeCard(db,v.mallId,card,now,visitorId);
          if(!x||x.price===undefined)continue;
          const qty=id==='coffee'?plan.people:1;
          // Don't multiply a single-use discount.
          if(qty>1&&x.offer)continue;
          const product=x.offer?.productId||card.id;
          if(!options.some(o=>o.product===product))options.push({id:card.id,product,store:x.store.id,
            name:x.store.name,title:x.title,floor:x.floor?.name,qty,price:cents(qty*x.price)});
        }
      }
      options.sort((a,b)=>a.price-b.price);
    }
    const selected=done??options.find(o=>o.id===plan.choices[id]);
    return {id,done,options,selected};
  });
  const total=cents(rows.reduce((sum,r)=>sum+(r.selected?.price??0),0));
  const paid=cents(rows.reduce((sum,r)=>sum+(r.done?plan.paid?.[r.id]??0:0),0));
  const delta=cents(Number(plan.budget)-total);
  const next=rows.find(r=>!r.done);
  return {rows,total,paid,delta,next,incomplete:rows.some(r=>!r.selected),completed:rows.filter(r=>r.done).length};
}
export type Summary=ReturnType<typeof project>;
export const conflicts=(a:Picked,b:Picked)=>a.product===b.product||a.store===b.store;
export function available(row:Summary['rows'][number],rows:Summary['rows']){
  return row.options.filter(o=>!rows.some(r=>r!==row&&r.selected&&conflicts(o,r.selected)));
}
// Keep explicit selections, then maximize distinct stops and minimize their combined price.
export function allocate(db:DB,v:VisitorState,now:number,plan:Visit){
  const {rows}=project(db,v,now,plan);
  const choices:Visit['choices']={};
  const occupied:Picked[]=[];
  for(const row of [...rows].sort((a,b)=>Number(!!b.done)-Number(!!a.done))){
    if(row.selected&&!occupied.some(x=>conflicts(x,row.selected!))){
      occupied.push(row.selected);choices[row.id]=row.selected.id;
    }else if(!row.selected&&plan.choices[row.id])choices[row.id]=plan.choices[row.id];
  }
  const pending=rows.filter(r=>!choices[r.id]);
  let best=0,price=Infinity,found:Visit['choices']={};
  function fit(index:number,count:number,sum:number){
    if(index===pending.length){
      if(count>best||(count===best&&sum<price)){best=count;price=sum;found={...choices}}
      return;
    }
    const r=pending[index];
    for(const item of r.options){
      if(occupied.some(x=>conflicts(x,item)))continue;
      choices[r.id]=item.id;occupied.push(item);
      fit(index+1,count+1,sum+item.price);
      occupied.pop();delete choices[r.id];
    }
    fit(index+1,count,sum);
  }
  fit(0,0,0);
  return {...plan,choices:found};
}
export function visitReply(text:string,plan:Visit,getSummary:()=>Summary){
  const q=norm(text);
  if(!plan.stops.length)return;
  // Only an explicit visit limit can override the plan. A search limit is separate.
  const change=priceText(q).match(/^(?:(?:عدل|غير|خلي|حدد|ارفع|نزل|set|change|update) )?(?:ميزانيه (?:الزياره|زيارتي|الخطه)|(?:my |the )?visit budget)\s*(?:الي |ل|to |=|:)?\s*[₪]?([\d.]+)(?:\s*(?:شيكل|شيقل|ils|nis|₪))?$/);
  if(change){
    const amount=change[1];
    if(!validPrice(amount))return {source:'visit-summary',text:t('راجع مبلغ الزيارة.','Check your visit budget.')};
    return {source:'visit-budget:'+amount,text:t('الميزانية المقترحة للزيارة ','Proposed visit limit ')+'₪'+amount+
      t(' · راجع التعديل قبل حفظه. محطاتك محفوظة.',' · Review before saving. Your progress is kept.')};
  }
  if(/كم صرف|قديش صرف|كم دفع|قديش دفع|how much.*(?:spent|spend|paid)/.test(q)){
    const {paid,total,incomplete}=getSummary();
    return {source:'visit-summary',text:t('المصروف المؤكد ','Confirmed spending ')+'₪'+paid+
      (plan.budget?t(' · من ميزانية ',' · Budget ')+'₪'+plan.budget:'')+
      (incomplete?t(' · تقدير ناقص',' · Incomplete estimate'):t(' · تقدير الزيارة ',' · Visit estimate ')+'₪'+total)};
  }
  if(/رتبلي|رتب لي|خطط|خطه زيار|plan (?:my|a) visit|itinerary/.test(q))return;
  const edit=proposeEdit(q,plan);
  if(edit) return edit.length ? {source:'visit-change:'+edit.join(','),text:t('راجع المسار والتكلفة قبل تأكيد التعديل.','Review the route and cost before confirming.')} :
    {source:'visit-summary',text:t('حدّد محطة غير مكتملة وبديلًا متاحًا، أو عدّل الخطة يدوياً.','Choose a pending stop and a valid alternative, or edit the plan manually.')};
  if(/(?:^(?:شو |كم |قديش )?(?:ضايل|باقي|تبقي|متبقي|بقي)(?: لي| معي)?[؟? ]*$|(?:ضايل|باقي|تبقي|متبقي|بقي).*ميزاني|مجموع الزياره|remaining budget|how much.*left|visit total)/.test(q)){
    const {total,incomplete,delta}=getSummary();
    return {source:'visit-summary',text:incomplete?t('التقدير جزئي. اختار بديل للمحطات الناقصة.','Partial estimate. Choose alternatives for missing stops.'):
      t('مجموع الزيارة التقديري ','Estimated total ')+'₪'+total+(plan.budget?' · '+(delta<0?t('فوق الميزانية ','Over budget '):t('المتبقي ','Left '))+'₪'+Math.abs(delta):t(' · بدون ميزانية محددة',' · No limit'))};
  }
  if(!/محط|\bstop\b|كمّل زيارتي|كمل زيارتي|resume (my )?visit/.test(q))return;
  const summary=getSummary();
  const index=stopIndex(q);
  const row=index===undefined?summary.next:summary.rows[index];
  if(!row||!row.selected||row.done)return {source:'visit-summary',text:!row&&!summary.next?t('أنهيت زيارتك!','Visit complete!'):t('راجع المحطات المتاحة في خطتك.','Check available stops in your plan.')};
  const route=/خذني|وديني|دلني|طريق|take me|directions|route/.test(q);
  return {source:route?'visit-route:'+row.id:'visit-summary',text:labels()[row.id]+' · '+n(row.selected.name)+' · '+n(row.selected.floor)};
}

// Only an explicit next-stop request may fall back to the first pending stop.
function stopIndex(q:string){
  if(!/محط|\bstop\b/.test(q))return;
  const label=q.match(/محطه?\s*(?:رقم\s*)?([^ ؟?.,،]*)|\bstop\s*(?:number\s*)?#?(\d+)/)?.slice(1).find(Boolean);
  if(label&&/^\d+$/.test(label))return Number(label)-1;
  if(/التالي|الجاي|القادم|\bnext\b/.test(q))return;
  return [/^(?:ال)?اول[يا]?$/, /^(?:ال)?ثانيه?$/, /^(?:ال)?ثالثه?$/].findIndex((r,i)=>
    r.test(label??'')||new RegExp('\\b'+['first','second','third'][i]+' stop\\b').test(q));
}
export function proposeEdit(q:string,plan:Visit){
  if(/^(?:ضيف|اضف|زيد|add) /.test(q)&&/محط|stop|لخطتي|للزياره|to (?:the |my )?(?:plan|visit)/.test(q)){
    const added=parseVisit(q).stops;
    if(added.length!==1||plan.stops.includes(added[0])||plan.stops.length>=3)return [];
    return [...plan.stops,added[0]];
  }
  const instead=q.match(/^(?:خلص )?بلاش (.+?)(?:،|,| و?بدنا | و?بدي )(.+?) بدلها[.!؟ ]*$/);
  if(instead)q='بدل '+instead[1]+' ب'+instead[2];
  const remove=/^(?:احذف|شيل|الغي|تخطي|delete|remove|skip)\s/.test(q);
  const swap=/^(?:بدل|استبدل|غير|replace|swap)\s/.test(q);
  if(!remove&&!swap)return;
  if(!/محط|\bstop\b/.test(q)&&!stopKeys.some(id=>patterns[id].test(q)))return;
  const index=stopIndex(q);
  const stop=index!==undefined?plan.stops[index]:/التالي|الجاي|\bnext\b/.test(q)?
    plan.stops.find(id=>!plan.done[id]):parseVisit(q.replace(/^(?:احذف|شيل|الغي|تخطي|delete|remove|skip)\s/,'')).stops[0];
  if(!stop||!plan.stops.includes(stop)||plan.done[stop])return [];
  const stops=[...plan.stops],i=stops.indexOf(stop);
  if(remove){stops.splice(i,1);return stops}
  const replacement=parseVisit(q.replace(/^(?:بدل|استبدل|غير|replace|swap)\s/,'')).stops.filter(k=>k!==stop);
  if(replacement.length!==1||stops.includes(replacement[0]))return [];
  stops[i]=replacement[0];
  return stops;
}

// At most three stops. Preserve completed positions and break ties in the visitor's order.
export function groupFloors(db:DB,v:VisitorState,summary:Summary){
  const pending=summary.rows.filter(r=>!r.done);
  if(summary.incomplete||pending.length<2)return;
  const start=(visitorSpot(db,v)??defaultSpot(db,v.mallId))?.floorId;
  const count=(order:typeof pending)=>{
    let changes=0,from=start;
    for(const r of order){
      const to=db.stores.find(s=>s.id===r.selected?.store)?.floorId;
      if(from&&to!==from)changes++;
      from=to;
    }
    return changes;
  };
  let best=pending;
  function order(rows:typeof pending,rest:typeof pending){
    if(!rest.length&&count(rows)<count(best))best=rows;
    for(const r of rest)order([...rows,r],rest.filter(o=>o!==r));
  }
  order([],pending);
  if(best===pending)return;
  let i=0;
  return summary.rows.map(r=>r.done?r.id:best[i++].id);
}
