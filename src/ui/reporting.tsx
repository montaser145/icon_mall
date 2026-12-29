// Loaded with staff portals only. Keep charts and tables off the guest path.
import {draft} from './nav';
import {useRef,useId,useState,type ReactNode} from 'react';
import {day,getLang,norm,t} from '../i18n';
import {me} from '../data/store';
import {Btn,Empty,fromLocal,go,route,saveFile,ui,useKept} from './kit';
/** المقارنة بكلام مفهوم: نسبة للأرقام الكبيرة، وفرق للصغيرة لأن "100%" من 2 إلى 4 تضلّل */
export const trend = (a: number, b: number): { dir: 'up' | 'down' | 'same'; text: string } | null => {
  if (!a && !b) return null;
  if (a === b) return { dir: 'same', text: t('مثل الفترة السابقة', 'Same as before') };
  const up = a > b, gap = Math.abs(a - b);
  if (!b) return { dir: 'up', text: t('لا شيء في الفترة السابقة', 'Nothing in the period before') };
  const v = Math.max(a, b) < 20 ? gap.toLocaleString('en-US', { maximumFractionDigits: 1 }) : `${Math.max(1, Math.round((gap / b) * 100)).toLocaleString('en-US')}%`;
  return { dir: up ? 'up' : 'down', text: t(`${up ? 'أكثر' : 'أقل'} بـ${v} من قبل`, `${v} ${up ? 'more' : 'less'} than before`) };
};
export const Trend = ({ vs }: { vs: [number, number] }) => { const x = trend(...vs); return x && <small className="trend" data-dir={x.dir}>{x.dir !== 'same' && <svg width="10" height="9" viewBox="0 0 10 9" aria-hidden="true"><path d={x.dir === 'up' ? 'M5 0l5 9H0z' : 'M5 9L0 0h10z'} fill="currentColor" /></svg>}{x.text}</small>; };
export const Stat = ({ v, label, to, hot, small, vs }: { v: ReactNode; label: string; to?: string | (() => void); hot?: boolean; small?: string; /** هذه الفترة، والتي قبلها */ vs?: [number, number] }) => { const c = <><b className="n">{v}</b><span>{label}{small && <><br /><small>{small}</small></>}{vs && <Trend vs={vs} />}</span></>; return to ? <button type="button" className={`stat ${hot ? 'hot' : ''}`} onClick={typeof to === 'string' ? () => go(to) : to}>{c}</button> : <div className={`stat ${hot ? 'hot' : ''}`}>{c}</div>; };
export const Bars = ({ rows, empty }: { rows: [string, number, string?][]; empty?: string }) => { const m = Math.max(1, ...rows.map((r) => r[1])); return rows.length ? <div>{rows.map(([l, x, s]) => <div className="bar" key={l}><span>{l}</span><i style={{ width: `${Math.max(1, (x / m) * 100)}%` }} /><b className="n">{s ?? x.toLocaleString('en-US')}</b></div>)}</div> : <p className="mute">{empty ?? t('لا بيانات في هذه الفترة', 'No data in this period')}</p>; };
/** رسم يومي: الأقدم أول القراءة، والمس أي يوم لترى رقمه. الخط هو الفترة السابقة */
export function Days({ data, label, prev, cumulative }: { cumulative?:boolean; data: [string, number][]; label: string; prev?: [string, number][] }) {
  const [at, setAt] = useState(-1), k = data.length, old = prev?.length===k && prev.some((x) => x[1] > 0) ? prev : undefined, m = Math.max(...data.map((x) => x[1]), ...(old ?? []).map((x) => x[1])) || 1, best = Math.max(...data.map((x) => x[1])), top = best > 0 ? data.findIndex((x) => x[1] === best) : -1;
  const num_ = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 }), dy = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? day(fromLocal(s)) : s, i = Math.min(at, k - 1), sum = (l: [string, number][]) => num_(l.reduce((a, x) => a + x[1], 0));
  const pick = (e: React.PointerEvent<HTMLElement>) => { const b = e.currentTarget.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, f = getComputedStyle(e.currentTarget).direction === 'rtl' ? 1 - x : x; setAt(Math.max(0, Math.min(k - 1, Math.floor(f * k)))); };
  const key = (e: React.KeyboardEvent) => { if (e.key==='Home'||e.key==='End'){e.preventDefault();setAt(e.key==='Home'?0:k-1);return;} const rtl = getLang() === 'ar', step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key]; if (step) { e.preventDefault(); setAt(Math.max(0, Math.min(k - 1, i < 0 ? k - 1 : i + step))); } if (e.key === 'Escape' && i >= 0) { e.stopPropagation(); setAt(-1); } };
  if (!k) return null;
  return <figure><div className="days" role="img" tabIndex={0} aria-label={`${label}${t('، المجموع ', ', total ')}${cumulative ? num_(data[k-1][1]) : sum(data)}${top >= 0 ? t(`، الأعلى ${dy(data[top][0])} وفيه ${num_(best)}`, `, highest ${dy(data[top][0])} with ${num_(best)}`) : ''}${old ? t(`، والفترة السابقة ${sum(old)}`, `, period before ${sum(old)}`) : ''}`} onPointerMove={pick} onPointerDown={pick} onPointerLeave={(e) => e.pointerType === 'mouse' && setAt(-1)} onKeyDown={key} onBlur={() => setAt(-1)}>
    {data.map((x, j) => <i key={x[0]} title={`${dy(x[0])}: ${x[1]}`} className={`${j === top ? 'hi' : ''} ${j === i ? 'on' : ''}`} style={{ height: `${(x[1] / m) * 100}%`, animationDelay: `${Math.min(j, 30) * 8}ms` }} />)}
    {old && k > 1 && <svg viewBox={`0 0 ${k} 100`} preserveAspectRatio="none" aria-hidden="true"><polyline points={old.map((x, j) => `${j + 0.5},${100 - (x[1] / m) * 100}`).join(' ')} /></svg>}</div>
    <figcaption className="days-foot mute"><span>{dy(data[0][0])}</span><b role="status">{i >= 0 && <>{dy(data[i][0])}{t(': ', ': ')}<bdi className="n">{num_(data[i][1])}</bdi>{old?.[i] && <span>{t('، وقبلها ', ', before ')}<bdi className="n">{num_(old[i][1])}</bdi></span>}</>}</b><span>{k > 1 && dy(data[k - 1][0])}</span></figcaption>
    {old && <p className="days-key mute"><svg width="26" height="8" aria-hidden="true"><path d="M0 4h26" /></svg>{t('الخط: الفترة السابقة', 'Line: the period before')}</p>}</figure>;
}
export const Meter = ({ ratio, mark }: { ratio: number; mark?: number }) => <div className="meter" role="meter" aria-label={t('نسبة الصرف من الحد', 'Share of limit spent')} aria-valuenow={Math.max(0,Math.min(100,Math.round(ratio * 100)))} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, ratio * 100)}%` }} />{mark !== undefined && <u style={{ insetInlineStart: `${mark}%` }} />}</div>;

/* ---------- الجدول ---------- */
export interface Col<R> { k: string; label: string; val: (r: R) => string | number; cell?: (r: R) => ReactNode }
export interface Filter<R> { k: string; label: string; options: [string, string][]; test: (r: R, v: string) => boolean }
export function Grid<R extends { id: string }>({ rows, cols, cardSwitch, compact, presets, bulk, filters = [], actions, onRow, empty, per = 10, file, start, search = true, sort: s0 }: { rows: R[]; cardSwitch?:boolean; cols: Col<R>[]; filters?: Filter<R>[]; compact?:boolean; presets?:boolean; bulk?:(list:R[])=>ReactNode; actions?: (r: R, list:R[]) => ReactNode; onRow?: (r: R, list:R[]) => void; empty: ReactNode; per?: number; file?: string; start?: Record<string, string>; search?: boolean; sort?: [string, 1 | -1] }) {
  const results = useRef<HTMLDivElement>(null);
  const [cards,setCards]=useKept('grid-cards',false);
  const gk = cols.map((c) => c.k).join(''), [q, setQ] = useKept(`${gk}q`, ''), [fv, setFv] = useKept<Record<string, string>>(`${gk}f`, start ?? {}), [sort, setSort] = useKept<[string, 1 | -1] | null>(`${gk}s`, s0 ?? null), [page, setPage] = useKept(`${gk}p`, 0), id = useId();
  const k = JSON.stringify(start ?? {}); const [k0, setK0] = useState(k); if (k !== k0) { setK0(k); setFv(start ?? {}); setPage(0); }
  const [expanded,expand]=useKept(gk+'-tools',false);
  const user=me();
  const scope=JSON.stringify(['filters',user?.mallId,user?.id,route(),gk]);
  type Preset={label:string;q:string;fv:Record<string,string>;sort:typeof sort};
  const [,refresh]=useState(0);
  const saved=presets?(draft.get(scope)?.items as Preset[]|undefined)??[]:[];
  const update=(items:Preset[])=>{draft.set(scope,{items});refresh(x=>x+1);};
  const savePreset=()=>ui.form({title:t('احفظ التصفية','Save filters'),id:scope,fields:[{k:'title',label:t('اسم التصفية','Filter name'),req:true}],
    note:t('تُحفظ في هذا التبويب فقط.','Saved in this tab only.'),
    run:v=>{const label=String(v.title).trim();update([{label,q,fv,sort},...saved.filter(x=>x.label!==label)]);}});
  const nq = norm(q);
  let list = rows.filter((r) => (!nq || cols.some((c) => norm(String(c.val(r))).includes(nq))) && filters.every((f) => !fv[f.k] || f.test(r, fv[f.k])));
  const sc = sort && cols.find((c) => c.k === sort[0]);
  if (sc) list = [...list].sort((a, b) => { const x = sc.val(a), y = sc.val(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ar')) * sort[1]; });
  const pages = Math.max(1, Math.ceil(list.length / per)), p = Math.min(page, pages - 1), view = list.slice(p * per, p * per + per), active = !!nq || Object.values(fv).some(Boolean);
  const clear = () => { setQ(''); setFv({}); setPage(0); };
  const turnPage = (index: number) => {
    setPage(index);
    requestAnimationFrame(() => {
      const table = results.current;
      if (!table) return;
      table.focus({ preventScroll: true });
      table.scrollIntoView({ block: 'start' });
    });
  };
  if (!rows.length) return <>{empty}</>;
  return <section>
    {compact&&<button type="button" className="filter-toggle btn" aria-expanded={expanded} onClick={()=>expand(!expanded)}>
      {t('بحث وتصفية وترتيب','Search, filter and sort')} {(active||sort)&&<b>({Object.values(fv).filter(Boolean).length+Number(!!q)+Number(!!sort)})</b>} <span aria-hidden="true">{expanded?'−':'+'}</span>
    </button>}
    <div className={compact&&!expanded?'compact-tools':''}>
    {(search || filters.length > 0 || file) && <div className="tools">
      {search && <div className="f" style={{ flex: '1 1 220px', maxWidth: 380 }}><label className="vh" htmlFor={`${id}q`}>{t('ابحث', 'Search')}</label><input id={`${id}q`} className="inp" type="search" placeholder={t('ابحث', 'Search')} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></div>}
      {filters.map((f) => <div className="f" key={f.k} style={{ flex: '0 1 180px' }}><label htmlFor={`${id}${f.k}`} style={{ fontSize: 13 }}>{f.label}</label><select id={`${id}${f.k}`} className="inp" value={fv[f.k] ?? ''} onChange={(e) => { setFv({ ...fv, [f.k]: e.target.value }); setPage(0); }}><option value="">{t('الكل', 'All')}</option>{f.options.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></div>)}
      {active && <Btn kind="text" sm onClick={clear}>{t('امسح التصفية', 'Clear filters')}</Btn>}
      {file && <span className="end"><Btn sm onClick={() => saveFile(`${file}.csv`, `\ufeff${[cols.map((c) => c.label), ...list.map((r) => cols.map((c) => c.val(r)))].map((r) => r.map((x) => `"${String(x).replace(/^([=+\-@])(?=\D)/, "'$1").replace(/"/g, '""')}"`).join(',')).join('\n')}`, 'text/csv')}>{t(`نزّل CSV (${list.length})`, `Export CSV (${list.length})`)}</Btn></span>}
    </div>}
    {presets&&<div className="row saved-filters">
      {(active||sort)&&<Btn sm onClick={savePreset}>{t('احفظ التصفية','Save filters')}</Btn>}
      {saved.map(x=><span className="row" key={x.label}>
        <button type="button" className="pick" data-user onClick={()=>{setQ(x.q);setFv(x.fv);setSort(x.sort);setPage(0);}}>{x.label}</button>
        <button type="button" className="ib" aria-label={t('احذف التصفية ','Delete filter ')+x.label} onClick={()=>update(saved.filter(y=>x!==y))}>×</button>
      </span>)}
    </div>}
    {cardSwitch&&<div className="picks">
      <button type="button" className="pick" aria-pressed={!cards} onClick={()=>setCards(false)}>{t('جدول','Table')}</button>
      <button type="button" className="pick" aria-pressed={cards} onClick={()=>setCards(true)}>{t('بطاقات','Cards')}</button>
    </div>}
    {active && <p className="mute" role="status">{t(`النتائج: ${list.length} من ${rows.length}`, `Showing ${list.length} of ${rows.length}`)}</p>}
    {list.length > 1 && <div className="mobile-sort" style={cardSwitch&&cards?{display:"flex"}:undefined}>
      <select className="inp" value={sc ? sc.k : ''} aria-label={t('رتّب حسب', 'Sort by')}
        onChange={e => { setSort(e.target.value ? [e.target.value, 1] : null); setPage(0); }}>
        <option value="">{t('الترتيب الافتراضي', 'Default order')}</option>
        {cols.map(c => <option key={c.k} value={c.k}>{c.label}</option>)}
      </select>
      {sort && sc && <Btn sm onClick={() => { setSort([sc.k, sort[1] === 1 ? -1 : 1]); setPage(0); }}>
        {sort[1] === 1 ? t('تصاعدي ↑', 'Ascending ↑') : t('تنازلي ↓', 'Descending ↓')}
      </Btn>}
    </div>}
    </div>
    {bulk?.(list)}
    {!list.length ? <Empty title={t('لا نتائج', 'No results')} body={t('جرّب كلمة أقصر أو امسح التصفية.', 'Try a shorter word or clear the filters.')} action={<Btn onClick={clear}>{t('امسح التصفية', 'Clear filters')}</Btn>} /> : cardSwitch&&cards ? <div className="record-cards" ref={results} tabIndex={-1}>
      {view.map(r=><article key={r.id} className="card">
        <h3><button type="button" onClick={()=>onRow?.(r,list)}>{cols[0].val(r)}</button></h3>
        {cols.slice(1).map(c=><div className="reading" key={c.k}><span className="mute">{c.label}</span>{c.cell?c.cell(r):c.val(r)}</div>)}
        <div className="row">{actions?.(r,list)}</div>
      </article>)}
    </div> : <div className="tw" ref={results} tabIndex={-1} role="group" aria-label={t(`صفحة ${p + 1} من ${pages}`, `Page ${p + 1} of ${pages}`)}><table className="grid"><thead><tr>{cols.map((c) => <th key={c.k} aria-sort={sort?.[0] === c.k ? (sort[1] === 1 ? 'ascending' : 'descending') : undefined}><button type="button" onClick={() => { setSort(sort?.[0] === c.k ? [c.k, sort[1] === 1 ? -1 : 1] : [c.k, 1]); setPage(0); }}>{c.label}{sort?.[0] === c.k ? (sort[1] === 1 ? ' ↑' : ' ↓') : ''}</button></th>)}{actions && <th><span className="vh">{t('إجراءات', 'Actions')}</span></th>}</tr></thead>
      <tbody>{view.map((r) => <tr key={r.id} className={onRow ? 'go' : ''} onClick={onRow ? () => onRow(r,list) : undefined}>{cols.map((c, i) => <td key={c.k} data-l={c.label}>{i === 0 ? (onRow ? <button type="button" className="t" onClick={(e) => { e.stopPropagation(); onRow(r,list); }}>{c.cell ? c.cell(r) : c.val(r)}</button> : <div className="t">{c.cell ? c.cell(r) : c.val(r)}</div>) : c.cell ? c.cell(r) : <span className="n">{c.val(r)}</span>}</td>)}{actions && <td className="x"><div className="acts">{actions(r,list)}</div></td>}</tr>)}</tbody></table></div>}
    {pages > 1 && <div className="pager"><Btn sm disabled={p === 0} onClick={() => turnPage(p - 1)}>{t('السابق', 'Previous')}</Btn><span className="n">{t(`صفحة ${p + 1} من ${pages}`, `Page ${p + 1} of ${pages}`)}</span><Btn sm disabled={p >= pages - 1} onClick={() => turnPage(p + 1)}>{t('التالي', 'Next')}</Btn></div>}
  </section>;
}
