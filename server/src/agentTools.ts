import { allowed, chat, clean, continuation, type Selection, type Working } from './agentContext.ts';
import { sql } from 'drizzle-orm';
import type { Tx } from './db.ts';
import { position, distances, edition, listed, overview, together } from './directory.ts';
import type { entries } from './directory.ts';
import { catalogClock, personal, wake } from './catalog.ts';
import { policy, type Options } from './agentSettings.ts';
import type { Intent, Mode } from './agentProvider.ts';

type Label = { ar: string; en: string };
type Store = Awaited<ReturnType<typeof entries>>[number];
export type Item = {
  id: string;
  store_id: string;
  kind: 'offer' | 'product';
  boundary: string;
  units: number | null;
  data: {
    name: Label;
    priceMinor: number;
    beforeMinor?: number;
    serves?: number;
    keywords?: string[];
    catId?: string;
    claimable?: boolean;
    qty?: number;
    perVisitor?: number;
  };
};
// Amounts and party sizes are often written as words: "بخمسين شيكل", "لأربع أشخاص".
const spelled: [string, number][] = [
  ['خمسمي[ةه]', 500],
  ['ميتين', 200],
  ['مي[ةه]|مئ[ةه]|مائ[ةه]', 100],
  ['تسعين', 90],
  ['[ثت]مانين', 80],
  ['سبعين', 70],
  ['ستين', 60],
  ['خمسين', 50],
  ['[أا]ربعين', 40],
  ['[ثت]لا[ثت]ين', 30],
  ['عشرين', 20],
  ['خمسطعش|خمسة عشر', 15],
  ['عشر[ةه]?', 10],
  ['تسع[ةه]?', 9],
  ['[ثت]ماني?[ةه]?', 8],
  ['سبع[ةه]?', 7],
  ['ست[ةه]?', 6],
  ['خمس[ةه]?', 5],
  ['[أا]ربع[ةه]?', 4],
  ['[ثت]لا?[ثت][ةه]?', 3],
  ['[إا]?[ثت]نين', 2],
];
const spelling = spelled.flatMap(([word, n]) => [
  [
    new RegExp(`(^|\\s)([بل]?)(?:${word})(?=\\s+(?:شيكل|شواكل|₪|[أا]شخاص|شخص|[أا]نفار|نفر))`, 'gu'),
    `$1$2 ${n}`,
  ] as const,
  [new RegExp(`((?:بحدود|تحت|لحد|[أا]قل من|ميزانيتي) )(?:ال)?(?:${word})(?=\\s|$)`, 'gu'), `$1${n}`] as const,
]);
const numeral = new RegExp(`^[بل]?(?:ال)?(?:${spelled.map(([w]) => w).join('|')})$`, 'u');
const digits = (s: string) =>
  s
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15))
    .replace(/٫/g, '.')
    .replace(/ـ/g, '');
// For the visitor's message only. Product names never need it.
const amounts = (s: string) => spelling.reduce((out, [from, to]) => out.replace(from, to), digits(s));
const norm = (x: string) =>
  digits(x)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
