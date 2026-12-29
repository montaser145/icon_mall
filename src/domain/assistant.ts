import { alternatives, floorIn, floors as FLOORS, preferences, sameGroup, sameLimit, storeRequest } from './intent';
import { constraints, describeCard, refer } from './request';
import { askedPlace, tourLink } from '../ui/tour/search';
/** محاكاة المساعد: يقرأ البيانات المشتركة فقط، ولا يخترع سعرًا ولا محلًا */
import { both, norm } from '../i18n';
import { dayKey, isOpen, entitled, usableOffer } from './rules';
import { bestDiscount, blockerOf, defaultSpot, distance, listedStores, liveCampaigns, nextCampaign, spotOf, visibleOffers, visibleProducts, type Spot } from './selectors';
import type { Card, ChatCtx, DB, FacilityType, ID, Loc, Store, Txt } from './types';

export interface Ask { visitorId?:ID; visit?: {text:string;source:string}; mallId: ID; q: string; lang: 'ar' | 'en'; loc: Loc | null; ctx?: ChatCtx | null; seen?: ID[] }
export interface Answer { minimum?: number; eligibleStores?: ID[]; text: string; cards: Card[]; steps: string[]; chips: string[]; ctx: ChatCtx | null; miss: boolean; source: string; browse: boolean; needLoc: boolean; loc: Loc | null; campaignId: ID | null; catId: ID | null }
interface Hit { card: Card; price: number; store: Store; score: number; shown: number }

const FAC: [FacilityType, string[]][] = [
  ['wc', ['حمام', 'تواليت', 'toilet', 'restroom', 'bathroom']], ['prayer', ['مصلي', 'صلاه', 'اصلي', 'prayer', 'pray']], ['atm', ['صراف', 'سحب', 'atm', 'cash machine']],
  ['elevator', ['مصعد', 'اسانسير', 'elevator', 'lift']], ['parking', ['موقف', 'مواقف', 'كراج', 'parking']], ['nursing', ['رضاعه', 'nursing', 'baby room']],
  ['service', ['خدمه الزبائن', 'استعلامات', 'مفقود', 'customer service', 'lost']], ['wheelchair', ['كرسي متحرك', 'wheelchair']],
];

const FOLLOW = /ارخص|غيره|غيرها|كمان|الاقرب|اقرب|قريب|cheap|else|more|near|close/, NEAR = /قريب|اقرب|حدي|جنبي|near|closest|close to me/, CHEAP = /ارخص|cheap/, OTHER = /غيره|غيرها|كمان|else|more/, OFFERS = /عرض|عروض|خصم|تخفيض|offer|deal|discount/;
const STOP = new Set('الارخص خليها خليه خليهم معاي عندي ورجيني الاشي نفس بس مش كل الطوابق بين الي شخص لشخص واحد طابق اثنين اشخاص افراد make it up all floors just not between from persons one فقط only بحدود ميزانيتي بميزانيه حوالي بنفس الميزانيه المبلغ السعر بدون same around within limit no available currently now whats متاح متاحه متوفر متوفره هسا هلا علي بلاقي الاقي عندكم عندكو فين فيه اقترح اقترحلي اعطيني الي لل عندك اليوم حاليا لشخصين شخصين شي اشي ايش لو سمحت حد لحد حدود ميزانيه خصومات تخفيضات تخفيض بهذا بالقرب هنا where show can are there do you some looking please deal discount discounts two people below less than max budget nis بدي تحت اقل باقل من في شو وين كم معي شيكل شيقل لي عن على اليوم كبيره وجبه عرض عروض خصم محل محلات انا هون بالمول المول عند اي كل ارخص غيره غيرها كمان الاقرب اقرب قريب قريبه خيارات the for under want need find me ils is to and today offers offer any where what am at in on store shop stores nearest near cheaper cheapest anything else more options have have closest my mall deals'.split(' '));
const has = (q: string, w: string[]) => w.some((x) => x.length > 1 && q.includes(x));
const words = (s: string) => norm(s).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 1);
const bare = (w: string) => w.length > 4 ? w.replace(/^(?:ال|لل)/, '') : w;
export const topicWords = (s: string) => {
  let text = norm(s).replace(/(?:و?ب?نفس (?:العدد|الاشخاص|الميزانيه|السعر|المبلغ)|same (?:group|party|number|budget))/g,' ').replace(/(?:ل?\d+\s*(?:اشخاص|افراد|شخص)|لشخصين|for (?:two|one|\d+) people)/g,' ');
  text=text.replace(/مطعمين|مطاعم/g,'مطعم').replace(/محلين|متاجر|\bshops\b/g,' ').replace(/بالطابق/g,'الطابق');
  for (const [, phrases] of FLOORS) for (const phrase of phrases) text = text.replaceAll(phrase, ' ');
  return words(text).filter(w => !STOP.has(w) && !/^\d+$/.test(w)).map(bare);
};
// Category keywords can name a specific product. Only broad intents may match
// a whole category without a corresponding title or product keyword.
const broad = new Set('مطعم مطاعم اكل غدا عشا فطور جوعان food hungry lunch dinner eat restaurant restaurants احذيه shoes ملابس fashion clothes اطفال ولاد طفل اولاد العاب ابني بنتي kids children خدمات services'.split(' '));

