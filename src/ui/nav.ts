/** التنقل: يحفظ مكان التمرير والتصفية لكل صفحة، ويرجعها عند الرجوع، ولا يضيّع نموذجًا مفتوحًا */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

const on = typeof window !== 'undefined', KEY = 'icon-ai.nav';
interface Saved { trail: string[]; y: Record<string, number>; kept: Record<string, unknown>; drafts: Record<string, Record<string, unknown>> }
const fresh = (): Saved => ({ trail: [], y: {}, kept: {}, drafts: {} });
let st: Saved = fresh();
if (on) try { st = { ...fresh(), ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Saved>) }; } catch { /* نبدأ من جديد */ }
let timer: ReturnType<typeof setTimeout> | undefined;
const flushSaved = () => {
  clearTimeout(timer);
  try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch { /* صورة كبيرة أو تخزين ممنوع */ }
};
if (on) window.addEventListener('pagehide', flushSaved);
const save = () => { clearTimeout(timer); timer = setTimeout(flushSaved, 150); };

/* ---------- الحركة بين الصفحات: للزائر فقط، وتُلغى لمن أوقف الحركة في جهازه ---------- */
type Move = 'fwd' | 'back' | 'fade' | 'list';
const root = on ? document.documentElement : null;
const canMove = () => !!root && typeof document.startViewTransition === 'function' && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const deep = (r: string) => /^v-(offer|product|event|store|way|coupons)-./.test(r);
const kindOf = (from: string, to: string, pop: boolean): Move | null => (!/^(v-|$)/.test(from) || !/^(v-|$)/.test(to) || !canMove() ? null : pop && deep(from) ? 'back' : deep(to) && !to.startsWith('v-coupons-') ? 'fwd' : 'fade');
let running: ViewTransition | null = null;
const unname = () => document.querySelectorAll<HTMLElement>('[data-pic],[data-hero]').forEach((e) => e.style.removeProperty('view-transition-name'));
/** صورة العرض في القائمة وصورته في صفحته قطعة واحدة، فتكبر بدل أن تختفي */
const name = (r: string) => {
  const id = r.replace(/^v-/, ''), l = [...document.querySelectorAll<HTMLElement>('[data-pic]')].filter((e) => { if (e.dataset.pic !== id) return false; const b = e.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; });
  const pic = l.find((e) => e.closest('button')?.contains(document.activeElement)) ?? l[0];
  if (pic) { document.querySelectorAll<HTMLElement>('[data-hero]').forEach((e) => e.style.setProperty('view-transition-name', 'none')); pic.style.setProperty('view-transition-name', 'hero'); }
};
const play = (kind: Move, update: () => void | Promise<void>) => {
  root!.dataset.nav = kind;
  const vt = document.startViewTransition(update), end = () => { if (running !== vt) return; running = null; delete root!.dataset.nav; unname(); };
  running = vt; vt.ready.catch(() => { /* انتقال أحدث حلّ مكانه */ }); vt.finished.then(end, end);
  return vt;
};
/** تغيير في قائمة: العنصر يخرج والباقي ينزلق مكانه */
export async function moving<T>(fn: () => Promise<T>): Promise<T> {
  if (!canMove()) return fn();
  let out: T | undefined;
  await play('list', async () => { out = await fn(); flushSync(() => { /* ارسم النتيجة قبل اللقطة */ }); }).updateCallbackDone;
  return out as T;
}

export const route = () => (on ? location.hash.slice(1) : '');
let cur = route(), pushing = false, reverting = false, dirty = false, guard: (move: () => void) => void = (m) => m();
export const setDirty = (v: boolean) => { dirty = v; };
export const setGuard = (g: typeof guard) => { guard = g; };
let onMove = () => {};
/** كل نافذة مفتوحة تخص صفحتها، فتُغلق عند الانتقال */
export const setOnMove = (f: () => void) => { onMove = f; };
const section = (r: string) => r.split('-').slice(0, 2).join('-');
const drop = (r: string) => { for (const k of Object.keys(st.kept)) if (k.startsWith(`${r}::`)) delete st.kept[k]; delete st.y[r]; };
const restore = (y: number) => { let n = 0; const f = () => { if (document.documentElement.scrollHeight - innerHeight >= y || n > 90) scrollTo(0, y); else { n++; requestAnimationFrame(f); } }; requestAnimationFrame(() => requestAnimationFrame(f)); };