const names = (n: Label) => [norm(n.ar), norm(n.en)].filter(Boolean);
const includes = (s: string, w: string) => !!w && (' ' + s + ' ').includes(' ' + w + ' ');
const aliases: Record<string, string> = {
  pizza: 'بيتزا',
  بيتسا: 'بيتزا',
  بيتزه: 'بيتزا',
  coffee: 'قهوه',
  كافي: 'قهوه',
  burger: 'برجر',
  برغر: 'برجر',
  laptop: 'لابتوب',
  glasses: 'نظارات',
  roses: 'ورد',
  rose: 'ورد',
  shoes: 'احذيه',
  حذاء: 'احذيه',
  بوط: 'احذيه',
  صندل: 'احذيه',
  كندره: 'احذيه',
  restaurants: 'مطاعم',
  restaurant: 'مطاعم',
  مطعم: 'مطاعم',
  food: 'مطاعم',
  اكل: 'مطاعم',
  غدا: 'مطاعم',
  غداء: 'مطاعم',
  اتغدي: 'مطاعم',
  نتغدي: 'مطاعم',
  عشا: 'مطاعم',
  عشاء: 'مطاعم',
  اتعشي: 'مطاعم',
  نتعشي: 'مطاعم',
  lunch: 'مطاعم',
  dinner: 'مطاعم',
  gift: 'هديه',
  gifts: 'هديه',
  هدايا: 'هديه',
  shoe: 'احذيه',
  elevator: 'مصعد',
  lift: 'مصعد',
  stairs: 'درج',
  entrance: 'مدخل',
};
// "Gift" says why, not what. A florist without that keyword still sells one.
const products = new Set(Object.values(aliases).filter((w) => w !== 'هديه'));
const stop = new Set(
  norm(
    'شو فيه في ايش اي وين بلاقي اقدر الاقي بدّي بدي ابحث بحث اعطيني اقترح علي اختار لنا لي نفسي من الى عن على عند مول اليوم هسا الان حاليا محلات محل متاجر متجر متوفر من فضلك فيه طابق الطابق بالطابق دور الدور floor باقل بسعر ب عروض عرض خصم خصومات تنزيلات اقل اكثر تحت بسعر شيكل شيكلين ميزانيتي ميزانيه لحد بحدود بس حدود حد اقصى مبلغ اشخاص شخص نفر ناس دليل تصفح المول قريب الاقرب اقرب ارخص احسن افضل طريق كيف اوصل دلني ممكن انصحني يكون سعر سعره اسعار find a an show the shops store stores shop where is are i can please me recommend suggest for of in at mall want any today now near nearest closest directions to offers offer deals deal discount discounts under less than up budget ils nis people person directory browse only best cheap cheapest some looking ب ل و هون هان عندكم عندك عندهم اشتري اشتريلي جيب اجيب شوف اشوف لو سمحت موجود يعني كمان هيك هلا هلق اليوم شواكل انفار بميزانيه وميزانيه i d would buy get need',
  ).split(' '),
);
// "وردة" and "ورد" are the same request.
const root = (w: string) => (w.length > 3 ? w.replace(/ه$/, '') : w);
function plain(s: string) {
  const tokens = norm(s)
    .split(' ')
    .filter((w) => w && !stop.has(w) && !/^\d+$/.test(w));
  return (
    tokens
      .map((w) => w.replace(/^(?:[وبفك]?ال|لل)(?=.{3})/u, ''))
      .filter((w) => !stop.has(w))
      // "وبرجر": the "and" is not part of the product.
      .map((w) =>
        /^و.{3}/.test(w) && (Object.hasOwn(aliases, w.slice(1)) || products.has(w.slice(1))) ? w.slice(1) : w,
      )
      .map((w) => (Object.hasOwn(aliases, w) ? aliases[w] : w))
  );
}
const words = (s: string) => plain(s).map(root);
// Details that may be missing from a product name. Used only when the full wording finds nothing.
const soft = new Set(
  words(
    'كاسة كاس كوب فنجان علبة قطعة حبة صحن وجبة ساخن ساخنة سخن سخنة بارد باردة كبير كبيرة صغير صغيرة وسط حلو حلوة طيب طيبة زاكي زاكية مرتب مرتبة لابني لبنتي لامي لابوي لزوجتي لزوجي لاخوي لاختي لصاحبي لصاحبتي للاولاد للبيت cup hot cold big large small nice good my son daughter wife husband',
  ),
);
const snack = new Set(
  words(
    'قهوة شاي عصير مشروب مشروبات ماء مياه كولا حلويات حلوى كيك بوظة ايسكريم كرواسون دونات coffee tea juice drink water dessert cake icecream croissant donut',
  ),
);
const match = (terms: string[], ...values: string[]) => {
  const tags = new Set(words(values.join(' ')));
  return terms.every((w) => tags.has(w));
};
// Answer a listed question in other words, when it covers everything the visitor asked.
function knownAnswer(faq: Options['faq'], ...texts: string[]) {
  for (const text of texts) {
    const exact = faq.find((f) => norm(f.question) === norm(text));
    if (exact) return exact;
    const asked = words(text).filter((w) => !soft.has(w));
    const close = faq.filter((f) => {
      const covered = new Set(words(f.question));
      const content = [...covered].filter((w) => !/^(?:هل|يوجد|هناك|do|you|have|does|the)$/.test(w));
      return asked.length > 0 && asked.every((w) => covered.has(w)) && asked.length * 2 >= content.length;
    });
    if (close.length === 1) return close[0];
  }
}
const opening =
  /ساعات (?:ال)?(?:دوام|عمل)|دوام|فتح المول|(?:^| )(?:متي|امتي|ايمتي|لامتي|لايمتي|اي ساعه|الساعه كم|كم الساعه)(?: \S+){0,3} (?:[بت]?[يت]?(?:فتح|سكر|غلق)\S*|فاتح\S*|مسكر\S*)|(?:مول|محل) (?:فاتح|مسكر)|(?:فاتح|مسكر) (?:ال)?(?:مول|محل)|(?:working|opening|closing) hours|(?:when|what time) .*(?:open|close)/;
function identified(stores: Store[], q: string) {
  return stores
    .filter((s) => names(s.name).some((n) => includes(q, n)))
    .sort(
      (a, b) =>
        Math.max(...names(b.name).map((n) => n.length)) - Math.max(...names(a.name).map((n) => n.length)),
    );
}
// "رتبلي زيارة ...", "خططلي جولتي", "plan my visit"
const visiting =
  /(?:^| )(?:(?:رتب|خطط|نظم|جهز)\S* )?(?:ل|ال)?(?:زيار(?:ه|تي|تنا)|جول(?:ه|تي|تنا)|مشوار\S*)(?= |$)|(?:^| )(?:رتبلي|رتبيلي|خططلي|خططيلي)(?= |$)|\b(?:plan|organi[sz]e)\b.*\b(?:visit|trip|tour|day)\b/;
