import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { can, mallLive } from './domain/rules';
import type { Perm } from './domain/types';
import { auth, inboxOf, queueOf, system, visitor, visitorOf } from './data/services';
import { getSession, resetDB, setSession, useApp, watchAvailability } from './data/store';
import { d, getLang, n, setDemoWords, t, when } from './i18n';
import { Icon, Logo } from './ui/art';
import { act, ask, Btn, Empty, fromLocal, go, Hosts, Page, toLocal, ui, useMall, useRoute } from './ui/kit';
import { roleName } from './ui/labels';
import * as A from './portals/admin';
import * as B from './portals/assistant';
import { AdminCampaigns, ShopCampaigns } from './portals/campaigns';
import { Consumption } from './portals/consumption';
import { demoEn } from './data/demo-en';
import { Account, homeOf, Login, logout } from './portals/auth';
import * as M from './portals/mall';
import * as F from './portals/money';
import * as P from './portals/platform';
import { Inbox } from './portals/shared';
import * as S from './portals/shop';
import { VisitorApp } from './portals/visitor';

setDemoWords(demoEn);
type View = { k: string; label: string; perm: Perm | ''; el: (id: string) => ReactNode; hide?: boolean; count?: number };
type Group = [string, View[]];
const v = (k: string, label: string, perm: Perm | '', el: View['el'], x: Partial<View> = {}): View => ({ k, label, perm, el, ...x });
const common = (): View[] => [v('inbox', t('الإشعارات', 'Notifications'), '', () => <Inbox />, { hide: true }), v('account', t('حسابي', 'My account'), '', () => <Account />, { hide: true })];
const NAV: Record<string, (count: number, pend: number) => Group[]> = {
  shop: () => [
    ['', [v('home', t('محلك اليوم', 'Dashboard'), 'm.dashboard', () => <S.ShopHome />), v('redeem', t('أكّد كوبونًا', 'Redeem coupon'), 'm.redeem', () => <S.Redeem />)]],
    [t('شو بتبيع', 'Selling'), [v('offers', t('عروضي', 'Offers'), 'm.offers', (id) => <S.ShopOffers id={id} />), v('offer', '', 'm.offers', (id) => <S.ShopOfferPage key={id} id={id} />, { hide: true }), v('product', '', 'm.products', (id) => <S.ShopProductPage key={id} id={id} />, { hide: true }), v('products', t('منتجاتي', 'Products'), 'm.products', (id) => <S.ShopProducts id={id} />), v('coupons', t('الكوبونات', 'Coupons'), 'm.coupons', (id) => <S.ShopCoupons id={id} />), v('campaigns', t('الظهور الممول', 'Sponsored'), 'm.offers', () => <ShopCampaigns />), v('reports', t('النتائج', 'Analytics'), 'm.analytics', () => <S.ShopReports />)]],
    [t('محلك', 'Your store'), [v('store', t('صفحة المحل', 'Storefront'), 'm.store', () => <S.ShopProfile />), v('billing', t('الاشتراك والدفع', 'Subscription & billing'), 'm.billing', () => <S.ShopBilling />), v('staff', t('الموظفون', 'Employees'), 'm.staff', () => <S.ShopStaff />), v('support', t('الدعم', 'Support'), 'm.settings', () => <S.ShopSupport />), ...common()]],
  ],
  admin: (count, pend) => [
    ['', [v('home', t('اليوم', 'Today'), 'dashboard', () => <A.AdminHome />), v('moderation', t('الموافقات', 'Approvals'), 'moderation', () => <A.Moderation />, { count })]],
    [t('المحلات', 'Stores'), [v('stores', t('المحلات', 'Stores'), 'stores', (id) => <A.AdminStores id={id} />), v('store', '', 'stores', (id) => <A.AdminStore key={id} id={id} />, { hide: true }), v('categories', t('التصنيفات', 'Categories'), 'categories', () => <A.Categories />), v('content', t('المنشور الآن', 'Published content'), 'content', (id) => <A.Content id={id} />), v('campaigns', t('الحملات الممولة', 'Sponsored campaigns'), 'campaigns', () => <AdminCampaigns />, { count: pend })]],
    [t('المال', 'Money'), [v('subs', t('الاشتراكات', 'Subscriptions'), 'subs', (id) => <F.Subs id={id} />), v('finance', t('المالية', 'Finance'), 'finance', (id) => <F.Finance key={id} id={id} />)]],
    [t('المساعد', 'Assistant'), [v('ai', t('إعداد المساعد', 'Assistant settings'), 'ai', () => <B.AiPage />), v('knowledge', t('شو يعرف', 'Knowledge'), 'knowledge', () => <B.Knowledge />), v('convs', t('المحادثات', 'Conversations'), 'convs', () => <B.Convs />)]],
    [t('المول', 'Mall'), [v('structure', t('الطوابق وQR', 'Floors & QR'), 'structure', (id) => <M.Structure key={id} id={id} />), v('reports', t('التقارير', 'Reports'), 'reports', () => <M.AdminReports />), v('support', t('الشكاوى والدعم', 'Support'), 'settings', () => <M.Tickets scope="admin" />), v('staff', t('الموظفون', 'Staff'), 'staff', () => <M.AdminStaff />), v('audit', t('سجل التغييرات', 'Audit log'), 'audit', () => <M.AuditPage />), v('settings', t('الإعدادات', 'Settings'), 'settings', () => <M.AdminSettings />), ...common()]],
  ],
  platform: () => [
    ['', [v('home', t('منصتك اليوم', 'Overview'), 'platform', () => <P.PlatformHome />)]],
    [t('المولات', 'Malls'), [v('malls', t('المولات', 'Malls'), 'platform', () => <P.Malls />), v('mall', '', 'platform', (id) => <P.MallPage key={id} id={id} />, { hide: true }), v('billing', t('الاشتراكات والفواتير', 'Subscriptions & invoices'), 'platform', () => <P.PlatformBilling />)]],
    [t('الذكاء الاصطناعي', 'AI'), [v('ai', t('ربط الـAPI والنموذج', 'API and model'), 'platform', () => <P.AiConnection />), v('usage', t('الاستهلاك والتكلفة', 'Usage and cost'), 'platform', () => <Consumption />)]],
    [t('المنصة', 'Platform'), [v('users', t('الحسابات', 'Users'), 'platform', () => <P.PlatformUsers />), v('health', t('صحة النظام', 'System health'), 'platform', () => <P.Health />), v('support', t('دعم الزبائن', 'Customer support'), 'platform', () => <M.Tickets scope="platform" />), v('audit', t('سجل التغييرات', 'Audit log'), 'platform', () => <P.PlatformAudit />), ...common()]],
  ],
};
const DEMO = ['u-super', 'u-admin', 'u-fin', 'u-mod', 'u-s22', 'u-emp', 'u-cash'];

