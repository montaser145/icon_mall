import type { Txt } from './domain/types';
export type Lang = 'ar' | 'en';
let lang: Lang = 'ar', demo: (s: string) => string = (s) => s;
/** ترجمة نصوص البيانات التجريبية فقط، مثل أسماء الموظفين. ما يكتبه المستخدم يبقى كما كتبه */
export const setDemoWords = (f: typeof demo) => { demo = f; };
export const d = (s: string) => (lang === 'en' && /[\u0600-\u06ff]/.test(s) ? demo(s) : s);
export const setLangValue = (l: Lang) => { lang = l; };
export const getLang = () => lang;
/** كل نص في الواجهة يُكتب باللغتين في مكانه */
export const t = (ar: string, en: string) => (lang === 'en' ? en : ar);
export const n = (x: Txt | undefined | null) => (!x ? '' : lang === 'en' ? x.en || d(x.ar) : x.ar || x.en);
const loc = () => (lang === 'en' ? 'en-GB' : 'ar-u-nu-latn-ca-gregory');
export const num = (v: number, d = 0) => v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const ils = (v: number) => t(`${num(v, 2)} شيكل`, `₪${num(v, 2)}`);
export const usd = (v: number) => t(`${num(v, 2)} دولار`, `$${num(v, 2)}`);
export const date = (ts: number) => new Date(ts).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' });
export const time = (ts: number) => new Date(ts).toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
export const day = (ts: number) => new Date(ts).toLocaleDateString(loc(), { day: 'numeric', month: 'long' });
export const when = (ts: number) => `${date(ts)}${t('، ', ', ')}${time(ts)}`;
const plural = (v: number, one: string, two: string, few: string, many: string) => (v === 1 ? one : v === 2 ? two : v <= 10 ? `${v} ${few}` : `${v} ${many}`);
export const daysAr = (v: number) => plural(v, 'يوم واحد', 'يومان', 'أيام', 'يومًا');
export const left = (end: number, now: number) => {
  const ms = end - now;
  if (ms <= 0) return t('انتهى', 'Ended');
  const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5), m = Math.max(1, Math.floor(ms / 6e4));
  if (d >= 1) return t(`باقي ${daysAr(d)}`, `${d} day${d > 1 ? 's' : ''} left`);
  if (h >= 1) return t(`باقي ${plural(h, 'ساعة', 'ساعتان', 'ساعات', 'ساعة')}`, `${h}h left`);
  return t(`باقي ${plural(m, 'دقيقة', 'دقيقتان', 'دقائق', 'دقيقة')}`, `${m} min left`);
};
export const norm = (s: string) => s.toLowerCase().replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632)).replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْـ]/g, '').replace(/\s+/g, ' ').trim();
export const both = (x: Txt) => norm(`${x.ar} ${x.en}`);
export const shops = (v: number) => t(plural(v, 'محل واحد', 'محلان', 'محلات', 'محلًا'), `${v} store${v === 1 ? '' : 's'}`);
