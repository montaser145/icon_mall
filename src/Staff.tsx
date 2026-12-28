import { useRouteFocus } from './ui/nav';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { can, mallLive } from './domain/rules';
import type { Perm } from './domain/types';
import { auth, inboxOf, queueOf } from './data/services';
import { setSession, useApp } from './data/store';
import { d, getLang, n, t } from './i18n';
import { Icon, Logo } from './ui/art';
import { Btn, go, Page, useMall } from './ui/kit';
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
