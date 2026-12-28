import './staff.css';
import { StaffIcon } from './ui/StaffIcon';
import { useRouteFocus } from './ui/nav';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { can, mallLive } from './domain/rules';
import type { Perm } from './domain/types';
import { auth, inboxOf, queueOf } from './data/services';
import { setSession, useApp } from './data/store';
import { d, getLang, n, t } from './i18n';
import { Icon, Logo } from './ui/art';
import { Btn, go, Page, route, useMall } from './ui/kit';
import { roleName } from './ui/labels';
import { Account } from './portals/auth';
import { Inbox } from './portals/shared';
import { Denied, DevBtn, homeOf } from './access';

type View = { k: string; label: string; perm: Perm | ''; el: (id: string) => ReactNode; hide?: boolean; count?: number };
type Group = [string, View[]];
export const v = (k: string, label: string, perm: Perm | '', el: View['el'], x: Partial<View> = {}): View => ({ k, label, perm, el, ...x });
export const common = (): View[] => [v('inbox', t('الإشعارات', 'Notifications'), '', () => <Inbox />, { hide: true }), v('account', t('حسابي', 'My account'), '', () => <Account />, { hide: true })];

export type Navigation = (count: number, pending: number) => Group[];
export type StaffProps = { portal: string; page: string; id: string };