// Words that begin with the letter "و" themselves, so it is not "and".
const waw = /^(?:ورد|ورود|وجب|وشاح|ورق|وساد|وسايد|واقي|وحد|واحد|وين|والله|وقت|وزن|وسط|ولد|ولاد|وصل|وجه|واي)/;
const aside = new Set(
  norm(
    'بنفس نفس ميزانيه الميزانيه بميزانيه وميزانيه same with تشمل يشمل بسقف مجموع كلهم رتب رتبلي رتبيلي خطط خططلي خططيلي نظم جهز زياره زيارتي زيارتنا جوله جولتي جولتنا مشوار مشواري خطه اشرب نشرب اخذ اخد ناخذ اروح نروح امر نمر عندي معي معنا كلشي شي اشي plan organize organise visit trip tour day drink eat grab then buy total',
  ).split(' '),
);
function wishesOf(raw: string, named?: string) {
  return raw
    .replace(/ل?شخصين|لاثنين|ل?ثلاث[ةه] [أا]شخاص|(?:two|three) people|for \d+ people/gi, ' ')
    .replace(/ل?ـ?\s?\d+\s*(?:[أا]شخاص|شخص|نفر|people|persons?)/gi, ' ')
    .split(/[,،+&:.؟?!\n]|\band\b|\bthen\b|(?:^|\s)(?:ثم|بعدين|وبعدين|وكمان|كمان)(?=\s)/i)
    .flatMap((part) =>
      norm(part)
        .split(/(?:^| )(?=و\S{2})/)
        .reduce<string[]>((list, piece) => {
          const word = piece.trim();
          if (!list.length || (waw.test(word) && !word.startsWith('وو'))) {
            // Belongs to the wish before it: "باقة ورد".
            if (list.length) list[list.length - 1] += ' ' + word;
            else list.push(waw.test(word) ? word : word.replace(/^و(?=\S{2})/, ''));
          } else list.push(word.replace(/^و/, ''));
          return list;
        }, []),
    )
    .map((x) =>
      plain(x)
        .filter((w) => w !== named && !aside.has(w) && !numeral.test(w))
        .join(' ')
        .slice(0, 60),
    )
    .filter(Boolean);
}
function parse(message: string, stores: Store[], settings: Options) {
  const raw = amounts(message),
    full = norm(raw);
  const start = raw.match(
    /^(?:(?:انا|أنا)\s+)?(?:عند|واقف عند|i am at|i'm at|from)\s+(.+?)(?:[,،؟?]|\s+(?=وين|بدي|شو|اقرب|أقرب|where|find))/iu,
  );
  const q = norm(start ? raw.slice(start[0].length) : raw),
    origin = start?.[1] ?? '';
  const offersOnly = /عروض|عرض|خصم|تنزيلات|offers?|deals?|discounts?/i.test(q);
  const near = /اقرب|قريب|closest|nearest|\bnear\b/.test(q);
  const amount =
    raw.match(
      /(?:اقل من|أقل من|[أا]رخص من|cheaper than|تحت|لحد|بحدود|ميزانيتي|ميزانية|ميزانيه|بسعر|under|less than|budget|up to)\s*(\d+(?:\.\d{1,2})?)/i,
    )?.[1] ?? raw.match(/(\d+(?:\.\d{1,2})?)\s*(?:شيكل|₪|ils|nis)/i)?.[1];
  const group = /(?:^| )(?:ل?شخصين|لاثنين|two (?:people|persons))($| )/.test(q)
    ? '2'
    : /(?:ل?ثلاثه اشخاص|three people)/.test(q)
      ? '3'
      : undefined;
  const people = group ?? raw.match(/(\d+)\s*(?:أشخاص|اشخاص|شخص|نفر|people|persons?)/i)?.[1];
  const limit = Number(q.match(/(\d+)\s*(?:محلات|مطاعم|خيارات|stores|options|shops|restaurants)/)?.[1] ?? 3);
  const floorNames = ['ارضي', 'اول', 'ثاني', 'ثالث', 'رابع', 'خامس'];
  const named = q.match(/(?:طابق|دور) (?:ال)?(ارضي|اول|ثاني|ثالث|رابع|خامس)(?: |$)/)?.[1];
  const floor = named ? String(floorNames.indexOf(named)) : q.match(/(?:طابق|دور|floor)\s*(\d+)/)?.[1];
  const explicit = /دليل|تصفح|directory|browse/.test(q);
  const exact = identified(stores, q).find((s) =>
    names(s.name).some(
      (n) =>
        n === q ||
        (!offersOnly &&
          !near &&
          !/اقترح|recommend|suggest/.test(q) &&
          !/^(بيتزا|pizza|coffee|قهوه|ورد|احذيه|نظارات)$/.test(n)),
    ),
  );
  const faq = knownAnswer(settings.faq, message);
  const tool: Intent['tool'] =
    faq || opening.test(full)
      ? 'knowledge'
      : explicit
        ? 'directory'
        : exact
          ? /طريق|اوصل|directions/.test(q)
            ? 'route'
            : 'direct'
          : /فعاليات|فعاليه|events?/.test(q)
            ? 'events'
            : /مصعد|درج|حمام|مدخل|مرافق|lift|elevator|stairs|restroom|entrance|facilities/.test(q)
              ? 'facilities'
              : 'recommend';
  // "Not pizza, I want a burger": what is refused ends where the wish begins.
  const exclude: string[] = [];
  const negated = '(?:بدون |بلا |مش |مو |(?<!معي )غير |ما بدي |except |excluding |without )';
  const wanted = (start ? raw.slice(start[0].length) : raw).replace(
    new RegExp(`${negated}(.+?)(?=[،,؟?!]|\\s(?:بدي|خلي|لكن|but|i want)|\\s?${negated}|$)`, 'gi'),
    (_, refused: string) => {
      exclude.push(refused);
      return ' ';
    },
  );
  const query =
    exact && !explicit
      ? exact.name.ar
      : plain(
          norm(wanted).replace(
            /(?:^| )(?:ل?شخصين|لاثنين|ل?ثلاثه اشخاص|two people|three people|ل?\d+)(?= |$)/g,
            ' ',
          ),
        )
          .filter((w) => !stop.has(w) && w !== named)
          .join(' ');
  const range = raw.match(
    /(?:بين|between|from)\s*(\d{1,7})\s*(?:شيكل\s*)?(?:و|ل|لـ|الى|إلى|and|to|-)\s*(\d{1,7})/i,
  );
  const minMinor = range ? Math.min(Number(range[1]), Number(range[2])) * 100 : null;
  const maxMinor = range
    ? Math.min(999999999, Math.max(Number(range[1]), Number(range[2])) * 100)
    : amount
      ? Math.min(
          999999999,
          Math.round(Number(amount) * 100) -
            (/اقل من|ارخص من|cheaper than|تحت|under|less than/.test(q) ? 1 : 0),
        )
      : null;
  const call: Intent = {
    tool,
    query: query.slice(0, 100),
    near,
    cheapest: /ارخص|رخيص|اوفر|اقل (?:ال)?(?:سعر|اسعار)|cheap|(?:lowest|best) price/.test(q),
    anchor: origin.slice(0, 80),
    floor: floor ? Number(floor) : null,
    maxMinor,
    minMinor,
    people: people ? Number(people) : null,
    offersOnly,
    topics: [],
    exclude: exclude
      .map((x) => x.trim().slice(0, 50))
      .filter((x) => words(x).length)
      .slice(0, 6),
    limit: Math.max(1, Math.min(limit, 3)),
  };
  if (tool === 'recommend' || (!faq && !explicit && visiting.test(clean(raw)))) {
    const topics = wishesOf(wanted, named);
    const visit = visiting.test(clean(raw));
    if (visit ? topics.length > 0 : topics.length > 1) {
      call.plan = {
        topics: topics.slice(0, 3),
        overflow: topics.length > 3,
        ...(visit ? {} : { maybe: true }),
      };
      if (visit) {
        call.query = call.plan.topics.join(' · ');
        call.tool = 'recommend';
      }
    }
  }
  return call;
}
const spell = (s: string) =>
  spelled.reduce(
    (out, [word, n]) =>
      out.replace(new RegExp(`(^|\\s)([بل]?)(?:ال)?(?:${word})(?=\\s|$)`, 'gu'), `$1$2 ${n}`),
    digits(s).replace(/[،,؟?!]/g, ' '),
  );
export async function classify(tx: Tx, text: string, state: Working | null) {
  const { settings, enabled } = await policy(tx);
  const stores = await listed(tx, await edition(tx));
  const call = parse(text, stores, settings);
  if (chat(text)) return { call, enabled, selection: { call, skip: [], aside: 'chat' as const } };
  // In a follow-up a number may stand alone, written as a word: "خليها بخمسين", "احنا أربعة".
  const numbers = state ? spell(text) : text;
  const selection =
    (numbers !== text ? continuation(numbers, parse(numbers, stores, settings), state) : undefined) ??
    continuation(text, call, state);
  return { call, enabled, selection };
}

export function open(h: Options['hours'], day: number, minute: number) {
  const { days, opens, closes } = h;
  if (opens < closes) return days.includes(day) && minute >= opens && minute < closes;
  return (minute >= opens && days.includes(day)) || (minute < closes && days.includes((day + 6) % 7));
}
// What a search touched, for the reports. Filled in while answering.
export type Metrics = {
  searched: boolean;
  closed: boolean;
  categories: Set<string>;
  eligible: Set<string>;
  missing: Set<string>;
};
export async function answer(
  tx: Tx,
  session: string,
  text: string,
  lang: 'ar' | 'en',
  mode: Mode,
  external?: Intent,
  selection?: Selection,
  freshTurn?: string,
  metrics?: Metrics,
) {
  const map = await edition(tx),
    stores = await listed(tx, map),
    p = await policy(tx);
  const local = parse(text, stores, p.settings);
  const remote = external && local.tool === 'recommend' ? external : undefined;
  // A parsed model intent may narrow a search. It never grants directory access by fallback.
  const initial = remote
    ? {
        ...remote,
        plan: remote.topics.length > 1 ? { topics: remote.topics, overflow: false } : undefined,
        tool:
          remote.tool === 'directory' || remote.tool === 'direct' || remote.tool === 'route'
            ? ('recommend' as const)
            : remote.tool,
        anchor: local.anchor || remote.anchor,
        near: local.near || remote.near,
        cheapest: local.cheapest,
        offersOnly: local.offersOnly || remote.offersOnly,
        people: local.people ?? remote.people,
        floor: local.floor ?? remote.floor,
        limit: Math.min(local.limit, remote.limit),
        maxMinor: local.maxMinor ?? remote.maxMinor,
        minMinor: local.minMinor ?? remote.minMinor,
        exclude: [...local.exclude, ...remote.exclude],
      }
    : local;
  const call = selection?.call ?? initial;
  const {
    rows: [clock],
  } = await tx.execute<{
    currency: string;
    day: number;
    minute: number;
  }>(sql`select currency,extract(dow from localtime_at)::int as day,
 (extract(hour from localtime_at)*60+extract(minute from localtime_at))::int as minute
 from (select currency,now() at time zone timezone as localtime_at from mall where id=scope_id('mall')) x`);
  const { asOf, soonest, timezone } = await catalogClock(tx, map.generation);
  const now = { timezone, asOf, nextAt: wake(soonest, asOf) };
  const info = await overview(tx, map);
  const floors = info.floors as { id: string; level: number; name: Label }[];
  const places = info.places as { id: string; name: Label; floorId: string; kind: string }[];
  const label = (n: Label) => n[lang] || n.ar;
  const floorName = (id: string) => label(floors.find((f) => f.id === id)!.name);
  const cat = (id?: string | null) => info.categories.find((c) => c.id === id)?.name;
  const t = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const links = (s: Store) => ({
    storeId: s.id,
    name: label(s.name),
    floor: floorName(s.floorId),
    unit: s.unit,
    way: label(s.way),
    mapped: !!s.nodeId,
  });
  type Card = Partial<ReturnType<typeof links>> & {
    sponsored?: boolean;
    name: string;
    place?: string;
    floorId?: string;
    kind?: string;
    priceMinor?: number;
    beforeMinor?: number;
    title?: string;
    itemId?: string;
    validUntil?: number;
    claimable?: boolean;
    quantity?: number;
  };
  const literal = plain(selection ? call.query : local.query);
  const known = new Set([...products].map(root));
  const topic = [
    ...new Set([
      ...plain(call.query),
      ...(remote && !selection ? literal.filter((w) => products.has(w)) : []),
    ]),
  ];
  const terms = [...new Set(topic.map(root))];
  // On a replay the text is gone. The stored query names the FAQ or the store whose hours were asked.
  const asked = text || call.query;
  const faq = call.tool === 'knowledge' ? knownAnswer(p.settings.faq, asked, call.query) : undefined;
  const aboutHours = text ? opening.test(norm(text)) : true;
  const shop = call.tool === 'knowledge' && !faq ? identified(stores, norm(asked))[0] : undefined;
  let planned = call.plan?.maybe ? undefined : call.plan;
  const result = (
    message: string,
    cards: Card[] = [],
    action?: 'browse-directory' | 'set-location' | 'clarify',
    from?: string,
  ) => ({
    resolved: {
      ...call,
      plan: planned,
      tool: call.tool === 'knowledge' && !faq && !aboutHours ? ('clarify' as const) : call.tool,
      query:
        call.tool === 'recommend'
          ? planned
            ? planned.topics.join(' · ')
            : topic.join(' ')
          : call.tool === 'knowledge'
            ? (faq?.question ?? shop?.name.ar ?? '')
            : call.query,
    },
    ...now,
    mode,
    tool: call.tool,
    message,
    cards,
    action,
    from: call.anchor ? from : undefined,
    currency: clock.currency,
  });
  const browse = () =>
    result(
      t(
        'ما لقيت خيارات مطابقة حاليًا. جرّب دليل المحلات.',
        'No eligible matches right now. Try the directory.',
      ),
      [],
      'browse-directory',
    );
  const clarify = () =>
    result(
      t('شو المنتج أو المحل اللي بتدور عليه؟', 'Which product or store are you looking for?'),
      [],
      'clarify',
    );
  if (call.people !== null && (call.people < 1 || call.people > 100))
    return result(t('حدّد عدد الأشخاص بين ١ و١٠٠.', 'Choose a group size between 1 and 100.'), [], 'clarify');
  if (selection?.aside)
    return result(
      t('على راسي! شو كمان بتحب أدوّرلك عليه؟', 'You are welcome! Anything else I can look for?'),
      [],
      'clarify',
    );
  if (selection?.ambiguous)
    return result(
      t(
        'أي خيار تقصد؟ اذكر اسم المحل أو رقم الخيار المتاح.',
        'Which option? Name a store or choose an available result number.',
      ),
      [],
      'clarify',
    );
  if (call.tool === 'clarify') return clarify();
  if (call.tool === 'knowledge') {
    if (faq) return result(faq.answer);
    // Opening hours answer only a question about opening hours.
    if (!aboutHours)
      return result(
        t(
          'ما عندي جواب مؤكد على هالسؤال. اسأل استعلامات المول.',
          'I have no confirmed answer to that. Please ask the mall information desk.',
        ),
        [],
        'browse-directory',
      );
    const own = shop && p.settings.exceptions.find((e) => e.storeId === shop.id)?.hours;
    const h = own ?? p.settings.hours;
    if (!h.days.length && !own) return browse();
    // Never pass off the hours of the mall as those the store confirmed.
    const title = own
      ? t('دوام', 'Hours of') + ' ' + label(shop.name)
      : t('دوام المول', 'Mall hours') +
        (shop ? t(' (لا يوجد دوام خاص مسجّل لـ', ' (none recorded for ') + label(shop.name) + ')' : '');
    if (!open(h, clock.day, clock.minute) && !h.days.includes(clock.day))
      return result(title + ' · ' + t('مغلق اليوم', 'Closed today'));
    const time = (m: number) =>
      String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    return result(
      title +
        ' · ' +
        time(h.opens) +
        ' – ' +
        time(h.closes) +
        ' · ' +
        (open(h, clock.day, clock.minute) ? t('مفتوح الآن', 'Open now') : t('مغلق الآن', 'Closed now')),
    );
  }
  if (call.tool === 'events') {
    const cards = p.settings.events
      .filter((e) => e.from <= now.asOf && now.asOf < e.until)
      .slice(0, 3)
      .map((e) => ({ name: e.name, way: e.location, validUntil: e.until }));
    return cards.length ? result(t('فعاليات حالية', 'Current events'), cards) : browse();
  }
  const origins = call.anchor ? identified(stores, norm(call.anchor)) : [];
  const source = call.anchor
    ? origins.length === 1
      ? origins[0].nodeId
      : places.find((f) => names(f.name).includes(norm(call.anchor)))?.id
    : (await position(tx, session, map, stores))?.nodeId;
  if (call.near && !source)
    return result(
      t(
        'حدّد مكانك على الخريطة أو امسح رمز أقرب مدخل.',
        'Set your location on the map or scan an entrance code.',
      ),
      [],
      'set-location',
    );
  const graph = call.near && source ? (await distances(tx, map, { from: source, mode: 'lift' })).dist : null;
  const distance = (id?: string | null) => (graph ? (id ? (graph.get(id) ?? Infinity) : Infinity) : 0);
  if (call.tool === 'facilities') {
    const cards = places
      .filter(
        (f) =>
          allowed(selection, { place: f.id }) &&
          Number.isFinite(distance(f.id)) &&
          (terms.length ? match(terms, ...names(f.name), f.kind) : true),
      )
      .sort((a, b) => distance(a.id) - distance(b.id))
      .slice(0, call.limit)
      .map((f) => ({ name: label(f.name), floor: floorName(f.floorId), floorId: f.floorId, place: f.id }));
    return cards.length
      ? result(t('المرافق على الخريطة', 'Map facilities'), cards, undefined, source ?? undefined)
      : browse();
  }
  if (call.tool === 'direct' || call.tool === 'route' || call.tool === 'directory') {
    const rows =
      call.tool === 'directory'
        ? stores.filter((s) =>
            match(terms, ...names(s.name), ...names(cat(s.categoryId) ?? { ar: '', en: '' })),
          )
        : stores.filter((s) => names(s.name).includes(norm(call.query)));
    const cards = rows
      .filter((s) => allowed(selection, { storeId: s.id }))
      .filter((s) => call.floor === null || floors.find((f) => f.id === s.floorId)?.level === call.floor)
      .slice(0, call.limit)
      .map(links);
    return cards.length
      ? result(
          t('الموقع في دليل المول', 'Location in the mall directory'),
          cards,
          undefined,
          source ?? undefined,
        )
      : browse();
  }
  if (!p.enabled)
    return result(
      t('الاقتراحات متوقفة حاليًا. الدليل متاح.', 'Recommendations are paused. The directory is available.'),
      [],
      'browse-directory',
    );
  if (!terms.length && !call.offersOnly && !call.plan) return clarify();
  if (metrics && !selection?.focus) metrics.searched = true;
  if (call.offersOnly && literal.length && !terms.length) return browse();
  const rows = await personal(
    tx,
    await together(
      'inventory:' + map.generation,
      async () => (await tx.execute<Item>(sql`select * from agent_inventory()`)).rows,
    ),
  );
  const seen = new Set<string>();
  const focused = !!selection?.focus;
  const wishes = focused ? undefined : call.plan;
  type Candidate = { card: Card; distance: number; cost: number; rank: number };
  const tagsOf = (row: Item, s: Store) => [
    ...names(row.data.name),
    ...(row.data.keywords ?? []),
    ...names(cat(row.data.catId) ?? { ar: '', en: '' }),
    ...names(s.name),
    ...names(cat(s.categoryId) ?? { ar: '', en: '' }),
  ];
  // What a product is, as opposed to how it is described: the first word of its name, its keywords and categories.
  const headsOf = (row: Item, s: Store) =>
    new Set([
      ...names(row.data.name).flatMap((n) => words(n).slice(0, 1)),
      ...words([...(row.data.keywords ?? []), ...tagsOf(row, s).slice(-4)].join(' ')),
    ]);
  const meal = root('مطاعم');
  const fits = (terms: string[], row: Item, s: Store) => {
    const tags = new Set(words(tagsOf(row, s).join(' ')));
    if (!terms.every((w) => tags.has(w))) return false;
    // A coffee or an ice cream is sold in the food area, but it is not lunch.
    const own = words([...names(row.data.name), ...(row.data.keywords ?? [])].join(' '));
    return !terms.includes(meal) || !own.some((w) => snack.has(w)) || terms.some((w) => snack.has(w));
  };
  const search = (terms: string[], loose = false) => {
    const pool = rows.flatMap((row) => {
      const s = stores.find((s) => s.id === row.store_id);
      return s && (focused || fits(terms, row, s)) ? [{ row, s }] : [];
    });
    // Several wishes and a group: food needs a stated serving size, a pair of shoes does not.
    const shared = pool.some(({ row }) => row.data.serves);
    const candidates: Candidate[] = [];
    for (const { row, s } of pool) {
      const d = row.data;
      if (!allowed(selection, { storeId: row.store_id, itemId: row.id })) continue;
      if (!Number.isFinite(distance(s.nodeId)) || (call.offersOnly && row.kind !== 'offer')) continue;
      if (call.floor !== null && floors.find((f) => f.id === s.floorId)?.level !== call.floor) continue;
      const schedule = p.settings.exceptions.find((e) => e.storeId === s.id)?.hours ?? p.settings.hours;
      if (!open(schedule, clock.day, clock.minute)) {
        if (metrics) metrics.closed = true;
        continue;
      }
      const tags = [...names(d.name), ...(d.keywords ?? []), ...names(cat(d.catId) ?? { ar: '', en: '' })];
      if (loose && !terms.some((w) => headsOf(row, s).has(w))) continue;
      if (call.exclude.some((e) => words(e).length && match(words(e), ...tags, ...names(s.name)))) continue;
      const category = d.catId ?? s.categoryId;
      if (category && terms.length) metrics?.categories.add(category);
      if (call.people && !d.serves) {
        const kind = words(tagsOf(row, s).join(' '));
        const food = kind.includes(meal) || kind.some((w) => snack.has(w));
        if (!call.plan || (!focused && shared) || food) continue;
      }
      const quantity = call.people && d.serves ? Math.ceil(call.people / d.serves) : 1;
      if (
        quantity > (row.units ?? Infinity) ||
        quantity > (d.qty ?? Infinity) ||
        quantity > (d.perVisitor ?? Infinity)
      )
        continue;
      const cost = d.priceMinor * quantity;
      if (call.maxMinor !== null && cost > call.maxMinor) continue;
      if (call.minMinor && !call.plan && cost < call.minMinor) continue;
      metrics?.eligible.add(s.id);
      candidates.push({
        card: {
          ...links(s),
          kind: row.kind,
          claimable: d.claimable,
          title: label(d.name),
          itemId: row.id,
          quantity,
          priceMinor: d.priceMinor,
          beforeMinor: d.beforeMinor,
          validUntil: Number(row.boundary),
        },
        distance: distance(s.nodeId),
        cost,
        rank: row.kind === 'offer' ? 0 : 1,
      });
    }
    return candidates;
  };
  const vocabulary = new Set(
    rows.flatMap((row) => {
      const s = stores.find((s) => s.id === row.store_id);
      return s ? words(tagsOf(row, s).join(' ')) : [];
    }),
  );
  // Words of the product list that no shelf of this mall holds. Never the visitor's own wording.
  const seek = (terms: string[]) => {
    if (!metrics || focused) return;
    for (const c of info.categories)
      if (terms.length && match(terms, ...names(c.name))) metrics.categories.add(c.id);
    for (const w of terms) {
      const word = vocabulary.has(w) ? undefined : [...products].find((p) => root(p) === w);
      if (word) metrics.missing.add(word);
    }
  };
  const find = (terms: string[]): { candidates: Candidate[]; approximate?: boolean; unclear?: boolean } => {
    let candidates = search(terms);
    const essential = terms.filter((w) => !soft.has(w));
    if (candidates.length || focused) return { candidates };
    if (essential.length && essential.length < terms.length) candidates = search(essential);
    if (candidates.length) return { candidates };
    // People say more than a product name: "جوعان بدي بيتزا". Set aside words that no product in the mall uses, and say so.
    const shared = essential.filter((w) => vocabulary.has(w));
    // An amount we could not read must not be ignored.
    if (essential.some((w) => numeral.test(w) && !vocabulary.has(w))) return { candidates, unclear: true };
    // "Laptop" is a product we know and this mall does not have. Nothing else replaces it.
    const absent = essential.some((w) => known.has(w) && !vocabulary.has(w));
    if (!absent && shared.length && shared.length < essential.length) candidates = search(shared, true);
    return { candidates, approximate: candidates.length > 0 };
  };
  if (wishes?.topics.length) {
    const found = wishes.topics.map((topic) => {
      seek(words(topic));
      return find(words(topic)).candidates;
    });
    // "Shoes, and his name is Sami" is not a visit. Without the word itself, at least two wishes must exist here.
    if (!wishes.maybe || found.filter((c) => c.length).length > 1) {
      planned = { topics: wishes.topics, overflow: wishes.overflow };
      // With three distinct stores at most, a fourth choice can never improve a cheapest feasible plan.
      const options = found.map((candidates) => {
        const unique = new Set<string>();
        return candidates
          .sort((a, b) => a.cost - b.cost || a.distance - b.distance || a.rank - b.rank)
          .filter((c) => !unique.has(c.card.storeId!) && unique.add(c.card.storeId!))
          .slice(0, 3);
      });
      const topics = wishes.topics;
      let best: { cards: Card[]; missing: string[]; total: number } = {
        cards: [],
        missing: topics,
        total: 0,
      };
      const allocate = (index: number, cards: Card[], missing: string[], total: number) => {
        if (index === topics.length) {
          if (cards.length > best.cards.length || (cards.length === best.cards.length && total < best.total))
            best = { cards, missing, total };
          return;
        }
        for (const option of options[index]) {
          if (
            cards.some((c) => c.storeId === option.card.storeId) ||
            total + option.cost > (call.maxMinor ?? Infinity)
          )
            continue;
          allocate(index + 1, [...cards, option.card], missing, total + option.cost);
        }
        allocate(index + 1, cards, [...missing, topics[index]], total);
      };
      allocate(0, [], [], 0);
      const msg = best.cards.length
        ? t('خطة زيارة مقترحة', 'Suggested visit')
        : t('ما لقيت محطات متاحة ضمن طلبك.', 'No stops match your request.');
      return {
        ...result(msg, best.cards, best.cards.length ? undefined : 'browse-directory'),
        suggestion: { total: best.total, missing: best.missing, overflow: wishes.overflow },
      };
    }
  }
  seek(terms);
  const { candidates, approximate, unclear } = find(terms);
  if (unclear) {
    if (metrics) metrics.searched = false;
    return clarify();
  }
  // Match first. The slot must never widen a query, answer an approximate one, override explicit ordering,
  // or be the whole answer when the visitor asked for one option.
  const turn = freshTurn ?? selection?.placementTurn;
  if (
    turn &&
    call.tool === 'recommend' &&
    !planned &&
    !approximate &&
    call.limit > 1 &&
    !call.near &&
    !call.cheapest &&
    !focused
  ) {
    const ids = candidates.filter((c) => c.card.kind === 'offer').map((c) => c.card.itemId);
    if (ids.length) {
      const {
        rows: [pick],
      } = await tx.execute(
        sql`select * from campaign_pick(${turn}, array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid),${!!freshTurn})`,
      );
      const winner = pick && candidates.find((c) => c.card.itemId === pick.offer);
      if (winner) {
        winner.card.sponsored = true;
        winner.card.validUntil = Math.min(winner.card.validUntil!, Number(pick.until_ms));
      }
    }
  }
  const cards = candidates
    .sort(
      (a, b) =>
        Number(!!b.card.sponsored) - Number(!!a.card.sponsored) ||
        a.distance - b.distance ||
        a.cost - b.cost ||
        a.rank - b.rank ||
        a.card.itemId!.localeCompare(b.card.itemId!),
    )
    .filter(({ card }) => !seen.has(card.storeId!) && seen.add(card.storeId!))
    .slice(0, call.limit)
    .map((c) => c.card);
  return cards.length
    ? result(
        call.near
          ? t('الأقرب حسب مسارات الخريطة التقريبية', 'Closest by approximate map routes')
          : approximate
            ? t('ما لقيت طلبك بالحرف. هذا الأقرب إليه:', 'No exact match. This is the closest:')
            : t('خيارات متاحة الآن', 'Available now'),
        cards,
        undefined,
        source ?? undefined,
      )
    : browse();
}
