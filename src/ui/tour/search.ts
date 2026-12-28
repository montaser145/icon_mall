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
const groups: [RegExp, RegExp][] = [
  [/^(مطاعم|مطعم|restaurants?|food|اكل)$/, /Food|KFC|Pizza|Burger|Restaurant|Hardeez|Waffle|Snack Corner|Parmesan/],
  [/^(قهوه|كافيهات|كافيه|مقاهي|coffee|cafes?)$/, /Coffee|Cafe|Espresso|Segafredo|Papparouti/],
  [/^(تسليه|ترفيه|العاب|entertainment|games)$/, /Cinema|Bowling|Break Out|Jungle|Toys/],
  [
    /^(ملابس|ازياء|fashion|clothes)$/,
    /Clothes|LOFT|KOTON|Penti|Springfield|Wrangler|GUESS|Piazza Italia|Mayoral|Sportwear|Sarar|Multi Brand/,
  ],
  [/^(حلويات|desserts?)$/, /Froyo|Nutella|Ice Cream|Waffle|Bake n Roll/],
];
const groupIds = ['food', 'coffee', 'kids', 'fashion', 'coffee'];
export const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[ً-ْـ]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
export type Destination = {
  level: number;
  place: string;
  title: string;
  extra?: string;
  category?: string;
  offer?: boolean;
  facility?: boolean;
};
export const directory = places.flatMap((list, level) => list.map((place) => ({ level, place, title: place })));
export function matches(d: Destination, q: string) {
  const term = clean(
    q
      .trim()
      .replace(
        /^(?:وين|فين|أين|اين|كيف (?:أ|ا)وصل|where (?:can i find|is|are)|how do i get to)\s+(?:(?:بلاقي|الاقي|ألاقي|محل|مطعم|the|a)\s+)*/i,
        '',
      ),
  );
  if (q === '@offers') return !!d.offer;
  if (q === '@services') return !!d.facility;
  if (q === '@shops') return !d.facility && !/food|coffee|kids|services/.test(categoryFor(d));
  if (!term) return !q.trim();
  const raw = term.length > 4 ? term.replace(/^ال/, '') : term;
  if (/^(نظارات|بصريات|glasses|eyeglasses|optics|eyewear|spectacles)$/.test(raw) && /Optics/.test(d.place)) return true;
  const category = groups.find(([re]) => re.test(raw));
  if (category) return category[1].test(d.place) || (!!d.category && groupIds[groups.indexOf(category)] === d.category);
  return [d.title, d.extra || '', aliases[d.place] || ''].some(
    (value) => clean(value).includes(term) || clean(value).includes(raw),
  );
}
export function categoryFor(d: Destination) {
  if (d.category) return d.category;
  if (d.facility) return 'services';
  const i = groups.findIndex(([, re]) => re.test(d.place));
  if (i >= 0) return groupIds[i];
  if (/Optics|Entrance|Exchange|Elevator|Bank|Management|Pharmacy|Jawwal|Ooredoo/.test(d.place)) return 'services';
  if (/Inglot|Beauty/.test(d.place)) return 'beauty';
  return 'other';
}
export const tourLink = (level: number, place: string) =>
  'v-tour-' +
  (place.startsWith('@')
    ? place.slice(1)
    : level + '-' + (place.startsWith('!') ? place.slice(1) : places[level].indexOf(place)));
// Direct location questions only. No category, price or recommendation fallback.
export function askedPlace(query: string) {
  const location = query
    .toLowerCase()
    .trim()
    .replace(/^(وين|فين|اين|أين|كيف (?:أ|ا)وصل|where(?: is|'s)?|how do i get to)\s+(?:بلاقي |محل |مطعم |لـ? |the )?/, '');
  const term = clean(location.replace(/(?:\s+و?كيف\s+(?:ب|أ|ا)?وصل.*|\s+and how do i get there.*)$/i, ''));
  if (term.length < 3) return;
  const found = directory.filter(
    (d) =>
      clean(d.place) === term ||
      (aliases[d.place] || '')
        .split(' ')
        .some(
          (word) =>
            clean(word) === term &&
            word.length >= 4 &&
            !/^(نظارات|ملابس|مدخل|قهوة|العاب|حلويات|بيتزا|مجوهرات|مطعم|صيدلية|كافيه|صرافة|دجاج|برجر|برغر|اكل|بنك|مقهى|عصائر|سينما|مصعد)$/.test(
              word,
            ),
        ) ||
      (d.place === 'KFC' && term === 'كيافسي'),
  );
  if (found.length === 1 && !/^(pizza|toys|clothes|jewelry|cinema|entrance|hypermarket)$/.test(term)) return found[0];
}
