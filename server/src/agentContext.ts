import { spoken } from './agentLanguage.ts';
import type { Intent } from './agentProvider.ts';

export function redact(text: string) {
  return text.replace(/[\w.+-]+@[\w.-]+/g, '…').replace(/(?:[+٠-٩۰-۹\d][- .]*){7,}/g, '…');
}
type Ref = { storeId?: string; itemId?: string; place?: string };
export type Selection = {
  placementTurn?: string;
  cursor?: number;
  choices?: Ref[];
  call: Intent;
  skip: string[];
  focus?: Ref;
  ambiguous?: boolean;
};
type Frame = Pick<Selection, 'skip' | 'focus' | 'choices'>;
export type Working = Selection & { results: Ref[]; history: Intent[]; frames?: Frame[] };
export function restore(prev: Working, index: number): Selection {
  return { call: prev.history[index], skip: [], ...prev.frames?.[index] };
}
export type Filters = Pick<Intent, 'maxMinor' | 'minMinor' | 'people' | 'floor' | 'offersOnly'>;
type Summary = Filters & { tool: Intent['tool']; query: string; near: boolean; cheapest: boolean };
export const filters = ({ maxMinor, minMinor, people, floor, offersOnly }: Intent): Filters => ({
  ...(minMinor === undefined ? {} : { minMinor }),
  maxMinor,
  people,
  floor,
  offersOnly,
});
export const meaningful = (f: Filters) =>
  f.maxMinor !== null || f.people !== null || f.floor !== null || f.offersOnly;
export function summary(call: Intent): Summary {
  return { ...filters(call), tool: call.tool, query: call.query, near: call.near, cheapest: !!call.cheapest };
}
export function references(cards: Ref[]) {
  return cards.map(({ storeId, itemId, place }) => ({ storeId, itemId, place }));
}
export function remember(prev: Working | null, selection: Selection, cards: Ref[]): Working {
  if (selection.ambiguous && prev) return prev;
  const { call } = selection;
  // Keep search terms and stable references in working memory, never transcripts, quotes or route anchors.
  const safe = {
    ...call,
    anchor: '',
    exclude: call.exclude.map(redact).slice(0, 12),
    query: redact(call.query),
    ...(call.plan ? { plan: { ...call.plan, topics: call.plan.topics.map(redact) } } : {}),
  };
  const frames = prev?.frames ?? prev?.history.map(() => ({ skip: [] })) ?? [];
  const history = prev?.history ?? [];
  const frame: Frame = { skip: selection.skip, focus: selection.focus, choices: selection.choices };
  return {
    ...selection,
    call: safe,
    results: references(cards),
    history:
      selection.cursor !== undefined
        ? history
        : [...history.slice(0, prev?.cursor === undefined ? undefined : prev.cursor + 1), safe].slice(-12),
    frames:
      selection.cursor !== undefined
        ? frames
        : [...frames.slice(0, prev?.cursor === undefined ? undefined : prev.cursor + 1), frame].slice(-12),
  };
}
export function allowed(s: Selection | undefined, row: Ref) {
  const f = s?.focus;
  return (
    !s?.skip.includes(row.storeId ?? row.place ?? '') &&
    (!f || (row.storeId === f.storeId && row.itemId === f.itemId && row.place === f.place))
  );
}