export function Staff({ portal, page, id, navigation }: StaffProps & { navigation: Navigation }) {
  useRouteFocus(page, id);
  const { me, db, session, now } = useApp(), mall = useMall(), [menu, setMenu] = useState(false), u = me!, groups = navigation(portal === 'admin' && u.mallId ? queueOf(db, u.mallId).length : 0, portal === 'admin' ? db.campaigns.filter((c) => c.mallId === u.mallId && c.mod === 'pending').length : 0), view = groups.flatMap((g) => g[1]).find((x) => x.k === page), un = inboxOf(u).filter((x) => !x.read).length, cur = ({ 'admin-store': 'stores', 'platform-mall': 'malls', 'shop-offer': 'offers', 'shop-product': 'products' } as Record<string, string>)[`${portal}-${page}`] ?? page;
  useEffect(() => { setMenu(false); }, [page, id]);
  useEffect(() => {
    if (!menu) return;
    const desktop = matchMedia('(min-width: 1024px)');
    const close = () => setMenu(false);
    desktop.addEventListener('change', close);
    const from = document.querySelector<HTMLElement>('.top .menu');
    const current = document.querySelector<HTMLElement>('.drawer [aria-current=page]') ?? document.querySelector<HTMLElement>('.drawer .close-menu');
    current?.focus();
    return () => {
      desktop.removeEventListener('change', close);
      if (from?.isConnected && !desktop.matches && document.activeElement === document.body) from.focus({ preventScroll: true });
    };
  }, [menu]);
  const trap = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Escape') setMenu(false); if (e.key !== 'Tab') return; const l = [...e.currentTarget.querySelectorAll('button')], a = document.activeElement; if (e.shiftKey ? a === l[0] : a === l.at(-1)) { e.preventDefault(); (e.shiftKey ? l.at(-1) : l[0])?.focus(); } };
  const brand = portal === 'platform' ? 'ICON AI' : portal === 'shop' ? n(db.stores.find((s) => s.id === u.storeId)?.name) : n(mall.name);
  const links = groups.map(([label, items]) => ({
    label, items: items.filter(x => !x.hide && (!x.perm || can(u, x.perm))),
  })).filter(group => group.items.length);
  const shortcuts = portal === 'platform' ? ['home', 'malls', 'usage', 'health']
    : portal === 'admin' ? ['home', 'moderation', 'stores', 'finance', 'content', 'subs', 'reports']
    : ['home', 'offers', 'products', 'redeem'];
  const available = links.flatMap(group => group.items);
  // Resolve a sign-in return link against the same permissions as the menu.
  const returning = session.next === route();
  const denied = !view || !!view.perm && !can(u, view.perm);
  const fallback = available.find(x => `${portal}-${x.k}` === homeOf(u)) ?? available[0];
  const redirect = returning && denied && fallback ? `${portal}-${fallback.k}` : '';
  useEffect(() => {
    if (!returning) return;
    setSession({ next: '' });
    if (redirect) go(redirect);
  }, [returning, redirect]);
  if (redirect) return null;
  const dock = shortcuts.flatMap(k => available.filter(x => x.k === k)).slice(0, 4);
  const navigate = (k: string) => { setMenu(false); go(`${portal}-${k}`); };
  const shortLabel = (x: View) => ({
    home: t('الرئيسية', 'Home'), redeem: t('الكاشير', 'Redeem'), moderation: t('المراجعة', 'Review'),
    usage: t('الاستهلاك', 'Usage'), health: t('الحالة', 'Status'), content: t('المنشور', 'Live'),
    subs: t('الاشتراكات', 'Plans'), products: t('المنتجات', 'Products'), offers: t('العروض', 'Offers'),
  } as Record<string, string>)[x.k] ?? x.label;
  const side = <nav className="side" aria-label={t('القائمة', 'Menu')}>
    <div className="side-heading">
      <button type="button" className="brand" onClick={() => { setMenu(false); go(homeOf(u)); }}>
        <Logo eye="var(--wine)" /><span>{brand}</span>
      </button>
      <button type="button" className="ib close-menu" aria-label={t('إغلاق القائمة', 'Close menu')} onClick={() => setMenu(false)}><Icon k="x" /></button>
    </div>
    {links.map(group => <div key={group.label}>
      {group.label && <h4>{group.label}</h4>}
      {group.items.map(x => <button key={x.k} type="button" className="nav" aria-current={cur === x.k ? 'page' : undefined} onClick={() => navigate(x.k)}>
        <StaffIcon name={x.k} /><span className="grow">{x.label}</span>
        {!!x.count && <span className="c n">{x.count}</span>}
      </button>)}
    </div>)}
  </nav>;
  return <div className="shell" data-portal={portal} data-page={page}><div style={{ display: 'contents' }}>{side}</div><div className="workspace" inert={menu}>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('إلى المحتوى', 'Skip to content')}</a>
    <header className="top"><button type="button" className="ib menu" aria-label={t('القائمة', 'Menu')} aria-expanded={menu} onClick={() => setMenu(true)}><Icon k="menu" /></button><span className="grow staff-identity"><b>{d(u.name)}</b><br />{roleName(u.role)}</span><button type="button" className="ib" style={{ fontWeight: 600, textAlign: 'center' }} aria-label={getLang() === 'ar' ? 'EN · English' : 'العربية'} onClick={() => setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' })}>{getLang() === 'ar' ? 'EN' : 'ع'}</button><button type="button" className="ib" aria-label={t(`الإشعارات، ${un} جديدة`, `Notifications, ${un} new`)} onClick={() => go(`${portal}-inbox`)}><Icon k="bell" />{un > 0 && <span className="dot n">{un}</span>}</button><button type="button" className="ib" aria-label={t('حسابي', 'My account')} onClick={() => go(`${portal}-account`)}><Icon k="user" /></button><DevBtn /></header>
    {session.ro && <div className="now" role="status"><b>{t('معاينة للقراءة فقط', 'Read-only preview')}</b><span>{t('ترى ما يراه مدير المول، ولا يُحفظ أي تغيير.', 'You see what the mall administrator sees. Nothing is saved.')}</span><Btn sm onClick={() => go(auth.endPreview())}>{t('ارجع إلى منصتك', 'Back to your platform')}</Btn></div>}
    {session.offline && <div className="banner" role="status">{t('لا يوجد إنترنت. تقدر تتصفح، ولا يُحفظ أي تغيير.', 'You are offline. You can browse, but changes are not saved.')}</div>}{portal !== 'platform' && !mallLive(mall, now) && <div className="banner">{t('اشتراك المول متوقف. القراءة فقط.', 'The mall subscription is inactive. Read only.')}</div>}
    <main id="main" tabIndex={-1} style={{ outline: 'none' }} key={`${portal}${page}`}>{!view ? <Page title={t('الصفحة غير موجودة', 'Page not found')}><Btn onClick={() => go(homeOf(u))}>{t('إلى صفحتي', 'Go to my page')}</Btn></Page> : !view.perm || can(u, view.perm) ? view.el(id) : <Denied />}</main>
    {dock.length > 1 && <nav className="staff-dock" aria-label={t('اختصارات', 'Shortcuts')}>
      {dock.map(x => <button type="button" key={x.k} data-key={x.k} aria-current={cur === x.k ? 'page' : undefined} onClick={() => navigate(x.k)}>
        <StaffIcon name={x.k} size={22} /><span>{shortLabel(x)}</span>
      </button>)}
    </nav>}
    </div>
    {menu && <div className="drawer" role="dialog" aria-modal="true" aria-label={t('القائمة', 'Menu')} onClick={(e) => { if (e.target === e.currentTarget) setMenu(false); }} onKeyDown={trap}>{side}</div>}</div>;
}
