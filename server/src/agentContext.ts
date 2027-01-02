import { spoken } from './agentLanguage.ts';
import type { Intent } from './agentProvider.ts';

export function redact(text: string) {
  return text.replace(/[\w.+-]+@[\w.-]+/g, '…').replace(/(?:[+٠-٩۰-۹\d][- .]*){7,}/g, '…');
}
type Ref = { storeId?: string; itemId?: string; place?: string };
// `aside` is a remark such as "thanks" or "which one?". It never changes what the visitor is looking for.
export type Selection = {
  placementTurn?: string;
  // Where a visitor who went back stands in the history.
  cursor?: number;
  call: Intent;
  skip: string[];
  focus?: Ref | Ref[];
  ambiguous?: boolean;
  aside?: 'chat';
};
type Task = { call: Intent; skip: string[]; results: Ref[] };
// `task` is the last product search. A side question ("where is the lift?") replaces the current call, not the task.
// What was refused or looked at with each search, so going back brings that back too.
type Frame = Pick<Selection, 'skip' | 'focus'> & { results?: Ref[] };
export type Working = Selection & { results: Ref[]; history: Intent[]; task?: Task; frames?: Frame[] };
export function restore(prev: Working, index: number): Selection {
  const { skip = [], focus } = prev.frames?.[index] ?? {};
  return { call: prev.history[index], skip, focus };
}
// The numbered list that "the second one" means.
const listOf = (state: Working, frame?: Frame) => frame?.results ?? state.results;
export type Filters = Pick<Intent, 'maxMinor' | 'people' | 'floor' | 'offersOnly'> & { minMinor?: number };
type Summary = Omit<Filters, 'minMinor'> & {
  tool: Intent['tool'];
  query: string;
  near: boolean;
  cheapest: boolean;
  minMinor: number | null;
};
export const filters = ({ maxMinor, minMinor, people, floor, offersOnly }: Intent): Filters => ({
  ...(minMinor ? { minMinor } : {}),
  maxMinor,
  people,
  floor,
  offersOnly,
});
export const meaningful = (f: Filters) =>
  f.minMinor != null || f.maxMinor !== null || f.people !== null || f.floor !== null || f.offersOnly;
export function summary(call: Intent): Summary {
  return {
    ...filters(call),
    minMinor: call.minMinor ?? null,
    tool: call.tool,
    query: call.query,
    near: call.near,
    cheapest: !!call.cheapest,
  };
}
export function references(cards: Ref[]) {
  return cards.map(({ storeId, itemId, place }) => ({ storeId, itemId, place }));
}
export function remember(prev: Working | null, selection: Selection, cards: Ref[]): Working {
  const { aside, ...rest } = selection;
  if (aside && prev) return { ...prev, aside };
  if (rest.ambiguous && prev) return { ...prev, aside: undefined };
  const { call } = rest;
  // Keep search terms and stable references in working memory, never transcripts, quotes or route anchors.
  const safe = {
    ...call,
    anchor: '',
    exclude: call.exclude.map(redact).slice(0, 12),
    query: redact(call.query),
    ...(call.plan ? { plan: { ...call.plan, topics: call.plan.topics.map(redact) } } : {}),
  };
  // Looking closer at one result does not replace the numbered list it came from.
  const back = rest.cursor !== undefined;
  const results =
    rest.focus && prev ? listOf(prev, back ? prev.frames?.[rest.cursor!] : undefined) : references(cards);
  const history = prev?.history ?? [];
  const frames = prev?.frames ?? history.map(() => ({ skip: [] }));
  const end = prev?.cursor === undefined ? undefined : prev.cursor + 1;
  return {
    ...rest,
    aside,
    call: safe,
    results,
    task: safe.tool === 'recommend' ? { call: safe, skip: rest.skip, results } : prev?.task,
    history: back ? history : [...history.slice(0, end), safe].slice(-12),
    frames: back
      ? frames
      : [...frames.slice(0, end), { skip: rest.skip, focus: rest.focus, results }].slice(-12),
  };
}
export const same = (a: Ref, b: Ref) =>
  a.storeId === b.storeId && a.itemId === b.itemId && a.place === b.place;