const ordinals = [
  /(?:^| )(?:الاول[هي]?|اول واحد|اول خيار|first|1st)(?: |$)/,
  /(?:^| )(?:الثاني[ه]?|التاني[ه]?|ثاني واحد|second|2nd)(?: |$)/,
  /(?:^| )(?:الثالث[ه]?|التالت[ه]?|ثالث واحد|third|3rd)(?: |$)/,
];
export function continuation(text: string, local: Intent, prev: Working | null): Selection | undefined {
  if (local.plan) {
    if (/نفس الميزاني|same budget/i.test(text) && local.maxMinor === null) {
      local.maxMinor = prev?.call.maxMinor ?? null;
      local.minMinor = prev?.call.minMinor;
    }
    return { call: local, skip: [] };
  }
  if (local.tool !== 'recommend' || local.anchor) return;
  const q = spoken(text)
    .replace(/[،,؟?!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:طب|طيب|طبعا|تمام|وطيب|اوك|هسا) /, '')
    .replace(/^و(?=ال(?:اول|تاني|ثاني|تالت|ثالث))/, '')
    .replace(/^بدون (?:الخيار )?(?:رقم )?([123])$/, 'بدون الخيار رقم $1');
  const idx = /طابق|دور|floor/.test(q) ? -1 : ordinals.findIndex((re) => re.test(q));
  const requested =
    q.match(/(?:^| )(?:رقم|خيار|الخيار|option|number) (\d+)(?: |$)/)?.[1] ??
    q.match(/^(?:وين |شو سعر |قديش حق )?([123])$/)?.[1];
  const index = requested === undefined ? idx : Number(requested) - 1;
  const back =
    /^(?:ارجع للطلب السابق|ارجع للبحث السابق|الطلب السابق|ارجع خطوه|رجعني خطوه|ارجع للي قبل|رجعلي اللي قبل|تراجع|go back|previous search|undo)$/.test(
      q,
    );
  const other =
    /^(?:غيرهم|غيرها|غيره|بدي اشي غيره|بدي اشي تاني|غير هذول|بدون هدول|بدون هذول|شوفلي غيرهم|ورجيني غيرهم|في غيرهم|شو في غيرهم|بدائل|خيارات (?:اخري|ثانيه|تانيه)|شو كمان|more|others?|other options|something else|show more)$/.test(
      q,
    );
  const pronoun =
    /^(?:(?:كم|شو|وين|كيف|بدي|قديش|كديش|طب) )*(?:مكانه|سعره|سعرها|موقعه|محله|هدا|هذا|اوصل له|اوصلها|اوصله|طريقه|خذني له|وديني عليه|دلني عليه|هو|هي|حقه|حقها|بطلع|بتطلع|وينه|وينها|وينهم|بكام|where is it|how much is it|show route|its price)$/.test(
      q,
    );
  const refers = pronoun || index >= 0 || requested !== undefined;
  if (!prev) {
    if (refers || back || other) return { call: local, skip: [], ambiguous: true };
    return;
  }
  const last = prev.call;
  if (back) {
    const at = (prev.cursor ?? prev.history.length - 1) - 1;
    return at >= 0 ? { ...restore(prev, at), cursor: at } : { call: last, skip: [], ambiguous: true };
  }
  if (!['directory', 'direct', 'route', 'recommend', 'facilities'].includes(last.tool)) return;
  if (/^(?:شو (?:في|فيه) عروض اليوم|عروض اليوم|today s offers|today.?s offers|offers today)$/.test(q)) return;
  const removeBudget =
    /بدون ميزانيه|بدون الميزانيه|الغي الميزانيه|شيل الميزانيه|مش مهم السعر|بدون حد|مش فارقه السعر|بدون سقف|(?:remove|no|without) (?:the )?budget/.test(
      q,
    );
  const removeFloor = /كل الطوابق|اي طابق|مش مهم الطابق|كل الادوار|all floors/.test(q);
  const removeGroup = /لحالي|الي لحالي|شخص واحد|لشخص واحد|بدون عدد|just me|no group/.test(q);
  const removeOffer =
    /مش بس عروض|مش شرط عرض|مش شرط عروض|بدون عروض|مش ضروري عرض|not just offers|all products/.test(q);
  const resetExcludes = /الغي الاستثناءات|رجعهم كلهم|رجع الكل|clear exclusions/.test(q);
  const same = /بنفس الميزانيه|نفس الميزانيه|same budget/.test(q);
  const correction = /^(?:لا |قصدي|اقصد|خليها|خليه|عدل|بدل|actually|instead|i meant|make it|no )/.test(q);
  const cheapest = !!local.cheapest;
  const implicitAmount =
    correction &&
    q.match(
      /^(?:لا |قصدي |اقصد |خليها |خليه |actually |instead |i meant |make it |no |الميزانيه |ميزانيتي |ب )+(\d+(?:[.٫]\d{1,2})?)(?: بدل \d+| instead)?$/,
    );
  const amount =
    local.maxMinor ??
    (implicitAmount
      ? Math.min(999999999, Math.round(Number(implicitAmount[1].replace('٫', '.')) * 100))
      : null);
  const subject = implicitAmount
    ? ''
    : local.query
        .replace(/^(.+?) (?:مش|not|بدل) .+$/, '$1')
        .split(' ')
        .filter(
          (w) =>
            !/^(لا|قصدي|اقصد|خليها|خليه|عدل|بدل|فقط|ورجيني|الخيارات|بتكون|بدنا|بالسعر|بسعر|اغلي|اللي|عليها|خلينا|رخيصه|واحد|شخص|لشخصين|شخصين|لاثنين|لاحد|خيارات|لثلاثه|اربعه|ثلاثه|بنفس|نفس|actually|instead|meant|make|it|no|same|two|just|and|طب|طيب|كمان|يكون|اشي|شي|something)$/.test(
              w,
            ),
        )
        .join(' ');
  const control =
    other || refers || removeBudget || removeFloor || removeGroup || removeOffer || resetExcludes;
  // Filter edits must not hide a new explicit subject.
  if (control && !other && !refers && !resetExcludes && subject && subject !== last.query) return;
  if (!control && subject && subject !== last.query) {
    if (same || correction)
      return {
        call: {
          ...local,
          query: subject,
          minMinor: same && amount === null ? last.minMinor : local.minMinor,
          maxMinor: amount ?? (same ? last.maxMinor : null),
        },
        skip: [],
      };
    return;
  }
  if (!control && subject && !correction && subject !== last.query) return;
  if (
    !control &&
    amount === null &&
    !local.near &&
    local.floor === null &&
    !local.offersOnly &&
    !local.people &&
    !cheapest &&
    !local.exclude.length &&
    local.limit === 3 &&
    !same
  )
    return;
  if (last.tool !== 'recommend' && !(pronoun || index >= 0 || other || removeFloor || local.floor !== null))
    return;
  const call = { ...last, anchor: '' };
  if (local.limit !== 3 || /3 (?:محلات|خيارات|مطاعم|عروض|options|stores)/.test(q)) call.limit = local.limit;
  if (removeBudget || amount !== null) {
    call.maxMinor = removeBudget ? null : amount;
    call.minMinor = removeBudget ? undefined : local.minMinor;
    call.invalidRange = local.invalidRange;
    call.currencyRequested = local.currencyRequested;
  }
  if (removeFloor || local.floor !== null) call.floor = removeFloor ? null : local.floor;
  if (removeGroup || local.people) call.people = removeGroup ? null : local.people;
  if (removeOffer || local.offersOnly) call.offersOnly = !removeOffer;
  if (local.near || cheapest) {
    call.near = !cheapest;
    call.cheapest = cheapest;
  }
  if (resetExcludes) call.exclude = [];
  else if (!control && local.exclude.length)
    call.exclude = [...new Set([...last.exclude, ...local.exclude])].slice(-12);
  const skip = resetExcludes ? [] : [...prev.skip];
  if (refers) {
    const choices = prev.choices ?? prev.results;
    const target =
      index >= 0
        ? choices[index]
        : requested === undefined && prev.results.length === 1
          ? prev.results[0]
          : undefined;
    if (!target || !(target.itemId || target.storeId || target.place)) return { call, skip, ambiguous: true };
    if (/^(?:غير |بدون |ما بدي |except |exclude |not )/.test(q)) skip.push((target.storeId ?? target.place)!);
    else return { call, skip, focus: target, choices };
  }
  if (other) skip.push(...prev.results.flatMap((r) => r.storeId ?? r.place ?? []));
  return { call, skip: [...new Set(skip)].slice(-100) };
}
