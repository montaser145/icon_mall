import { Saved, Settings, usePersonal } from './Personal';
import VisitorHome from './VisitorHome';
import { StoreRow } from './StoreRow';
import { useUnread } from './Unread';
import { StaffIcon } from '../ui/StaffIcon';
import { useJourney, JourneyPage, VisitLink, AddStop, type Journey } from './Journey';
import { lazy, Suspense, useEffect, useState, useRef } from 'react';
import { n, t, getLang } from '../i18n';
import { Icon, Logo } from '../ui/art';
import { PlanViewport } from '../ui/tour/PlanViewport';
import { outlines } from '../ui/tour/outlines';
import { api, ApiFault, errorText, type Guest } from './api';
import type { Results, Leg, Occupant } from './directoryTypes';
import '../ui/tour/tour.css';
import './directory.css';

const Operations = lazy(() => import('./Operations'));
const Wallet = lazy(() => import('./Wallet'));
const Agent = lazy(() => import('./Agent'));
const VisitorCatalog = lazy(() => import('./VisitorCatalog'));
function Unsupported({ failed }: { failed: () => void }) {
  useEffect(() => {
    failed();
  }, [failed]);
  return <></>;
}
const Model = lazy(() => import('./LiveModel').catch(() => ({ default: Unsupported })));
const loading = () => <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>;
function Plan({
  level,
  units,
  pick,
  selected,
  leg,
}: {
  level: number;
  units: Occupant[];
  pick: (id: string) => void;
  selected: string;
  leg?: Leg;
}) {
  const f = outlines[level];
  const xs = f.base.filter((_, i) => i % 2 === 0),
    ys = f.base.filter((_, i) => i % 2 === 1);
  const bounds = [
    Math.min(...xs) - 22,
    Math.min(...ys) - 22,
    Math.max(...xs) - Math.min(...xs) + 44,
    Math.max(...ys) - Math.min(...ys) + 44,
  ];
  return (
    <PlanViewport key={level}>
      <svg width="100%" height="100%" viewBox={bounds.join(' ')} aria-label={t('خريطة الطابق', 'Floor plan')}>
        <polygon fill="#fffaf5" stroke="#8f4259" strokeWidth="3" points={f.base.join(' ')} />
        {f.units.map((u, i) => {
          const item = units.find((x) => x.shapeId === level + ':' + i);
          return (
            <polygon
              key={i}
              points={u.p.join(' ')}
              fill={item ? (item.id === selected ? '#f56a39' : '#f4bfcb') : '#e4ddd9'}
              stroke="#fffaf5"
              strokeWidth={3}
              {...(item && !leg
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': n(item.name),
                    onClick: () => pick(item.id),
                    onKeyDown: (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        pick(item.id);
                      }
                    },
                  }
                : {})}
            />
          );
        })}
        {leg && (
          <>
            <polyline
              fill="none"
              stroke="#4b0d22"
              strokeWidth={10}
              strokeLinejoin="round"
              points={leg.points.flat().join(' ')}
            />
            {[leg.points[0], leg.points.at(-1)!].map(([x, y], i) => (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={14}
                fill={i ? '#e43c16' : '#11614e'}
                stroke="white"
                strokeWidth={4}
              />
            ))}
          </>
        )}
      </svg>
    </PlanViewport>
  );
}

