import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getSession, me, useApp } from '../data/store';
import { AppError, call } from '../data/tx';
import type { Txt } from '../domain/types';
import { norm, t, day, getLang } from '../i18n';
import { Art, ART_KEYS, Icon, isPhoto } from './art';

export { back, go, route, useKept, useRoute } from './nav';
import { back, persistDraft, draft, go, route, setDirty, setGuard, setOnMove, useKept } from './nav';
setOnMove(() => ui.closeAll());
setGuard((move) => { void ui.confirm({ title: t('عندك تعديلات لم تُحفظ', 'You have unsaved changes'), body: t('إذا خرجت الآن نحفظها كمسودة على هذا الجهاز، وترجع لك عند فتح الصفحة.', 'If you leave now we keep a draft on this device and restore it when you return.'), yes: t('اخرج، واحفظ المسودة', 'Leave and keep draft') }).then((ok) => { if (ok !== null) move(); }); });

/* ---------- الإشعارات والنوافذ ---------- */
export type V = Record<string, unknown>;
export interface Field { k: string; label: string; type?: 'text' | 'area' | 'number' | 'select' | 'check' | 'checks' | 'date' | 'datetime' | 'time' | 'color' | 'image' | 'phone' | 'password' | 'email'; req?: boolean; options?: [string, string][]; hint?: string; ph?: string; min?: number; max?: number; integer?: boolean; half?: boolean; ltr?: boolean; show?: (v: V) => boolean; check?: (x: unknown, v: V) => string }
export interface FormSpec { draftKey?:string; title: string; advancedFrom?: string; fields: Field[] | ((v: V) => Field[]); initial?: V; submit?: string; done?: string; run: (v: V) => unknown; also?: { partial?:boolean; label: string; done?: string; run: (v: V) => unknown }; note?: ReactNode; aside?: (v: V) => ReactNode; /** مفتاح المسودة، لتمييز عنصر عن آخر */ id?: string; wide?: boolean; onChange?: (v: V, k: string, previous: V) => V }
interface Ask { title: string; body?: ReactNode; yes?: string; danger?: boolean; reason?: string }
type Dlg = { id: number; kind: 'form'; spec: FormSpec } | { id: number; kind: 'ask'; spec: Ask; done: (r: string | null) => void } | { id: number; kind: 'show'; title: string; node: ReactNode; wide?: boolean; foot?: ReactNode };
let dlgs: Dlg[] = [], toasts: { id: number; text: string; bad: boolean; undo?:()=>void }[] = [], seq = 0, ver = 0;
const ls = new Set<() => void>(), bump = () => { ver++; ls.forEach((f) => f()); };
export const ui = {
  toast(text: string, bad = false, undo?:()=>void) { const id = ++seq; toasts = [...toasts.slice(-2), { id, text, bad, undo }]; bump(); setTimeout(() => { toasts = toasts.filter((x) => x.id !== id); bump(); }, bad ? 5500 : 3200); },
  form(spec: FormSpec) { dlgs = [...dlgs, { id: ++seq, kind: 'form', spec }]; bump(); },
  confirm(spec: Ask) { return new Promise<string | null>((done) => { dlgs = [...dlgs, { id: ++seq, kind: 'ask', spec, done }]; bump(); }); },
  show(title: string, node: ReactNode, o: { wide?: boolean; foot?: ReactNode } = {}) { dlgs = [...dlgs, { id: ++seq, kind: 'show', title, node, ...o }]; bump(); },
  close(id?: number) { dlgs = id ? dlgs.filter((d) => d.id !== id) : dlgs.slice(0, -1); bump(); },
  closeAll() { dlgs = []; bump(); },
};
export const errText = (e: unknown) => (e instanceof AppError ? e.msg : t('حدث خطأ غير متوقع. حاول مرة ثانية.', 'Something went wrong. Please retry.'));
/** ينفّذ العملية ويظهر النجاح فقط بعد حدوثها فعلًا */
export async function act<T>(fn: () => T, done = ''): Promise<T | undefined> { try { const r = await call(fn); if (done) ui.toast(done); return r; } catch (e) { if (!(e instanceof AppError)) console.error(e); ui.toast(errText(e), true); return undefined; } }
export async function ask(spec: Ask, fn: (reason: string) => unknown, done = '') { const r = await ui.confirm(spec); if (r !== null) return act(() => fn(r), done); return undefined; }

