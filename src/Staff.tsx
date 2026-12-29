import { StaffFrame } from './ui/StaffFrame';
import { useRouteFocus } from './ui/nav';
import { useEffect, type ReactNode } from 'react';
import { can, mallLive } from './domain/rules';
import type { Perm } from './domain/types';
import { auth, inboxOf, queueOf } from './data/services';
import { setSession, useApp } from './data/store';
import { d, getLang, n, t } from './i18n';
import { Icon } from './ui/art';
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
  const { me, db, session, now } = useApp(), mall = useMall(), u = me!, groups = navigation(portal === 'admin' && u.mallId ? queueOf(db, u.mallId).length : 0, portal === 'admin' ? db.campaigns.filter((c) => c.mallId === u.mallId && c.mod === 'pending').length : 0), view = groups.flatMap((g) => g[1]).find((x) => x.k === page), un = inboxOf(u).filter((x) => !x.read).length, cur = ({ 'admin-store': 'stores', 'platform-mall': 'malls', 'shop-offer': 'offers', 'shop-product': 'products' } as Record<string, string>)[`${portal}-${page}`] ?? page;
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
  return <StaffFrame {...{portal,page,id,cur,brand,links,dock,go}} home={homeOf(u)} actions={<><span className="grow staff-identity"><b>{d(u.name)}</b><br />{roleName(u.role)}</span><button type="button" className="ib" style={{ fontWeight: 600, textAlign: 'center' }} aria-label={getLang() === 'ar' ? 'EN · English' : 'العربية'} onClick={() => setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' })}>{getLang() === 'ar' ? 'EN' : 'ع'}</button><button type="button" className="ib" aria-label={t(`الإشعارات، ${un} جديدة`, `Notifications, ${un} new`)} onClick={() => go(`${portal}-inbox`)}><Icon k="bell" />{un > 0 && <span className="dot n">{un}</span>}</button><button type="button" className="ib" aria-label={t('حسابي', 'My account')} onClick={() => go(`${portal}-account`)}><Icon k="user" /></button><DevBtn /></>}>
    {session.ro && <div className="now" role="status"><b>{t('معاينة للقراءة فقط', 'Read-only preview')}</b><span>{t('ترى ما يراه مدير المول، ولا يُحفظ أي تغيير.', 'You see what the mall administrator sees. Nothing is saved.')}</span><Btn sm onClick={() => go(auth.endPreview())}>{t('ارجع إلى منصتك', 'Back to your platform')}</Btn></div>}
    {session.offline && <div className="banner" role="status">{t('لا يوجد إنترنت. تقدر تتصفح، ولا يُحفظ أي تغيير.', 'You are offline. You can browse, but changes are not saved.')}</div>}{portal !== 'platform' && !mallLive(mall, now) && <div className="banner">{t('اشتراك المول متوقف. القراءة فقط.', 'The mall subscription is inactive. Read only.')}</div>}
    <main id="main" tabIndex={-1} style={{ outline: 'none' }} key={`${portal}${page}`}>{!view ? <Page title={t('الصفحة غير موجودة', 'Page not found')}><Btn onClick={() => go(homeOf(u))}>{t('إلى صفحتي', 'Go to my page')}</Btn></Page> : !view.perm || can(u, view.perm) ? view.el(id) : <Denied />}</main>
  </StaffFrame>;
}
