/** محاكاة المساعد: يقرأ البيانات المشتركة فقط، ولا يخترع سعرًا ولا محلًا */
import { both, norm } from '../i18n';
import { dayKey, discountOf, entitled, isOpen, offerVisible, productVisible, storeListed } from './rules';
import type { Card, DB, FacilityType, ID, Store, Txt } from './types';

export interface Ask { mallId: ID; q: string; lang: 'ar' | 'en'; qrId: ID | null; prev?: { catId: ID | null; budget: number }; seen?: ID[] }
export interface Answer { text: string; cards: Card[]; steps: string[]; chips: string[]; catId: ID | null; budget: number; miss: boolean; source: string }
interface Hit { card: Card; price: number; store: Store; score: number; shown: number }

const FAC: [FacilityType, string[]][] = [
  ['wc', ['حمام', 'تواليت', 'toilet', 'restroom', 'bathroom', 'wc']], ['prayer', ['مصلي', 'صلاه', 'اصلي', 'prayer', 'pray']], ['atm', ['صراف', 'سحب', 'atm', 'cash machine']],
  ['elevator', ['مصعد', 'اسانسير', 'elevator', 'lift']], ['parking', ['موقف', 'مواقف', 'كراج', 'parking']], ['nursing', ['رضاعه', 'nursing', 'baby room']],
  ['service', ['خدمه الزبائن', 'استعلامات', 'مفقود', 'customer service', 'lost']], ['wheelchair', ['كرسي متحرك', 'wheelchair']],
];
const FLOORS: [number, string[]][] = [[0, ['الارضي', 'ground']], [1, ['الطابق الاول', 'طابق 1', 'floor 1', 'first floor']], [2, ['الطابق الثاني', 'طابق 2', 'floor 2', 'second floor']], [3, ['الطابق الثالث', 'طابق 3', 'floor 3', 'third floor']]];
const has = (q: string, w: string[]) => w.some((x) => x.length > 1 && q.includes(x));
const words = (s: string) => norm(s).split(/[\s,،]+/).filter((x) => x.length > 1);