/** زر معطّل بسبب: يبقى قابلًا للوصول، ويقول لماذا عند الضغط أو الوقوف عليه */
export function Btn({ children, onClick, kind = '', disabled, why, label, type = 'button', sm }: { children: ReactNode; onClick?: () => unknown; kind?: '' | 'main' | 'dark' | 'text'; disabled?: boolean; why?: string; label?: string; type?: 'button' | 'submit'; sm?: boolean }) {
  const [busy, set] = useState(false), alive = useRef(true), off = !!disabled && !!why, id = useId();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return <><button type={type} aria-label={label} disabled={(disabled && !why) || busy} aria-disabled={off || undefined} aria-describedby={off ? id : undefined} title={off ? why : undefined} className={`btn ${kind} ${sm ? 'sm' : ''} ${busy ? 'busy' : ''} ${off ? 'off' : ''}`} onClick={async (e) => { e.stopPropagation(); if (off) { e.preventDefault(); ui.toast(why, true); return; } if (!onClick) return; const r = onClick(); if (r instanceof Promise) { if (getSession().slow) set(true); try { await r; } finally { if (alive.current) set(false); } } }}>{busy ? t('لحظة...', 'Working...') : children}</button>{off && <span id={id} className="vh">{why}</span>}</>;
}
const get = (o: unknown, k: string): unknown => k.split('.').reduce<unknown>((a, p) => (a as V | undefined)?.[p], o);
const put = (o: V, k: string, v: unknown): V => { const [h, ...r] = k.split('.'); return { ...o, [h]: r.length ? put((o[h] ?? {}) as V, r.join('.'), v) : v }; };
export const bi = (k: string, ar: string, en: string, req = true, area = false): Field[] => [{ k: `${k}.ar`, label: t(`${ar} بالعربي`, `${en} (Arabic)`), req, half: !area, type: area ? 'area' : 'text' }, { k: `${k}.en`, label: t(`${ar} بالإنجليزي`, `${en} (English)`), half: !area, type: area ? 'area' : 'text', ltr: true, hint: undefined }];
const pad = (x: number) => String(x).padStart(2, '0');
export const toLocal = (ts: number, withTime = true) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${withTime ? `T${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`; };
export const fromLocal = (s: unknown) => { const x = String(s ?? ''); return x ? new Date(x.length === 10 ? `${x}T00:00` : x).getTime() : NaN; };
const shrink = (f: File) => new Promise<string>((ok, no) => { const u = URL.createObjectURL(f), i = new Image(); i.onload = () => { const k = Math.min(1, 480 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = i.width * k; c.height = i.height * k; c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.72)); }; i.onerror = () => { URL.revokeObjectURL(u); no(new Error('image')); }; i.src = u; });

