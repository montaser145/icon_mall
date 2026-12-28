import { useRef, useState } from 'react';
import { t } from '../../i18n';
import { places } from './plan';

// Search terms describe plan labels, not additional tenants or recommendations.
const aliases: Record<string, string> = {
  'Hyper Market': 'هايبر ماركت سوبرماركت',
  'Newyork Accessories': 'نيويورك اكسسوارات',
  'Baladna Ice Cream': 'بلدنا بوظة ايس كريم',
  'Titi Optics': 'تيتي بصريات نظارات',
  'Ximi Vogue': 'شيمي فوغ اكسسوارات',
  Ooredoo: 'اوريدو',
  'Piazza Italia': 'بيازا ايطاليا',
  'Italian Furniture': 'اثاث ايطالي مفروشات',
  'Croissant House': 'كروسان هاوس',
  Toys: 'العاب',
  Clothes: 'ملابس',
  Jewelry: 'مجوهرات',
  'Shehab Jewelry': 'شهاب مجوهرات',
  'Nour Alhuda Jewelry': 'نور الهدى مجوهرات',
  'Money Exchange': 'صرافة صراف',
  'Smokers Center': 'سموكرز سنتر',
  '21 Cafe': 'كافيه مقهى 21',
  'Local Brand': 'ماركة محلية',
  Segafredo: 'سيغافريدو',
  Jawwal: 'جوال',
  Vanilla: 'فانيلا',
  'Multi Brand Store': 'ملتي براند ستور',
  'Nevada Cafe': 'نيفادا كافيه مقهى',
  'Hotel Entrance': 'مدخل الفندق',
  'Go Sports': 'جو سبورت رياضة',
  Perspective: 'بيرسبكتيف',
  LOFT: 'لوفت',
  'Adnan Jaber': 'عدنان جابر',
  'Iconic Multi-brand Store': 'ايكونيك ملتي براند',
  'Skating & Bowling': 'تزلج بولينج بولينغ',
  'The National Bank': 'البنك الوطني',
  'Espresso Lab': 'اسبريسو لاب قهوة',
  Popcorn: 'بوشار بوب كورن',
  'Women’s Secret': 'ومن سيكرت',
  Inglot: 'انجلوت',
  'Toys Store': 'العاب',
  'Grand Store': 'جراند ستور',
  Oasis: 'اواسيس واحة',
  'Wrangler Lee': 'رانجلر لي',
  'Multi Brand': 'ملتي براند',
  GUESS: 'جيس غيس',
  'Primark Clothes': 'بريمارك ملابس',
  Galleria: 'غاليريا جاليريا',
  'Break Out': 'بريك اوت',
  Cinema: 'سينما',
  'Cinema 1': 'سينما 1',
  'Cinema 2': 'سينما 2',
  Mirrors: 'ميرورز',
  'Zaman Cafe': 'زمان كافيه مقهى',
  Yoyso: 'يويوسو',
  Springfield: 'سبرينجفيلد',
  'Clothes Store': 'ملابس',
  Ziddy: 'زيدي',
  Flavor: 'فليفر',
  Natural: 'ناتشورال',
  Maslamani: 'مسلماني',
  'MultiBrand Sportwear': 'ملتي براند رياضة',
  Entrance: 'مدخل',
  Penti: 'بنتي بينتي',
  'Icon Mall Management': 'ادارة ايكون مول',
  'New Art Coffee': 'نيو ارت قهوة',
  Telefoni: 'تلفوني',
  KOTON: 'كوتون',
  Kitan: 'كيتان',
  'Trend Store': 'ترند ستور',
  Mayoral: 'مايورال',
  'Uncle Osaka': 'انكل اوساكا',
  'Beauty Care': 'بيوتي كير',
  Sarar: 'سارار',
  Dagi: 'داجي',
  DOGO: 'دوغو دوجو',
  'Tarifi Optics': 'طريفي بصريات نظارات',
  Aisha: 'عائشة',
  'Tarifi Pharmacy': 'صيدلية الطريفي',
  'Natsheh 5&10': 'نتشة',
  BOP: 'بنك فلسطين',
  Jungle: 'جانغل جنجل',
  'Chinese Food': 'اكل صيني',
  'Fit & Fun Parmesan': 'فيت اند فن بارميزان',
  'G-Burger': 'جي برجر برغر',
  'Romman Juices': 'رمان عصائر',
  Sensie: 'سنسي',
  'Snack Corner': 'سناك كورنر',
  Hardeez: 'هارديز',
  KFC: 'كنتاكي كي اف سي دجاج',
  'Healthy Food': 'اكل صحي',
  Pizza: 'بيتزا',
  'Mexican Food': 'اكل مكسيكي',
  'Oskob Arabic Food': 'اسكب اكل عربي',
  'Chickn Waffle': 'دجاج وافل',
  'Melt Burger': 'ملت برجر برغر',
  'Asian Food': 'اكل اسيوي',
  'Maramieh Restaurant': 'مطعم ميرمية مرامية',
  'Lemon Cafe': 'ليمون كافيه مقهى',
  Froyo: 'فرويو',
  Papparouti: 'باباروتي',
  'Bake n Roll': 'بيك ان رول',
  'Nutella Food Bazzar': 'نوتيلا بازار',
  'Panorama Elevator': 'مصعد بانوراما',
};
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[\s.’'&-]/g, '');
const entries = places.flatMap((list, level) =>
  list.map((place) => ({ level, place, terms: normalize(place + ' ' + (aliases[place] || '')) })),
);
export function FindPlace({ floors, choose }: { floors: string[]; choose: (level: number, place: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const label = t('ابحث في كل الطوابق', 'Search all floors');
  const term = normalize(query);
  const results = entries.filter((r) => r.terms.includes(term));
  return (
    <>
      <button
        className="tour-find"
        type="button"
        onClick={() => {
          setQuery('');
          dialog.current?.showModal();
          dialog.current?.querySelector('input')?.focus();
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="M15 15l6 6" />
        </svg>
        {label}
      </button>
      <dialog className="tour-search" ref={dialog} aria-label={label}>
        <div>
          <input
            type="search"
            aria-label={label}
            placeholder={t('اسم المحل أو المعلم', 'Store or landmark')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" aria-label={t('إغلاق', 'Close')} onClick={() => dialog.current?.close()}>
            ×
          </button>
        </div>
        <section key={query}>
          {results.map(({ level, place }) => (
            <button
              key={level + place}
              type="button"
              onClick={() => {
                dialog.current?.close();
                choose(level, place);
              }}
            >
              <bdi>{place}</bdi>
              <span>{floors[level]}</span>
            </button>
          ))}
          {!results.length && (
            <p role="status">{t('ما لقينا اسم مطابق بالمخطط. جرّب اسم ثاني.', 'No match in these plans. Try another name.')}</p>
          )}
        </section>
      </dialog>
    </>
  );
}