export function budgetIn(q: string): number {
  const m = q.match(/(?:تحت|اقل من|باقل من|لحد|حدود|معي|ميزانيه|under|below|max|less than|have|budget)\D{0,8}(\d{1,5})/) ?? q.match(/(\d{1,5})\s*(?:شيكل|شيقل|ils|nis|₪)/);
  return m ? Number(m[1]) : 0;
}
/** البحث العادي في الدليل: مجاني ويعمل حتى لو توقف الذكاء الاصطناعي */
export function searchStores(db: DB, mallId: ID, raw: string): Store[] {
  const q = norm(raw);
  if (!q) return [];
  const list = db.stores.filter((s) => s.mallId === mallId && storeListed(s));
  const cats = db.categories.filter((c) => c.mallId === mallId && c.active && (both(c.name).includes(q) || has(q, words(c.keywords)))).map((c) => c.id);
  return list.filter((s) => both(s.name).includes(q) || (norm(s.name.ar).length > 2 && q.includes(norm(s.name.ar))) || (s.name.en.length > 2 && q.includes(norm(s.name.en))) || cats.includes(s.catId));
}
export function answer(db: DB, a: Ask, now: number): Answer {
  const { mallId, lang } = a, q = norm(a.q);
  const L = (ar: string, en: string) => (lang === 'en' ? en : ar), N = (x: Txt) => (lang === 'en' ? x.en || x.ar : x.ar || x.en);
  const cfg = db.ai.find((c) => c.mallId === mallId)!, mall = db.malls.find((m) => m.id === mallId)!;
  const floors = db.floors.filter((f) => f.mallId === mallId), fname = (id: ID) => N(floors.find((f) => f.id === id)?.name ?? { ar: '', en: '' });
  const out = (p: Partial<Answer>): Answer => ({ text: '', cards: [], steps: [], chips: [], catId: null, budget: 0, miss: false, source: '', ...p });
  const say = (dialect: string, formal: string, short: string, en: string) => (lang === 'en' ? en : cfg.style === 'formal' ? formal : cfg.style === 'short' ? short : dialect);
  const store = (c: Store, sponsored = false): Card => ({ kind: 'store', id: c.id, sponsored });
  const stores = db.stores.filter((s) => s.mallId === mallId && storeListed(s));

  if (/^(شكرا|يسلمو|thanks|thank you|thx)/.test(q)) return out({ text: say('أهلًا وسهلًا! أنا هون إذا بدك إشي ثاني.', 'على الرحب والسعة.', 'أهلًا.', 'You are welcome! I am here if you need anything else.') });
  if (/^(مرحبا|اهلا|السلام|هاي|hi|hello|hey)\b/.test(q) && q.length < 16) return out({ text: say('أهلًا! احكيلي شو بدك وكم معك.', 'أهلًا بك. ما الذي تبحث عنه؟', 'تفضّل.', 'Hi! Tell me what you need and your budget.') });

  // معرفة راجعتها الإدارة ونشرتها
  const know = db.knowledge.filter((k) => k.mallId === mallId && k.status === 'published').map((k) => ({ k, s: words(k.keywords).filter((w) => q.includes(w)).length + (norm(k.q) === q ? 9 : 0) })).sort((x, y) => y.s - x.s)[0];
  if (know && know.s >= 2) return out({ text: N(know.k.a), source: know.k.id });

  // مرافق
  const fac = FAC.find(([, w]) => has(q, w));
  if (fac) {
    const list = db.facilities.filter((f) => f.mallId === mallId && f.type === fac[0] && f.active);
    if (list.length) return out({ text: list.map((f) => `${N(f.name)}: ${fname(f.floorId)}${f.note.ar ? L('، ', ', ') + N(f.note) : ''}`).join(L('. ', '. ')) + '.', source: 'facility' });
  }
  // محل بالاسم: مسموح للمجاني والمشترك
  const named = stores.filter((s) => (norm(s.name.ar).length > 2 && q.includes(norm(s.name.ar))) || (s.name.en.length > 2 && q.includes(norm(s.name.en))));
  if (named.length) {
    const s = named[0], open = isOpen(s, now);
    return out({
      text: L(`${N(s.name)} في ${fname(s.floorId)}`, `${N(s.name)} is on ${fname(s.floorId)}`) + (entitled(db, s.id, 'profile', now) ? L(open ? '، ومفتوح الآن.' : '، ومغلق الآن.', open ? ', open now.' : ', closed now.') : '.'),
      steps: [L('من المدخل الرئيسي إلى المصعد', 'From the main entrance to the elevator'), L(`اطلع على ${fname(s.floorId)}`, `Go to ${fname(s.floorId)}`), N(s.way)].filter(Boolean), cards: [store(s)], catId: s.catId, source: 'directory',
    });
  }
  const budget = budgetIn(q) || (a.prev && /ارخص|غيره|كمان|cheaper|else|more/.test(q) ? a.prev.budget : 0);
  const floorWanted = FLOORS.find(([, w]) => has(q, w))?.[0];
  const near = /قريب|حدي|جنبي|near|close/.test(q);
  const here = floors.find((f) => f.id === db.qrs.find((x) => x.id === a.qrId)?.floorId)?.level;
  const cats = db.categories.filter((c) => c.mallId === mallId && c.active);
  let cat: DB["categories"][number] | undefined = cats.map((c) => ({ c, s: words(c.keywords).filter((w) => q.includes(w)).length * 2 + (words(c.name.ar + ' ' + c.name.en).some((w) => q.includes(w)) ? 1 : 0) })).filter((x) => x.s).sort((x, y) => y.s - x.s)[0]?.c;

  const STOP = ['بدي', 'تحت', 'اقل', 'باقل', 'من', 'في', 'شو', 'وين', 'كم', 'معي', 'شيكل', 'the', 'for', 'under', 'want', 'need', 'find', 'me', 'ils', 'is', 'to', 'and', 'لي', 'عن', 'على', 'اليوم', 'today', 'كبيره', 'وجبه', 'عرض', 'عروض', 'offers', 'offer', 'any', 'where', 'what'];
  const qw = words(q).filter((w) => !STOP.includes(w) && !/^\d+$/.test(w)).map((w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w));
  const match = (s: string) => { const h = norm(s); return qw.filter((w) => w.length > 2 && h.includes(w)).length; };
  const level = (s: Store) => floors.find((f) => f.id === s.floorId)?.level ?? 0;
  const shown = (id: ID) => db.stats.filter((s) => s.type === 'ai' && s.ref === id && s.d === dayKey(now)).reduce((x, s) => x + s.n, 0);
  const all: Hit[] = [];
  const okStore = (s: Store | undefined): s is Store => !!s && entitled(db, s.id, 'ai', now) && !cfg.hidden.includes(s.id) && !(s.closedUntil && s.closedUntil > now);
  for (const o of db.offers.filter((x) => x.mallId === mallId && offerVisible(db, x, now))) {
    const s = db.stores.find((x) => x.id === o.storeId), p = db.products.find((x) => x.id === o.productId);
    if (!okStore(s) || db.coupons.filter((c) => c.offerId === o.id && c.status !== 'cancelled').length >= o.qty) continue;
    all.push({ card: { kind: 'offer', id: o.id, sponsored: cfg.sponsored && o.sponsored }, price: o.after, store: s, shown: shown(s.id), score: match(`${o.title.ar} ${o.title.en} ${p?.keywords ?? ''} ${p?.name.ar ?? ''} ${p?.name.en ?? ''}`) * 10 });
  }
  for (const p of db.products.filter((x) => x.mallId === mallId && productVisible(db, x, now) && x.stock === 'in')) {
    const s = db.stores.find((x) => x.id === p.storeId);
    if (!okStore(s) || all.some((h) => h.card.kind === 'offer' && db.offers.find((o) => o.id === h.card.id)?.productId === p.id)) continue;
    all.push({ card: { kind: 'product', id: p.id, sponsored: false }, price: p.price, store: s, shown: shown(s.id), score: match(`${p.name.ar} ${p.name.en} ${p.keywords}`) * 10 });
  }
  const follow = !cat && !all.some((h) => h.score) && !!a.prev?.catId && /ارخص|غيره|كمان|cheaper|else|more/.test(q);
  if (follow) cat = cats.find((c) => c.id === a.prev!.catId);
  const kids = cat ? [cat.id, ...cats.filter((c) => c.parentId === cat!.id).map((c) => c.id)] : [];
  const offersOnly = /عرض|عروض|خصم|offer|deal|discount/.test(q);
  let hits = all.filter((h) => (cat ? kids.includes(h.store.catId) || h.score > 0 : h.score > 0 || (offersOnly && h.card.kind === 'offer')));
  if (hits.some((h) => h.score > 0) && !offersOnly) hits = hits.filter((h) => h.score > 0);
  if (offersOnly && hits.some((h) => h.card.kind === 'offer')) hits = hits.filter((h) => h.card.kind === 'offer');
  const before = hits.length;
  if (budget) hits = hits.filter((h) => h.price <= budget);
  if (floorWanted !== undefined) hits = hits.filter((h) => level(h.store) === floorWanted);
  if (/غيره|كمان|else|more/.test(q) && a.seen) hits = hits.filter((h) => !a.seen!.includes(h.card.id));
  const cheap = /ارخص|cheap/.test(q);
  const dist = (h: Hit) => (here === undefined ? 0 : Math.abs(level(h.store) - here));
  hits.sort((x, y) => Number(y.card.sponsored) - Number(x.card.sponsored) || y.score - x.score || (cheap ? x.price - y.price : 0) || (near || cfg.preferNear ? dist(x) - dist(y) : 0) || (cfg.fairRotation ? x.shown - y.shown : 0) || x.price - y.price);
  const cards = hits.slice(0, cfg.max).map((h) => h.card);
  if (cards.length) {
    const k = cards.length, best = db.offers.find((o) => o.id === cards[0].id);
    const nAr = k === 1 ? 'خيارًا واحدًا' : k === 2 ? 'خيارين' : `${k} خيارات`, bAr = budget ? `، ضمن ${budget} شيكل` : '', bEn = budget ? ` within ₪${budget}` : '';
    const tail = best && discountOf(best) > 0 ? L(` أعلى خصم أمامك ${Math.max(...cards.map((c) => { const o = db.offers.find((x) => x.id === c.id); return o ? discountOf(o) : 0; }))}%.`, ` Best discount here is ${Math.max(...cards.map((c) => { const o = db.offers.find((x) => x.id === c.id); return o ? discountOf(o) : 0; }))}%.`) : '';
    return out({
      text: say(`لقيت لك ${nAr}${bAr}.${tail}`, `وجدت ${nAr}${bAr}.${tail}`, `${nAr}${bAr}.`, `I found ${k} option${k > 1 ? 's' : ''}${bEn}.${tail}`), cards,
      chips: [L('في أرخص؟', 'Anything cheaper?'), L('شو في غيره؟', 'What else?'), L('الأقرب لي', 'Nearest to me')], catId: cat?.id ?? hits[0].store.catId, budget, source: 'recommendation',
    });
  }
  // لا نخترع: نقترح الدليل المحايد بلا أسعار
  const neutral = cat ? stores.filter((s) => kids.includes(s.catId)) : searchStores(db, mallId, a.q);
  if (before && budget) {
    const min = Math.min(...all.filter((h) => cat ? kids.includes(h.store.catId) : h.score > 0).map((h) => h.price));
    return out({ text: say(`ما في إشي ضمن ${budget} شيكل. الأرخص المتوفر بـ${min} شيكل.`, `لا يوجد خيار ضمن ${budget} شيكل. الأقل سعرًا ${min} شيكل.`, `الأرخص ${min} شيكل.`, `Nothing within ₪${budget}. The cheapest available is ₪${min}.`), chips: [L(`خيارات تحت ${min} شيكل`, `Options under ${min} ILS`)], catId: cat?.id ?? null, budget: 0, miss: true });
  }
  if (neutral.length && cfg.suggestDirectory) return out({ text: say('ما عندي عرض مؤكد لهذا الطلب، بس هاي المحلات من الدليل ممكن تفيدك:', 'لا يوجد عرض مؤكد، وهذه محلات من الدليل قد تفيدك:', 'من الدليل:', 'I have no confirmed offer for that, but these stores in the directory may help:'), cards: neutral.slice(0, cfg.max).map((s) => store(s)), catId: cat?.id ?? null, miss: true, source: 'directory' });
  if (/ساع|دوام|تفتح|يفتح|مفتوح|open|hours|close/.test(q)) return out({ text: L(`المول مفتوح يوميًا من ${mall.hours.open} إلى ${mall.hours.close}، والجمعة من ${mall.hours.friOpen} إلى ${mall.hours.friClose}.`, `The mall opens daily ${mall.hours.open}–${mall.hours.close}, Fridays ${mall.hours.friOpen}–${mall.hours.friClose}.`), source: 'mall' });
  if (know && know.s === 1 && qw.length < 3) return out({ text: N(know.k.a), source: know.k.id });
  return out({ text: say('ما عندي معلومة مؤكدة عن هذا، وما بدي أخمّن. الدليل فيه كل المحلات.', 'لا أملك معلومة مؤكدة عن ذلك، ولن أخمّن. يمكنك تصفّح الدليل.', 'لا أعرف. جرّب الدليل.', 'I have no confirmed information on that and I will not guess. The directory lists every store.'), miss: true, source: 'none' });
}