export function budgetIn(q: string): number {
  return constraints(q).budget;
}
// Keep numbers and product words, even in questions typed into a search field.
export function searchTerms(raw: string) {
  return norm(raw).split(/[^\p{L}\p{N}]+/u).filter(w => w && !STOP.has(w)).map(bare);
}
// Expand concrete product words only against store names and visible products.
const synonyms = [
  ['glasses','eyeglasses','spectacles','optics','eyewear','نظارات','نظارة'],
  ['sneakers','trainers','سنيكرز'], ['perfume','fragrance','عطر','عطور'],
  ['coffee','قهوة'], ['pizza','piza','pizzza','بيتزا','بتزا','بيتسا','بيتزه'], ['burger','burgers','برجر','برغر','بركر'], ['shoes','shoe','حذاء','أحذية','حداء']
].map(group=>group.map(norm));
export function matchesText(text:string, term:string) {
  return text.includes(term) || synonyms.some(group=>group.includes(term)&&group.some(alias=>text.includes(alias)));
}
/** Neutral directory. A keyword such as "glasses" does not match every store in Services. */
export function searchStores(db: DB, mallId: ID, raw: string, now = Date.now()): Store[] {
  const q = norm(raw), terms = searchTerms(q);
  if (!q) return [];
  const stores = listedStores(db, mallId);
  const named = stores.filter(s => both(s.name).includes(q) ||
    [s.name.ar, s.name.en].some(name => name.length > 2 && q.includes(norm(name))));
  if (named.length) return named;
  if (!terms.length) return [];
  const categories = db.categories.filter(c => c.mallId === mallId && c.active);
  const products = visibleProducts(db, mallId, now);
  return stores.filter(s => {
    const cat = categories.find(c => c.id === s.catId);
    const category = cat ? both(cat.name) : '';
    const aliases = cat ? words(cat.keywords) : [];
    const text = [both(s.name), ...products.filter(p => p.storeId === s.id).map(p => both(p.name) + ' ' + norm(p.keywords))].join(' ');
    return terms.every(w => matchesText(text,w) || category.includes(w) || (broad.has(w) && aliases.includes(w)));
  });
}
/** "أنا عند فرن الحارة": مكان الزائر، لا المحل الذي يطلبه. يرجع الجملة بعد حذف المكان منها */
export function locationIn(db: DB, mallId: ID, q: string): { loc: Loc; rest: string } | null {
  const of = <T extends { id: ID; mallId: ID; name: Txt }>(kind: Loc['kind'], l: T[]) => l.filter((x) => x.mallId === mallId).flatMap((x) => [x.name.ar, x.name.en].map((n) => ({ kind, id: x.id, n: norm(n) })));
  const all = [...of('store', listedStores(db, mallId)), ...of('entrance', db.entrances), ...of('zone', db.zones), ...of('floor', db.floors), ...of('qr', db.qrs)].filter((x) => x.n.length > 3).sort((a, b) => b.n.length - a.n.length);
  for (const p of all) {
    const i = q.indexOf(p.n);
    if (i < 0) continue;
    const before = q.slice(0, i), m = before.match(/(?:انا|احنا|واقف|واقفه|موجود|موجوده|موقعي|قاعد)\s*(?:هون\s*|الان\s*)?(?:عند|في|جنب|قدام|قرب|مقابل|امام|حد|ب)?\s*$|(?:قريب من|قريبه من|جنب|قدام|بالقرب من)\s*$|(?:i am|i'm|im|we are|standing|currently)\s*(?:at|in|on|near|by|next to)?\s*(?:the\s*)?$|(?:near|next to|close to)\s*(?:the\s*)?$/);
    if (m) return { loc: { kind: p.kind, id: p.id }, rest: `${before.slice(0, m.index)} ${/قريب|near|close/.test(m[0]) ? 'قريب' : ''} ${q.slice(i + p.n.length)}`.replace(/\s+/g, ' ').trim() };
  }
  return null;
}

export function answer(db: DB, a: Ask, now: number): Answer {
  const { mallId, lang } = a, full = norm(a.q), at = locationIn(db, mallId, full);
  const {q,excluded}=preferences((at ? at.rest : full).replace(/^(?:مش|not) .+?(?:[،,]\s*| بدي | instead )/, ''));
  const L = (ar: string, en: string) => (lang === 'en' ? en : ar), N = (x: Txt) => (lang === 'en' ? x.en || x.ar : x.ar || x.en);
  const cfg = db.ai.find((c) => c.mallId === mallId)!, mall = db.malls.find((m) => m.id === mallId)!, stores = listedStores(db, mallId);
  const floors = db.floors.filter((f) => f.mallId === mallId), fname = (id: ID) => N(floors.find((f) => f.id === id)?.name ?? { ar: '', en: '' });
  const known: Spot | null = spotOf(db, at?.loc ?? a.loc), from = known ?? defaultSpot(db, mallId);
  const out = (p: Partial<Answer>): Answer => ({ text: '', cards: [], steps: [], chips: [], ctx: a.ctx ?? null, miss: false, source: '', browse: false, needLoc: false, loc: at?.loc ?? null, campaignId: null, catId: p.ctx?.catId ?? null, ...p });
  const say = (dialect: string, formal: string, short: string, en: string) => (lang === 'en' ? en : cfg.style === 'formal' ? formal : cfg.style === 'short' ? short : dialect);
  const card = (s: Store): Card => ({ kind: 'store', id: s.id, sponsored: false });

  if (a.visit) return out(a.visit);
  if (/^(شكرا|يسلمو|thanks|thank you|thx)/.test(q)) return out({ text: say('أهلًا وسهلًا! أنا هون إذا بدك إشي ثاني.', 'على الرحب والسعة.', 'أهلًا.', 'You are welcome! I am here if you need anything else.') });
  if (/^(مرحبا|اهلا|السلام|هاي|hi|hello|hey)\b/.test(q) && q.length < 16) return out({ text: say('أهلًا! احكيلي شو بدك وكم معك.', 'أهلًا بك. ما الذي تبحث عنه؟', 'تفضّل.', 'Hi! Tell me what you need and your budget.') });

  if (/^(?:انس[ي]? (?:طلبي|الطلب|هالطلب|كل شي)|(?:امسح|صفر) (?:الذاكره|ذاكره الطلب|طلبي)|(?:forget|clear|reset) (?:my |this |the )?(?:request|search|memory))(?: السابق)?[.!؟ ]*$/.test(q))
    return out({source:'forget',ctx:null,text:L('مسحت ذاكرة الطلب. خطة الزيارة والتفضيلات المحفوظة ما تغيّرت.','Request cleared. Your visit and saved preferences are unchanged.')});
  const coupon = /^(?:بدي |هات |اعطيني |خذ |احجزلي |احصل علي |get |claim |i want )?(?:ال)?(?:كوبون|(?:the |a )?coupon)(?: تبعه| تبعها| له| اله| لهذا العرض| لهذا| هاد| للعرض| please)?[.؟? ]*$/.test(q);
  if (coupon && !a.ctx?.results?.length) return out({source:'coupon-select',
    text:L('لأي عرض بدك الكوبون؟ اختار عرض أولاً.','Which coupon would you like? Choose an offer first.')});
  if (/رتبلي|رتب لي|خطط|خطه زيار|plan (?:my|a) visit|itinerary/.test(q))
    return out({source:'visit',text:L('جهّزت لك مسودة زيارة. راجع المحطات والميزانية قبل البدء.','Review the proposed stops and budget before starting.')});

  // معرفة راجعتها الإدارة ونشرتها
  const know = db.knowledge.filter((k) => k.mallId === mallId && k.status === 'published').map((k) => ({ k, s: words(k.keywords).filter((w) => q.includes(w)).length + (norm(k.q) === q ? 9 : 0) })).sort((x, y) => y.s - x.s)[0];
  if (know && know.s >= 2 && !(coupon && a.ctx?.results?.length)) return out({ text: N(know.k.a), source: know.k.id });
  const directPlan = mallId==='m1' && !at && !stores.some(s=>q.includes(norm(s.name.ar)) || q.includes(norm(s.name.en))) ? askedPlace(a.q) : undefined;
  if(directPlan){
    const {level,place}=directPlan;
    const floor=L(['الأرضي','الأول','الثاني','الثالث','الرابع','الخامس'][level],['Ground','First','Second','Third','Fourth','Fifth'][level]);
    return out({source:tourLink(level,place), text:L(place+' في الطابق '+floor+' حسب المخطط التجريبي.', place+' · '+floor+' floor on the demo plan.')});
  }
  const fac = FAC.find(([, w]) => has(q, w));
  if (fac) {
    const list = db.facilities.filter((f) => f.mallId === mallId && f.type === fac[0] && f.active).sort((x, y) => (from ? distance(db, from, { floorId: x.floorId, unit: 0 }) - distance(db, from, { floorId: y.floorId, unit: 0 }) : 0));
    if (list.length) return out({ text: list.map((f) => `${N(f.name)}: ${fname(f.floorId)}${N(f.note) ? L('، ', ', ') + N(f.note) : ''}`).join('. ') + '.', source: 'facility' });
  }

  const cats = db.categories.filter((c) => c.mallId === mallId && c.active);
  const catIn = (s: string) => cats.map((c) => ({ c, s: words(c.keywords).filter((w) => s.includes(w)).length * 2 + ([...words(c.name.ar), ...words(c.name.en)].some((w) => w.length > 2 && s.includes(w)) ? 1 : 0) })).filter((x) => x.s).sort((x, y) => y.s - x.s)[0]?.c;
  const own = topicWords(q), near = NEAR.test(q), cheap = CHEAP.test(q), offersOnly = OFFERS.test(q);
  // محل بالاسم: مسموح للمجاني والمشترك، إلا إذا ذُكر كمكان الزائر
  const named = stores.filter((s) => (norm(s.name.ar).length > 2 && q.includes(norm(s.name.ar))) || (s.name.en.length > 2 && q.includes(norm(s.name.en))));
  if (named.length) {
    const s = named[0], open = isOpen(s, now);
    return out({
      text: L(`${N(s.name)} في ${fname(s.floorId)}`, `${N(s.name)} is on ${fname(s.floorId)}`) + (entitled(db, s.id, 'profile', now) ? L(open ? '، ومفتوح الآن.' : '، ومغلق الآن.', open ? ', open now.' : ', closed now.') : '.'),
      steps: [known ? L(`أنت عند ${N(known.label)}`, `You are at ${N(known.label)}`) : L('من المدخل الرئيسي إلى المصعد', 'From the main entrance to the elevator'), known?.floorId === s.floorId ? L('ابقَ في نفس الطابق', 'Stay on this floor') : L(`خذ المصعد إلى ${fname(s.floorId)}`, `Take the elevator to ${fname(s.floorId)}`), N(s.way)].filter(Boolean), cards: [card(s)], ctx:a.ctx ? {...a.ctx, focus:undefined} : null, catId: s.catId, source: 'directory',
    });
  }
  const ref = refer(coupon ? 'كوبون تبعه' : q,a.ctx);
  if (ref && a.ctx) {
    const { cards, action, picks } = ref;
    if (!cards.length || (action !== 'compare' && cards.length > 1))
      return out({ text:L('أي خيار تقصد؟ اكتب الأول أو الثاني مثلاً.', 'Which option? Try first or second.') });
    const info = cards.map(c=>c && describeCard(db,mallId,c,now,a.visitorId));
    const first = info[0];
    if (!first || info.some((x,i)=>!x || (cards[i].quoted!==undefined && cards[i].quoted!==x.price))) return out({text:L('هذا الخيار غير متاح. جرّب تحديث النتائج.', 'Option unavailable. Refresh the results.'),browse:true,source:'expired'});
    const ctx = {...a.ctx,focus:picks.length===1?picks[0]:undefined};
    const floor = fname(first.store.floorId);
    const label = N(first.title)+' · '+floor;
    const text = {
      compare:L('قارن السعر والموقع قبل ما تختار', 'Compare prices and locations'),
      save:L('حفظته بالمفضلة', 'Saved to favourites'),
      select:label,route:label,
      coupon:first.offer?L('تقدر تأخذ الكوبون من البطاقة.', 'Claim the coupon on the card.'):L('ما في كوبون لهذا الخيار.', 'No coupon for this option.'),
      distance:known?L('أنت عند '+N(known.label)+'، والوجهة في '+floor+'. افتح المسار للتفاصيل.', 'From '+N(known.label)+' to '+floor+'. Open the route for details.'):L('حدد موقعك حتى أعرض المسار.', 'Set your location to see the route.'),
      discount:first.offer?L('السعر بعد الخصم '+first.price+' شيكل.', 'Discounted price ₪'+first.price+'.'):L('ما في خصم متاح حالياً.', 'No current discount.'),
    }[action];
    return out({cards,text,ctx,source:'choice-'+action,needLoc:action==='distance'&&!known});
  }
  const clearFloor = /كل الطوابق|all floors/.test(q), clearOffers = /مش بس عروض|not just offers|all products/.test(q);
  const resume = /^(?:كمل طلبي|تحديث النتائج|resume request|refresh results)$/.test(q);
  const cat0 = catIn(q.replace(/مطاعم|مطعمين|\brestaurants?\b/g,'مطعم')), floor = floorIn(q);
  const limits = constraints(q);
  if (limits.invalid) return out({text:L('راجع المبلغ وعدد الأشخاص، واكتب أرقاماً أكبر من صفر.', 'Check the range and enter positive numbers.')});
  const amount = limits.budget, clearBudget = /بدون (?:ميزانيه|حد)|(?:شيل|الغي|الغ|احذف|امسح) (?:الميزانيه|الحد|حد السعر)|no budget limit|(?:clear|remove) (?:my |the )?(?:budget|limit)/.test(q);
  const sameBudget = sameLimit(q);
  if(sameGroup(q)&&!limits.people&&!a.ctx?.people)
    return out({text:L('كم شخص معك؟ ما عندي عدد محفوظ لهذا الطلب.','How many people? No group size is saved for this request.')});
  const refineOffers = offersOnly && /فقط|only/.test(q);
  const refinement = resume || clearOffers || clearFloor || (clearBudget && /^(?:شيل|الغي|الغ|احذف|امسح|remove|clear) /.test(q)) || (!cat0 && !own.length && (!offersOnly || refineOffers) &&
    (FOLLOW.test(q) || excluded.length>0 || !!amount || floor !== undefined || clearBudget || refineOffers || !!limits.people));
  const previous = refinement && a.ctx?.q ? a.ctx : null;
  const follow = !!previous;
  if (!follow && !cat0 && !own.length && (amount || clearBudget) && !offersOnly && !near)
    return out({
      text: L('شو بدك أدوّر لك؟', 'What should I look for?'),
      ctx: amount ? { q: '', catId: null, budget: amount, floor, strict:limits.strict, minPrice:limits.minPrice } : null,
    });
  if (at && !cat0 && !own.length && !follow && !offersOnly && !near) return out({ text: say(`تمام، أنت عند ${N(known!.label)}. شو بدك؟`, `أنت عند ${N(known!.label)}. ما الذي تبحث عنه؟`, 'تمام. شو بدك؟', `Got it, you are at ${N(known!.label)}. What do you need?`), chips: [L('أقرب قهوة', 'Nearest coffee'), L('عروض قريبة', 'Nearby offers')] });
  const topic = previous?.q ?? q, cat = previous ? cats.find(c => c.id === previous.catId) : cat0;
  const carry = previous ?? ((sameBudget || a.ctx?.q === '') ? a.ctx : null);
  const budget = clearBudget ? 0 : amount || carry?.budget || 0;
  const strict = !!budget && (amount ? limits.strict : carry?.strict);
  const minPrice = budget ? (amount ? limits.minPrice : carry?.minPrice) : undefined;
  const people = limits.people ?? previous?.people ?? (sameGroup(q)?a.ctx?.people:undefined);
  const avoid=[...new Set([...(previous?.excluded??[]),...excluded])];
  const wanted = clearFloor ? undefined : floor ?? (a.ctx?.q === '' ? a.ctx.floor : previous?.floor);
  const terms = follow ? topicWords(topic) : own;
  const onlyOffers = clearOffers ? false : offersOnly || (follow && (previous.offersOnly ?? OFFERS.test(topic))) || (!cat && !terms.length && near);
  const ctx: ChatCtx = { ...(avoid.length?{excluded:avoid}:{}), q: topic, people, strict, minPrice, catId: cat?.id ?? null, budget, floor: wanted, offersOnly: onlyOffers };
  const names = new Set(cat ? [norm(cat.name.ar), norm(cat.name.en)] : []);
  const specific = terms.filter(w => !(cat && (broad.has(w) || names.has(w))));
  const match = (s: string) => {
    const tokens = new Set(words(s).map(bare));
    if(avoid.some(w=>alternatives(w).some(x=>tokens.has(x))))return -1;
    return specific.filter(w=>tokens.has(w)||(['برجر','بيتزا'].includes(alternatives(w)[0])&&alternatives(w).some(x=>tokens.has(x)))).length;
  };
  const day = dayKey(now), shown = (id: ID) => db.stats.filter((s) => s.type === 'ai' && s.ref === id && s.d === day).reduce((x, s) => x + s.n, 0), all: Hit[] = [];
  const okStore = (s: Store | undefined): s is Store => !!s && blockerOf(db, s, cfg, now,a.visitorId) === '';
  const offers = visibleOffers(db, mallId, now).filter((o) => usableOffer(db,o,now,a.visitorId));
  for (const o of offers) {
    const s = stores.find((x) => x.id === o.storeId), p = db.products.find((x) => x.id === o.productId);
    if (okStore(s)) all.push({ card: { kind: 'offer', id: o.id, sponsored: false }, price: o.after, store: s, shown: shown(s.id), score: match(`${o.title.ar} ${o.title.en} ${p?.keywords ?? ''} ${p?.name.ar ?? ''} ${p?.name.en ?? ''}`) });
  }
  for (const p of visibleProducts(db, mallId, now).filter((x) => x.stock === 'in')) {
    const s = stores.find((x) => x.id === p.storeId);
    if (okStore(s) && !offers.some((o) => o.productId === p.id)) all.push({ card: { kind: 'product', id: p.id, sponsored: false }, price: p.price, store: s, shown: shown(s.id), score: match(`${p.name.ar} ${p.name.en} ${p.keywords}`) });
  }
  const kids = cat ? [cat.id, ...cats.filter((c) => c.parentId === cat.id).map((c) => c.id)] : [];
  let hits = all.filter(h => {
    if(h.score<0)return false;
    if (onlyOffers && h.card.kind !== 'offer') return false;
    if (specific.length) return h.score === specific.length;
    if (cat) return kids.includes(h.store.catId);
    return onlyOffers && !terms.length;
  });
  if (wanted !== undefined) hits = hits.filter(h => floors.some(f => f.id === h.store.floorId && f.level === wanted));
  const drinks=people&&people>1&&/قهو|coffee|لاتيه|latte/.test(topic)?people:0;
  if(drinks) {
    // Compare full group totals to the budget. Keep card quotes at their displayed unit prices.
    hits=hits.filter(h=>h.card.kind==='product').map(h=>({...h,price:Math.round(h.price*drinks*100)/100}));
  } else if (people && people > 1) hits = hits.filter(({card})=>{
    const id=card.kind==='offer'?offers.find(o=>o.id===card.id)?.productId:card.id;
    return (db.products.find(p=>p.id===id)?.serves??0)>=people;
  });
  if (minPrice) hits=hits.filter(h=>h.price>=minPrice);
  const pool = hits;
  if (budget) hits = hits.filter(h => strict ? h.price < budget : h.price <= budget);
  const fresh = OTHER.test(q) && a.seen ? hits.filter((h) => !a.seen!.includes(h.card.id)) : hits;
  if (hits.length && !fresh.length) return out({ text: say('هذا كل المتوفر الآن. الدليل فيه باقي المحلات.', 'هذه كل الخيارات المتاحة الآن.', 'لا يوجد غيرها.', 'That is everything available now. The directory lists the other stores.'), ctx, browse: true, source: 'recommendation' });
  hits = fresh;
  const dist = (s: Store) => (from ? distance(db, from, s) : 0);
  hits.sort((x, y) => (near ? dist(x.store) - dist(y.store) : 0) || (cheap ? x.price - y.price : 0) || y.score - x.score || (cfg.preferNear && known ? dist(x.store) - dist(y.store) : 0) || (cfg.fairRotation ? x.shown - y.shown : 0) || x.price - y.price);
  // خانة واحدة ممولة، من بين المؤهل للسؤال نفسه فقط، وبالدور
  const camp = near || cheap ? undefined : nextCampaign(db, liveCampaigns(db, mallId, now).filter((c) => hits.some((h) => h.card.id === c.offerId)), day);
  let cards = hits.map(h=>({...h.card,quoted:drinks?db.products.find(p=>p.id===h.card.id)!.price:h.price}));
  if (camp) cards = [{ kind: 'offer', id: camp.offerId, quoted:hits.find(h=>h.card.id===camp.offerId)!.price, sponsored: true }, ...cards.filter((c) => c.id !== camp.offerId)];
  const request=storeRequest(topic);
  if(request.distinct){
    const owners=new Map(hits.map(h=>[h.card.id,h.store.id]));
    const unique=new Set<ID>();
    cards=cards.filter(c=>{
      const owner=owners.get(c.id);
      if(!owner||unique.has(owner))return false;
      unique.add(owner);
      return true;
    });
  }
  cards = cards.slice(0, Math.min(cfg.max,request.limit||cfg.max));
  if (cards.length) {
    ctx.results = cards;
    ctx.focus = cards.length===1 ? 0 : undefined;
    const k = cards.length, best = bestDiscount(cards.map((c) => db.offers.find((o) => o.id === c.id)).filter((o) => !!o)), nAr = k === 1 ? 'خيارًا واحدًا' : k === 2 ? 'خيارين' : `${k} خيارات`, bAr = budget ? `، ضمن ${budget} شيكل` : '', bEn = budget ? ` within ₪${budget}` : '', tail = best ? L(` أعلى خصم أمامك ${best}%.`, ` Best discount here is ${best}%.`) : '';
    const place = near && from ? (known ? L(` رتبتها من الأقرب إلى ${N(from.label)}.`, ` Sorted by distance from ${N(from.label)}.`) : L(` حسبتها من ${N(from.label)}. حدد مكانك لترتيب أدق.`, ` Measured from ${N(from.label)}. Set your location for a better order.`)) : tail;
    const group=drinks?L(' · مجموع '+drinks+' مشروبات ابتداءً من ',' · Total for '+drinks+' drinks from ')+'₪'+Math.min(...hits.slice(0,k).map(h=>h.price)):'';
    return out({ text: say(`لقيت لك ${nAr}${bAr}.${place}`, `وجدت ${nAr}${bAr}.${place}`, `${nAr}${bAr}.${near ? place : ''}`, `I found ${k} option${k > 1 ? 's' : ''}${bEn}.${place}`)+group+(request.limit&&k<request.limit?L(' المتاح '+k+' من أصل '+request.limit+' محلات طلبتها.',' Showing '+k+' of '+request.limit+' requested stores.') : ''), eligibleStores:[...new Set(hits.map(h=>h.store.id))], cards, chips: [L('في أرخص؟', 'Anything cheaper?'), L('شو في غيره؟', 'What else?'), L('الأقرب لي', 'Nearest to me')], ctx, catId: cat?.id ?? hits[0].store.catId, needLoc: near && !known, campaignId: camp && cards[0].id === camp.offerId ? camp.id : null, source: 'recommendation' });
  }
  // لا نخترع: نقول الأرخص الموجود، أو نعرض الدليل بلا أسعار
  if (pool.length && budget) { const min = Math.min(...pool.map((h) => h.price)); if (min > budget || (strict && min===budget)) return out({ text: strict && min===budget ? L(`أقل سعر متاح ${min} شيكل، وهو يساوي الحد اللي طلبت أقل منه.`,`The lowest price is ₪${min}, exactly your excluded limit.`) : say(`ما في إشي ضمن ${budget} شيكل. الأرخص المتوفر بـ${min} شيكل.`, `لا يوجد خيار ضمن ${budget} شيكل. الأقل سعرًا ${min} شيكل.`, `الأرخص ${min} شيكل.`, `Nothing within ₪${budget}. The cheapest available is ₪${min}.`), minimum: min, source: 'budget', ctx, catId: cat?.id ?? null, miss: true, browse: true }); }
  if(people && people>1 && !pool.length) return out({
    text:drinks?L('ما لقيت مشروبات متاحة للعدد المطلوب.','No drinks available for this group.'):L('ما لقيت وجبة مؤكدة لهذا العدد. جرّب تعديل العدد أو الطابق.','No meal with confirmed servings for this group. Try changing the size or floor.'),
    ctx,miss:true,browse:true,source:'none',
  });
  if((cat||onlyOffers)&&!stores.some(s=>isOpen(s,now)))return out({
    ctx,miss:true,browse:true,source:'none',
    text:L('ما في محلات مفتوحة الآن. بتقدر تتصفّح مواقعها بالدليل.','No stores are open now. Browse the directory for their locations.'),
  });
  if (cat || onlyOffers || (previous && !terms.length)) return out({
    text: L('ما لقيت خيار مطابق. بتقدر تتصفّح دليل المحلات.', 'No matching options. You can browse the store directory.'),
    ctx, miss: true, browse: true, source: 'none',
  });
  if (/ساعات العمل|ساعه بيفتح|دوام|تفتح|يفتح|مفتوح|open|hours/.test(q)) return out({ text: L(`المول مفتوح يوميًا من ${mall.hours.open} إلى ${mall.hours.close}، والجمعة من ${mall.hours.friOpen} إلى ${mall.hours.friClose}.`, `The mall opens daily ${mall.hours.open}–${mall.hours.close}, Fridays ${mall.hours.friOpen}–${mall.hours.friClose}.`), source: 'mall' });
  if (know && know.s === 1 && own.length < 3) return out({ text: N(know.k.a), source: know.k.id });
  return out({ ctx:a.ctx?{...a.ctx,focus:undefined}:null, text: say('ما عندي معلومة مؤكدة عن هذا، وما بدي أخمّن. الدليل فيه كل المحلات.', 'لا أملك معلومة مؤكدة عن ذلك، ولن أخمّن. يمكنك تصفّح الدليل.', 'لا أعرف. جرّب الدليل.', 'I have no confirmed information on that and I will not guess. The directory lists every store.'), miss: true, browse: true, source: 'none' });
}