export function go(to: string, initial: Record<string, unknown> = {}) {
  const move = () => { dirty = false; if (route() === to) { scrollTo(0, 0); return; } st.y[cur] = scrollY; drop(to);
    for (const [key, value] of Object.entries(initial)) st.kept[`${to}::${key}`] = value;
    pushing = true; location.hash = to; };
  if (dirty) guard(move); else move();
}
/** يرجع للقائمة التي جاء منها بتصفيتها ومكانها، وإذا فُتح الرابط مباشرة يذهب إلى القائمة */
export const back = (to: string) => { const prev = st.trail.at(-1); if (prev !== undefined && section(prev || 'v-home') === section(to)) { if (dirty) guard(() => { dirty = false; history.back(); }); else history.back(); } else go(to); };
const subs = new Set<() => void>();
if (on) {
  history.scrollRestoration = 'manual';
  addEventListener('scroll', () => { if (route() === cur) { st.y[cur] = scrollY; save(); } }, { passive: true });
  addEventListener('hashchange', () => {
    const next = route();
    if (reverting) { reverting = false; return; }
    if (!pushing && dirty) { reverting = true; location.hash = cur; guard(() => { dirty = false; pushing = true; location.hash = next; }); return; }
    const pop = !pushing && st.trail.at(-1) === next;
    if (pop) st.trail.pop(); else st.trail = [...st.trail.slice(-40), cur];
    const from = cur, y = pop ? st.y[next] ?? 0 : 0, kind = kindOf(from, next, pop);
    pushing = false; cur = next; save();
    const show = () => { onMove(); subs.forEach((f) => f()); };
    if (!kind) { show(); if (pop) restore(y); else scrollTo(0, 0); return; }
    if (kind === 'fwd') name(next);
    play(kind, () => { unname(); flushSync(show); scrollTo(0, y); if (kind === 'back') name(from); if (pop) restore(y); });
  });
  addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
}
export const useRoute = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cur);
/** حالة قائمة تبقى عند فتح التفاصيل والرجوع، وعند تغيير اللغة أو تحديث الصفحة */
export function useKept<T>(key: string, init: T, scope = route()): [T, (v: T) => void] {
  const [k] = useState(() => `${scope}::${key}`), [v, set] = useState<T>(() => (k in st.kept ? (st.kept[k] as T) : init));
  return [v, (x) => { st.kept[k] = x; save(); set(x); }];
}
// Re-opening the same destination after changing an offer keeps the URL but replaces the route context.
const routeListeners=new Set<()=>void>();
const subscribeRouteValue=(f:()=>void)=>{routeListeners.add(f);return ()=>{routeListeners.delete(f)}};
export function useRouteValue<T>(key:string,scope=route()){
  const [name]=useState(()=>scope+'::'+key);
  return useSyncExternalStore(subscribeRouteValue,()=>st.kept[name] as T|undefined);
}
export function replaceRouteValue(key:string,value:unknown){
  st.kept[route()+'::'+key]=value;
  flushSaved();
  routeListeners.forEach(f=>f());
}
// Session-only visit state shared by the agent, home and route views.
const listeners = new Set<() => void>();
export const subscribeVisit = (notify:()=>void) => {listeners.add(notify);return ()=>{listeners.delete(notify)}};
export const visitState = (key:string) => st.kept['visit::'+key];
export function writeVisit(key:string,value:unknown) {
  st.kept['visit::'+key]=value;
  flushSaved();
  listeners.forEach(notify=>notify());
}
// Explicit partial saves must survive an immediate reload. Autosaves stay debounced.
export function persistDraft(k:string,v:Record<string,unknown>) {
  st.drafts[k]=v;
  try { sessionStorage.setItem(KEY,JSON.stringify(st));return true; }
  catch { return false; }
}
export const draft = { get: (k: string) => st.drafts[k], set: (k: string, v: Record<string, unknown>) => { st.drafts[k] = v; save(); }, clear: (k: string) => { delete st.drafts[k]; save(); } };

// Run after the destination mounts, including on the first visit to a lazy portal.
export function useRouteFocus(page: string, id: string) {
  useEffect(() => {
    const main = document.getElementById('main');
    if (main && !main.contains(document.activeElement) && !document.querySelector('[role=dialog]')) {
      main.focus({ preventScroll: true });
    }
  }, [page, id]);
}
