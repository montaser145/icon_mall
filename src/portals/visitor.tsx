import { TourCover } from '../ui/TourCover';
import { useRouteFocus } from '../ui/nav';
import { lazy, useEffect, useRef, useState } from 'react';
import { DAY, dayKey, entitled, mallLive } from '../domain/rules';
import { visibleOffers, blockerOf, cardState, todayOffers } from '../domain/selectors';
import type { Card, DB, Store } from '../domain/types';
import { norm, getLang, n, num, shops, t, when } from '../i18n';
import { setSession, useApp } from '../data/store';
import { call, wait } from '../data/tx';
import { visitor } from '../data/visitorServices';
import { Art, Icon, litOf, Logo, MallModel } from '../ui/art';
import { act, ask, Badge, Btn, copy, Empty, go, Load, ui, useMall } from '../ui/kit';
import { roleName } from '../ui/labels';
import { homeOf } from '../access';
import { Here, locate } from './places';
import { visitorSpot } from '../domain/selectors';
import { useV, OfferTile, ProductTile, StoreLine, StoreTile, ClaimBtn } from './visitorCards';
import { draft } from '../ui/nav';
import { searchTerms } from '../domain/assistant';
import { Deferred } from '../ui/Deferred';

const VisitorPages = lazy(() => import('./visitorPages'));

function CardView({ c, db }: { c: Card; db: DB }) {
  const { now, stores } = useV(), st = cardState(db, c, now), o = c.kind === 'offer' ? db.offers.find((x) => x.id === c.id) : undefined, p = c.kind === 'product' ? db.products.find((x) => x.id === c.id) : undefined, s = stores.find((x) => x.id === (o?.storeId ?? p?.storeId ?? c.id));
  if (st === 'ok') return o ? <OfferTile o={o} db={db} spon={c.sponsored} /> : p ? <ProductTile p={p} db={db} /> : s ? <StoreTile s={s} db={db} /> : null;
  return <div className="gone"><Badge>{st === 'out' ? t('خلص', 'Sold out') : t('لم يعد متاحًا', 'No longer available')}</Badge><p style={{ fontSize: 14, lineHeight: 1.5 }}>{st === 'out' ? t('نفد هذا الخيار الآن.', 'This option has run out.') : t('توقف هذا الخيار بعد المحادثة.', 'This option stopped after the chat.')}</p>{s && <Btn sm onClick={() => go(`v-store-${s.id}`)}>{n(s.name)}</Btn>}</div>;
}