function MapScreen({
  j,
  stopId,
  data,
  base,
  id,
  refresh,
  initialFloor,
  initialPlace,
  manual,
  setManual,
}: {
  j: Journey;
  stopId: string | null;
  manual: string;
  setManual: (id: string) => void;
  initialFloor: string | null;
  initialPlace: string | null;
  data: Results;
  base: string;
  id: string;
  refresh: () => void;
}) {
  const { map, places, floors, location: anchor } = data;
  const selected = map.occupancy.find((s) => s.id === id);
  const [flat, flatMode] = useState(false),
    [failed, fail] = useState(false);
  const next = stopId ? j.next : undefined;
  const origin =
    places.some((p) => p.id === manual) || map.occupancy.some((o) => o.nodeId === manual)
      ? manual
      : stopId
        ? (j.data?.origin ?? '')
        : (anchor?.nodeId ?? '');
  const [target, to] = useState(selected?.nodeId ?? places.find((p) => p.id === initialPlace)?.id ?? '');
  const [step, setStep] = useState(0);
  const [lift, accessible] = useState(true);
  const [floor, choose] = useState(selected?.floorId ?? floors.find((f) => f.id === initialFloor)?.id ?? '');
  const [trip, set] = useState<Leg[]>([]);
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);
  const leg = trip[step];
  // Edits elsewhere in the mall leave the route alone. Only a move of the destination itself ends it.
  const place = selected?.nodeId;
  const seen = useRef(place);
  useEffect(() => {
    if (seen.current === place) return;
    seen.current = place;
    set([]);
    setStep(0);
    to(place ?? '');
    choose(selected?.floorId ?? '');
    warn(t('تغيّر موقع المحل. اعرض الطريق من جديد.', 'This store has moved. Show the route again.'));
  }, [place, selected?.floorId]);
  const overview = !floor && !leg && !flat && !failed;
  const shown = overview ? '' : leg?.floorId || floor || anchor?.floorId || floors[0]?.id;
  const level = floors.find((f) => f.id === shown)?.level ?? -1;
  const rail = useRef<HTMLDivElement>(null);
  const lang = getLang();
  useEffect(() => {
    const el = rail.current?.querySelector('button[aria-pressed=true]');
    el?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [shown, lang, leg]);
  const floorName = (k: string) => n(floors.find((f) => f.id === k)?.name);
  const options = (
    <>
      {' '}
      {floors.map((f) => (
        <optgroup key={f.id} label={n(f.name)}>
          {places
            .filter((p) => p.floorId === f.id)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {n(f.name)} · {n(p.name)}
              </option>
            ))}
          {map.occupancy
            .filter((u) => u.floorId === f.id && u.nodeId)
            .map((u) => (
              <option key={u.id} value={u.nodeId!}>
                {n(f.name)} · {n(u.name)}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
  const pick = (key: string) => {
    location.hash = 'v-map/' + key;
  };
  const live = map.asset === 'icon-traced-v1' && (overview || !!outlines[level]);
  const fallback = flat || failed;
  const props = { units: map.occupancy, level, pick, selected: id, leg };
  const auto = useRef(false);
  const start = async () => {
    warn('');
    wait(true);
    try {
      const query = new URLSearchParams({
        from: origin,
        to: target,
        mode: lift ? 'lift' : 'any',
        version: map.id,
        revision: String(map.revision),
      });
      if (stopId) {
        query.delete('to');
        query.set('stopId', stopId);
        query.set('mapRevision', String(map.revision));
        query.set('revision', j.active!.revision!);
      }
      const result = await api<{ legs: Leg[] }>(base + (stopId ? '/journey/route?' : '/route?') + query);
      // Stay in the lift on intermediate floors. Keep a separate leg for every actual walk.
      set(
        result.legs.filter(
          (leg, i, legs) =>
            !i || leg.transfer !== 'lift' || legs[i - 1].transfer !== 'lift' || leg.points.length > 1,
        ),
      );
      setStep(0);
    } catch (e) {
      if (e instanceof ApiFault && e.status === 409) {
        refresh();
        void j.refresh();
        // The map or the plan was edited a moment ago. Try once more when the new version arrives.
        auto.current = false;
      }
      warn(
        e instanceof ApiFault && e.status === 404
          ? t('لا يوجد مسار متاح لهذه الوجهة.', 'No route available for this destination.')
          : errorText(e),
      );
    } finally {
      wait(false);
    }
  };
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (!stopId || !origin || !target || origin === target || auto.current) return;
    const run = window.setTimeout(() => {
      auto.current = true;
      void startRef.current();
    }, 0);
    return () => clearTimeout(run);
  }, [stopId, origin, target, map.revision, j.active?.revision]);
  if (id && !selected)
    return (
      <p role="alert">{t('هذا المحل غير متاح على الخريطة.', 'This store is unavailable on the map.')}</p>
    );
  return (
    <section className="geo-map">
      {next && (
        <div className="visit-arrival">
          <b>
            {t('محطتك التالية', 'Next stop')} · {n(selected?.name)}
          </b>
          {!origin && (
            <small>{t('حدّد مكانك الحالي لبدء المسار.', 'Choose your location to start the route.')}</small>
          )}
          {origin === target && (
            <small>{t('أنت في نفس موقع المحطة.', 'You are at the same map point.')}</small>
          )}
          <div className="row">
            <button className="btn visit-arrive" disabled={j.pending || busy} onClick={j.arrive}>
              {t('وصلت', 'I’ve arrived')}
            </button>
            <a href="#v-visit" className="geo-chip">
              {t('رجوع للخطة', 'Back to plan')}
            </a>
          </div>
        </div>
      )}
      <div className="geo-heading">
        <h2>
          {leg ? (
            floorName(leg.floorId)
          ) : selected ? (
            <>
              {n(selected.name)}{' '}
              <small>
                · {t('وحدة', 'Unit')} {selected.unit}
              </small>
            </>
          ) : (
            t('خريطة المول', 'Mall map')
          )}
        </h2>
        <a className="btn sm" href="#v-stores">
          {t('دليل المحلات', 'Directory')}
        </a>
      </div>
      {live ? (
        <div className="geo-stage" data-mode={fallback ? 'plan' : 'model'}>
          <button
            type="button"
            className="geo-flat"
            disabled={failed}
            aria-label={fallback && !failed ? '3D' : '2D'}
            onClick={() => flatMode(!flat)}
          >
            <span data-on={!fallback}>3D</span>
            <span data-on={fallback}>2D</span>
          </button>
          {fallback ? (
            <Plan {...props} />
          ) : (
            <Suspense fallback={loading()}>
              <Model
                {...props}
                floors={floors}
                showLevel={(i) => {
                  const f = floors.find((x) => x.level === i);
                  if (f) choose(f.id);
                }}
                failed={() => fail(true)}
              />
            </Suspense>
          )}
        </div>
      ) : (
        <p>{t('لم يُنشر مخطط لهذا الطابق.', 'No plan published for this floor.')}</p>
      )}
      <div className="geo-sheet">
        {!leg && (
          <>
            <h3>{t('اختر الطابق', 'Choose a floor')}</h3>
            <div className="geo-levels" ref={rail}>
              {!failed && (
                <button
                  aria-pressed={overview}
                  onClick={() => {
                    flatMode(false);
                    choose('');
                    if (id || initialFloor) location.hash = 'v-map';
                  }}
                >
                  {t('المجسّم', 'All floors')}
                </button>
              )}
              {floors.map((f) => (
                <button
                  key={f.id}
                  aria-pressed={shown === f.id}
                  onClick={() => {
                    if (id && selected?.floorId !== f.id) location.hash = 'v-map?floor=' + f.id;
                    else choose(f.id);
                  }}
                >
                  {n(f.name)}
                </button>
              ))}
            </div>
          </>
        )}
        <small>
          {failed
            ? t('تعذّر تشغيل العرض الثلاثي. يظهر المخطط الثنائي.', '3D unavailable. Showing the floor plan.')
            : t(
                'المخطط والمسار تقريبيان. تأكّد من اللوحات داخل المول.',
                'Approximate plan and route. Check signs inside the mall.',
              )}
        </small>
        {leg ? (
          <div className="geo-leg" aria-live="polite">
            <b>
              <bdi dir="ltr">
                {step + 1} / {trip.length}
              </bdi>{' '}
              ·{' '}
              {leg.transfer
                ? (leg.transfer === 'lift'
                    ? t('خذ المصعد إلى ', 'Take the lift to ')
                    : t('اصعد أو انزل الدرج إلى ', 'Take the stairs to ')) + floorName(trip[step + 1].floorId)
                : t('اتبع المسار إلى الوجهة', 'Follow the route to the destination')}
            </b>
            <div className="row">
              {step > 0 && (
                <button className="btn" onClick={() => setStep(step - 1)}>
                  {t('السابق', 'Previous')}
                </button>
              )}
              {step < trip.length - 1 && (
                <button className="btn" onClick={() => setStep(step + 1)}>
                  {t('التالي', 'Next')}
                </button>
              )}
              <button
                className="geo-chip"
                onClick={() => {
                  set([]);
                  setStep(0);
                }}
              >
                {t('إنهاء المسار', 'End route')}
              </button>
            </div>
          </div>
        ) : (
          <fieldset disabled={busy} className="geo-go">
            <label>
              {t('من', 'From')}
              <select
                className="inp"
                name="origin"
                value={origin}
                onChange={(e) => setManual(e.target.value)}
              >
                <option value="">{t('حدّد مكانك', 'Choose your location')}</option>
                {options}
              </select>
            </label>
            <label>
              {t('إلى', 'To')}
              <select
                className="inp"
                name="destination"
                disabled={!!stopId}
                value={target}
                onChange={(e) => {
                  const key = e.target.value;
                  const u = map.occupancy.find((x) => x.nodeId === key);
                  if (u) pick(u.id);
                  else {
                    to(key);
                    const p = places.find((x) => x.id === key);
                    if (p) {
                      choose(p.floorId);
                      if (id) location.hash = 'v-map?floor=' + p.floorId + '&place=' + key;
                    }
                  }
                }}
              >
                <option value="">{t('اختر الوجهة', 'Destination')}</option>
                {options}
              </select>
            </label>
            <label className="chk">
              <input type="checkbox" checked={lift} onChange={() => accessible(!lift)} />
              {t('تجنب الدرج', 'Avoid stairs')}
            </label>
            <button className="btn" disabled={!target || !origin || origin === target} onClick={start}>
              {t('اعرض الطريق', 'Show route')}
            </button>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}

export default function Directory({
  visit,
  toggle,
  finish,
  busy,
  error,
  expired,
  route,
}: {
  visit: Guest;
  toggle: () => void;
  finish: () => void;
  busy: boolean;
  error: string;
  expired: () => void;
  route: string;
}) {
  const base = '/visitor/' + visit.mallId;
  const j = useJourney(base, expired);
  const [manual, setManual] = useState('');
  const [q, search] = useState(''),
    [floorId, floor] = useState(''),
    [categoryId, category] = useState('');
  const [result, set] = useState<Results>();
  const [issue, fail] = useState('');
  const [count, refresh] = useState(0);
  const [pending, wait] = useState(false);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);
  const [cursor, more] = useState('');
  const [path, params] = route.split('?');
  const wallet = path === 'v-coupons' || path.startsWith('v-coupons/') || path.startsWith('v-cancel/');
  const support = path === 'v-support' || path.startsWith('v-support/') || path === 'v-inbox';
  const unread = useUnread(base);
  const front = !path || path === 'v-home';
  const home = front || path === 'v-privacy' || path === 'v-saved';
  const personal = usePersonal(base, home || path === 'v-stores', expired);
  const [offline, disconnected] = useState(!navigator.onLine);
  useEffect(() => {
    const lost = () => disconnected(true);
    const online = () => {
      disconnected(false);
      refresh((i) => i + 1);
    };
    window.addEventListener('offline', lost);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', online);
    };
  }, []);
  const planning = home || support || path === 'v-visit' || wallet;
  const assisting = path === 'v-agent' || path === 'v-chat';
  const shopping = path === 'v-catalog' || path.startsWith('v-catalog/');
  const touring = path === 'v-map' || path.startsWith('v-map/');
  const id = path.split('/')[1] ?? '';
  useEffect(() => {
    if (!touring) return;
    more('');
    refresh((i) => i + 1);
  }, [touring, id]);
  const wanted = path === 'v-stores' ? new URLSearchParams(params).get('category') : null;
  useEffect(() => {
    if (wanted === null) return;
    category(wanted);
    more('');
  }, [wanted]);
  const filters = new URLSearchParams({
    q,
    ...(floorId ? { floorId } : {}),
    ...(categoryId ? { categoryId } : {}),
  }).toString();
  useEffect(() => {
    const c = new AbortController();
    if (shopping || assisting || planning) {
      set(undefined);
      more('');
      return;
    }
    let boundary: number | undefined;
    const update = async () => {
      const started = performance.now();
      wait(true);
      try {
        const data = await api<Results>(
          base + '/directory?' + filters + (cursor ? '&cursor=' + cursor : ''),
          { signal: c.signal },
        );
        if (c.signal.aborted) return;
        fail('');
        if (data.nextAt !== null) {
          const delay = data.nextAt - data.asOf - (performance.now() - started);
          if (delay < 2147483647)
            boundary = window.setTimeout(
              () => {
                set(
                  (old) =>
                    old && {
                      ...old,
                      directory: old.directory.map((entry) => ({
                        ...entry,
                        hasCatalog: false,
                      })),
                    },
                );
                more('');
                refresh((v) => v + 1);
              },
              Math.max(75, delay + 5),
            );
        }
        set((old) => {
          // Keep the same object when no store moved, so the 3D model is not rebuilt.
          if (
            old?.map.id === data.map.id &&
            JSON.stringify(old.map.occupancy) === JSON.stringify(data.map.occupancy)
          )
            data.map.occupancy = old.map.occupancy;
          return cursor && old ? { ...data, directory: [...old.directory, ...data.directory] } : data;
        });
      } catch (e) {
        if (!c.signal.aborted) {
          if (e instanceof ApiFault && e.status === 401) expired();
          else if (e instanceof ApiFault && e.status === 409 && cursor) more('');
          else {
            if (e instanceof ApiFault && e.status === 404) set(undefined);
            fail(
              e instanceof ApiFault && e.status === 404
                ? t('الدليل غير منشور حاليًا.', 'The directory has not been published yet.')
                : errorText(e),
            );
          }
        }
      } finally {
        if (!c.signal.aborted) wait(false);
      }
    };
    // Debounce typing only. Navigation, paging and expiry refreshes are immediate.
    const timer = setTimeout(update, q && !cursor ? 180 : 0);
    return () => {
      clearTimeout(timer);
      clearTimeout(boundary);
      c.abort();
    };
  }, [base, filters, count, cursor, expired, shopping, assisting, planning, q]);
  useEffect(() => {
    const reload = () => {
      if (!document.hidden && (!cursor || route.startsWith('v-map'))) {
        more('');
        refresh((i) => i + 1);
      }
    };
    const tick = setInterval(reload, 60000);
    const events = typeof BroadcastChannel === 'function' ? new BroadcastChannel('icon.directory') : null;
    if (events)
      events.onmessage = (e) => {
        if (e.data === visit.mallId) {
          more('');
          refresh((i) => i + 1);
        }
      };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      events?.close();
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('focus', reload);
      clearInterval(tick);
    };
  }, [cursor, route, visit.mallId]);
  function reset() {
    more('');
    refresh((i) => i + 1);
  }
  const name = (key: string) => n(result?.floors.find((f) => f.id === key)?.name);
  const requested = new URLSearchParams(params);
  const stopId = touring ? requested.get('stop') : null;
  const outdated = !!(
    stopId &&
    result &&
    j.data?.version &&
    (j.data.version !== result.map.id || j.data.mapRevision !== result.map.revision)
  );
  useEffect(() => {
    if (outdated) refresh((i) => i + 1);
  }, [outdated]);
  const invalid =
    stopId &&
    (!j.next ||
      j.next.id !== stopId ||
      j.next.storeId !== id ||
      j.next.situation !== 'ready' ||
      j.next.quote?.nodeId !== result?.map.occupancy.find((x) => x.id === id)?.nodeId);
  const [origin, locate] = useState<{ stop: string; node: string }>();

  const stores = !assisting && !shopping && !planning;
  const tabs: [string, string, string, boolean][] = [
    ['home', t('الرئيسية', 'Home'), 'home', front],
    ['catalog', t('العروض', 'Offers'), 'tag', shopping],
    ['agent', t('المساعد', 'Assistant'), 'chat', assisting],
    ['stores', t('الدليل', 'Directory'), 'map', stores],
    ['coupons', t('كوبوناتي', 'Coupons'), 'ticket', wallet],
  ];
  return (
    <div className="v live" dir={getLang() === 'ar' ? 'rtl' : 'ltr'}>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {t('إلى المحتوى', 'Skip to content')}
      </a>
      <header className="vt">
        <a className="brand" href="#v-home">
          <Logo />
          <span>{visit.mallName}</span>
        </a>
        <nav className="vtop" aria-label={t('التنقل', 'Navigation')}>
          {tabs.map(([k, label, , on]) => (
            <a
              key={k}
              href={'#v-' + k}
              className={k === 'agent' ? 'ai' : ''}
              aria-current={on ? 'page' : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        <span className="end row v-icons">
          <button
            type="button"
            className="ib"
            aria-label={getLang() === 'ar' ? 'EN · English' : 'ع · العربية'}
            onClick={toggle}
          >
            {getLang() === 'ar' ? 'EN' : 'ع'}
          </button>
          <a
            className="ib"
            href="#v-saved"
            aria-label={t('المفضلة', 'Favourites')}
            aria-current={path === 'v-saved' ? 'page' : undefined}
          >
            <Icon k="heart" />
          </a>
          <a
            className="ib geo-help"
            href={unread ? '#v-inbox' : '#v-support'}
            aria-label={t('الدعم والإشعارات', 'Support and notifications')}
          >
            <StaffIcon name="support" size={22} />
            {unread > 0 && <span className="dot n">{unread}</span>}
          </a>
          <a
            className="ib"
            href="#v-privacy"
            aria-label={t('الإعدادات', 'Settings')}
            aria-current={path === 'v-privacy' ? 'page' : undefined}
          >
            <Icon k="cog" />
          </a>
        </span>
      </header>
      {offline && (
        <p role="status" className="banner" data-offline>
          {t(
            'انقطع الاتصال. قد تكون البيانات قديمة. لم نُعد إرسال أي عملية تلقائيًا.',
            'Offline. Data may be stale. No actions have been resubmitted.',
          )}
        </p>
      )}
      <main id="main" tabIndex={-1}>
        {(home || path === 'v-stores') && personal.issue && <div className="vw">{personal.issue}</div>}
        {front && (
          <>
            {j.active && (
              <div className="vw">
                <VisitLink j={j} />
              </div>
            )}
            <VisitorHome base={base} mallName={visit.mallName} model={personal} expired={expired} />
          </>
        )}
        {path === 'v-saved' && <Saved model={personal} />}
        {path === 'v-privacy' && (
          <Settings
            model={personal}
            toggle={toggle}
            clearedLocation={() => {
              setManual('');
              refresh((i) => i + 1);
            }}
          >
            <div>
              <div className="grow">
                <h3>{t('زيارتك', 'Your visit')}</h3>
                <p>{t('جلستك كزائر فعّالة.', 'Your guest session is active.')}</p>
              </div>
              <button className="btn" disabled={busy} onClick={finish}>
                {j.active ? t('خروج من الجلسة', 'Sign out of session') : t('إنهاء الزيارة', 'End visit')}
              </button>
            </div>
            <div>
              <h3 className="grow">{t('المساعدة', 'Help')}</h3>
              <a className="btn" href="#v-support">
                {t('الدعم', 'Support')}
              </a>
            </div>
            <div>
              <h3 className="grow">{t('تشتغل بالمول؟', 'Work at the mall?')}</h3>
              <a className="btn" href="#login">
                {t('دخول الموظفين', 'Staff login')}
              </a>
            </div>
          </Settings>
        )}
        {support ? (
          <Suspense fallback={loading()}>
            <Operations
              base={base}
              portal="v"
              key={path}
              ticket={id}
              view={path === 'v-inbox' ? 'inbox' : 'support'}
              sync={expired}
            />
          </Suspense>
        ) : wallet ? (
          <Suspense fallback={loading()}>
            <Wallet
              key={route}
              quantity={Number(requested.get('qty') ?? 1)}
              base={base}
              offer={id}
              cancel={path.startsWith('v-cancel/')}
              expired={expired}
            />
          </Suspense>
        ) : planning && !home ? (
          <JourneyPage j={j} />
        ) : (
          !home &&
          !assisting &&
          !touring &&
          j.active && (
            <div className="vw">
              <VisitLink j={j} />
            </div>
          )
        )}
        {(error || (!planning && !shopping && issue)) && (
          <div role="alert" className="vw v-alert">
            {error || issue}{' '}
            <button className="btn sm" onClick={reset}>
              {t('تحديث', 'Refresh')}
            </button>
          </div>
        )}
        {assisting && (
          <Suspense fallback={loading()}>
            <Agent key={base + getLang()} base={base} expired={expired} j={j} />
          </Suspense>
        )}
        {shopping && (
          <Suspense fallback={loading()}>
            <VisitorCatalog key={base + id} base={base} storeId={id} expired={expired} j={j} />
          </Suspense>
        )}
        {!planning && !assisting && !shopping && !result && !issue && loading()}
        {/* A failed refresh keeps the last directory and an active route on screen. */}
        {!planning &&
          !assisting &&
          !shopping &&
          result &&
          (touring ? (
            stopId && (!j.data || invalid) ? (
              <section className="visit-arrival">
                <p role="status">
                  {!j.data
                    ? j.issue || t('تحديث المسار…', 'Updating route…')
                    : t('تغيّرت المحطة. راجع خطتك للمتابعة.', 'Stop changed. Review your plan.')}
                </p>
                <a className="geo-chip" href="#v-visit">
                  {t('مراجعة الخطة', 'Review plan')}
                </a>
              </section>
            ) : (
              <MapScreen
                j={j}
                stopId={stopId}
                key={
                  route +
                  result.map.id +
                  result.location?.nodeId +
                  (stopId ? [j.active?.revision, j.data?.origin].join('/') : '')
                }
                data={result}
                manual={
                  stopId
                    ? origin?.stop === stopId
                      ? origin.node
                      : ''
                    : manual || requested.get('from') || ''
                }
                setManual={stopId ? (node) => locate({ stop: stopId, node }) : setManual}
                base={base}
                id={id}
                refresh={reset}
                initialFloor={requested.get('floor')}
                initialPlace={requested.get('place')}
              />
            )
          ) : (
            <section className="vw directory">
              <div className="row between v-title">
                <h1>{t('وين بدك تروح؟', 'Where to?')}</h1>
                <a className="btn dark" href="#v-map">
                  {t('خريطة المول', 'Mall map')}
                </a>
              </div>
              {result.location && (
                <p className="geo-here">
                  <Icon k="map" s={18} />
                  <span>
                    {result.location.arrival
                      ? t('آخر وصول مؤكد', 'Last confirmed arrival')
                      : t('موقع الرمز', 'QR location')}{' '}
                    · {name(result.location.floorId)} · {n(result.location.name)}
                  </span>
                </p>
              )}
              <div className="geo-filters">
                <label className="v-search">
                  <Icon k="search" />
                  <input
                    type="search"
                    placeholder={t('اسم محل أو نوعه', 'Find a store or category')}
                    aria-label={t('بحث', 'Search')}
                    maxLength={100}
                    value={q}
                    onChange={(e) => {
                      search(e.target.value);
                      more('');
                    }}
                  />
                </label>
                <div className="floor-tabs">
                  <div className="tabs" role="group" aria-label={t('الطابق', 'Floor')}>
                    {[{ id: '', name: { ar: 'كل الطوابق', en: 'All floors' } }, ...result.floors].map((f) => (
                      <button
                        type="button"
                        key={f.id}
                        aria-pressed={floorId === f.id}
                        onClick={() => {
                          floor(f.id);
                          more('');
                        }}
                      >
                        {n(f.name)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="floor-tabs">
                  <div className="tabs" role="group" aria-label={t('الفئة', 'Category')}>
                    {[{ id: '', name: { ar: 'كل الفئات', en: 'All categories' } }, ...result.categories].map(
                      (c) => (
                        <button
                          type="button"
                          key={c.id}
                          aria-pressed={categoryId === c.id}
                          onClick={() => {
                            category(c.id);
                            more('');
                          }}
                        >
                          {n(c.name)}
                        </button>
                      ),
                    )}
                  </div>
                </div>
              </div>
              <div className="row between">
                <span>
                  {t('عدد المحلات', 'Stores')}: {result.total}
                </span>
                {(q || categoryId || floorId) && (
                  <button
                    className="btn text sm"
                    onClick={() => {
                      search('');
                      category('');
                      floor('');
                      more('');
                    }}
                  >
                    {t('مسح الفلاتر', 'Clear filters')}
                  </button>
                )}
              </div>
              <div className="lines geo-list" aria-busy={pending}>
                {result.directory.map((s) => (
                  <StoreRow
                    key={s.id}
                    store={s}
                    floor={name(s.floorId)}
                    tone={s.categoryId}
                    heart={personal.button(s.id, s.name)}
                  >
                    <AddStop j={j} add={[{ source: 'directory', storeId: s.id }]} />
                  </StoreRow>
                ))}
              </div>
              {!result.total && (
                <div className="empty">
                  <h2 role="status">{t('لا توجد نتائج مطابقة.', 'No matching stores.')}</h2>
                </div>
              )}
              {result.nextCursor && (
                <button className="btn v-more" disabled={pending} onClick={() => more(result.nextCursor!)}>
                  {t('عرض المزيد', 'Load more')}
                </button>
              )}
            </section>
          ))}
      </main>
      <nav className="vn" aria-label={t('التنقل السفلي', 'Bottom navigation')}>
        {tabs.map(([k, label, icon, on]) => (
          <a
            key={k}
            href={'#v-' + k}
            className={k === 'agent' ? 'ai' : ''}
            aria-current={on ? 'page' : undefined}
          >
            <Icon k={icon} s={k === 'agent' ? 28 : 22} />
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
