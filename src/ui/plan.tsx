/** مخطط الطابق: نفس توزيع المجسم، من فوق. يستخدمه الزائر للطريق والإدارة لنقل المحلات */
import { useRef, useState } from 'react';
import type { Store } from '../domain/types';
import { n, t } from '../i18n';

type Box = [number, number, number, number];
export const SLOTS: Record<number, Box> = { 1: [150, 0, 180, 140], 2: [340, 0, 170, 140], 3: [520, 0, 180, 140], 4: [0, 150, 140, 160], 5: [0, 320, 140, 180], 6: [560, 160, 140, 120], 7: [560, 290, 140, 110] };
export type Stop = 'entrance' | 'elevator' | number;
type P = [number, number];
/** الممر يلف حول الفراغ الأوسط، فالطريق يمشي عليه ولا يقطعه */
const L = 175, R = 535, T = 175, B = 450, W = R - L, H = B - T, ALL = 2 * (W + H);
const door = (s: Stop): { p: P; o: P } | null => {
  if (s === 'entrance') return { p: [350, 492], o: [350, B] };
  if (s === 'elevator') return { p: [586, B], o: [R, B] };
  const b = SLOTS[s]; if (!b) return null;
  const x = Math.min(b[0] + b[2] / 2, R), y = b[1] + b[3] / 2;
  return s <= 3 ? { p: [x, 150], o: [x, T] } : s <= 5 ? { p: [150, Math.min(y, B)], o: [L, Math.min(y, B)] } : { p: [552, y], o: [R, y] };
};
const pos = ([x, y]: P) => (y === T ? x - L : x === R ? W + y - T : y === B ? W + H + R - x : 2 * W + H + B - y);
export const walk = (a: P, b: P): P[] => {
  const i = pos(a), fwd = (pos(b) - i + ALL) % ALL, on = fwd <= ALL / 2, C: [number, P][] = [[0, [L, T]], [W, [R, T]], [W + H, [R, B]], [2 * W + H, [L, B]]], far = (k: number) => (on ? (k - i + ALL) % ALL : (i - k + ALL) % ALL), len = on ? fwd : ALL - fwd;
  return [a, ...C.filter(([k]) => far(k) > 0 && far(k) < len).sort((x, y) => far(x[0]) - far(y[0])).map((x) => x[1]), b];
};
const lines = (s: string) => { const w = s.split(' '); if (w.length < 2 || s.length < 9) return [s]; const k = Math.ceil(w.length / 2); return [w.slice(0, k).join(' '), w.slice(k).join(' ')]; };

export function FloorPlan({ stores, ground, path, active, onStore, onSlot, label, tone }: { stores: Store[]; ground: boolean; path?: [Stop, Stop]; active?: string; onStore?: (s: Store) => void; onSlot?: (unit: number) => void; label: string; tone?: (s: Store) => string }) {
  const at = (u: number) => stores.find((s) => s.unit === u), a = path && door(path[0]), b = path && door(path[1]);
  const press = (f: () => void) => ({ role: 'button', tabIndex: 0, onClick: () => { dialog.current?.close(); f(); }, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dialog.current?.close(); f(); } } });
  const [scale,setScale] = useState(1), [expanded,setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const controls = <div className="row map-tools">
    <button type="button" disabled={scale<=1} aria-label={t('تصغير','Zoom out')} onClick={()=>setScale(scale-.5)}>−</button>
    <bdi>{scale*100}%</bdi>
    <button type="button" disabled={scale>=3} aria-label={t('تكبير','Zoom in')} onClick={()=>setScale(scale+.5)}>+</button>
    {a && b && <small>{t('○ البداية  ● الوجهة','○ Start  ● Destination')}</small>}
  </div>;
  const content = <div className="map-window"><div style={{width:scale*100+'%'}}><svg className="plan" viewBox="-8 -8 716 540" role="group" aria-label={label}>
    <rect x="0" y="0" width="700" height="500" fill="#FBDDE1" /><rect x="210" y="210" width="280" height="200" fill="#FFF6F4" stroke="#EBC3CB" strokeWidth="4" /><rect x="0" y="0" width="140" height="140" fill="#EBC3CB" />
    {Object.entries(SLOTS).map(([k, [x, y, w, h]]) => {
      const u = Number(k), s = at(u), on = s && s.id === active, fill = on ? '#F0381B' : s ? tone?.(s) ?? '#F5BECA' : '#FFFFFF', f = s ? onStore && (() => onStore(s)) : onSlot && (() => onSlot(u)), tx = s ? lines(n(s.name)) : [onSlot ? t('فارغ', 'Empty') : ''];
      return <g key={k} {...(f ? press(f) : {})} aria-label={f ? (s ? t(`${n(s.name)}، ${u}`,`${n(s.name)}, ${u}`) : t(`مكان فارغ رقم ${u}`, `Empty unit ${u}`)) : undefined}><rect x={x + 3} y={y + 3} width={w - 6} height={h - 6} fill={fill} stroke={s ? '#4B0D22' : '#8F4259'} strokeWidth="3" strokeDasharray={s ? undefined : '10 8'} />{tx.map((l, i) => <text key={i} x={x + w / 2} y={y + h / 2 + 9 + (i - (tx.length - 1) / 2) * 27} textAnchor="middle" fontFamily="Beiruti, sans-serif" fontWeight="800" fontSize={l.length > 11 ? 20 : 25} fill={on ? '#1E0309' : '#4B0D22'} direction={/[\u0600-\u06ff]/.test(l) ? 'rtl' : 'ltr'}>{i?' '+l:l}</text>)}</g>;
    })}
    <rect x="600" y="420" width="97" height="77" fill="#4B0D22" /><text x="648" y="466" textAnchor="middle" fontFamily="Beiruti, sans-serif" fontWeight="800" fontSize="22" fill="#FFD95A">{t('المصعد', 'Elevator')}</text>
    {ground && <><rect x="290" y="488" width="120" height="14" fill="#1F6B57" /><text x="350" y="526" textAnchor="middle" fontFamily="Beiruti, sans-serif" fontWeight="800" fontSize="22" fill="#164E40">{t('المدخل الرئيسي', 'Main entrance')}</text></>}
    {a && b && <><path key={path!.join()} className="way" d={`M${[a.p, ...walk(a.o, b.o), b.p].join('L')}`} pathLength={1} fill="none" stroke="#F0381B" strokeWidth="11" strokeLinejoin="round" strokeLinecap="round" /><circle cx={a.p[0]} cy={a.p[1]} r="13" fill="#fff" stroke="#4B0D22" strokeWidth="6" /><circle cx={b.p[0]} cy={b.p[1]} r="13" fill="#F0381B" stroke="#4B0D22" strokeWidth="6" /></>}
  </svg></div></div>;
  return <>
    <div className="row between">{controls}<button type="button" className="map-link" onClick={()=>{
      setExpanded(true);dialog.current?.showModal();
    }}>{t('ملء الشاشة','Full screen')}</button></div>
    {!expanded && content}
    <dialog ref={dialog} onClose={()=>setExpanded(false)} className="full-plan" aria-label={label}>
      <div className="row between"><h2>{label}</h2><button type="button" className="map-link" onClick={()=>dialog.current?.close()}>{t('إغلاق','Close')}</button></div>
      {expanded && <>{controls}{content}</>}
    </dialog>
  </>;
}