/* ---------- الهيكل ---------- */
const NAV = (): [string, string, string][] => [['home', t('الرئيسية', 'Home'), 'home'], ['offers', t('العروض', 'Offers'), 'tag'], ['chat', t('المساعد', 'Assistant'), 'chat'], ['stores', t('الدليل', 'Directory'), 'map'], ['coupons', t('كوبوناتي', 'Coupons'), 'ticket']];
const mallOf = (db: DB, page: string, id: string) => (page === 'store' || page === 'way' ? db.stores : page === 'offer' ? db.offers : page === 'product' ? db.products : page === 'event' ? db.events : []).find((x) => x.id === id)?.mallId;
export function VisitorApp({ page, id, dev }: { page: string; id: string; dev: React.ReactNode }) {
  useRouteFocus(page, id);
  const { session, db, me, now } = useApp(), mall = useMall(), want = mallOf(db, page, id);
  // رابط مشارك من مول آخر يفتح في موله الصحيح
  useEffect(() => { if (want && want !== session.mallId) setSession({ mallId: want }); }, [want, session.mallId]);
  if (!mallLive(mall, now)) return <main className="v"><div className="vt"><Logo /><span className="d" style={{ fontSize: 24 }}>{n(mall.name)}</span><span className="end">{dev}</span></div><div className="vw"><Empty title={t('الخدمة متوقفة مؤقتًا', 'Service temporarily unavailable')} body={t('اسأل خدمة الزبائن في المول.', 'Please ask customer service.')} /></div></main>;
  const cur = ({ tour: 'stores', offer: 'offers', product: 'stores', store: 'stores', way: 'stores', history: 'chat', event: 'home', info: 'home' } as Record<string, string>)[page] ?? page;
  return <div className="v"><a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('إلى المحتوى', 'Skip to content')}</a>
    <header className="vt"><button type="button" className="brand" style={{ padding: 0 }} onClick={() => go('v-home')}>{mall.logo ? <img src={mall.logo} alt="" width={32} height={32} style={{ objectFit: 'cover' }} /> : <Logo />}<span className={mall.whiteLabel.appName.match(/^[\x20-\x7e]+$/) ? 'ltr' : ''}>{mall.whiteLabel.appName}</span></button>
      <nav className="vtop" aria-label={t('التنقل', 'Navigation')}>{NAV().map(([k, l]) => <button key={k} type="button" className={k === 'chat' ? 'ai' : ''} aria-current={cur === k ? 'page' : undefined} onClick={() => go(`v-${k}`)}>{l}</button>)}</nav>
      <span className="end row" style={{ gap: 0, flexWrap: 'nowrap' }}>{mall.langs.includes('en') && mall.flags.english && <button type="button" className="ib" style={{ fontWeight: 600 }} aria-label={getLang() === 'ar' ? 'EN · English' : 'العربية'} onClick={() => setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' })}>{getLang() === 'ar' ? 'EN' : 'ع'}</button>}{mall.flags.favorites && <button type="button" className="ib" aria-current={page === 'saved' ? 'page' : undefined} aria-label={t('المفضلة', 'Favourites')} onClick={() => go('v-saved')}><Icon k="heart" /></button>}<button type="button" className="ib" aria-current={page === 'settings' ? 'page' : undefined} aria-label={t('الإعدادات', 'Settings')} onClick={() => go('v-settings')}><Icon k="cog" /></button>{dev}</span></header>
    {me && <div className="now"><span>{t(`تتصفح كزائر، وأنت داخل كـ${roleName(me.role)}`, `Browsing as a visitor while signed in as ${roleName(me.role)}`)}</span><Btn sm onClick={() => go(homeOf(me))}>{t('ارجع إلى لوحتك', 'Back to your panel')}</Btn></div>}
    {session.offline && <div className="banner" role="status">{t('النت فصل. الدليل وكوبوناتك محفوظة، والباقي يرجع مع النت.', 'You are offline. The directory and your coupons still work.')}</div>}
    <main id="main" tabIndex={-1} style={{ outline: 'none' }} key={page + id}><Load><Deferred>{page === 'chat' ? <Chat /> : page === 'home' ? <Home /> : <VisitorPages page={page} id={id} startAsk={startAsk} fallback={<Home />} />}</Deferred></Load></main>
    <nav className="vn" aria-label={t('التنقل السفلي', 'Bottom navigation')}>{NAV().map(([k, l, i]) => <button key={k} type="button" className={k === 'chat' ? 'ai' : ''} aria-current={cur === k ? 'page' : undefined} onClick={() => go(`v-${k}`)}><Icon k={i} s={k === 'chat' ? 28 : 22} />{l}</button>)}</nav></div>;
}
const startAsk = (q: string) => { if (!q.trim()) { go('v-chat'); return; } pending = q; go('v-chat'); };
let pending = '';
const SUGG = () => [t('أكل لشخصين بأقل من 80 شيكل', 'Lunch for two under 80 ILS'), t('معي 200، بدي حذاء رياضي', 'Running shoes under 200 ILS'), t('شو في للأولاد اليوم؟', 'What is there for kids today?')];

function Suggestions({ onChoose }: { onChoose: (question: string) => void }) {
  return <div className="sugg">{SUGG().map((question, i) =>
    <button type="button" key={question} onClick={() => onChoose(question)}>
      <Art k={['pizza', 'shoes', 'kids'][i]} w={40} />
      <span>{question}</span>
    </button>
  )}</div>;
}

function HomeQuestion() {
  const [q, setQ] = useState('');
  const {db,mall,session,offers,now,v} = useV();
  const [active,setActive]=useState(false);
  const cfg=db.ai.find(c=>c.mallId===mall.id);
  const recent=db.convs.filter(c=>c.visitorId===session.visitorId&&c.mallId===mall.id).flatMap(c=>c.msgs)
    .filter(m=>m.me&&!m.failed&&m.at>(v.searchesClearedAt??0)).sort((a,b)=>b.at-a.at).map(m=>m.text);
  const matches=q.trim()?offers.filter(o=>{
    const store=db.stores.find(s=>s.id===o.storeId);
    return cfg?.enabled && store && !blockerOf(db,store,cfg,now) && norm(n(o.title)).includes(norm(q.trim()));
  }).map(o=>n(o.title)):[];
  const hints=[...new Set([...matches,...recent.filter(x=>norm(x).includes(norm(q.trim())))])].slice(0,4);
  return (<div className="hint-search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setActive(false);}}
    onKeyDown={e=>{if(e.key==='Escape')setActive(false);}}>
    <form className="say" onSubmit={(e) => { e.preventDefault(); startAsk(q); }}><label className="vh" htmlFor="hq">{t('اسأل المساعد', 'Ask the assistant')}</label><input id="hq" onFocus={()=>setActive(true)} enterKeyHint="send" value={q} autoComplete="off" placeholder={t('احكيلي شو بدك وكم معك', 'Ask about stores or offers')} onChange={(e) => {setQ(e.target.value);setActive(true);}} /><button type="submit" aria-label={t('اسأل', 'Ask')}><Icon k={getLang() === 'ar' ? 'send' : 'sendr'} /></button></form>
    {active&&hints.length>0&&<div className="hints">
      <strong>{q.trim()?t('اقتراحات','Suggestions'):t('أسئلتك الأخيرة','Recent questions')}</strong>
      {!q.trim()&&recent.length>0&&<div className="row between recent-head">
        <b>{t('آخر الأسئلة','Recent questions')}</b>
        <button type="button" onClick={()=>act(()=>visitor.clearRecent('searches'),t('مسحنا الاقتراحات وبقيت محادثاتك','Suggestions cleared. Chats kept.'))}>{t('امسح البحث','Clear searches')}</button>
      </div>}
      {hints.map(x=><button type="button" key={x} onMouseDown={e=>e.preventDefault()} onClick={()=>{setQ(x);document.getElementById('hq')?.focus();setActive(false);}}>{x}</button>)}
    </div>}</div>);
}

function Home() {
  const { db, mall, v, offers, stores, now, lvl, flo } = useV();
  const spot = visitorSpot(db, v), since = dayKey(now - 7 * DAY);
  const views = new Map<string, number>();
  for (const stat of db.stats) {
    if (stat.type === 'view' && stat.d >= since) views.set(stat.ref, (views.get(stat.ref) ?? 0) + stat.n);
  }
  const cats = db.categories.filter((c) => c.mallId === mall.id && c.active && !c.parentId).sort((a, b) => a.order - b.order), pro = stores.filter((s) => entitled(db, s.id, 'profile', now)), events = db.events.filter((e) => e.mallId === mall.id && e.active && e.end > now).sort((a, b) => a.start - b.start), fac = db.facilities.filter((f) => f.mallId === mall.id && f.active);
  const recent = v.recent.map((r) => (r.kind === 'offer' ? offers.find((o) => o.id === r.id) : stores.find((s) => s.id === r.id))).filter(Boolean).slice(0, 4), today = todayOffers(db, mall.id, now).slice(0, 6), trend = [...offers].sort((a, b) => (views.get(b.id) ?? 0) - (views.get(a.id) ?? 0)).slice(0, 5);
  return <>
    <section className="vw hero">
      <div className="hero-place">
        <span><Icon k="map" s={18} />{n(mall.name)}{t('، ', ', ')}{n(mall.city)}</span>
        <Here />
      </div>
      <h1>{t('شو بدك اليوم؟', 'What do you need?')}</h1>
      <div className="m">{mall.id==='m1'?<TourCover floor={spot ? lvl(spot.floorId) : 2}/>: <MallModel lit={litOf(pro, lvl)} floor={spot ? lvl(spot.floorId) : 2} />}</div>
      <HomeQuestion />
      <Suggestions onChoose={startAsk} />
    </section>
    <section className="sec wine on-wine"><div className="vw"><div className="row between"><h2>{t('عروض اليوم', "Today's offers")}</h2><Btn sm onClick={() => go('v-offers')}>{t(`كل العروض (${offers.length})`, `All offers (${offers.length})`)}</Btn></div>{today.length ? <div className="rail today-rail">{today.map((o) => <OfferTile key={o.id} o={o} db={db} saved={mall.flags.favorites ? v.favOffers.includes(o.id) : undefined} />)}</div> : <Empty title={t('لا عروض الآن', 'No offers right now')} body={t('العروض الجديدة تظهر هنا فور نشرها.', 'New offers appear here as soon as they are published.')} />}</div></section>
    <section className="sec paper"><div className="vw"><h2 style={{ marginBottom: 14 }}>{t('شو بتدوّر عليه؟', 'What are you looking for?')}</h2><div className="tiles" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(134px,1fr))' }}>{cats.map((c) => <button type="button" key={c.id} style={{ background: 'var(--yellow)', padding: 12, textAlign: 'center' }} onClick={() => go(`v-stores-cat-${c.id}`)}><Art k={c.icon} w="100%" /><h3>{n(c.name)}</h3><span className="mute">{shops(stores.filter((s) => s.catId === c.id).length)}</span></button>)}</div></div></section>
    <section className="sec paper" style={{ paddingTop: 0 }}><div className="vw cols"><div><h2 style={{ marginBottom: 12 }}>{t('الأكثر مشاهدة هذا الأسبوع', 'Trending this week')}</h2><div className="lines">{trend.map((o) => <button type="button" className="li" key={o.id} onClick={() => go(`v-offer-${o.id}`)}><span style={{ width: 74, flex: 'none' }}><Art k={o.image} w={74} /></span><span className="grow"><h3>{n(o.title)}</h3><span className="mute">{n(stores.find((s) => s.id === o.storeId)?.name)}</span></span><b className="d n" style={{ fontSize: 28 }}>{num(o.after, 2)}</b></button>)}</div></div>
      <div><h2 style={{ marginBottom: 12 }}>{t('محلات اليوم', 'Featured stores')}</h2><div className="lines">{pro.slice().sort((a, b) => (a.id + dayKey(now) > b.id + dayKey(now) ? 1 : -1) * (new Date(now).getDate() % 2 ? 1 : -1)).slice(0, 5).map((s) => <StoreLine key={s.id} s={s} />)}</div></div></div></section>
    {mall.flags.events && <section className="sec"><div className="vw"><h2 style={{ marginBottom: 14 }}>{t('شو في هالأسبوع؟', "What's on this week?")}</h2>{events.length ? <div className="lines">{events.map((e) => <button type="button" className="li" key={e.id} onClick={() => go(`v-event-${e.id}`)}><b className="d n" style={{ fontSize: 40, width: 60 }}>{new Date(e.start).getDate()}</b><span className="grow"><h3>{n(e.title)}</h3><span className="mute">{n(e.desc)} {when(e.start)}{t('، ', ', ')}{n(flo(e.floorId)?.name)}</span></span></button>)}</div> : <p className="mute">{t('لا فعاليات قريبة.', 'No upcoming events.')}</p>}</div></section>}
    <section className="sec wine on-wine"><div className="vw"><div className="row between"><h2>{t('وين ألاقي؟', 'Where can I find?')}</h2><Btn sm onClick={() => go('v-info')}>{t('معلومات المول', 'Mall information')}</Btn></div><div className="picks">{fac.slice(0, 8).map((f) => <Btn key={f.id} sm onClick={() => go('v-info')}>{n(f.name)}{t('، ', ', ')}{n(flo(f.floorId)?.name)}</Btn>)}</div>{recent.length > 0 && <><div className="row between" style={{margin:'28px 0 12px'}}>
        <h2>{t('شفتها قبل شوي', 'Recently viewed')}</h2>
        <Btn sm onClick={()=>act(()=>visitor.clearRecent('views'),t('مسحنا المشاهدات الأخيرة','Recent views cleared'))}>{t('مسح المشاهدات','Clear views')}</Btn>
      </div><div className="picks">{recent.map((r) => <Btn key={r!.id} sm onClick={() => go('title' in r! ? `v-offer-${r!.id}` : `v-store-${r!.id}`)}>{'title' in r! ? n(r!.title) : n((r as Store).name)}</Btn>)}</div></>}</div></section>
  </>;
}

