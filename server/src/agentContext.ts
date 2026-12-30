import type { Intent } from './agentProvider.ts';

export function redact(text: string) {
  return text.replace(/[\w.+-]+@[\w.-]+/g, '…').replace(/(?:[+٠-٩۰-۹\d][- .]*){7,}/g, '…');
}
type Ref = { storeId?: string; itemId?: string; place?: string };
export type Selection = {
  placementTurn?: string;
  call: Intent;
  skip: string[];
  focus?: Ref;
  ambiguous?: boolean;
};
export type Working = Selection & { results: Ref[]; history: Intent[] };
export type Filters = Pick<Intent, 'maxMinor' | 'people' | 'floor' | 'offersOnly'>;
type Summary = Filters & { tool: Intent['tool']; query: string; near: boolean };
export const filters = ({ maxMinor, people, floor, offersOnly }: Intent): Filters => ({
  maxMinor,
  people,
  floor,
  offersOnly,
});
export const meaningful = (f: Filters) =>
  f.maxMinor !== null || f.people !== null || f.floor !== null || f.offersOnly;
export function summary(call: Intent): Summary {
  return { ...filters(call), tool: call.tool, query: call.query, near: call.near };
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
  };
  return {
    ...selection,
    call: safe,
    results: references(cards),
    history: [...(prev?.history ?? []), safe].slice(-12),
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
  /(?:^| )(?:الاول[هي]?|اول واحد|first|1st)(?: |$)/,
  /(?:^| )(?:الثاني[ه]?|التاني[ه]?|ثاني واحد|second|2nd)(?: |$)/,
  /(?:^| )(?:الثالث[ه]?|التالت[ه]?|ثالث واحد|third|3rd)(?: |$)/,
];
export function continuation(text: string, local: Intent, prev: Working | null): Selection | undefined {
  if (local.plan) {
    if (/نفس الميزاني|same budget/i.test(text) && local.maxMinor === null)
      local.maxMinor = prev?.call.maxMinor ?? null;
    return { call: local, skip: [] };
  }
  if (!prev || local.tool !== 'recommend' || local.anchor) return;
  const last = prev.call;

  const q = text
    .normalize('NFKD')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15))
    .replace(/[،,؟?!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (/^(?:ارجع للطلب السابق|ارجع للبحث السابق|الطلب السابق|go back|previous search|undo)$/.test(q)) {
    const previous = prev.history.at(-2);
    return previous ? { call: previous, skip: [] } : { call: last, skip: [], ambiguous: true };
  }
  if (!['directory', 'direct', 'route', 'recommend', 'facilities'].includes(last.tool)) return;
  // A fresh broad request should not silently inherit a previous product.
  if (/^(?:شو (?:في|فيه) عروض اليوم|عروض اليوم|today s offers|today.?s offers|offers today)$/.test(q)) return;
  const index = /طابق|دور|floor/.test(q) ? -1 : ordinals.findIndex((re) => re.test(q));
  const other =
    /^(?:غيرهم|غيرها|غيره|بدائل|خيارات (?:اخرى|اخري|ثانيه|تانيه)|شو كمان|more|others?|other options|something else|show more)$/.test(
      q,
    );
  const pronoun =
    /^(?:(?:كم|شو|وين|كيف|بدي|قديش) )*(?:مكانه|سعره|سعرها|موقعه|محله|هدا|هذا|اوصل له|طريقه|خذني له|هو|هي|where is it|how much is it|show route|its price)$/.test(
      q,
    );
  const removeBudget = /بدون ميزانيه|الغي الميزانيه|شيل الميزانيه|(?:remove|no|without) (?:the )?budget/.test(
    q,
  );
  const removeFloor = /كل الطوابق|اي طابق|all floors/.test(q);
  const removeGroup = /لحالي|بدون عدد|just me|no group/.test(q);
  const removeOffer = /مش بس عروض|بدون عروض|not just offers|all products/.test(q);
  const resetExcludes = /الغي الاستثناءات|clear exclusions/.test(q);
  const same = /بنفس الميزانيه|نفس الميزانيه|same budget/.test(q);
  const correction = /^(?:لا |قصدي|اقصد|خليها|خليه|عدل|بدل|actually|instead|i meant|make it|no )/.test(q);
  const cheapest = /ارخص|cheapest/.test(q);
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
            !/^(لا|قصدي|اقصد|خليها|خليه|عدل|بدل|فقط|لشخصين|شخصين|لاثنين|لاحد|خيارات|لثلاثه|اربعه|ثلاثه|بنفس|نفس|actually|instead|meant|make|it|no|same|two|just|and|طب|طيب|كمان|اللي|يكون|خلينا|اشي|شي|something)$/.test(
              w,
            ),
        )
        .join(' ');
  const control =
    other ||
    pronoun ||
    index >= 0 ||
    removeBudget ||
    removeFloor ||
    removeGroup ||
    removeOffer ||
    resetExcludes;
  if (!control && subject && subject !== last.query) {
    if (same || correction)
      return {
        call: { ...local, query: subject, maxMinor: amount ?? (same ? last.maxMinor : null) },
        skip: [],
      };
    return;
  }
  if (!control && subject && !correction) return;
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
  if (local.limit !== 3 || /3 (?:محلات|خيارات|مطاعم|options|stores)/.test(q)) call.limit = local.limit;
  if (removeBudget || amount !== null) call.maxMinor = removeBudget ? null : amount;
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
  let focus: Ref | undefined;
  if (index >= 0 || pronoun) {
    const target = index >= 0 ? prev.results[index] : prev.results.length === 1 ? prev.results[0] : undefined;
    if (!target || !(target.itemId || target.storeId || target.place)) return { call, skip, ambiguous: true };
    if (/^(?:غير |بدون |ما بدي |except |exclude |not )/.test(q)) skip.push((target.storeId ?? target.place)!);
    else focus = target;
  }
  if (other) skip.push(...prev.results.flatMap((r) => r.storeId ?? r.place ?? []));
  return { call, skip: [...new Set(skip)].slice(-100), focus };
}
