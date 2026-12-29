import { useId, useMemo } from 'react';
import { ART, MALL_SVG, SHOP_SVG } from './artwork';
import { t } from '../i18n';
import type { Store } from '../domain/types';

const W = '#4B0D22';
const cube = (x: number, y: number, s: number, a: string, b: string, c: string) => { const w = s * 0.9, h = s * 0.36; const p = (l: number[][], f: string) => `<polygon points="${l.map((q) => q.join(',')).join(' ')}" fill="${f}"/>`; return p([[x, y], [x - w, y - h], [x - w, y - h - s], [x, y - s]], b) + p([[x, y], [x + w, y - h], [x + w, y - h - s], [x, y - s]], c) + p([[x, y - s], [x - w, y - h - s], [x, y - 2 * h - s], [x + w, y - h - s]], a); };
const MORE: Record<string, string> = {
  sweet: `<ellipse cx="3" cy="14" rx="62" ry="20" fill="#EBC3CB"/><path d="M-58 0V8A58 22 0 0 0 58 8V0Z" fill="#DB7D93"/><ellipse cx="0" cy="0" rx="58" ry="22" fill="#FFF6F4"/><path d="M-46 -14V-4A46 17 0 0 0 46 -4V-14Z" fill="#FFF3C2"/><ellipse cx="0" cy="-14" rx="46" ry="17" fill="#E8761F"/><path d="M0 -14L44 -19A46 17 0 0 1 20 1Z" fill="#CF5F12"/><g fill="#1F6B57"><circle cx="-22" cy="-17" r="3"/><circle cx="-8" cy="-22" r="3"/><circle cx="-10" cy="-11" r="3.500"/><circle cx="6" cy="-16" r="3"/><circle cx="-28" cy="-9" r="2.500"/><circle cx="18" cy="-23" r="2.500"/><circle cx="4" cy="-5" r="2.500"/></g>`,
  perfume: `<ellipse cx="2" cy="16" rx="46" ry="9" fill="#EBC3CB"/><path d="M-30 -22L0 -34L30 -22V8L0 20L-30 8Z" fill="#8A2645"/><path d="M0 -10L30 -22V8L0 20Z" fill="#5F1730"/><path d="M-30 -22L0 -34L30 -22L0 -10Z" fill="#DB7D93"/><path d="M-22 -8L-6 -2V8L-22 2Z" fill="#FFF6F4"/><path d="M-9 -26L0 -30L9 -26V-40L0 -44L-9 -40Z" fill="#FFC93C"/><path d="M0 -22L9 -26V-40L0 -36Z" fill="#D9861F"/>`,
  gift: `<ellipse cx="2" cy="14" rx="50" ry="10" fill="#EBC3CB"/>${cube(0, 18, 38, '#FF7A5C', '#F0381B', '#B92510')}<path d="M-20 10V-28L-14 -31L20 -17V-13L-14 -26V12Z" fill="#FFC93C" opacity=".95"/><path d="M0 -34C-22 -58 -30 -36 0 -33C30 -36 22 -58 0 -34Z" fill="#FFC93C"/>`,
  service: `<ellipse cx="2" cy="14" rx="48" ry="9" fill="#EBC3CB"/><path d="M-38 4A38 34 0 0 1 38 4Z" fill="#FFC93C"/><path d="M6 -29A38 34 0 0 1 38 4H16C18 -12 14 -22 6 -29Z" fill="#D9861F"/><path d="M-44 4H44V14H-44Z" fill="${W}"/><path d="M-5 -40H5V-28H-5Z" fill="${W}"/><circle cx="0" cy="-42" r="7" fill="#F0381B"/>`,
};
export const ART_KEYS = [...Object.keys(ART), ...Object.keys(MORE)];
export const isPhoto = (k: string) => k.startsWith('data:');
export const Art = ({ k, w = 132, alt = '' }: { k: string; w?: number | string; alt?: string }) =>
  isPhoto(k) ? <img src={k} alt={alt} /> : <svg width={w} viewBox="-70 -68 140 100" role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={!alt} style={{ display: 'block', maxWidth: '100%' }} dangerouslySetInnerHTML={{ __html: ART[k] ?? MORE[k] ?? MORE.gift }} />;