/* ---------- المحادثة ---------- */
function ChatInput({ scope, busy, offline, send }: {
  scope: string; busy: boolean; offline: boolean; send: (message: string) => Promise<void>;
}) {
  const [q, setQ] = useState(() => String(draft.get(scope)?.message ?? ''));
  const change = (message: string) => {
    setQ(message);
    if (message) draft.set(scope, { message });
    else draft.clear(scope);
  };
  return <form className="say" onSubmit={e => {
    e.preventDefault();
    if (!q.trim() || busy) return;
    change('');
    void send(q);
  }}>
    <label className="vh" htmlFor="cq">{t('رسالتك', 'Your message')}</label>
    <input id="cq" enterKeyHint="send" value={q} autoComplete="off"
      placeholder={offline ? t('النت فصل', 'You are offline') : t('اكتب هنا...', 'Type here...')}
      onChange={e => change(e.target.value)} />
    <button type="submit" disabled={!q.trim() || busy} aria-label={t('أرسل', 'Send')}><Icon k={getLang() === 'ar' ? 'send' : 'sendr'} /></button>
  </form>;
}

function offersInCategory(db:DB,mall:string,cat:string,now:number) {
  const cfg=db.ai.find(x=>x.mallId===mall);
  return cfg?.enabled && visibleOffers(db,mall,now).some(o=>{
    const store=db.stores.find(s=>s.id===o.storeId);
    return store?.catId===cat&&!blockerOf(db,store,cfg,now);
  });
}
function Chat() {
  const [compact, setCompact] = useState(() => window.matchMedia('(max-height:500px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-height:500px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const { db, v, mall, session, now } = useV(), [busy, setBusy] = useState(false), box = useRef<HTMLDivElement>(null), once = useRef(false);
  const conv = db.convs.find((c) => c.id === v.convId), msgs = conv?.msgs ?? [], cfg = db.ai.find((a) => a.mallId === mall.id)!;
  const send = async (text: string, retry?: string) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const id = visitor.push(text.trim(), retry);
    try { await wait(220); await call(() => visitor.reply(text.trim(), id)); } catch { visitor.failMsg(id); } finally { setBusy(false); }
  };
  const scope = JSON.stringify(['chat', session.userId, v.id, v.convId]);
  const run = useRef(send); run.current = send;
  useEffect(() => { if (!once.current && pending) { once.current = true; const p = pending; pending = ''; void run.current(p); } }, []);
  const [above,setAbove] = useState(false);
  const toEnd = () => {
    const log=box.current;
    if(log){log.scrollTop=log.scrollHeight;log.focus({preventScroll:true});}
  };
  useEffect(() => {
    const log = box.current;
    if (!log) return;
    const reply = log.querySelector<HTMLElement>(':scope > .bot:last-child');
    const start = reply ? reply.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - 10 : log.scrollHeight;
    log.scrollTop = msgs.length ? start : 0;
    setAbove(log.scrollHeight-log.clientHeight-log.scrollTop>45);
  }, [conv?.id, msgs.length, busy]);
  const last = msgs.filter((m) => !m.me).at(-1), chips = last?.chips ?? [];
  const suggestions = chips.length > 0 && <div className="chips">{chips.map((c) => <button key={c} type="button" onClick={() => send(c)}>{c}</button>)}</div>;
  return <div className="chat"><div className="row between" style={{ background: 'var(--yellow)', padding: '4px 20px 10px' }}><span className="grow"><h2>{msgs.length ? t('كمّل معي', 'Keep going') : t('اسألني', 'Ask me')}</h2>{cfg.enabled ? <Here /> : <span className="mute">{t('المساعد متوقف، والبحث شغال', 'Assistant is off, search works')}</span>}</span><Btn sm kind="text" onClick={() => go('v-history')}>{t('محادثاتي', 'My chats')}</Btn>{msgs.length > 0 && <><Btn sm kind="text" disabled={busy} onClick={() => act(() => visitor.newChat())}>{t('محادثة جديدة', 'New chat')}</Btn><Btn sm kind="text" disabled={busy} onClick={() => ask({ title: t('تحذف هذه المحادثة؟', 'Delete this chat?'), body: t('لن تستطيع إرجاعها.', 'This cannot be undone.'), yes: t('احذف', 'Delete'), danger: true }, () => visitor.clearChat(), t('حُذفت المحادثة', 'Chat deleted'))}>{t('احذفها', 'Delete')}</Btn></>}</div>
    <div className="log" ref={box} onScroll={({currentTarget:el})=>setAbove(el.scrollHeight-el.clientHeight-el.scrollTop>45)} role="log" aria-label={t('المحادثة', 'Conversation')} tabIndex={0}>{!msgs.length && <div className="chat-intro">
      <span className="intro-mark"><Logo s={32} eye="var(--yellow)" /></span>
      <p className="bot">{t('احكيلي شو بدك وكم معك، وأنا أقترح عليك من محلات المول.', 'Ask about stores or offers. I will suggest from the stores in this mall.')}</p>
      <Suggestions onChoose={send} />
    </div>}
      {msgs.map((m, index) => m.me ? <div key={m.id} style={{ display: 'contents' }}><p className="me">{m.text}</p>{m.failed && <div className="row" style={{ alignSelf: 'flex-end' }} role="alert"><span className="mute">{t('لم تصل الرسالة', 'Message not sent')}</span><Btn sm kind="main" onClick={() => send(m.text, m.id)}>{t('جرّب مرة ثانية', 'Retry')}</Btn></div>}</div>
        : <div key={m.id} className={`bot ${now - m.at < 2000 ? 'fresh' : ''}`}><p dir="auto">{m.text}</p>{mall.id==='m1' && m.source?.match(/^v-tour-[0-5]-[0-9]+$/) && <div className="row"><Btn sm kind="dark" onClick={()=>go(m.source!+'-route')}>{t('خذني إليه','Take me there')}</Btn><Btn sm onClick={()=>go(m.source!)}>{t('شاهد الموقع على المجسّم','Show in 3D')}</Btn></div>}{m.cards.length>1 && <small className="swipe-note">{t('اسحب لعرض بقية الخيارات','Swipe for more options')} · {m.cards.length}</small>}{m.steps.length > 0 && <ol className="steps" style={{ marginTop: 10, fontSize: 16 }}>{m.steps.map((s) => <li key={s}>{s}</li>)}</ol>}{m.cards.length > 0 && <div className="rail">{m.cards.map((c) => <CardView key={c.id} c={c} db={db} />)}</div>}{m.cards.length === 1 && m.cards[0].kind === 'offer' && cardState(db, m.cards[0], now) === 'ok' && <div style={{ marginTop: 10 }}><ClaimBtn id={m.cards[0].id} /></div>}{(m.browse || m.needLoc) && <div className="row" style={{ marginTop: 10 }}>{m.needLoc && !v.loc && <Btn sm kind="main" onClick={() => locate(() => void send(t('الأقرب لي', 'Nearest to me')))}>{t('حدد مكاني', 'Set my location')}</Btn>}{m.browse && m.directoryCategory && offersInCategory(db,mall.id,m.directoryCategory,now) && <Btn sm onClick={()=>go('v-offers',{cat:m.directoryCategory})}>{t('استكشف عروض الفئة','Explore category offers')}</Btn>}{m.browse && <Btn sm kind={m.needLoc ? '' : 'dark'} onClick={() => go(m.directoryCategory ? 'v-stores-cat-' + m.directoryCategory : 'v-stores',
          m.directoryCategory && msgs[index - 1]?.me ? { q: searchTerms(msgs[index - 1].text).join(' ') } : {})}>{t('تصفّح الدليل', 'Browse directory')}</Btn>}</div>}<div className="tools2"><button type="button" onClick={() => copy(m.text)}>{t('انسخ', 'Copy')}</button>{m.reported ? <span className="mute" style={{ paddingTop: 5 }}>{t('وصل بلاغك للإدارة', 'Reported to management')}</span> : <button type="button" onClick={() => ui.form({ title: t('شو الغلط بالجواب؟', 'What is wrong with this answer?'), fields: [{ k: 'note', label: t('احكيلنا باختصار', 'Tell us briefly'), type: 'area', req: true }], submit: t('أرسل البلاغ', 'Send report'), done: t('شكرًا، وصل للإدارة', 'Thank you, sent to management'), run: (x) => visitor.report(m.id, String(x.note)) })}>{t('الجواب غلط؟', 'Wrong answer?')}</button>}</div></div>)}
      {busy && <div className="typing" role="status" aria-label={t('المساعد يكتب', 'The assistant is typing')}><i /><i /><i /></div>}{compact && suggestions}</div>
    <div className="ask">{above && msgs.length>0 && <button type="button" className="jump-last" onClick={toEnd} aria-label={t('انتقل إلى آخر رسالة','Jump to latest message')}>↓</button>}{!compact && suggestions}<ChatInput key={scope} scope={scope} busy={busy} offline={session.offline} send={send} /></div></div>;
}