function DevPanel() {
  const { db, me, now, session } = useApp(), mall = useMall(), vis = visitorOf(), users = db.users.filter((u) => u.active), vm = db.malls.find((m) => m.id === session.mallId) ?? mall;
  const as = (id: string) => { ui.closeAll(); if (!id) { auth.logout(); go('v-home'); } else go(homeOf(auth.enter(id))); };
  return <div className="col" style={{ gap: 22 }}><p className="mute">{t('هذه الأدوات للتجربة فقط، وتُحذف من النسخة النهائية.', 'For testing only. Removed from the production build.')}</p>
    <div><h3>{t('جرّب كدور آخر', 'Switch role')}</h3><div className="picks" style={{ margin: '8px 0' }}><button type="button" className="pick" aria-pressed={!me} onClick={() => as('')}>{roleName('visitor')}</button>{DEMO.map((id) => users.find((u) => u.id === id)).filter((u) => !!u).map((u) => <button key={u.id} type="button" className="pick" aria-pressed={me?.id === u.id} onClick={() => as(u.id)}>{roleName(u.role)}</button>)}</div><div className="f"><label htmlFor="dv-u">{t('أو أي حساب', 'Or any account')}</label><select id="dv-u" className="inp" value={me?.id ?? ''} onChange={(e) => as(e.target.value)}><option value="">{roleName('visitor')}</option>{users.map((u) => <option key={u.id} value={u.id}>{[d(u.name), roleName(u.role), n(db.malls.find((m) => m.id === u.mallId)?.name)].filter(Boolean).join(t('، ', ', '))}</option>)}</select></div></div>
    <div className="cols"><div className="f"><label htmlFor="dv-m">{t('الزائر في أي مول؟', 'Visitor mall')}</label><select id="dv-m" className="inp" value={session.mallId} onChange={(e) => setSession({ mallId: e.target.value })}>{db.malls.map((m) => <option key={m.id} value={m.id}>{n(m.name)}</option>)}</select></div><div className="f"><label htmlFor="dv-q">{t('امسح رمز QR عند', 'Scan the QR at')}</label><select id="dv-q" className="inp" value={vis.qrId ?? ''} onChange={(e) => e.target.value && act(() => visitor.scan(e.target.value), t('تغيّر مكان الزائر', 'Visitor location changed'))}><option value="">{t('لم يمسح', 'Not scanned')}</option>{db.qrs.filter((q) => q.mallId === vm.id).map((q) => <option key={q.id} value={q.id}>{n(q.name)}{q.enabled ? '' : t(' (متوقف)', ' (disabled)')}</option>)}</select></div></div>
    <div><h3>{t('الوقت في النظام', 'Simulated clock')}</h3><p style={{ margin: '4px 0 8px' }}>{when(now)}{db.offset !== 0 && <b> {t('(محاكى)', '(simulated)')}</b>}</p><div className="row">{[1, 7, 30].map((d) => <Btn sm key={d} onClick={() => act(() => system.shift(d), t('تقدّم الوقت', 'Clock moved'))}>{t(d === 1 ? 'يوم للأمام' : `${d} ${d < 11 ? 'أيام' : 'يومًا'} للأمام`, `+${d} day${d > 1 ? 's' : ''}`)}</Btn>)}<label className="vh" htmlFor="dv-t">{t('وقت محدد', 'Set time')}</label><input id="dv-t" type="datetime-local" className="inp" style={{ width: 230 }} value={toLocal(now)} onChange={(e) => { const x = fromLocal(e.target.value); if (!Number.isNaN(x)) void act(() => system.setClock(x)); }} /><Btn sm kind="text" disabled={!db.offset} onClick={() => act(() => system.realTime(), t('رجع للوقت الحقيقي', 'Back to real time'))}>{t('الوقت الحقيقي', 'Real time')}</Btn></div></div>
    <div><h3>{t('ظروف صعبة', 'Conditions')}</h3><label className="chk"><input type="checkbox" checked={session.offline} onChange={(e) => setSession({ offline: e.target.checked })} />{t('النت فصل', 'Offline')}</label><label className="chk"><input type="checkbox" checked={session.slow} onChange={(e) => setSession({ slow: e.target.checked })} />{t('نت بطيء، لترى حالات التحميل', 'Slow network, to see loading states')}</label>{me && <Btn sm onClick={() => { setSession({ expired: true, next: location.hash.slice(1) }); ui.closeAll(); }}>{t('أنهِ الجلسة', 'Expire the session')}</Btn>}</div>
    <Btn onClick={() => ask({ title: t('ترجع لبيانات البداية؟', 'Reset demo data?'), body: t('يُمسح كل ما أضفته في التجربة.', 'Everything you added is removed.'), yes: t('ارجع للبداية', 'Reset') }, () => { resetDB(); system.tick(); }, t('رجعت البيانات التجريبية', 'Demo data restored'))}>{t('ارجع لبيانات البداية', 'Reset demo data')}</Btn></div>;
}
const DevBtn = () => { const { session } = useApp(); return session.demo ? <button type="button" className="ib" aria-label={t('أدوات التجربة', 'Testing tools')} title={t('أدوات التجربة', 'Testing tools')} onClick={() => ui.show(t('أدوات التجربة', 'Testing tools'), <DevPanel />, { wide: true })}><Icon k="flask" /></button> : null; };

