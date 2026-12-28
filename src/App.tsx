import { lazy, useEffect } from 'react';
import { system, visitor } from './data/visitorServices';
import { getSession, setSession, useApp, watchAvailability } from './data/store';
import { setDemoWords, t } from './i18n';
import { Logo } from './ui/art';
import { act, Hosts, ui, route, useRoute } from './ui/kit';
import { demoEn } from './data/demo-en';
import { VisitorApp } from './portals/visitor';
import { Denied, DevBtn, homeOf } from './access';
import { Deferred } from './ui/Deferred';

setDemoWords(demoEn);

const Login = lazy(() => import('./portals/auth').then(({ Login }) => ({ default: Login })));
const portals = {
  shop: lazy(() => import('./portals/Merchant')),
  admin: lazy(() => import('./portals/MallAdmin')),
  platform: lazy(() => import('./portals/PlatformPortal')),
};

export function App() {
  const { session, me, db } = useApp(), r = useRoute(), [portal, page = '', ...rest] = (r || 'v-home').split('-'), id = rest.join('-'), staff = Object.hasOwn(portals, portal), home = me ? homeOf(me).split('-')[0] : '';
  useEffect(() => {
    const connection = () => ui.toast(navigator.onLine
      ? t('عاد الاتصال. أعد محاولة أي عملية لم تكتمل.', 'Back online. Retry unfinished actions.')
      : t('انقطع الاتصال. البيانات التجريبية متاحة على هذا الجهاز.', 'Offline. Demo data remains available on this device.'), !navigator.onLine);
    window.addEventListener('online',connection);
    window.addEventListener('offline',connection);
    return () => { window.removeEventListener('online',connection); window.removeEventListener('offline',connection); };
  },[]);
  useEffect(() => watchAvailability(db), [db]);
  useEffect(() => { document.documentElement.lang = session.lang; document.documentElement.dir = session.lang === 'ar' ? 'rtl' : 'ltr'; }, [session.lang]);
  useEffect(() => { system.tick(); const u = new URLSearchParams(location.search), z = u.get('zone'), m = u.get('mall'); if (z) void act(() => visitor.enter(m ?? getSession().mallId, z)); if (u.has('demo')) setSession({ demo: true }); }, []);
  // رابط QR: #go-المول-المكان
  useEffect(() => { if (portal !== 'go') return; void act(() => visitor.enter(page, id), t('عرفنا مكانك', 'We know where you are')); history.replaceState(null, '', '#v-home'); dispatchEvent(new HashChangeEvent('hashchange')); }, [portal, page, id]);
  useEffect(() => { if (staff && !me && route() === r && session.next !== r) setSession({ next: r }); }, [staff, me, r, session.next]);
  const Staff = portals[portal as keyof typeof portals];
  const body = staff ? (!me || session.expired ? <Login expired={session.expired && !!me} /> : home !== portal ? <div data-portal={home} style={{ minHeight: '100dvh' }}><header className="top"><Logo /><span className="end"><DevBtn /></span></header><Denied /></div> : <Staff key={me.id} portal={portal} page={page || 'home'} id={id} />) : portal === 'login' ? <Login /> : <VisitorApp page={portal === 'go' ? 'home' : page || 'home'} id={id} dev={<DevBtn />} />;
  return <><Deferred key={portal}>{body}</Deferred><Hosts /></>;
}
