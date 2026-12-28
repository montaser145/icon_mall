import { useEffect, useState } from 'react';
import { useKept } from '../ui/nav';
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
function Plan({ run }: { run: Finish }) {
  const { v, mall } = useV();
  const [steps, set] = useKept<Choice[]>('agent-plan:' + mall.id + ':' + v.id, []);
  const [ready, review] = useState(steps.length > 0);
  const options: Choice[] = ['food', 'coffee', 'shoes', 'kids', 'perfume', 'deal'];
  return (
    <section className="agent-panel">
      <p>
        {ready
          ? t('ابدأ بأي محطة لاكتشاف خياراتها', 'Pick a stop to explore its options')
          : t('اختار لحدّ ٣ محطات بترتيب زيارتك', 'Choose up to 3 stops in the order you want to visit')}
      </p>
      <div className={ready ? 'agent-rows' : 'agent-choices'}>
        {(ready ? steps : options).map((id) => {
          const index = steps.indexOf(id);
          return (
            <button
              key={id}
              data-stop={id}
              disabled={index < 0 && steps.length === 3}
              aria-pressed={ready ? undefined : index >= 0}
              onClick={() => (ready ? run(searchFor(id)) : set(index < 0 ? [...steps, id] : steps.filter((k) => k !== id)))}
            >
              {index >= 0 && index + 1 + ' · '}
              {subjects()[id]}
            </button>
          );
        })}
      </div>
      <button className="agent-run" disabled={!steps.length} onClick={() => review(!ready)}>
        {ready ? t('عدّل المحطات', 'Edit stops') : t('راجع ترتيب الزيارة', 'Review visit')}
      </button>
      {steps.length > 0 && (
        <button
          onClick={() => {
            set([]);
            review(false);
          }}
        >
          {t('مسح المحطات', 'Clear stops')}
        </button>
      )}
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
export default function AgentPanel({ task, finish }: { task: string; finish: Finish }) {
  const done = (value: string) => {
    ui.close();
    finish(value);
  };
  if (task === 'way') return <Directions />;
  if (task === 'voice') return <Voice insert={done} />;
  if (task === 'image') return <ImageSearch insert={done} />;
  if (task === 'plan') return <Plan run={done} />;
  return <Aim task={task} run={done} />;
}
