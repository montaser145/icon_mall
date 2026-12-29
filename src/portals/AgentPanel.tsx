import { answer, budgetIn } from '../domain/assistant';
import { describeCard } from '../domain/request';
import { useEffect, useState } from 'react';
import { visitor } from '../data/visitorServices';
import { queryFor, subjectOf } from './requestSummary';
import { useKept } from '../ui/nav';
import { n, t, norm } from '../i18n';
import { go, ui } from '../ui/kit';
import { directory, matches, tourLink } from '../ui/tour/search';
import { demoServices, levelNames } from '../ui/tour/services';
import { slotFor } from '../ui/tour/tenants';
import { useV } from './visitorCards';
import { locate } from './places';
import { visitorSpot } from '../domain/selectors';

type Finish = (query: string) => void;
const subjects = () => ({
  pizza: t('بيتزا', 'Pizza'),
  burger: t('برجر', 'Burger'),
  coffee: t('قهوة', 'Coffee'),
  food: t('أكل', 'Food'),
  gift: t('هدية','Gift'),
  shoes: t('حذاء رياضي', 'Running shoes'),
  coat: t('معطف', 'Coat'),
  perfume: t('عطر', 'Perfume'),
  kids: t('أطفال', 'Kids'),
  dessert: t('كنافة', 'Kunafa'),
  deal: t('عروض اليوم', 'Today’s offers'),
});
type Choice = keyof ReturnType<typeof subjects>;
const groups: Record<string, Choice[]> = {
  food: ['food', 'pizza', 'burger', 'coffee'],
  shop: ['shoes', 'coat', 'perfume', 'kids'],
  gift: ['perfume', 'kids', 'coat', 'dessert'],
  save: ['deal', 'pizza', 'coffee', 'shoes'],
};
function searchFor(id: Choice) {

  if (id === 'deal') return t('شو في عروض اليوم؟', 'What offers are available today?');
  if (id === 'dessert') return t('كنافة', 'Knafeh');
  return subjects()[id];
}
function Aim({ task, run }: { task: string; run: Finish }) {
  const options = groups[task];
  const [choice, choose] = useState(options[0]),
    [limit, setLimit] = useState('');
  const amount = limit.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
  const valid = !amount || (/^[0-9]{1,5}$/.test(amount) && Number(amount) > 0);
  const query =
    (task === 'save' && choice !== 'deal' ? t('عروض ', 'Offers ') : '') +
    searchFor(choice) +
    (amount ? t(' لحد ' + amount + ' شيكل', ' max ' + amount + ' ILS') : '');
  return (
    <form
      className="agent-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) run(query);
      }}
    >
      <p>
        {task === 'gift'
          ? t('أي نوع هدية بتحب نبدأ فيه؟', 'What sort of gift are you looking for?')
          : t('اختار شو أدوّر لك عليه', 'What should I look for?')}
      </p>
      <div className="agent-choices">
        {options.map((id) => (
          <button type="button" key={id} data-choice={id} aria-pressed={choice === id} onClick={() => choose(id)}>
            {subjects()[id]}
          </button>
        ))}
      </div>
      <label>
        {t('حدّ الميزانية بالشيكل (اختياري)', 'Spending limit in ILS (optional)')}
        <input
          className="agent-limit"
          value={limit}
          maxLength={5}
          inputMode="numeric"
          placeholder={t('مثلاً 100', 'e.g. 100')}
          onChange={(e) => setLimit(e.target.value)}
          aria-invalid={!valid}
        />
      </label>
      {!valid && <small role="alert">{t('اكتب مبلغًا صحيحًا أكبر من صفر', 'Enter a positive whole number')}</small>}
      <button type="submit" className="agent-run" disabled={!valid}>
        {t('اعرض الخيارات', 'Show options')}
      </button>
    </form>
  );
}
function Directions() {
  const { mall, stores, db, v } = useV(),
    spot = visitorSpot(db, v);
  const [q, set] = useState('');
  const plan =
    mall.id === 'm1'
      ? [...directory, ...demoServices()].map((d) => ({
          ...d,
          link: tourLink(d.level, d.place) + '-route',
          floor: levelNames()[d.level],
        }))
      : [];
  const results = [
    ...stores.map((s) => ({
      title: n(s.name),
      extra: s.name.en + ' ' + s.name.ar,
      category: s.catId,
      level: 0,
      place: '@' + s.id,
      floor: n(db.floors.find((f) => f.id === s.floorId)?.name),
      link: slotFor(s) ? 'v-tour-' + s.id + '-route' : 'v-way-' + s.id,
    })),
    ...plan,
  ].filter((d) => matches(d, q));
  return (
    <section className="agent-panel">
      <button className="agent-start" onClick={() => locate()}>
        {t('من ', 'From ')}
        {spot ? n(spot.label) : t('المدخل الرئيسي', 'Main entrance')} · {t('تغيير', 'Change')}
      </button>
      <label>
        {t('إلى وين؟', 'Where to?')}
        <input
          type="search"
          value={q}
          placeholder={t('اسم المحل أو المرفق', 'Store or facility')}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <small>
        {t(
          'المواقع والمسارات تقريبية. اضغط على وجهة لعرض الطريق.',
          'Approximate locations and routes. Choose a destination to see directions.',
        )}
      </small>
      <div className="agent-rows">
        {results.map((d) => (
          <button
            key={d.link}
            onClick={() => {
              ui.close();
              go(d.link, { fromAgent: true });
            }}
          >
            <bdi>{d.title}</bdi>
            <small>{d.floor}</small>
          </button>
        ))}
      </div>
      {!results.length && <p role="status">{t('جرّب اسم محل أو مرفق ثاني', 'Try another store or facility')}</p>}
    </section>
  );
}
function Plan({ run, prompt }: { run: Finish; prompt:string }) {
  const { v, mall,db,session,now } = useV();
  const key = mall.id + ':' + v.id;
  const [saved, save] = useKept<Choice[]>('agent-plan:' + key, [], 'visit');
  type Picks = Partial<Record<Choice,string>>;
  const [trip,update]=useKept<{choices:Picks;done:Picks;budget:string}>('trip:'+key,{choices:{},done:{},budget:''},'visit');
  const [draft,edit]=useState<Choice[]>(()=>{
    if(!prompt)return saved;
    const rules:[Choice,RegExp][]=[['food',/غد|اكل|أكل|اتغد|food|lunch/i],['coffee',/قهو|coffee/i],['gift',/هدي|gift/i],['shoes',/حذاء|احذ|shoe/i],['kids',/طفل|اطفال|kids/i]];
    return rules.map(([id,r])=>({id,pos:prompt.search(r)})).filter(x=>x.pos>=0).sort((a,b)=>a.pos-b.pos).slice(0,3).map(x=>x.id);
  });
  const [budget,setBudget]=useState(prompt?String(budgetIn(prompt)||''):trip.budget);
  const [ready, review] = useState(!prompt && saved.length > 0);
  const options:Choice[]=['food','coffee','shoes','kids','perfume','deal','gift','dessert'];
  const rows=(ready?saved:draft).map(id=>{
    const queries=id==='gift'?['perfume','kids','dessert'] as Choice[]:[id];
    const items=queries.flatMap(choice=>answer(db,{mallId:mall.id,lang:session.lang,loc:v.loc,
      q:searchFor(choice)+t(' الأرخص',' cheapest')},now).cards)
      .map(card=>({id:card.id,item:describeCard(db,mall.id,card,now)}))
      .filter(x=>x.item?.price!==undefined).sort((a,b)=>a.item!.price!-b.item!.price!);
    const selected=trip.choices[id]?items.find(x=>x.id===trip.choices[id]):items[0];
    return {id,items,selected,done:!!selected&&trip.done[id]===selected.id};
  });
  const total=rows.reduce((a,row)=>a+(row.selected?.item?.price??0),0);
  const incomplete=rows.some(r=>!r.selected);
  const next=rows.find(r=>!r.done);
  const over=Number(trip.budget)>0 && total>Number(trip.budget);
  function confirm(){
    const choices:Picks={}, done:Picks={};
    for(const id of draft){
      choices[id]=(!prompt&&trip.choices[id]) || rows.find(r=>r.id===id)?.items[0]?.id;
      done[id]=!prompt?trip.done[id]:undefined;
    }
    save(draft);update({budget,choices,done});review(true);
  }
  return <section className="agent-panel col trip">
    {!ready ? <>
      <p>{t('اختار لحدّ ٣ محطات بترتيب زيارتك','Pick up to three stops in order')}</p>
      <div className="agent-choices">{options.map(id=>{
        const index=draft.indexOf(id);
        return <button key={id} data-stop={id} aria-pressed={index>=0} disabled={index<0&&draft.length>=3}
          onClick={()=>edit(index<0?[...draft,id]:draft.filter(k=>k!==id))}>
          {index>=0&&index+1+' · '}{subjects()[id]}
        </button>
      })}</div>
      <label>{t('ميزانية الزيارة بالشيكل','Visit budget in ILS')}
        <input className="inp" value={budget} placeholder={t('اختياري','Optional')} inputMode="numeric" maxLength={5}
          onChange={e=>setBudget(norm(e.target.value).replace(/\D/g,''))}/>
      </label>
      <button className="agent-run" disabled={!draft.length || (!!budget&&!Number(budget))} onClick={confirm}>
        {prompt&&saved.length?t('استبدل خطة الزيارة','Replace visit plan'):t('راجع ترتيب الزيارة','Review visit')}
      </button>
    </> : <>
      <div className="trip-summary">
        <strong>{incomplete?t('مجموع جزئي','Partial total'):t('مجموع الزيارة','Visit total')} · <bdi>₪{total}</bdi></strong>
        {Number(trip.budget)>0&&<span>{over?t('فوق الميزانية','Over budget'):t('المتبقي','Left')} · <bdi>₪{Math.abs(Number(trip.budget)-total)}</bdi></span>}
        <small>{t('أسعار تقديرية حسب الخيارات المتاحة','Estimates based on available items')}</small>
      </div>
      {rows.map(({id,items,selected,done},i)=>{
        const item=selected?.item;
        return <div key={id} className="trip-stop" data-current={next?.id===id}>
          <div className="agent-rows">
            <button data-stop={id} onClick={()=>run(id==='gift'&&item?n(item.title):searchFor(id))}>
              <strong>{i+1} · {subjects()[id]}</strong>
              <small>{t('استكشف','Explore')}</small>
            </button>
          </div>
          <select className="inp" aria-label={subjects()[id]} value={selected?.id??''} onChange={e=>update({...trip,choices:{...trip.choices,[id]:e.target.value},done:{...trip.done,[id]:undefined}})}>
            {!selected&&<option disabled value="">{t('غير متاح، اختر بديلاً','Unavailable, choose another')}</option>}
            {items.map(x=><option key={x.id} value={x.id}>{n(x.item!.title)} · ₪{x.item!.price}</option>)}
          </select>
          {item&&<>
            <small>{n(item.store.name)} · {item.floor&&n(item.floor.name)}</small>
            <div className="trip-buttons">
              <button className="visit-route" onClick={()=>{
                update({...trip,choices:{...trip.choices,[id]:selected.id}});
                ui.close();
                go(slotFor(item.store)?'v-tour-'+item.store.id+'-route':'v-way-'+item.store.id,{fromAgent:true});
              }}>{next?.id===id?t('ابدأ المسار','Start route'):t('الخريطة','Map')}</button>
              <button aria-pressed={done} onClick={()=>update({...trip,choices:{...trip.choices,[id]:selected.id},done:{...trip.done,[id]:done?undefined:selected.id}})}>
                {done?t('✓ تمت الزيارة','✓ Visited'):t('أنهيت المحطة','Mark visited')}
              </button>
            </div>
          </>}
        </div>
      })}
      <p role="status">{next?t('المحطة التالية','Next stop')+' · '+subjects()[next.id]:t('أنهيت زيارتك!','Visit completed!')}</p>
      <button className="agent-run" onClick={()=>review(false)}>{t('عدّل المحطات','Edit stops')}</button>
    </>}
    {!!draft.length&&<button onClick={()=>{edit([]);review(false);if(ready){save([]);update({budget:'',choices:{},done:{}});setBudget('')}}}>
      {t('مسح المحطات','Clear stops')}
    </button>}
  </section>;
}
function Voice({ insert }: { insert: Finish }) {
  const [recording, set] = useState(false);
  const samples = [t('وين KFC؟', 'Where is KFC?'), t('عروض بيتزا', 'Pizza offers'), t('أقرب قهوة', 'Nearest coffee')];
  return (
    <section className="agent-panel">
      <small>{t('تجربة صوتية محلية. لن يتم تشغيل الميكروفون.', 'Voice demo. Your microphone stays off.')}</small>
      <button
        className="agent-voice"
        aria-pressed={recording}
        onClick={() => {
          if (recording) insert(samples[1]);
          else set(true);
        }}
      >
        {recording ? t('أوقف وأدرج المثال', 'Stop and insert example') : t('جرّب التسجيل', 'Simulate recording')}
      </button>
      {recording && <p role="status">{t('محاكاة لتجربة «عروض بيتزا»', 'Simulating “Pizza offers”')}</p>}
      <p>{t('اختار مثالًا لتعديله قبل الإرسال', 'Choose a sample to edit before sending')}</p>
      <div className="agent-rows">
        {samples.map((q) => (
          <button className="agent-sample" key={q} onClick={() => insert(q)}>
            {q}
          </button>
        ))}
      </div>
    </section>
  );
}
function ImageSearch({ insert }: { insert: Finish }) {
  const [file, set] = useState<File>(),
    [url, show] = useState(''),
    [bad, fail] = useState(false);
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    show(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return (
    <section className="agent-panel">
      <small>
        {t(
          'معاينة محلية فقط. اختار محتوى الصورة يدويًا لتجربة البحث، بدون رفعها أو تحليلها.',
          'Local preview only. Select the subject manually to try search. No upload or analysis.',
        )}
      </small>
      <label>
        {t('اختر صورة', 'Choose an image')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const invalid = !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 8 * 1024 * 1024;
            show('');
            fail(invalid);
            set(invalid ? undefined : f);
          }}
        />
      </label>
      {bad ? (
        <p role="alert">{t('جرّب صورة JPG أو PNG أو WebP حتى ٨ ميغابايت', 'Try JPG, PNG or WebP up to 8 MB')}</p>
      ) : (
        url && <img src={url} alt={t('معاينة الصورة', 'Image preview')} onError={() => fail(true)} />
      )}
      <div className="agent-choices">
        {(['shoes', 'pizza', 'coat', 'perfume'] as const).map((id) => (
          <button disabled={!url || bad} className="agent-subject" key={id} onClick={() => insert(searchFor(id))}>
            {subjects()[id]}
          </button>
        ))}
      </div>
    </section>
  );
}
function Memory({ run }: { run: Finish }) {
  const { db, v, mall, session } = useV();
  const ctx = db.convs.find(c => c.id === v.convId && c.mallId === mall.id && c.visitorId === session.visitorId)?.ctx;
  const [value, setValue] = useState(String(ctx?.budget || ''));
  const [subject,setSubject] = useState(ctx?subjectOf(ctx):'');
  const [floor,setFloor] = useState(ctx?.floor);
  const [offersOnly,only] = useState(!!ctx?.offersOnly);
  const [people,group] = useState(ctx?.people);
  const [strict,exclude] = useState(!!ctx?.strict);
  const [minimum,lower] = useState(String(ctx?.minPrice||''));
  if (!ctx) return null;
  const number = (s:string)=>s.replace(/[٠-٩]/g, d=>String(d.charCodeAt(0)-1632)).replace('٫','.');
  const money = (s:string)=>!s||(/^\d{1,5}(?:\.\d{1,2})?$/.test(s)&&Number(s)>0);
  const valid = (subject.trim()||offersOnly||value) && money(value) && money(minimum) && Number(minimum)<=Number(value);
  const updated={q:subject,catId:null,budget:Number(value),floor,offersOnly,people,strict:!!value&&!minimum&&strict,minPrice:Number(minimum)||undefined};
  const query=queryFor(updated);
  return <form className="agent-panel col memory-editor" onSubmit={e=>{
    e.preventDefault();
    if(valid&&query)run(query);
  }}>
    <strong dir="auto">{query||t('اختار موضوع البحث','Choose a topic')}</strong>
    <div className="memory-fields">
      <label>{t('حد الميزانية بالشيكل','Budget limit in ILS')}
        <input className="inp" inputMode="decimal" value={value} placeholder={t('بدون حد','No limit')}
          onChange={e=>setValue(number(e.target.value))}/>
      </label>
      <label>{t('الحد الأدنى','Minimum')}
        <input className="inp" inputMode="decimal" value={minimum} placeholder="0" onChange={e=>lower(number(e.target.value))}/>
      </label>
      <label className="span">{t('أبحث عن','Looking for')}
        <input type="search" className="inp" value={subject} maxLength={80} onChange={e=>setSubject(e.target.value)}/>
      </label>
      <label>{t('الطابق','Floor')}
        <select className="inp" value={floor??''} onChange={e=>setFloor(e.target.value===''?undefined:Number(e.target.value))}>
          <option value="">{t('كل الطوابق','All floors')}</option>
          {db.floors.filter(f=>f.mallId===mall.id).map(f=><option key={f.id} value={f.level}>{n(f.name)}</option>)}
        </select>
      </label>
      <label>{t('عدد الأشخاص','Group size')}
        <select className="inp" value={people??''} onChange={e=>group(Number(e.target.value)||undefined)}>
          <option value="">{t('غير محدد','Any')}</option>
          {[...new Set([1,2,3,4,5,6,7,8,people].filter(Boolean))].map(v=><option key={v}>{v}</option>)}
        </select>
      </label>
      <button className="pick" type="button" aria-pressed={offersOnly} onClick={()=>only(!offersOnly)}>{offersOnly?'✓ ':''}{t('عروض فقط','Offers only')}</button>
      <button className="pick" type="button" disabled={!value||!!minimum} aria-pressed={updated.strict} onClick={()=>exclude(!strict)}>{updated.strict?'✓ ':''}{t('أقل من الحد','Below limit')}</button>
    </div>
    {!valid&&<small role="alert">{t('راجع موضوع الطلب ونطاق السعر','Check the topic and price range')}</small>}
    <button className="agent-run" type="submit" disabled={!valid||!query}>{t('اعرض النتائج','Show results')}</button>
    {ctx.budget>0&&<button type="button" className="pick" onClick={()=>{setValue('');lower('');exclude(false)}}>{t('بدون حد للسعر','Remove price limit')}</button>}
    <small>{t('ذاكرة الطلب تخص هذه المحادثة. الحفظ على الجهاز اختياري، ولا يشمل موقعك أو الرسائل.','Memory is per chat. Optional device preferences exclude location and messages.')}</small>
    <button type="button" className="pick save-request" disabled={!valid||!query} onClick={()=>{
      visitor.saveRequest(updated);
      ui.toast(t('حفظنا تفضيلاتك على هذا الجهاز','Preferences saved on this device'));
    }}>{t('احفظ تفضيلاتي على الجهاز','Save preferences on device')}</button>
    {v.savedRequest&&<button type="button" className="pick" onClick={e=>{e.currentTarget.form?.querySelector<HTMLButtonElement>(".save-request")?.focus();visitor.saveRequest();ui.toast(t("حُذفت التفضيلات","Preferences deleted"))}}>{t('احذف التفضيلات المحفوظة','Delete saved preferences')}</button>}
    <button type="button" className="pick agent-forget" onClick={()=>{visitor.forgetContext();ui.close()}}>
      {t('امسح ذاكرة هذا الطلب','Clear this request')}
    </button>
  </form>;
}

export default function AgentPanel({ task, finish }: { task: string; finish: Finish }) {
  const done = (value: string) => {
    ui.close();
    finish(value);
  };
  if (task === 'memory') return <Memory run={done} />;
  if (task === 'way') return <Directions />;
  if (task === 'voice') return <Voice insert={done} />;
  if (task === 'image') return <ImageSearch insert={done} />;
  if (task === 'plan'||task.startsWith('plan:')) return <Plan run={done} prompt={task.slice(5)} />;
  return <Aim task={task} run={done} />;
}