const canShoot = () => typeof window !== 'undefined' && 'capture' in document.createElement('input') && matchMedia('(pointer: coarse)').matches;
function ImagePick({ id, f, s, set }: { id: string; f: Field; s: string; set: (x: unknown) => void }) {
  const take = async (e: React.ChangeEvent<HTMLInputElement>) => { const x = e.target.files?.[0]; e.target.value = ''; if (!x) return; if (!x.type.startsWith('image/')) { ui.toast(t('اختر ملف صورة', 'Choose an image file'), true); return; } if (x.size > 12e6) { ui.toast(t('الصورة أكبر من 12 ميغابايت', 'The image is larger than 12 MB'), true); return; } try { set(await shrink(x)); } catch { ui.toast(t('لم نستطع قراءة الصورة. جرّب JPG أو PNG.', 'Could not read that image. Try JPG or PNG.'), true); } };
  return <div className="col"><div className="row">{s ? <button type="button" className="shot" aria-label={t('كبّر الصورة', 'Enlarge image')} onClick={() => ui.show(f.label, <Art k={s} w="100%" alt={f.label} />)}><Art k={s} w={110} /></button> : <span className="shot mute">{t('بلا صورة', 'No image')}</span>}<label className="btn sm" htmlFor={id}>{s && isPhoto(s) ? t('غيّر الصورة', 'Replace image') : t('ارفع صورة', 'Upload image')}</label><input id={id} type="file" accept="image/*" className="vh" onChange={take} />{canShoot() && <><label className="btn sm" htmlFor={`${id}-cam`}>{t('صوّر الآن', 'Take a photo')}</label><input id={`${id}-cam`} type="file" accept="image/*" capture="environment" className="vh" onChange={take} /></>}{s && <Btn sm kind="text" onClick={() => set('')}>{t('أزل الصورة', 'Remove image')}</Btn>}</div>{f.options && <div className="picks" role="group" aria-label={t('أو اختر رسمة جاهزة', 'Or pick ready artwork')}>{ART_KEYS.map((a) => <button type="button" key={a} className="pick" style={{ padding: 2, width: 60 }} aria-label={artName(a)} aria-pressed={s === a} onClick={() => set(a)}><Art k={a} w={56} /></button>)}</div>}{isPhoto(s) && <small className="mute">{t('محفوظة على هذا الجهاز فقط', 'Stored on this device only')}</small>}</div>;
}
export const artName = (k: string) => ({ pizza: t('بيتزا', 'Pizza'), falafel: t('فلافل', 'Falafel'), burger: t('برجر', 'Burger'), rice: t('رز', 'Rice'), coffee: t('قهوة', 'Coffee'), shoes: t('حذاء', 'Shoe'), coat: t('معطف', 'Coat'), kids: t('ألعاب', 'Toys'), perfume: t('عطر', 'Perfume'), gift: t('هدية', 'Gift'), sweet: t('حلويات', 'Sweets'), service: t('جرس خدمة', 'Service bell') })[k] ?? k;
function Control({ f, v, set, id, bad }: { f: Field; v: unknown; set: (x: unknown) => void; id: string; bad: boolean }) {
  const p = { id, className: 'inp', 'aria-invalid': bad || undefined, 'aria-describedby': `${id}-h`, placeholder: f.ph, dir: f.ltr ? 'ltr' as const : undefined };
  const s = v === undefined || v === null ? '' : String(v);
  if (f.type === 'area') return <textarea {...p} value={s} onChange={(e) => set(e.target.value)} />;
  if (f.type === 'select') return <select {...p} value={s} onChange={(e) => set(e.target.value)}>{!f.req && !f.options?.some((o) => o[0] === '') && <option value="">{t('بلا', 'None')}</option>}{f.req && s === '' && <option value="">{t('اختر', 'Choose')}</option>}{f.options?.map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>;
  if (f.type === 'checks') { const l = (v as string[] | undefined) ?? []; return <div className="picks" id={id} role="group" aria-label={f.label}>{f.options?.map(([a, b]) => <button key={a} type="button" className="pick" aria-pressed={l.includes(a)} onClick={() => set(l.includes(a) ? l.filter((x) => x !== a) : [...l, a])}>{b}</button>)}</div>; }
  if (f.type === 'color') return <div className="picks" id={id} role="group" aria-label={f.label}>{[['#F0381B', t('أحمر', 'Red')], ['#1F6B57', t('أخضر', 'Green')], ['#8A2645', t('خمري', 'Wine')], ['#C9761C', t('برتقالي', 'Orange')], ['#275D8C', t('أزرق', 'Blue')], ['#5E4A55', t('رمادي', 'Grey')]].map(([c, l]) => <button key={c} type="button" className="sw" style={{ background: c }} aria-label={l} aria-pressed={s === c} onClick={() => set(c)} />)}</div>;
  if (f.type === 'image') return <ImagePick id={id} f={f} s={s} set={set} />;
  const type = ({ number: 'number', date: 'date', datetime: 'datetime-local', time: 'time', password: 'password', phone: 'tel', email: 'email' } as Record<string, string>)[f.type ?? ''] ?? 'text';
  return <input {...p} type={type} dir={f.type === 'phone' || f.type === 'email' ? 'ltr' : p.dir} autoComplete="off" min={f.min} max={f.max} step={f.integer ? 1 : f.type === 'number' ? 'any' : undefined} inputMode={f.integer ? 'numeric' : f.type === 'number' ? 'decimal' : undefined} value={s} onChange={(e) => set(f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />;
}
export function Form({ spec, close, page, wine }: { spec: FormSpec; close?: () => void; page?: boolean; wine?: boolean }) {
  const [dk] = useState(() => {
    const fields = typeof spec.fields === 'function' ? spec.fields(spec.initial ?? {}) : spec.fields;
    if (fields.some(f => f.type === 'password')) return '';
    if (spec.draftKey) return spec.draftKey;
    const user = me(), session = getSession();
    return JSON.stringify([session.ro?.back, user?.id ?? session.visitorId, user?.mallId ?? session.mallId,
      user?.storeId, route(), spec.id, fields.map(f => f.k)]);
  });
  const [old] = useState(() => dk ? draft.get(dk) : undefined);
  const [v, setV] = useState<V>(old ?? spec.initial ?? {}), [kept, setKept] = useState(!!old), [er, setEr] = useState<Record<string, string>>({}), [top, setTop] = useState(''), [busy, setBusy] = useState(false), [touched, setTouched] = useState(!!old), id = useId();
  const all = typeof spec.fields === 'function' ? spec.fields(v) : spec.fields, fields = all.filter((f) => !f.show || f.show(v));
  const forget = () => { if (dk) draft.clear(dk); };
  useEffect(() => { if (dk && touched) draft.set(dk, v); }, [dk, touched, v]);
  useEffect(() => { if (page) setDirty(touched); return () => { if (page) setDirty(false); }; }, [touched, page]);
  const check = () => {
    const e: Record<string, string> = {};
    for (const f of fields) {
      const x = get(v, f.k), blank = x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length) || (typeof x === 'string' && !x.trim());
      if (f.req && blank) e[f.k] = t('هذا الحقل مطلوب', 'This field is required');
      else if (!blank && f.integer && !Number.isSafeInteger(Number(x))) e[f.k] = t('أدخل عددًا صحيحًا', 'Enter a whole number');
      else if (!blank && f.type === 'number' && (Number.isNaN(Number(x)) || (f.min !== undefined && Number(x) < f.min) || (f.max !== undefined && Number(x) > f.max))) e[f.k] = f.max !== undefined ? t(`الرقم بين ${f.min ?? 0} و${f.max}`, `Between ${f.min ?? 0} and ${f.max}`) : t(`الرقم ${f.min ?? 0} أو أكثر`, `${f.min ?? 0} or more`);
      else if (!blank && f.type === 'phone' && !/^05\d{8}$/.test(norm(String(x)).replace(/\D/g, ''))) e[f.k] = t('10 أرقام ويبدأ بـ05', '10 digits starting with 05');
      else if (!blank && f.type === 'email' && !/^\S+@\S+\.\S+$/.test(String(x))) e[f.k] = t('البريد غير صحيح', 'Invalid email');
      else if (f.check) { const m = f.check(x, v); if (m) e[f.k] = m; }
    }
    setEr(e); return e;
  };
  const focusField = (key:string) => {
    const el = document.getElementById(`${id}-${key}`);
    const group = el?.closest('details');
    if(group)group.open=true;
    el?.focus();
  };
  const send = async (run: (v: V) => unknown, done?: string) => {
    if (busy) return;
    const e = check(), first = Object.keys(e)[0];
    if (first && spec.also?.partial && run===spec.also.run && dk) {
      if (!persistDraft(dk,v)) {
        setTop(t('تعذّر حفظ المسودة. جرّب صورة أصغر أو حرّر مساحة.','Cannot keep this draft. Try a smaller image or free up space.'));
        return;
      }
      ui.toast(t('حفظنا المسودة في هذا التبويب. افتح نفس النموذج لتكملها.','Draft kept in this tab. Reopen this form to continue.'));
      close?.();return;
    }
    if (first) { setTop(t('راجع الحقول المعلّمة', 'Check the marked fields')); focusField(first); return; }
    setBusy(true); setTop('');
    try { await call(() => run(v)); forget(); setKept(false); setTouched(false); if (page) setDirty(false); if (done !== '') ui.toast(done ?? t('تم الحفظ', 'Saved')); close?.(); }
    catch (x) { if (!(x instanceof AppError)) console.error(x); setTop(errText(x)); } finally { setBusy(false); }
  };
  const leave = async () => { if (busy) return; if (touched && (await ui.confirm({ title: t('تتجاهل ما كتبته؟', 'Discard your changes?'), yes: t('تجاهل', 'Discard'), danger: true })) === null) return; forget(); close?.(); };
  const inner = <>
    {kept && <div className="tint row between" role="status" style={{ marginBottom: 14, padding: 12 }}><span>{t('رجّعنا ما كتبته قبل أن تحفظه.', 'We restored what you typed before saving.')}</span><Btn sm onClick={() => { forget(); setKept(false); setTouched(false); setV(spec.initial ?? {}); }}>{t('ابدأ من جديد', 'Start over')}</Btn></div>}
    {spec.note && <div className="mute" style={{ marginBottom: 14 }}>{spec.note}</div>}
    {top && <div className="err" role="alert" style={{ marginBottom: 14 }}>{top}
      {fields.filter(f => er[f.k]).map(f => <button type="button" className="jump-field" key={f.k}
        onClick={() => focusField(f.k)}>{f.label} · {er[f.k]}</button>)}</div>}
    {(() => {
      const split = fields.findIndex(f => f.k === spec.advancedFrom);
      const controls = fields.map((f) => { const fid = `${id}-${f.k}`, set = (x: unknown) => { setTouched(true); setEr((e) => ({ ...e, [f.k]: '' })); setV((o) => { const nv = put(o, f.k, x); return spec.onChange ? spec.onChange(nv, f.k, o) : nv; }); };
      if (f.type === 'check') return <div key={f.k} className={`f ${f.half ? 'half' : ''}`}><label className="chk"><input id={fid} type="checkbox" checked={!!get(v, f.k)} onChange={(e) => set(e.target.checked)} />{f.label}</label>{f.hint && <small>{f.hint}</small>}</div>;
      return <div key={f.k} className={`f ${f.half ? 'half' : ''}`}><label htmlFor={fid} style={{ fontSize: 14, fontWeight: 500 }}>{f.label}{!f.req && !['checks', 'color'].includes(f.type ?? '') && <span className="mute"> {t('(اختياري)', '(optional)')}</span>}</label><Control f={f} v={get(v, f.k)} set={set} id={fid} bad={!!er[f.k]} /><small id={`${fid}-h`} className={er[f.k] ? 'er' : ''}>{er[f.k] || f.hint}</small></div>; });
      if (split < 0) return <div className="fs">{controls}</div>;
      return <><div className="fs">{controls.slice(0,split)}</div>
        <details className="fold" open><summary>{t('خيارات متقدمة · الكوبونات والشروط والصورة','Advanced · coupons, terms and image')}</summary>
          <div className="fs">{controls.slice(split)}</div></details></>;
    })()}
    {spec.aside && <div style={{ marginTop: 16 }}>{spec.aside(v)}</div>}</>;
  const content = <fieldset className="form-fields" disabled={busy} aria-busy={busy}>{inner}</fieldset>;
  const buttons = <><Btn type="submit"  kind="main" disabled={busy || (page && !touched)} why={busy ? undefined : t('لم تغيّر شيئًا بعد', 'Nothing has changed yet')}>{busy ? t('جارٍ الحفظ...', 'Saving...') : spec.submit ?? t('احفظ', 'Save')}</Btn>{spec.also && <Btn disabled={busy} onClick={() => send(spec.also!.run, spec.also!.done)}>{spec.also.label}</Btn>}</>;
  const onSubmit = (e: React.FormEvent) => { e.preventDefault(); void send(spec.run, spec.done); };
  if (page) return <form onSubmit={onSubmit} noValidate className={wine ? 'panel on-wine' : 'card'}>{spec.title && <h2 style={{ marginBottom: 14 }}>{spec.title}</h2>}{content}<div className="row" style={{ marginTop: 18 }}>{buttons}</div></form>;
  return <Shell locked={busy} title={spec.title} close={leave} wide={spec.wide} form={onSubmit} foot={<>{buttons}<Btn disabled={busy} onClick={leave}>{t('إلغاء', 'Cancel')}</Btn></>}>{content}</Shell>;
}
function Shell({ title, close, children, foot, wide, mini, form, locked }: { locked?:boolean; title: string; close: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; mini?: boolean; form?: (e: React.FormEvent) => void }) {
  const ref = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    const old = document.activeElement as HTMLElement | null, el = ref.current!;
    const overflow = document.body.style.overflow;
    (el.querySelector<HTMLElement>('.in input:not([type=file]):not([type=checkbox]),.in select,.in textarea') ?? el.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; old?.focus?.({ preventScroll: true }); };
  }, []);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const l = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')].filter((x) => x.offsetParent), a = l[0], z = l.at(-1); if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); } }
  };
  const body = <><header><h2 id={id}>{title}</h2><button type="button" className="ib" disabled={locked} aria-label={t('أغلق', 'Close')} onClick={close}><Icon k="x" /></button></header><div className="in" tabIndex={form?undefined:0}>{children}</div>{foot && <footer className="on-wine">{foot}</footer>}</>;
  const cls = `dlg ${wide ? 'wide' : ''} ${mini ? 'mini' : ''}`;
  return <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={key}><div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} style={{ display: 'contents' }}>{form ? <form className={cls} onSubmit={form} noValidate>{body}</form> : <div className={cls}>{body}</div>}</div></div>;
}
function AskBox({ d }: { d: Extract<Dlg, { kind: 'ask' }> }) {
  const [r, setR] = useState(''), [bad, setBad] = useState(false), id = useId(), s = d.spec, end = (x: string | null) => { ui.close(d.id); d.done(x); };
  const yes = () => { if (s.reason && r.trim().length < 3) { setBad(true); return; } end(r.trim()); };
  return <Shell title={s.title} close={() => end(null)} mini foot={<><Btn kind="main" onClick={yes}>{s.yes ?? t('نعم، أكّد', 'Yes, confirm')}</Btn><Btn onClick={() => end(null)}>{t('رجوع', 'Go back')}</Btn></>}>{s.body && <div>{s.body}</div>}{s.reason && <div className="f" style={{ marginTop: 12 }}><label htmlFor={id}>{s.reason}</label><textarea id={id} className="inp" aria-invalid={bad} value={r} onChange={(e) => { setR(e.target.value); setBad(false); }} />{bad && <small className="er" role="alert">{t('اكتب السبب أولًا', 'Give a reason first')}</small>}</div>}</Shell>;
}
export function Hosts() {
  useSyncExternalStore((f) => { ls.add(f); return () => ls.delete(f); }, () => ver);
  return <>{dlgs.map((d) => (d.kind === 'form' ? <Form key={d.id} spec={d.spec} close={() => ui.close(d.id)} /> : d.kind === 'ask' ? <AskBox key={d.id} d={d} /> : <Shell key={d.id} title={d.title} wide={d.wide} close={() => ui.close(d.id)} foot={d.foot}>{d.node}</Shell>))}<div className="toasts" role="status" aria-live="polite">{toasts.map((x) => <div key={x.id} className={`toast ${x.bad ? 'bad' : ''}`}>{x.text}{x.undo&&<button type="button" className="undo" onClick={()=>{
    toasts=toasts.filter(y=>y.id!==x.id);bump();x.undo?.();
  }}>{t('تراجع','Undo')}</button>}</div>)}</div></>;
}

