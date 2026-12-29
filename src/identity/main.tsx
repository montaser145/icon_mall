import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, ApiFault, errorText, type Identity, type Guest } from './api';
import { getLang, setLangValue, t } from '../i18n';
import { Logo } from '../ui/art';
import { SignIn } from './SignIn';
import { Workspace, home } from './Workspace';
import '../styles.css';
import '../staff.css';
import './style.css';

const route = () => location.hash.slice(1);
const channels = typeof BroadcastChannel === 'function' ? new BroadcastChannel('icon.identity') : null;
const initialLink = () => (/^(admin|shop|platform)-/.test(route()) ? route() : '');
function GuestEntry({ toggle }: { toggle: () => void }) {
  const mall = new URLSearchParams(location.search).get('mall') ?? '';
  const valid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(mall);
  const url = '/visitor/' + mall + '/session';
  const [visit, set] = useState<Guest>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [ended, end] = useState(false);
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    api<Guest>(url, { signal: controller.signal })
      .then(set)
      .catch((e) => {
        if (!controller.signal.aborted && e.status !== 401) fail(errorText(e));
      });
    return () => controller.abort();
  }, [url, valid]);
  useEffect(() => {
    if (!visit) return;
    const timer = setTimeout(
      () => {
        set(undefined);
        end(true);
      },
      Math.max(0, visit.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [visit]);
  async function act() {
    wait(true);
    fail('');
    try {
      if (visit) {
        await api(url, { remove: true });
        set(undefined);
        end(true);
      } else {
        set(await api<Guest>(url, { body: {} }));
        end(false);
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <main className="entry card col">
      <div className="row between">
        <Logo />
        <button className="ib" onClick={toggle}>
          {getLang() === 'ar' ? 'EN' : 'ع'}
        </button>
      </div>
      <h1>{visit?.mallName ?? t('زيارة المول', 'Mall visit')}</h1>
      {error && <p role="alert">{error}</p>}
      {valid ? (
        <>
          <p>
            {visit
              ? t('جلستك كزائر فعّالة.', 'Your guest session is active.')
              : ended
                ? t('انتهت زيارتك.', 'Your visit has ended.')
                : t('يمكنك بدء الزيارة دون إنشاء حساب.', 'Start your visit without an account.')}
          </p>
          <button className="btn main" disabled={busy} onClick={act}>
            {visit ? t('إنهاء الزيارة', 'End visit') : t('ابدأ الزيارة', 'Start visit')}
          </button>
        </>
      ) : (
        <p>{t('افتح رابط المول لبدء الزيارة.', 'Open a valid mall link to begin.')}</p>
      )}
      <a className="btn" href="#login">
        {t('دخول الموظفين', 'Staff login')}
      </a>
    </main>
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
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      channels?.removeEventListener('message', invalidate);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('focus', update);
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
  if (guest) return <GuestEntry toggle={toggle} />;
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
  if (!identity || identity.step)
    return <SignIn key={identity?.step ?? 'login'} {...common} sms={sms} identity={identity} />;
  return <Workspace key={identity.context} {...common} s={identity} route={r} sync={sync} go={go} />;
}
createRoot(document.getElementById('root')!).render(<App />);
