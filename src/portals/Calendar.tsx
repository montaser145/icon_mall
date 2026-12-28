import { useKept } from '../ui/nav';
import { dayKey } from '../domain/rules';
import { date, getLang, t } from '../i18n';
import { Btn } from '../ui/kit';

type Entry={id:string;title:string;start:number;end:number;note:string;select:()=>void};
export function Calendar({entries,now,title}:{entries:Entry[];now:number;title:string}) {
  const [month,setMonth]=useKept('calendar-month',0), [day,setDay]=useKept('calendar-day','');
  const [expanded,setExpanded]=useKept('calendar-open',false);
  const today=new Date(now);
  const at=(d:number)=>new Date(today.getFullYear(),today.getMonth()+month,d);
  const first=at(1);
  const label=first.toLocaleDateString(getLang()==='ar'?'ar-u-nu-latn-ca-gregory':'en',{month:'long',year:'numeric'});
  const entriesFor=(a:number,b:number)=>entries.filter(x=>x.start<b&&x.end>=a).sort((x,y)=>x.start-y.start);
  const days=Array.from({length:new Date(first.getFullYear(),first.getMonth()+1,0).getDate()},(_,i)=>at(i+1));
  const chosen=days.find(x=>dayKey(+x)===day);
  const list=chosen?entriesFor(+chosen,+at(chosen.getDate()+1)):entriesFor(+first,+at(days.length+1));
  const move=(i:number)=>{setMonth(i);setDay('');};
  return <details className="fold calendar" open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}><summary>{title}</summary>
    <div className="row between">
      <Btn sm onClick={()=>move(month-1)}>{t('الشهر السابق','Previous month')}</Btn>
      <b aria-live="polite">{label}</b>
      <Btn sm onClick={()=>move(month+1)}>{t('الشهر التالي','Next month')}</Btn>
    </div>
    <div className="dates">
      {(getLang()==='ar'?['أحد','إثن','ثلا','أرب','خمي','جمع','سبت']:['Su','Mo','Tu','We','Th','Fr','Sa']).map(s=><span key={s}>{s}</span>)}
      {days.map((dt,i)=>{
        const key=dayKey(+dt), count=entriesFor(+dt,+at(i+2)).length;
        return <button key={key} type="button" style={i===0?{gridColumnStart:first.getDay()+1}:undefined}
          aria-current={key===dayKey(now)?'date':undefined} aria-pressed={key===day}
          aria-label={date(+dt)+' · '+count} onClick={()=>setDay(key===day?'':key)}>{i+1}{count>0&&<b>{count}</b>}</button>;
      })}
    </div>
    <div className="row between"><b role="status">{chosen?date(+chosen):label} · {list.length}</b>
      <Btn sm onClick={()=>move(0)}>{t('هذا الشهر','This month')}</Btn></div>
    {list.length?<div className="lines">{list.map(x=><button key={x.id} type="button" className="li" onClick={x.select}>
      <span className="grow"><b>{x.title}</b><br/>{x.note}</span><span>{date(x.end)}</span></button>)}</div>
      :<p>{t('لا مواعيد في الفترة المختارة','No entries in this period')}</p>}
  </details>;
}