/* ---------- أجزاء مشتركة ---------- */
export const Badge = ({ tone = '', children }: { tone?: '' | 'good' | 'warn' | 'bad' | 'dark'; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;
export const Empty = ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => <div className="empty"><h3>{title}</h3>{body && <p className="mute" style={{ maxWidth: '46ch' }}>{body}</p>}{action}</div>;
const step = (e: React.KeyboardEvent<HTMLElement>) => { const l = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')], i = l.indexOf(document.activeElement as HTMLElement), rtl = document.documentElement.dir === 'rtl' ? -1 : 1, d = e.key === 'ArrowRight' ? rtl : e.key === 'ArrowLeft' ? -rtl : 0, n = e.key === 'Home' ? l[0] : e.key === 'End' ? l.at(-1) : d ? l[(i + d + l.length) % l.length] : null; if (n) { e.preventDefault(); n.focus(); n.click(); } };
export const Tabs = <T extends string>({ value, set, items, label }: { value: T; set: (v: T) => void; items: [T, string][]; label: string }) => <div className="tabs" role="tablist" aria-label={label} onKeyDown={step}>{items.map(([a, b]) => <button key={a} type="button" role="tab" tabIndex={a === value ? 0 : -1} aria-selected={a === value} onClick={() => set(a)}>{b}</button>)}</div>;
export function Page({ title, sub, crumbs, actions, children, aside }: { title: string; sub?: ReactNode; crumbs?: [string, string][]; actions?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return <><div className="head">{crumbs && <nav className="crumbs" aria-label={t('المسار', 'Breadcrumb')}>{crumbs.map(([to, l]) => <span key={to}><button type="button" onClick={() => back(to)}>{l}</button> <span aria-hidden="true">{t('‹', '›')}</span></span>)}<span aria-current="page">{title}</span></nav>}<div className="row between" style={{ alignItems: 'end' }}><div className="grow" style={{ flexBasis: 300 }}><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>{actions && <div className="row">{actions}</div>}</div>{aside}</div><Load><div className="body">{children}</div></Load></>;
}
export function Load({ children }: { children: ReactNode }) {
  const [ready, set] = useState(!getSession().slow);
  useEffect(() => { if (!ready) { const x = setTimeout(() => set(true), 1100); return () => clearTimeout(x); } }, [ready]);
  return ready ? <>{children}</> : <div className="body" role="status" aria-label={t('جارٍ التحميل', 'Loading')}><div className="sk" style={{ height: 104 }} />{[1, 2, 3, 4].map((i) => <div key={i} className="sk" style={{ height: 46, width: `${100 - i * 9}%` }} />)}</div>;
}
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

/* ---------- التنزيل والنسخ ---------- */
interface Claude { use(n: 'downloads'): Promise<{ save(o: { filename: string; data: Blob }): Promise<unknown> } | null> }
export async function saveFile(name: string, data: string, mime: string) {
  const blob = new Blob([data], { type: `${mime};charset=utf-8` }), c = (window as unknown as { claude?: Claude }).claude;
  try {
    if (c?.use) { const d = await c.use('downloads'); if (!d) { ui.toast(t('التنزيل غير متاح في هذا العرض', 'Downloads are not available in this view'), true); return; } await d.save({ filename: name, data: blob }); ui.toast(t('حُفظ الملف', 'File saved')); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); ui.toast(t('بدأ التنزيل', 'Download started'));
  } catch { ui.toast(t('لم يُحفظ الملف', 'The file was not saved'), true); }
}
export async function copy(text: string) { try { await navigator.clipboard.writeText(text); ui.toast(t('تم النسخ', 'Copied')); } catch { ui.show(t('انسخ النص', 'Copy the text'), <textarea className="inp" readOnly defaultValue={text} onFocus={(e) => e.target.select()} />); } }
/** في المتصفح العادي نفتح الطباعة، وداخل Claude نحفظ نسخة جاهزة للطباعة */
export function printDoc(title: string, el: HTMLElement | null) {
  if (!el) return;
  const html = `<!doctype html><html lang="${document.documentElement.lang}" dir="${document.documentElement.dir}"><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.6 'IBM Plex Sans Arabic',Tahoma,sans-serif;color:#1E0309;max-width:720px;margin:32px auto;padding:0 20px}h1,h2,h3,p,dl,dd{margin:0 0 10px}@page{margin:16mm} thead{display:table-header-group}tr{break-inside:avoid}th{color:#4B0D22;border-top:2px solid #4B0D22}td{font-variant-numeric:tabular-nums}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #999;text-align:start}.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 20px}button{display:none}svg{max-width:100%}</style>${el.innerHTML}`;
  if (!(window as unknown as { claude?: Claude }).claude && window.self === window.top) { const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0'; document.body.append(f); f.contentDocument!.write(html); f.contentDocument!.close(); setTimeout(() => { f.contentWindow!.print(); setTimeout(() => f.remove(), 1500); }, 200); } else void saveFile(`${title}.html`, html, 'text/html');
}
/** بوابة الزائر تتبع المول الذي مسح رمزه، حتى لو كان صاحب الجهاز مدير مول آخر */
export const useMall = () => { const { db, me, session } = useApp(), visiting = !/^(shop|admin|platform)\b/.test(route()), id = visiting ? session.mallId : me?.mallId ?? session.mallId; return db.malls.find((m) => m.id === id) ?? db.malls[0]; };
/** رابط يفتح نفس الشاشة في نفس التطبيق */
export const linkTo = (hash: string) => `${location.href.split('#')[0].split('?')[0]}#${hash}`;
export const share = (title: string, hash: string) => { const url = linkTo(hash); ui.show(t('شارك الرابط', 'Share link'), <div className="col"><h3>{title}</h3><input className="inp ltr" dir="ltr" readOnly aria-label={t('الرابط', 'Link')} value={url} onFocus={(e) => e.target.select()} /><div className="row"><Btn kind="main" onClick={() => copy(url)}>{t('انسخ الرابط', 'Copy link')}</Btn>{typeof navigator.share === 'function' && <Btn onClick={() => navigator.share({ title, url }).catch(() => undefined)}>{t('أرسله', 'Send')}</Btn>}</div></div>); };
export const opts = <T extends { id: string }>(l: T[], f: (x: T) => string): [string, string][] => l.map((x) => [x.id, f(x)]);
export const blank: Txt = { ar: '', en: '' };
