import { allowed, type Selection } from './agentContext.ts';
import { sql } from 'drizzle-orm';
import type { Tx } from './db.ts';
import { position, distances, edition, entries, meta } from './directory.ts';
import { catalogClock } from './catalog.ts';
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
const digits = (s: string) => s.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15)).replace(/٫/g, '.');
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
  restaurants: 'مطاعم',
  restaurant: 'مطاعم',
  مطعم: 'مطاعم',
  food: 'مطاعم',
  اكل: 'مطاعم',
  elevator: 'مصعد',
  lift: 'مصعد',
  stairs: 'درج',
  entrance: 'مدخل',
};
const stop = new Set(
  norm(
    'عندكم عندكو عندك عندكن بتبيعوا بكم قديش شو فيه في ايش اي وين بلاقي اقدر الاقي بدّي بدي ابحث بحث اعطيني اقترح علي اختار لنا لي نفسي من الى عن على عند مول اليوم هسا الان حاليا محلات محل متاجر متجر متوفر من فضلك فيه طابق الطابق بالطابق دور الدور floor باقل بسعر ب عروض عرض خصم خصومات تنزيلات اقل اكثر تحت بسعر شيكل شيكلين ميزانيتي ميزانيه لحد بحدود بس حدود حد اقصى مبلغ اشخاص شخص نفر ناس دليل تصفح المول قريب الاقرب اقرب ارخص احسن افضل طريق كيف اوصل دلني ممكن انصحني يكون سعر سعره اسعار find a an show the shops store stores shop where is are i can please me recommend suggest for of in at mall want any today now near nearest closest directions to offers offer deals deal discount discounts under less than up budget ils nis people person directory browse only best cheap cheapest some looking',
  ).split(' '),
);
function words(s: string) {
  const tokens = norm(s)
    .split(' ')
    .filter((w) => w && !stop.has(w) && !/^\d+$/.test(w));
  return tokens
    .map((w) => w.replace(/^ال(?=.{3})/u, ''))
    .map((w) => (Object.hasOwn(aliases, w) ? aliases[w] : w));
}
const match = (terms: string[], ...values: string[]) => {
  const tags = new Set(words(values.join(' ')));
  return terms.every((w) => tags.has(w));
};
function identified<T extends Pick<Store, 'name'>>(stores: T[], q: string) {
  return stores
    .filter((s) => names(s.name).some((n) => includes(q, n)))
    .sort(
      (a, b) =>
        Math.max(...names(b.name).map((n) => n.length)) - Math.max(...names(a.name).map((n) => n.length)),
    );
}
function parse(message: string, stores: Pick<Store, 'name'>[], settings: Options) {
  const raw = digits(message),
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
      /(?:^بـ*|\sبـ*|اقل من|أقل من|تحت|لحد|بحدود|ميزانيتي|ميزانية|ميزانيه|بسعر|under|less than|budget|up to)\s*(\d+(?:\.\d{1,2})?)/i,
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
  const faq = settings.faq.find((f) => norm(f.question) === full);
  const tool: Intent['tool'] =
    faq || /ساعات الدوام|دوام المول|فتح المول|متي (?:ب?يفتح|ب?يسكر)|working hours|opening hours/.test(q)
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
  const exclude = (start ? raw.slice(start[0].length) : raw).split(
    /(?:بدون|غير |ما بدي |except |excluding |without )/i,
  );
  const query =
    exact && !explicit
      ? exact.name.ar
      : words(
          norm(exclude.length > 1 ? exclude[0] : q)
            .replace(/(?:^| )كم (?=سعر|حق|بتكلف)/g, ' ')
            .replace(/(?:^| )ب(?=\d+)/g, ' ')
            .replace(/(?:^| )(?:ل?شخصين|لاثنين|ل?ثلاثه اشخاص|two people|three people|ل?\d+)(?= |$)/g, ' '),
        )
          .filter((w) => !stop.has(w) && w !== named)
          .join(' ');
  const maxMinor = amount
    ? Math.min(999999999, Math.round(Number(amount) * 100) - (/اقل من|تحت|under|less than/.test(q) ? 1 : 0))
    : null;
  const call: Intent = {
    tool,
    query: query.slice(0, 100),
    near,
    cheapest: /ارخص|cheapest|lowest price/.test(q),
    anchor: origin.slice(0, 80),
    floor: floor ? Number(floor) : null,
    maxMinor,
    people: people ? Number(people) : null,
    offersOnly,
    exclude: exclude
      .slice(1, 7)
      .map((x) => x.trim().slice(0, 50))
      .filter(Boolean),
    limit: Math.max(1, Math.min(limit, 3)),
  };
  const visit = raw.match(
    /(?:رتب(?:لي| لي)?|خطط(?:لي| لي)?|خطة|خطه|بدي)?\s*(?:زيارة|زياره|جولة|جوله|مسار زيارة|(?:plan|organize)(?: my| a)? (?:visit|trip|tour))\s*/i,
  );
  if (visit && tool !== 'knowledge' && !explicit) {
    const list = raw
      .slice(visit.index! + visit[0].length)
      .split(/بدون|ما بدي|بلا |without |except |excluding /i)[0];
    const topics = list
      .split(/[,،+&]|\band\b|\s+و(?!رد(?:\s|$))| ثم | بعدين /i)
      .map((x) =>
        words(x)
          .filter(
            (w) =>
              ![
                'بنفس',
                'نفس',
                'بميزانيه',
                'same',
                'with',
                'لشخصين',
                'لثلاثه',
                'two',
                'three',
                'تشمل',
                'بسقف',
                'و',
              ].includes(w) && w !== named,
          )
          .join(' ')
          .slice(0, 60),
      )
      .filter(Boolean);
    call.plan = { topics: topics.slice(0, 3), overflow: topics.length > 3 };
    call.query = call.plan.topics.join(' · ');
    call.tool = 'recommend';
  }
  return call;
}
export async function classify(tx: Tx, text: string) {
  const { settings, enabled } = await policy(tx);
  // Intent recognition needs only published names. Re-read full details
  // under the current permissions when producing the answer.
  const map = await edition(tx);
  const names = await tx.execute<{ name: Label }>(sql`select name from directory_entries(${map.id},false)`);
  const call = parse(text, names.rows, settings);
  return { call, enabled };
}

