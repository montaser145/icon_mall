/** التنقل: يحفظ مكان التمرير والتصفية لكل صفحة، ويرجعها عند الرجوع، ولا يضيّع نموذجًا مفتوحًا */
import { useEffect, useState, useSyncExternalStore } from 'react';

const on = typeof window !== 'undefined', KEY = 'icon-ai.nav';
interface Saved { trail: string[]; y: Record<string, number>; kept: Record<string, unknown>; drafts: Record<string, Record<string, unknown>> }
const fresh = (): Saved => ({ trail: [], y: {}, kept: {}, drafts: {} });
let st: Saved = fresh();
if (on) try { st = { ...fresh(), ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Saved>) }; } catch { /* نبدأ من جديد */ }
let timer: ReturnType<typeof setTimeout> | undefined;
const save = () => { clearTimeout(timer); timer = setTimeout(() => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch { /* صورة كبيرة أو تخزين ممنوع */ } }, 150); };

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
    pushing = false; cur = next; save(); onMove(); subs.forEach((f) => f());
    if (pop) restore(st.y[next] ?? 0); else scrollTo(0, 0);
  });
  addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
}
export const useRoute = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => cur);
/** حالة قائمة تبقى عند فتح التفاصيل والرجوع، وعند تغيير اللغة أو تحديث الصفحة */
export function useKept<T>(key: string, init: T): [T, (v: T) => void] {
  const [k] = useState(() => `${route()}::${key}`), [v, set] = useState<T>(() => (k in st.kept ? (st.kept[k] as T) : init));
  return [v, (x) => { st.kept[k] = x; save(); set(x); }];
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