export function allowed(s: Selection | undefined, row: Ref) {
  if (!s) return true;
  const focus = s.focus ? [s.focus].flat() : [];
  if (focus.length) return focus.some((f) => same(f, row));
  return !s.skip.includes(row.storeId ?? row.place ?? '');
}
// The part of the memory a model may see: search words and limits, without identifiers or messages.
export function about(state: Working) {
  const call = state.call.tool === 'recommend' ? state.call : state.task?.call;
  if (!call) return;
  const { query, maxMinor, minMinor, people, floor, offersOnly, near, exclude } = call;
  return { query, maxMinor, minMinor: minMinor ?? null, people, floor, offersOnly, near, exclude };
}

const place = (words: string) => new RegExp(`(?:^| )(?:${words})(?= |$)`);
const ordinals = [
  place('(?:و|ب|ل)?ا?ل?ل?اول(?:ي|ه)?|اول واحد|first|1st'),
  place('(?:[وب]?ال|لل)[ثت]اني[ه]?|[ثت]اني واحد|second|2nd'),
  place('(?:[وب]?ال|لل)[ثت]ال[ثت][ه]?|[ثت]ال[ثت] واحد|third|3rd'),
];
// Words that carry no product. Without them "بدي تحت الخمسين، غالي" only changes the budget.
const filler =
  /^(?:لا|قصدي|اقصد|خليها|خليه|خليهم|خلينا|عدل|بدل|فقط|بس|لاحد|خيارات|بنفس|نفس|طب|طيب|كمان|برضو|برضه|اللي|يكون|تكون|اشي|شي|غالي|غاليه|غاليين|كثير|كتير|شوي|مره|رخيص|رخيصه|احنا|نحنا|نحن|معي|معنا|اه|اوكي|اوك|يلا|هيك|ورجيني|ورجينا|رتبهم|رتبها|رتب|فيهم|منهم|زادت|نقصت|القي|الاقي|فرجيني|اعرض|خذني|خدني|وديني|روح|actually|instead|meant|make|it|no|same|two|just|and|ok|okay|show|we|are|me|expensive|too)$/;