function Staff({ portal, page, id }: { portal: string; page: string; id: string }) {
  const { me, db, session, now } = useApp(), mall = useMall(), [menu, setMenu] = useState(false), u = me!, groups = NAV[portal](portal === 'admin' && u.mallId ? queueOf(db, u.mallId).length : 0, db.campaigns.filter((c) => c.mallId === u.mallId && c.mod === 'pending').length), view = groups.flatMap((g) => g[1]).find((x) => x.k === page), un = inboxOf(u).filter((x) => !x.read).length, cur = ({ 'admin-store': 'stores', 'platform-mall': 'malls', 'shop-offer': 'offers', 'shop-product': 'products' } as Record<string, string>)[`${portal}-${page}`] ?? page;
  useEffect(() => { setMenu(false); }, [page, id]);
  useEffect(() => { if (!menu) return; const from = document.activeElement as HTMLElement | null; document.querySelector<HTMLElement>('.drawer [aria-current], .drawer button')?.focus(); return () => { if (from?.isConnected) from.focus(); }; }, [menu]);
  const trap = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Escape') setMenu(false); if (e.key !== 'Tab') return; const l = [...e.currentTarget.querySelectorAll('button')], a = document.activeElement; if (e.shiftKey ? a === l[0] : a === l.at(-1)) { e.preventDefault(); (e.shiftKey ? l.at(-1) : l[0])?.focus(); } };
  const brand = portal === 'platform' ? 'ICON AI' : portal === 'shop' ? n(db.stores.find((s) => s.id === u.storeId)?.name) : n(mall.name);
  const side = <nav className="side" aria-label={t('القائمة', 'Menu')}><button type="button" className="brand" onClick={() => go(homeOf(u))}><Logo eye="var(--wine)" /><span>{brand}</span></button>{groups.map(([l, vs]) => { const show = vs.filter((x) => !x.hide && (!x.perm || can(u, x.perm))); return show.length > 0 && <div key={l}>{l && <h4>{l}</h4>}{show.map((x) => <button key={x.k} type="button" className="nav" aria-current={cur === x.k ? 'page' : undefined} onClick={() => { setMenu(false); go(`${portal}-${x.k}`); }}>{x.label}{!!x.count && <span className="c n">{x.count}</span>}</button>)}</div>; })}</nav>;
  return <div className="shell" data-portal={portal}><div style={{ display: 'contents' }}>{side}</div><div>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('إلى المحتوى', 'Skip to content')}</a>
    <header className="top"><button type="button" className="ib menu" aria-label={t('القائمة', 'Menu')} aria-expanded={menu} onClick={() => setMenu(true)}><Icon k="menu" /></button><span className="grow" style={{ fontSize: 14, lineHeight: 1.3, paddingInlineStart: 6 }}><b>{d(u.name)}</b><br />{roleName(u.role)}</span><button type="button" className="ib" style={{ fontWeight: 600, textAlign: 'center' }} aria-label={getLang() === 'ar' ? 'English' : 'العربية'} onClick={() => setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' })}>{getLang() === 'ar' ? 'EN' : 'ع'}</button><button type="button" className="ib" aria-label={t(`الإشعارات، ${un} جديدة`, `Notifications, ${un} new`)} onClick={() => go(`${portal}-inbox`)}><Icon k="bell" />{un > 0 && <span className="dot n">{un}</span>}</button><button type="button" className="ib" aria-label={t('حسابي', 'My account')} onClick={() => go(`${portal}-account`)}><Icon k="user" /></button><DevBtn /></header>
    {session.ro && <div className="now" role="status"><b>{t('معاينة للقراءة فقط', 'Read-only preview')}</b><span>{t('ترى ما يراه مدير المول، ولا يُحفظ أي تغيير.', 'You see what the mall administrator sees. Nothing is saved.')}</span><Btn sm onClick={() => go(auth.endPreview())}>{t('ارجع إلى منصتك', 'Back to your platform')}</Btn></div>}
    {session.offline && <div className="banner" role="status">{t('لا يوجد إنترنت. تقدر تتصفح، ولا يُحفظ أي تغيير.', 'You are offline. You can browse, but changes are not saved.')}</div>}{portal !== 'platform' && !mallLive(mall, now) && <div className="banner">{t('اشتراك المول متوقف. القراءة فقط.', 'The mall subscription is inactive. Read only.')}</div>}
    <main id="main" tabIndex={-1} style={{ outline: 'none' }} key={`${portal}${page}`}>{!view ? <Page title={t('الصفحة غير موجودة', 'Page not found')}><Btn onClick={() => go(homeOf(u))}>{t('إلى صفحتي', 'Go to my page')}</Btn></Page> : !view.perm || can(u, view.perm) ? view.el(id) : <Denied />}</main></div>
    {menu && <div className="drawer" role="dialog" aria-modal="true" aria-label={t('القائمة', 'Menu')} onClick={(e) => { if (e.target === e.currentTarget) setMenu(false); }} onKeyDown={trap}>{side}</div>}</div>;
}
function Denied() {
  const { me } = useApp();
  return <Page title={t('هاي مش إلك', 'No access')}><Empty title={t('حسابك لا يفتح هذه الصفحة', 'Your account cannot open this page')} body={t(`أنت داخل كـ${roleName(me!.role)}. اطلب من المدير إضافة الصلاحية.`, `You are signed in as ${roleName(me!.role)}. Ask an administrator for access.`)} action={<div className="row"><Btn kind="main" onClick={() => go(homeOf(me!))}>{t('إلى صفحتي', 'Go to my page')}</Btn><Btn onClick={logout}>{t('ادخل بحساب آخر', 'Use another account')}</Btn></div>} /></Page>;
}
export function App() {
  const { session, me, db } = useApp(), r = useRoute(), [portal, page = '', ...rest] = (r || 'v-home').split('-'), id = rest.join('-'), staff = portal in NAV, home = me ? homeOf(me).split('-')[0] : '';
  useEffect(() => watchAvailability(db), [db]);
  useEffect(() => { document.documentElement.lang = session.lang; document.documentElement.dir = session.lang === 'ar' ? 'rtl' : 'ltr'; }, [session.lang]);
  useEffect(() => { system.tick(); const u = new URLSearchParams(location.search), z = u.get('zone'), m = u.get('mall'); if (z) void act(() => visitor.enter(m ?? getSession().mallId, z)); if (u.has('demo')) setSession({ demo: true }); }, []);
  // رابط QR: #go-المول-المكان
  useEffect(() => { if (portal !== 'go') return; void act(() => visitor.enter(page, id), t('عرفنا مكانك', 'We know where you are')); history.replaceState(null, '', '#v-home'); dispatchEvent(new HashChangeEvent('hashchange')); }, [portal, page, id]);
  // قارئ الشاشة ولوحة المفاتيح يبدآن من الصفحة الجديدة
  useEffect(() => { const m = document.getElementById('main'); if (m && !m.contains(document.activeElement) && !document.querySelector('[role=dialog]')) m.focus({ preventScroll: true }); }, [r]);
  useEffect(() => { if (staff && !me && session.next !== r) setSession({ next: r }); }, [staff, me, r, session.next]);
  const body = staff ? (!me || session.expired ? <Login expired={session.expired && !!me} /> : home !== portal ? <div data-portal={home} style={{ minHeight: '100dvh' }}><header className="top"><Logo /><span className="end"><DevBtn /></span></header><Denied /></div> : <Staff portal={portal} page={page || 'home'} id={id} />) : portal === 'login' ? <Login /> : <VisitorApp page={page || 'home'} id={id} dev={<DevBtn />} />;
  return <>{body}<Hosts /></>;
}
