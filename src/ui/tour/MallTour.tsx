import { FindPlace } from './FindPlace';
import { useEffect, useRef, useState } from 'react';
import { getLang, n, t } from '../../i18n';
import { useV } from '../../portals/visitorCards';
import { entitled, isOpen } from '../../domain/rules';
import { go, share } from '../kit';
import { places, type View } from './plan';
import { directory, tourLink } from './search';
import { slotFor } from './tenants';
import { createViewer } from './viewer';
import { TourMap } from './Map';
import './tour.css';

const initial: View = { level: -1, inside: false, place: '' };
type Screen = View & { flat?: boolean; routing?: boolean; query?: string };
export default function MallTour({ id = '', exit }: { id?: string; exit?: () => void }) {
  const { db, stores, offers, now } = useV();
  const floors =
    getLang() === 'en'
      ? ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth']
      : ['الأرضي', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
  const tenants = stores.flatMap((s) => {
    const slot = slotFor(s);
    return slot ? [{ place: '@' + s.id, title: n(s.name), level: slot.level, extra: s.name.en + ' ' + s.name.ar }] : [];
  });
  const destinations = [...directory, ...tenants];
  const fromLink = destinations.find((d) => tourLink(d.level, d.place) === 'v-tour-' + id);
  const labels = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    api = useRef<ReturnType<typeof createViewer> | null>(null);
  const [screen, setScreen] = useState<Screen>(
    () => history.state?.mallScreen ?? (fromLink ? { ...initial, level: fromLink.level, place: fromLink.place } : initial),
  );
  const previousMode = useRef({ inside: false, exterior: false });
  const [error, setError] = useState(false),
    [full, setFull] = useState(false),
    [fold, setFold] = useState(false);
  const { inside, exterior } = screen;
  const level = error ? Math.max(0, screen.level) : screen.level;
  const current = destinations.find((d) => d.level === level && d.place === screen.place);
  const place = current?.place || '',
    title = current?.title || '';
  const flat = error || !!screen.flat,
    routing = !!screen.routing && !!place;
  const tenant = stores.find((s) => '@' + s.id === place);
  const pro = tenant && entitled(db, tenant.id, 'profile', now);

  // Same-hash history keeps the app shell and WebGL context mounted during local Back/Forward.
  function move(next: Screen) {
    const save = (value: Screen) => history.pushState({ mallScreen: value, depth: (history.state?.depth || 0) + 1 }, '');
    if (next.place && screen.level !== next.level) save({ ...initial, level: next.level, flat: next.flat });
    const rank = (v: Screen) => (v.routing ? 3 : v.place ? 2 : v.level >= 0 ? 1 : 0);
    if (rank(next) > rank(screen)) save(next);
    else history.replaceState({ ...history.state, mallScreen: next }, '');
    setScreen(next);
  }
  function choose(level: number, place: string, stayFlat = false) {
    move({ level, place, inside: false, flat: stayFlat && flat });
  }
  const onPick = useRef(choose);
  onPick.current = (l, p) => {
    if (!p || destinations.some((d) => d.place === p && d.level === l)) choose(l, p);
  };
  useEffect(() => {
    if (!history.state?.mallScreen && fromLink) {
      history.replaceState({ mallScreen: initial }, '');
      history.pushState({ mallScreen: { ...initial, level: fromLink.level }, depth: 1 }, '');
      history.pushState({ mallScreen: { ...initial, level: fromLink.level, place: fromLink.place }, depth: 2 }, '');
    }
    const pop = (e: PopStateEvent) => {
      if (location.hash === '#v-tour' + (id ? '-' + id : '')) setScreen(e.state?.mallScreen ?? initial);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [id, fromLink]);
  useEffect(() => {
    if (!full) return;
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setFull(false);
    }
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [full]);
  useEffect(() => {
    if (error || !canvas.current || !labels.current) return;
    try {
      api.current = createViewer(
        canvas.current,
        labels.current,
        (l, p) => onPick.current(l, p),
        () => setError(true),
      );
    } catch {
      setError(true);
    }
    return () => {
      api.current?.dispose();
      api.current = null;
    };
  }, [error]);
  useEffect(() => {
    if (!flat) previousMode.current = { inside, exterior: !!exterior };
    if (!flat) api.current?.update(exterior ? { ...initial, exterior: true } : { level, place, inside });
  }, [level, place, inside, exterior, flat, error]);
  const label = level < 0 ? t('كل الطوابق', 'All floors') : t('الطابق ' + floors[level], floors[level] + ' floor');
  const mode = exterior ? t('الواجهة', 'Exterior') : inside ? t('البهو', 'Atrium') : t('المجسّم', 'Model');
  const tools = [
    ['left', '↶', t('تدوير لليسار', 'Rotate left')],
    ['out', '−', t('إبعاد', 'Zoom out')],
    ['reset', '⟲', t('إعادة ضبط الكاميرا', 'Reset camera')],
    ['in', '+', t('تقريب', 'Zoom in')],
    ['right', '↷', t('تدوير لليمين', 'Rotate right')],
    ['top', '▤', t('من الأعلى', 'Top view')],
  ];
  const expand = full ? t('إنهاء ملء الشاشة', 'Exit full screen') : t('ملء الشاشة', 'Full screen');
  const buttons = [t('المجسّم', 'Model'), t('الواجهة', 'Exterior'), t('داخل المول', 'Atrium')];
  const active = flat ? -1 : exterior ? 1 : inside ? 2 : 0;
  const showPlan = () =>
    move({ ...screen, inside: false, exterior: false, flat: true, routing: false, level: Math.max(level, 0) });
  return (
    <section
      className={'mall-tour' + (full ? ' expanded' : '') + (fold ? ' folded' : '') + (flat ? ' flat' : '')}
      aria-label={t('جولة آيكون مول', 'Icon Mall tour')}
    >
      <div className="tour-head">
        <div className="tour-modes">
          {buttons.map((name, i) => (
            <button
              key={i}
              disabled={error}
              aria-pressed={active === i}
              onClick={() => {
                if (active !== i) move({ place, level, inside: i === 2, exterior: i === 1 });
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="map-toggle"
          onClick={flat ? () => move({ level, place, inside: false }) : showPlan}
          disabled={error}
          aria-pressed={flat}
        >
          {flat && !error ? '3D' : '2D'}
        </button>
        <button
          className="tour-full"
          aria-label={expand}
          title={expand}
          aria-pressed={full}
          onClick={() => {
            setFull(!full);
            setFold(innerWidth < 342);
          }}
        >
          {full ? '×' : '⛶'}
        </button>
      </div>
      <div className="tour-command">
        <FindPlace
          mapResults={(level, query) => move({ ...initial, level, flat: true, query })}
          floors={floors}
          destinations={destinations}
          choose={choose}
        />
        <span className="tour-hint">
          {flat
            ? routing
              ? t('مسار تجريبي', 'Demo route')
              : t('اختر وجهتك', 'Pick a place')
            : t('اسحب للتدوير · قرّب بإصبعين', 'Drag to rotate · Pinch to zoom')}
        </span>
      </div>
      {error && (
        <div className="tour-error" role="status">
          <span>{t('نعرض المخطط لتعذّر تشغيل 3D', '3D unavailable · Showing map')}</span>
          <button
            onClick={() => {
              setError(false);
              move({ ...screen, ...previousMode.current, flat: false, routing: false });
            }}
          >
            {t('حاول ثانية', 'Retry')}
          </button>
        </div>
      )}
      {!error && (
        <div className="tour-stage" hidden={flat}>
          <canvas ref={canvas} role="img" aria-label={[mode, label, !inside && title].filter(Boolean).join(' · ')} />
          <div ref={labels} className="tour-labels">
            {level >= 0 &&
              !inside &&
              !exterior &&
              !place &&
              destinations
                .filter((d) => d.level === level)
                .map((d) => (
                  <button key={d.place} data-key={d.place} dir="auto" hidden onClick={() => choose(level, d.place)}>
                    {d.title}
                  </button>
                ))}
          </div>
          {place && !inside && !exterior && (
            <button
              className="tour-pin"
              dir="auto"
              onClick={() => choose(level, '')}
              aria-label={t('إلغاء اختيار ', 'Clear selection ') + title}
            >
              {title} ×
            </button>
          )}
          <div className="tour-tools" dir="ltr">
            {tools.map(([a, s, name]) =>
              a === 'top' && inside ? null : (
                <button key={a} data-action={a} aria-label={name} title={name} onClick={() => api.current?.act(a)}>
                  {s}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      {flat && (
        <TourMap
          key={place + String(routing)}
          level={Math.max(0, level)}
          place={place}
          destinations={destinations}
          floors={floors}
          query={screen.query}
          routing={routing}
          choose={(l, p) => choose(l, p, true)}
        />
      )}
      <div className="tour-rail">
        <button className="fold" aria-expanded={!fold} onClick={() => setFold(!fold)}>
          {fold ? t('الطوابق', 'Floors') : t('إخفاء', 'Hide')}
        </button>
        <div className="tour-levels" role="group" aria-label={t('اختر طابقاً', 'Choose a floor')}>
          {floors.map((name, i) => (
            <button
              key={i}
              aria-pressed={level === i}
              onClick={() =>
                move({ inside: inside && !flat, flat, query: screen.query, level: level === i && !flat ? -1 : i, place: '' })
              }
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="tour-detail">
        <div className="tour-choices" aria-live="polite">
          {level >= 0 && (
            <>
              {!error && (
                <button onClick={() => move({ ...initial, inside: inside && !flat })}>
                  {t('كل الطوابق', 'All floors')}
                </button>
              )}
              {!inside || flat ? (
                <select
                  aria-label={t('المحلات والمعالم', 'Stores and landmarks')}
                  dir="auto"
                  value={place}
                  onChange={(e) => choose(level, e.target.value, true)}
                >
                  <option value="">{t('اختر وجهتك', 'Pick a place')}</option>
                  {places[level].map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                  {tenants
                    .filter((d) => d.level === level)
                    .map((d) => (
                      <option key={d.place} value={d.place}>
                        {d.title}
                      </option>
                    ))}
                </select>
              ) : (
                <button onClick={() => choose(level, place)}>{t('محلات الطابق', 'Floor stores')}</button>
              )}
            </>
          )}
        </div>
        {place && (
          <section className="tour-card">
            <header>
              <strong>
                <bdi>{title}</bdi>
              </strong>
              <span>{label}</span>
            </header>
            <div>
              <button
                className="route-action"
                onClick={() => move({ level, place, inside: false, flat: true, routing: !routing })}
              >
                {routing ? t('إنهاء المسار', 'End route') : t('كيف أوصل؟', 'Directions')}
              </button>
              <button
                onClick={() => {
                  setFull(false);
                  share(title, tourLink(level, place));
                }}
              >
                {t('شارك الموقع', 'Share location')}
              </button>
            </div>
            {tenant && pro && (
              <div className="tour-profile">
                <p>
                  {isOpen(tenant, now) ? t('مفتوح الآن', 'Open now') : t('مغلق الآن', 'Closed now')} ·{' '}
                  <bdi>
                    {tenant.hours.open}–{tenant.hours.close}
                  </bdi>{' '}
                  · {t('الجمعة', 'Fri')}{' '}
                  <bdi>
                    {tenant.hours.friOpen}–{tenant.hours.friClose}
                  </bdi>
                </p>
                {offers
                  .filter((o) => o.storeId === tenant.id)
                  .map((o) => (
                    <button key={o.id} onClick={() => go('v-offer-' + o.id)}>
                      {n(o.title)}
                    </button>
                  ))}
                <button onClick={() => go('v-store-' + tenant.id)}>{t('صفحة المحل', 'Store page')}</button>
              </div>
            )}
          </section>
        )}
        <div className="tour-foot">
          <small>{t('تصوّر تقريبي حسب المخططات المتاحة', 'Illustrative model based on available plans')}</small>
          {exit && (
            <button onClick={() => (history.state?.depth ? go('v-stores') : exit())}>
              {t('رجوع للدليل', 'Back to directory')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