export function clean(text: string) {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15))
    .replace(/[،,؟?!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
export const chat = (text: string) =>
  /^(?:(?:شكرا|يسلمو|يسلموا|مشكور|مشكوره|تمام|ممتاز|حلو|اوك|اوكي|ماشي|طيب|مرحبا|اهلا|هلا|السلام عليكم|صباح الخير|مسا الخير|مساء الخير|يعطيك العافيه|كثير|كتير|الك|لك|thanks|thank you|ok|okay|great|hi|hello|hey|very much)(?: |$))+$/.test(
    clean(text),
  );
export function continuation(text: string, local: Intent, prev: Working | null): Selection | undefined {
  if (local.plan && !local.plan.maybe) {
    const before = prev?.call.tool === 'recommend' ? prev.call : prev?.task?.call;
    const kept = local.maxMinor === null && /نفس الميزاني|same budget/i.test(text) ? before : local;
    return {
      call: { ...local, maxMinor: kept?.maxMinor ?? null, minMinor: kept?.minMinor ?? null },
      skip: [],
    };
  }
  if (local.tool !== 'recommend' || local.anchor) return;
  const q = clean(spoken(text))
    .replace(/^(?:طب|طيب|طبعا|تمام|وطيب|اوك|هسا) /, '')
    .replace(/^بدون (?:الخيار )?(?:رقم )?([123])$/, 'بدون الخيار رقم $1');
  const undo =
    /^(?:ارجع للطلب السابق|ارجع للبحث السابق|الطلب السابق|ارجع|رجعني|ارجع خطوه|رجعني خطوه|ارجع للي قبل|رجعلي اللي قبل|تراجع|go back|previous search|undo)$/.test(
      q,
    );
  const requested =
    q.match(/(?:^| )(?:رقم|خيار|الخيار|option|number) (\d+)(?: |$)/)?.[1] ??
    q.match(/^(?:وين |شو سعر |قديش حق )?([123])$/)?.[1];
  // A fresh broad request should not silently inherit a previous product.
  if (/^(?:شو (?:في|فيه) عروض اليوم|عروض اليوم|today s offers|today.?s offers|offers today)$/.test(q)) return;
  const named = /طابق|دور|floor/.test(q) ? [] : ordinals.flatMap((re, i) => (re.test(q) ? [i] : []));
  const indexes = requested === undefined ? named : [Number(requested) - 1];
  const comparing = /قارن|مقارنه|compare/.test(q);
  const single = /^(?:غيره|غيرها|another|another one)$/.test(q);
  const other =
    single ||
    /^(?:غيرهم|بدائل|خيارات (?:اخرى|اخري|ثانيه|تانيه)|شو كمان|في غيرهم|شو في غيرهم|بدي اشي (?:غيره|تاني|ثاني)|غير هذول|بدون (?:هدول|هذول)|شوفلي غيرهم|ورجيني غيرهم|more|others?|other options|something else|show more)$/.test(
      q,
    );
  const pronoun =
    /^(?:(?:كم|شو|وين|كيف|بدي|قديش|كديش|طب|في|عليه|ارجع) )*(?:مكانه|سعره|سعرها|حقه|حقها|بكام|بطلع|بتطلع|وينه|وينها|موقعه|محله|هدا|هذا|هاد|هاي|اوصل له|اوصلها|اوصله|وديني عليه|دلني عليه|طريقه|خذني له|خذني عليه|هو|هي|عليه|(?:خصم|عرض|تنزيل) عليه|يبعد(?: عني)?|بعيد(?: عني)?|بعده|where is it|how much is it|show route|its price|how far is it|is it on offer)$/.test(
      q,
    );
  const removeBudget =
    /بدون (?:ال)?ميزانيه|بدون (?:حد|سقف)|مش فارقه السعر|الغي الميزانيه|شيل الميزانيه|(?:مش|مو) مهم (?:السعر|الميزانيه)|(?:السعر|الميزانيه) (?:مش|مو) مهم|اي سعر|any price|(?:remove|no|without) (?:the )?budget/.test(
      q,
    );
  const removeFloor = /كل الطوابق|كل الادوار|اي طابق|مش مهم الطابق|all floors/.test(q);
  const removeGroup = /لحالي|شخص واحد|بدون عدد|just me|no group/.test(q);
  const removeOffer =
    /مش بس عروض|بدون عروض|مش شرط (?:عرض|عروض)|مش ضروري عرض|not just offers|all products/.test(q);
  const resetExcludes = /الغي الاستثناءات|رجعهم كلهم|رجع الكل|clear exclusions/.test(q);
  const sameBudget = /بنفس الميزانيه|نفس الميزانيه|same budget/.test(q);
  const correction = /^(?:لا |قصدي|اقصد|خليها|خليه|عدل|بدل|actually|instead|i meant|make it|no )/.test(q);
  const cheapest =
    /ارخص|رخيص|اوفر|اقل (?:ال)?(?:سعر|اسعار)|cheap|(?:^| )غالي(?:ه|ين)?(?: |$)|too expensive/.test(q);
  // A message that is only a number and words about money: "طب ل 70", "ميزانيتي صارت 50", "زيد الميزانية ل 60".
  const aboutMoney =
    /^(?:[بل]|لحد|بحدود|الي|صار|صارت|زيد|زيدها|زود|ارفع|ارفعها|نزل|نزلها|كبر|الميزانيه|ميزانيه|ميزانيتي|السعر|شيكل|شواكل|budget|to|is|now|up|raise|the|my)$/;
  const rest = q
    .replace(/ (?:بدل|instead of) \d+$/, '')
    .split(' ')
    .filter((w) => !filler.test(w) && !aboutMoney.test(w));
  const implicitAmount =
    rest.length === 1 &&
    /^\d{1,7}(?:[.٫]\d{1,2})?$/.test(rest[0]) &&
    (Number(rest[0]) >= 10 || /ميزاني|شيكل|سعر|budget/.test(q))
      ? Number(rest[0].replace('٫', '.'))
      : null;
  const group = q.match(/^(?:احنا|نحنا|نحن|رح نكون|we are|for) (\d{1,2})$/)?.[1];
  const people = local.people ?? (group ? Number(group) : null);
  const amount =
    local.maxMinor ??
    (implicitAmount !== null ? Math.min(999999999, Math.round(implicitAmount * 100)) : null);
  const ranged = local.minMinor ?? null;
  const subject =
    implicitAmount !== null
      ? ''
      : local.query
          .split(' ')
          .filter((w) => w && !filler.test(w))
          .join(' ');
  const final = /(?:^| )(?:الاخير[ه]?|اخر واحد|the last(?: one)?)(?= |$)/.test(q);
  const refers = indexes.length > 0 || pronoun || comparing || final;
  const control =
    other || refers || removeBudget || removeFloor || removeGroup || removeOffer || resetExcludes;
  if (!prev) return refers || undo || other ? { call: local, skip: [], ambiguous: true } : undefined;
  if (undo) {
    const at = (prev.cursor ?? prev.history.length - 1) - 1;
    return at >= 0 ? { ...restore(prev, at), cursor: at } : { call: prev.call, skip: [], ambiguous: true };
  }
  // "Make it 50" after "where is the lift?" is about the product search, not about the lift.
  const money =
    amount !== null || ranged !== null || people !== null || removeBudget || removeGroup || removeOffer;
  const back = prev.call.tool !== 'recommend' && !!prev.task;
  const base = back && (money || cheapest || sameBudget || local.offersOnly) ? prev.task! : prev;
  const last = base.call;
  if (!['directory', 'direct', 'route', 'recommend', 'facilities'].includes(last.tool)) {
    // After an answer about opening hours, a numbered result still means the last list.
    if (!(refers && prev.task)) return;
  }
  // "Pizza, just for me" names something new. What it drops belongs to the search before.
  const fresh = subject && subject !== last.query && !other && !refers && !resetExcludes;
  if (fresh) {
    if (sameBudget || correction)
      return {
        call: {
          ...local,
          query: subject,
          maxMinor: amount ?? (sameBudget && !removeBudget ? last.maxMinor : null),
          minMinor: ranged ?? (sameBudget ? (last.minMinor ?? null) : null),
        },
        skip: [],
      };
    return;
  }
  if (!control && subject && !correction) return;
  if (
    !control &&
    !money &&
    !local.near &&
    local.floor === null &&
    !local.offersOnly &&
    !cheapest &&
    !local.exclude.length &&
    local.limit === 3 &&
    !sameBudget
  )
    return;
  if (last.tool !== 'recommend' && !(refers || other || removeFloor || local.floor !== null)) return;
  if (refers) {
    // The list on screen first. If it has no such number, the list of the task before the side question.
    const lists = [prev, ...(back ? [prev.task!] : [])];
    for (const list of lists) {
      const wanted = final ? [list.results.length - 1] : comparing && !indexes.length ? [0, 1, 2] : indexes;
      const focused = list === prev && prev.focus ? [prev.focus].flat() : [];
      const targets = pronoun
        ? focused.length
          ? focused
          : list.results.length === 1
            ? list.results
            : []
        : wanted.flatMap((i) => list.results[i] ?? []);
      const enough = pronoun
        ? targets.length === 1
        : comparing
          ? targets.length > 1
          : targets.length === wanted.length;
      if (!enough || targets.some((r) => !(r.itemId || r.storeId || r.place))) continue;
      const call = { ...list.call, anchor: '' };
      if (/^(?:غير |بدون |ما بدي |except |exclude |not )/.test(q))
        return {
          call,
          skip: [...new Set([...list.skip, ...targets.map((r) => (r.storeId ?? r.place)!)])].slice(-100),
        };
      return { call, skip: list.skip, focus: targets.length === 1 ? targets[0] : targets };
    }
    return { call: prev.call, skip: prev.skip, ambiguous: true };
  }
  const call = { ...last, anchor: '' };
  if (local.limit !== 3 || /3 (?:محلات|خيارات|مطاعم|options|stores)/.test(q)) call.limit = local.limit;
  if (removeBudget || amount !== null || ranged !== null) {
    call.maxMinor = removeBudget ? null : amount;
    call.minMinor = removeBudget ? null : ranged;
    call.currencyRequested = local.currencyRequested;
  }
  if (removeFloor || local.floor !== null) call.floor = removeFloor ? null : local.floor;
  if (removeGroup || people !== null) call.people = removeGroup ? null : people;
  if (removeOffer || local.offersOnly) call.offersOnly = !removeOffer;
  if (local.near || cheapest) {
    call.near = !cheapest;
    call.cheapest = cheapest;
  }
  if (resetExcludes) call.exclude = [];
  else if (!control && local.exclude.length)
    call.exclude = [...new Set([...last.exclude, ...local.exclude])].slice(-12);
  const skip = resetExcludes ? [] : [...base.skip];
  if (other) {
    // "Another one" leaves out the one being looked at. "Others" leaves out all that were shown.
    const seen = single && prev.focus ? [prev.focus].flat() : base.results;
    skip.push(...seen.flatMap((r) => r.storeId ?? r.place ?? []));
  }
  return { call, skip: [...new Set(skip)].slice(-100) };
}