const LIFT = 84, GAP = 48;
/** مجسم المول: المحلات المضاءة والطابق المفتوح */
export function MallModel({ lit = [], floor = 1, gray }: { lit?: string[]; floor?: number; gray?: boolean }) {
  const html = useMemo(() => {
    const f = Math.min(3, Math.max(0, floor)), v: Record<string, string> = { up1: `${1 > f ? -LIFT : 0}px`, up2: `${2 > f ? -LIFT : 0}px`, up3: `${3 > f ? -LIFT : 0}px`, rise: f === 3 ? '-36px' : '0px', cab: `${-f * GAP}px` };
    return MALL_SVG.replace(/\{\{(.*?)\}\}/g, (_, k: string) => (k.startsWith('on.') ? (lit.includes(k.slice(3)) ? '1' : '0') : v[k] ?? '0'));
  }, [lit, floor]);
  return <svg viewBox="0 0 390 408" role="img" aria-label={t('مجسم المول بطوابقه', 'Model of the mall and its floors')} style={{ display: 'block', width: '100%', filter: gray ? 'grayscale(1)' : undefined, direction: 'ltr' }} dangerouslySetInnerHTML={{ __html: html }} />;
}
const mix = (hex: string, k: number) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `#${c.map((x) => Math.round(k > 0 ? x + (255 - x) * k : x * (1 + k)).toString(16).padStart(2, '0')).join('')}`; };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export function ShopFront({ name, color, items = [], dim }: { name: string; color: string; items?: string[]; dim?: boolean }) {
  const id = useId();
  const c = /^#[0-9a-f]{6}$/i.test(dim ? '#7C6E76' : color) ? (dim ? '#7C6E76' : color) : '#F0381B', pic = items.find((x) => !isPhoto(x));
  const html = SHOP_SVG.replace(/<\/svg>$/, '').replace(/\{\{s\.(\w+)\}\}/g, (_, k: string) => ({ name: esc(name.slice(0, 18)), wall: c, side: mix(c, -0.26), roof: mix(c, 0.32), roof2: mix(c, 0.16) })[k] ?? '').replace('font-size="25"', `font-size="${name.length > 12 ? 19 : 25}"`);
  return <svg key={id} viewBox="0 0 390 306" role="img" aria-label={t(`واجهة ${name}`, `${name} storefront`)} style={{ display: 'block', width: '100%', direction: 'ltr' }} dangerouslySetInnerHTML={{ __html: html + (pic && !dim ? `<g transform="translate(142 237) scale(1.12)">${ART[pic] ?? MORE[pic] ?? ''}</g>` : '') }} />;
}
export const litOf = (stores: Store[], levelOf: (id: string) => number) => stores.filter((s) => s.unit <= 5 && levelOf(s.floorId) <= 3).map((s) => `k${levelOf(s.floorId)}${s.unit}`);
export const Logo = ({ s = 28, eye = 'var(--tone)' }: { s?: number; eye?: string }) => <svg width={s} height={s} viewBox="0 0 30 30" aria-hidden="true" style={{ flex: 'none' }}><path d="M30 0H13V10H6V20H0V30H30Z" fill="currentColor" /><rect x="18" y="13" width="6" height="7" fill={eye} /></svg>;
const P: Record<string, string> = {
  logout: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', menu: 'M3 6h18M3 12h18M3 18h18', x: 'M5 5l14 14M19 5L5 19', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 3-7 8-7s8 2 8 7', flask: 'M9 3h6M10 3v7L4 20h16l-6-10V3', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', tag: 'M3 12V4h8l10 10-8 8zM7.500 8h.01', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', ticket: 'M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z', heart: 'M12 20S4 15 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z', send: 'M20 12H4M11 5l-7 7 7 7', sendr: 'M4 12h16M13 5l7 7-7 7', cog: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6', chat: 'M4 5h16v11H11l-5 4v-4H4z', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5',
};
export const Icon = ({ k, s = 22, fill }: { k: string; s?: number; fill?: boolean }) => <svg width={s} height={s} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d={P[k]} /></svg>;
