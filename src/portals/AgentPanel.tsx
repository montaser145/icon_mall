import {exclusionLabel} from '../domain/intent';
import Plan from './Visit';
import {useJourney} from './journey';
import { priceText,validPrice } from '../domain/request';
import { useEffect, useState } from 'react';
import { visitor } from '../data/visitorServices';
import { queryFor, subjectOf } from './requestSummary';

import { n, t } from '../i18n';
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
  const amount=priceText(limit);
  const valid=validPrice(amount);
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
          inputMode="decimal"
          placeholder={t('مثلاً 100', 'e.g. 100')}
          onChange={(e) => setLimit(e.target.value)}
          aria-invalid={!valid}
        />
      </label>
      {!valid && <small role="alert">{t('اكتب مبلغًا موجبًا حتى منزلتين عشريتين', 'Enter a positive amount with up to two decimals')}</small>}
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
  const visit=useJourney(v),spot=visitorSpot(db,v);
  const ctx = db.convs.find(c => c.id === v.convId && c.mallId === mall.id && c.visitorId === session.visitorId)?.ctx;
  const [value, setValue] = useState(String(ctx?.budget || ''));
  const [subject,setSubject] = useState(ctx?subjectOf(ctx):'');
  const [floor,setFloor] = useState(ctx?.floor);
  const [excluded,setExcluded]=useState(ctx?.excluded??[]);
  const [offersOnly,only] = useState(!!ctx?.offersOnly);
  const [people,group] = useState(ctx?.people);
  const [strict,exclude] = useState(!!ctx?.strict);
  const [minimum,lower] = useState(String(ctx?.minPrice||''));
  if (!ctx) return null;
  const number=priceText;
  const money=validPrice;
  const valid = (subject.trim()||offersOnly||value) && money(value) && (minimum==='0'||money(minimum)) && Number(minimum)<=Number(value);
  const updated={q:subject,excluded,catId:null,budget:Number(value),floor,offersOnly,people,strict:!!value&&!Number(minimum)&&strict,minPrice:Number(minimum)||undefined};
  const query=queryFor(updated);
  return <form className="agent-panel col memory-editor" onSubmit={e=>{
    e.preventDefault();
    if(valid&&query)run(query);
  }}>
    <strong dir="auto">{query||t('اختار موضوع البحث','Choose a topic')}</strong>
    <small>{t('لهذه المحادثة فقط. الحفظ على الجهاز لا يغيّر نتائجك الحالية.','For this chat. Saving preferences does not change current results.')}</small>
    {excluded.map(word=><button type="button" key={word} className="pick" onClick={()=>setExcluded(excluded.filter(w=>w!==word))}>{exclusionLabel(word)} ×</button>)}
    <details className="memory-scopes">
      <summary>{t('شو بتتذكّر عنّي؟','What do you remember?')}</summary>
      <p>{t('الطلب الحالي','Current request')} · {queryFor(ctx)}</p>
      <p>{t('الزيارة','Visit')} · {visit?.stops.length?
        [Object.values(visit.done).filter(Boolean).length+'/'+visit.stops.length,
          visit.budget?'₪'+visit.budget:t('بلا حدّ','No limit')].join(' · '):t('لا توجد خطة','No plan')}</p>
      <p>{t('آخر موقع أكّدته','Last confirmed location')} · {spot?n(spot.label):t('غير محدد','Not set')}</p>
      {spot&&<button type="button" onClick={()=>visitor.locate(null)}>{t('انسَ موقعي','Forget my location')}</button>}
      <p>{t('المحفوظ على الجهاز','Saved on device')} · {v.savedRequest?queryFor(v.savedRequest):t('لا يوجد','None')}</p>
    </details>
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
      <button className="pick" type="button" disabled={!value||!!Number(minimum)} aria-pressed={updated.strict} onClick={()=>exclude(!strict)}>{updated.strict?'✓ ':''}{t('أقل من الحد','Below limit')}</button>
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
  if(task.startsWith('visit-change:')||task.startsWith('skip:'))return <Plan run={done} prompt="" origin="" change={task}/>;
  if (task.startsWith('visit-budget:')) return <Plan run={done} prompt="" origin="" limit={task.split(':')[1]}/>;
  if (task === 'plan'||task.startsWith('plan:')) {
    const [,origin,...words]=task.split(':');
    return <Plan run={done} prompt={words.join(':')} origin={origin||''}/>;
  }
  return <Aim task={task} run={done} />;
}
