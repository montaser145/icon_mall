import { Component, type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, ApiFault, errorText, type Identity, type Guest, uuid } from './api';
import { getLang, setLangValue, t } from '../i18n';
import { Logo } from '../ui/art';
import { TourCover } from '../ui/TourCover';
import { home } from './portal';
import '../styles.css';
import '../staff.css';
import './style.css';

const route = () => location.hash.slice(1);
const channels = typeof BroadcastChannel === 'function' ? new BroadcastChannel('icon.identity') : null;
const initialLink = () => (/^(admin|shop|platform)-/.test(route()) ? route() : '');
const SignIn = lazy(() => import('./SignIn').then(({ SignIn }) => ({ default: SignIn })));
const Workspace = lazy(() => import('./Workspace').then(({ Workspace }) => ({ default: Workspace })));
const loadDirectory = () => import('./Directory');
const Directory = lazy(loadDirectory);
function GuestEntry({ toggle, page }: { toggle: () => void; page: string }) {
  const [zone] = useState(() => new URLSearchParams(location.search).get('zone'));
  const expired = useCallback(() => {
    set(undefined);
    end(true);
  }, []);
  const mall = new URLSearchParams(location.search).get('mall') ?? '';
  const valid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(mall);
  const url = '/visitor/' + mall + '/session';
  const [visit, set] = useState<Guest & { deadline: number }>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(valid);
  const [attempt, retry] = useState(0);
  const [scanKey] = useState(() => (zone === null ? undefined : uuid()));
  const [retryable, canRetry] = useState(false);
  const [ended, end] = useState(false);
  useEffect(() => {
    if (!valid) return;
    wait(true);
    fail('');
    canRetry(false);
    // Fetch the visitor UI alongside the session check, without loading staff or 3D.
    void loadDirectory().catch(() => undefined);
    if (/^v-(agent|chat)(\?|$)/.test(route())) void import('./Agent').catch(() => undefined);
    const controller = new AbortController();
    const started = performance.now();
    api<Guest>(url, {
      signal: controller.signal,
      ...(zone === null ? {} : { body: { zone }, nonce: scanKey }),
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (zone !== null) {
          const clean = new URL(location.href);
          clean.searchParams.delete('zone');
          if (!clean.hash) clean.hash = '#v-stores';
          history.replaceState(history.state, '', clean);
        }
        set({ ...data, deadline: started + data.expiresAt - data.asOf });
      })
      .catch((e) => {
        if (controller.signal.aborted || e.status === 401) return;
        canRetry(!e.status || e.status >= 500 || e.status === 429);
        fail(
          zone !== null && [404, 422].includes(e.status)
            ? t('رمز الموقع غير صالح أو موقوف.', 'Location code invalid or disabled.')
            : errorText(e),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [url, valid, zone, attempt, scanKey]);
  useEffect(() => {
    if (!visit) return;
    const timer = setTimeout(
      () => {
        set(undefined);
        end(true);
      },
      Math.max(0, visit.deadline - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [visit]);
  const sessionId = visit?.sessionId;
  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    let last = -Infinity,
      pending = false,
      timer: number | undefined;
    const touch = async () => {
      timer = undefined;
      if (pending || controller.signal.aborted) return;
      const started = performance.now();
      last = started;
      pending = true;
      try {
        const data = await api<Guest>(url, { body: { activity: sessionId }, signal: controller.signal });
        if (!controller.signal.aborted)
          set((old) =>
            old?.sessionId === sessionId ? { ...old, deadline: started + data.expiresAt - data.asOf } : old,
          );
      } catch (error) {
        if (!controller.signal.aborted && error instanceof ApiFault && error.status === 401) expired();
      } finally {
        pending = false;
      }
    };
    // Only real interaction counts. Passive inventory polling cannot keep a visit alive.
    const active = (e: Event) => {
      if (!e.isTrusted || document.hidden) return;
      clearTimeout(timer);
      if (performance.now() - last > 60000) void touch();
      else timer = window.setTimeout(touch, 5000);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchend'];
    for (const name of events) window.addEventListener(name, active, { passive: true });
    return () => {
      controller.abort();
      clearTimeout(timer);
      for (const name of events) window.removeEventListener(name, active);
    };
  }, [sessionId, url, expired]);
  async function act() {
    wait(true);
    fail('');
    try {
      if (visit) {
        await api(url, { remove: true });
        set(undefined);
        end(true);
      } else {
        const started = performance.now();
        const data = await api<Guest>(url, { body: {} });
        set({ ...data, deadline: started + data.expiresAt - data.asOf });
        end(false);
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  if (visit)
    return (
      <Suspense fallback={<p role="status">{t('جارٍ تحميل الدليل…', 'Loading directory…')}</p>}>
        <Directory
          visit={visit}
          toggle={toggle}
          busy={busy}
          error={error}
          expired={expired}
          finish={act}
          route={page || (zone !== null ? 'v-stores' : 'v-home')}
        />
      </Suspense>
    );
  return (
    <div className="v live">
      <header className="vt">
        <span className="brand">
          <Logo />
          <span className="ltr">ICON AI</span>
        </span>
        <span className="end">
          <button
            className="ib"
            aria-label={getLang() === 'ar' ? 'EN · English' : 'ع · العربية'}
            onClick={toggle}
          >
            {getLang() === 'ar' ? 'EN' : 'ع'}
          </button>
        </span>
      </header>
      <main id="main" tabIndex={-1} className="vw entry-hero">
        <h1>{t('أهلًا فيك بالمول', 'Welcome to the mall')}</h1>
        <div className="m">
          <TourCover />
        </div>
        <div className="col entry-start">
          {error && <p role="alert">{error}</p>}
          {!busy && retryable && (
            <button type="button" className="btn main" data-retry-entry onClick={() => retry((i) => i + 1)}>
              {t('إعادة المحاولة', 'Retry')}
            </button>
          )}
          {!valid ? (
            <p>{t('افتح رابط المول لبدء الزيارة.', 'Open a valid mall link to begin.')}</p>
          ) : busy ? (
            <p role="status">{t('جارٍ التحقق من الموقع…', 'Checking location…')}</p>
          ) : zone !== null && error ? (
            <a className="btn" href={'?mall=' + mall + '#v-stores'}>
              {t('متابعة دون الرمز', 'Continue without the code')}
            </a>
          ) : (
            <>
              <p>
                {ended
                  ? t('انتهت زيارتك.', 'Your visit has ended.')
                  : t('يمكنك بدء الزيارة دون إنشاء حساب.', 'Start your visit without an account.')}
              </p>
              <button className="btn main" onClick={act}>
                {t('ابدأ الزيارة', 'Start visit')}
              </button>
            </>
          )}
          <small>
            {t(
              'يستخدم الموقع ملف تعريف لربط الزيارة والمفضلة والكوبونات بهذا المتصفح. يمكنك إدارة بياناتك من الإعدادات.',
              'A cookie links visits, favorites and coupons to this browser. Manage data from Settings.',
            )}
          </small>
          <a className="btn text v-start" href="#login">
            {t('دخول الموظفين', 'Staff login')}
          </a>
        </div>
      </main>
    </div>
  );
}
function App() {
  const [lang, language] = useState(getLang());
  const [r, navigate] = useState(route);
  const [identity, set] = useState<Identity | null>(null);
  const [ready, show] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [down, unavailable] = useState(false);
  const [sms, setSms] = useState(false);
  const pending = useRef(false);
  const refreshQueued = useRef(false);
  const version = useRef(0);
  const known = useRef<Identity | null>(null);
  const lost = useRef(false);
  known.current = identity;
  const next = useRef(initialLink());
  const guest = r.startsWith('v-') || (!r && new URLSearchParams(location.search).has('mall'));
  const go = (to: string) => {
    if (to !== route()) location.hash = to;
    navigate(to);
    fail('');
    window.scrollTo(0, 0);
  };
  const toggle = () => {
    const l = lang === 'ar' ? 'en' : 'ar';
    setLangValue(l);
    language(l);
  };
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);
  useEffect(() => {
    const change = () => {
      navigate(route());
      fail('');
      document.getElementById('main')?.focus();
    };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  const sync = useCallback(async () => {
    if (pending.current || guest) return;
    const v = ++version.current;
    try {
      const current = await api<Identity>('/session');
      if (v !== version.current) return;
      set(current);
      if (lost.current) fail('');
      lost.current = false;
      unavailable(false);
      if (!current.step && (!route() || route() === 'login')) {
        history.replaceState(null, '', '#' + home(current));
        navigate(home(current));
      }
    } catch (e) {
      if (v !== version.current) return;
      const denied = e instanceof ApiFault && [401, 403].includes(e.status);
      // A dropped connection says nothing about the session. Keep the open form. The server still checks every request.
      if (!denied && known.current) {
        lost.current = true;
        fail(errorText(e));
        return;
      }
      set((old) =>
        old?.step === 'verify-mfa' && !old.context && e instanceof ApiFault && e.status === 401 ? old : null,
      );
      if (denied) {
        unavailable(false);
        if ((e as ApiFault).status === 403) fail(errorText(e));
      } else {
        fail(errorText(e));
        unavailable(true);
      }
    } finally {
      if (v === version.current) show(true);
    }
  }, [guest]);
  useEffect(() => {
    if (guest) {
      version.current++;
      set(null);
      show(false);
      return;
    }
    api<{ sms: boolean }>('/identity/options')
      .then((x) => setSms(x.sms))
      .catch(() => setSms(false));
    void sync();
    const update = () => {
      if (!document.hidden) void sync();
    };
    const invalidate = () => {
      set(null);
      show(false);
      if (pending.current) {
        refreshQueued.current = true;
        return;
      }
      void sync();
    };
    const timer = setInterval(update, 30000);
    channels?.addEventListener('message', invalidate);
    window.addEventListener('pageshow', update);
    window.addEventListener('focus', update);
    window.addEventListener('icon:stale', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      channels?.removeEventListener('message', invalidate);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('focus', update);
      window.removeEventListener('icon:stale', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [sync, guest]);
  const accept = (s: Identity | null, stay = false) => {
    version.current++;
    set(s);
    show(true);
    fail('');
    unavailable(false);
    if (!s) {
      next.current = '';
      go('login');
    } else if (!s.step && !stay) {
      const start = home(s);
      const requested = next.current;
      next.current = '';
      go(requested && requested.split('-')[0] === start.split('-')[0] ? requested : start);
    }
    // Other tabs reload only when the session or workspace changed, not after a saved name.
    if (!stay && (!s || !s.step)) channels?.postMessage('refresh');
  };
  const run = async (fn: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    version.current++;
    wait(true);
    fail('');
    let refresh = false;
    try {
      await fn();
    } catch (e) {
      fail(errorText(e));
      refresh = e instanceof ApiFault && [401, 403, 409].includes(e.status) && !!identity?.context;
    } finally {
      pending.current = false;
      wait(false);
      if (refresh || refreshQueued.current) {
        refreshQueued.current = false;
        void sync();
      }
    }
  };
  const logout = () =>
    run(async () => {
      await api('logout', { body: {}, context: identity?.context });
      accept(null);
    });
  const common = { toggle, busy, error, run, accept, logout, clear: () => fail('') };
  if (guest) return <GuestEntry toggle={toggle} page={r} />;
  if (!ready || down)
    return (
      <main className="entry card col">
        <Logo />
        <p role="status">{down ? error : t('جارٍ التحقق من الجلسة…', 'Checking session…')}</p>
        {down && (
          <button className="btn main" onClick={() => location.reload()}>
            {t('أعد المحاولة', 'Retry')}
          </button>
        )}
      </main>
    );
  return (
    <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
      {!identity || identity.step ? (
        <SignIn key={identity?.step ?? 'login'} {...common} sms={sms} identity={identity} />
      ) : (
        <Workspace key={identity.context} {...common} s={identity} route={r} sync={sync} go={go} />
      )}
    </Suspense>
  );
}
// A failed lazy import stays rejected until the document is reloaded.
class ScreenBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="cp-shell" dir={getLang() === 'ar' ? 'rtl' : 'ltr'}>
        <p role="alert">
          {t(
            'تعذّر عرض الصفحة. تأكّد من الاتصال وحاول مرة ثانية.',
            'Could not display this screen. Check your connection and try again.',
          )}
        </p>
        <button type="button" className="btn" data-retry-module onClick={() => location.reload()}>
          {t('إعادة المحاولة', 'Retry')}
        </button>
      </main>
    );
  }
}
createRoot(document.getElementById('root')!).render(
  <ScreenBoundary>
    <App />
  </ScreenBoundary>,
);