export function open(h: Options['hours'], day: number, minute: number) {
  const { days, opens, closes } = h;
  if (opens < closes) return days.includes(day) && minute >= opens && minute < closes;
  return (minute >= opens && days.includes(day)) || (minute < closes && days.includes((day + 6) % 7));
}
export async function answer(
  tx: Tx,
  session: string,
  text: string,
  lang: 'ar' | 'en',
  mode: Mode,
  external?: Intent,
  selection?: Selection,
  freshTurn?: string,
  metrics?: { searched: boolean; categories: Set<string>; eligible: Set<string> },
) {
  const map = await edition(tx),
    stores = await entries(tx, map.id),
    p = await policy(tx);
  const local = parse(text, stores, p.settings);
  // Allow interpretation of open-ended requests only. A concrete product, even
  // one missing from the alias dictionary, must still match a catalog attribute.
  const openEnded =
    /^(?:(?:something|drink) (?:warm|cold|hot)|(?:warm|cold|hot) drink|هديه(?: راقيه)?|(?:شي|اشي|مشروب) (?:دافي|ساخن|بارد))$/.test(
      local.query,
    );
  const concrete = !!local.query && !openEnded;
  const remote = external && local.tool === 'recommend' ? external : undefined;
  // A parsed model intent may narrow a search. It never grants directory access by fallback.
  const initial = remote
    ? {
        ...remote,
        tool:
          (concrete && remote.tool !== 'clarify') ||
          remote.tool === 'directory' ||
          remote.tool === 'direct' ||
          remote.tool === 'route'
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
  const now = await catalogClock(tx);
  const info = await meta(tx, map.id);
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
  const literal = words(selection ? call.query : local.query);
  const terms = [...new Set([...words(call.query), ...(remote && !selection && concrete ? literal : [])])];
  const faq =
    call.tool === 'knowledge'
      ? p.settings.faq.find((f) => norm(f.question) === norm(selection ? call.query : text))
      : undefined;
  const result = (
    message: string,
    cards: Card[] = [],
    action?: 'browse-directory' | 'set-location' | 'clarify',
    from?: string,
  ) => ({
    resolved: {
      ...call,
      query:
        call.tool === 'recommend' && !call.plan
          ? terms.join(' ')
          : call.tool === 'knowledge'
            ? (faq?.question ?? '')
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
    if (selection && call.query && !faq) return browse();
    if (faq) return result(faq.answer);
    const h = p.settings.hours;
    if (!h.days.length) return browse();
    const time = (m: number) =>
      String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    return result(
      t('دوام المول', 'Mall hours') +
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
          (call.floor === null || floors.find((floor) => floor.id === f.floorId)?.level === call.floor) &&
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
  if (!terms.length && !call.offersOnly) return clarify();
  if (call.offersOnly && literal.length && !terms.length) return browse();
  const rows = (await tx.execute<Item>(sql`select * from agent_inventory()`)).rows;
  const seen = new Set<string>();
  const topics = call.plan?.topics ?? [];
  const candidates: { matches: string[]; card: Card; distance: number; cost: number; rank: number }[] = [];
  if (metrics) {
    metrics.searched = true;
    for (const c of info.categories) {
      if (
        (terms.length && match(terms, ...names(c.name))) ||
        topics.some((topic) => words(topic).length && match(words(topic), ...names(c.name)))
      )
        metrics.categories.add(c.id);
    }
  }
  const byStore = new Map(stores.map((store) => [store.id, store]));
  for (const row of rows) {
    const s = byStore.get(row.store_id),
      d = row.data;
    if (!allowed(selection, { storeId: row.store_id, itemId: row.id })) continue;
    if (!s || !Number.isFinite(distance(s.nodeId)) || (call.offersOnly && row.kind !== 'offer')) continue;
    if (call.floor !== null && floors.find((f) => f.id === s.floorId)?.level !== call.floor) continue;
    const schedule = p.settings.exceptions.find((e) => e.storeId === s.id)?.hours ?? p.settings.hours;
    if (!open(schedule, clock.day, clock.minute)) continue;
    const tags = [...names(d.name), ...(d.keywords ?? []), ...names(cat(d.catId) ?? { ar: '', en: '' })];
    const attributes = [...tags, ...names(s.name), ...names(cat(s.categoryId) ?? { ar: '', en: '' })];
    const matches = topics.filter((topic) => match(words(topic), ...attributes));
    if (topics.length ? !matches.length : !match(terms, ...attributes)) continue;
    if (call.exclude.some((e) => words(e).length && match(words(e), ...tags, ...names(s.name)))) continue;
    const category = d.catId ?? s.categoryId;
    if (category && (terms.length || topics.length)) metrics?.categories.add(category);
    if (call.people && !d.serves) continue;
    const quantity = call.people ? Math.ceil(call.people / d.serves!) : 1;
    if (
      quantity > (row.units ?? Infinity) ||
      quantity > (d.qty ?? Infinity) ||
      quantity > (d.perVisitor ?? Infinity)
    )
      continue;
    const cost = d.priceMinor * quantity;
    if (call.maxMinor !== null && cost > call.maxMinor) continue;
    metrics?.eligible.add(s.id);
    candidates.push({
      matches,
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
  if (call.plan && topics.length) {
    // With three distinct stores at most, a fourth choice can never improve a cheapest feasible plan.
    const options = topics.map((topic) => {
      const unique = new Set<string>();
      return candidates
        .filter((c) => c.matches.includes(topic))
        .sort((a, b) => a.cost - b.cost || a.distance - b.distance || a.rank - b.rank)
        .filter((c) => !unique.has(c.card.storeId!) && unique.add(c.card.storeId!))
        .slice(0, 3);
    });
    let best: { cards: Card[]; missing: string[]; total: number } = { cards: [], missing: topics, total: 0 };
    function allocate(index: number, cards: Card[], missing: string[], total: number) {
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
    }
    allocate(0, [], [], 0);
    const msg = best.cards.length
      ? t('خطة زيارة مقترحة', 'Suggested visit')
      : t('ما لقيت محطات متاحة ضمن طلبك.', 'No stops match your request.');
    return {
      ...result(msg, best.cards, best.cards.length ? undefined : 'browse-directory'),
      suggestion: { total: best.total, missing: best.missing, overflow: call.plan.overflow },
    };
  }
  // Match first. The slot must never widen a query or override explicit ordering.
  const turn = freshTurn ?? selection?.placementTurn;
  if (turn && call.tool === 'recommend' && !call.plan && !call.near && !call.cheapest && !selection?.focus) {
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
          : t('خيارات متاحة الآن', 'Available now'),
        cards,
        undefined,
        source ?? undefined,
      )
    : browse();
}
