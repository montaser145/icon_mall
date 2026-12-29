import { useVisitRoute } from '../../portals/Visit';
import { setSession } from '../../data/store';
import { Logo } from '../art';
import { MapIcon } from './MapIcon';
import { SheetGrip } from './SheetGrip';
import { FindPlace } from './FindPlace';
import { useEffect, useRef, useState } from 'react';
import { getLang, n, t } from '../../i18n';
import { RoutePanel, useTrip, type Travel } from './Navigation';
import { levelNames, demoServices } from './services';
import { Fav, useV } from '../../portals/visitorCards';
import { entitled, isOpen } from '../../domain/rules';
import { back, go, share, useKept } from '../kit';
import { type View } from './plan';
import { directory, tourLink, matches, type Destination } from './search';
import { slotFor } from './tenants';
import { createViewer } from './viewer';
import { TourMap } from './Map';
import './tour.css';

const initial: View = { level: -1, inside: false, place: '' };
type Screen = View & Travel & { flat?: boolean; routing?: boolean; query?: string };
export default function MallTour({ id = '', exit }: { id?: string; exit?: () => void }) {
  const { db, stores, offers, now, mall, v } = useV();
  const floors = levelNames();
  const [manual, setManual] = useState<string>();
  const [reset, setReset] = useState(0);
  const [fromAgent] = useKept('fromAgent', false);
  const directRoute = id.endsWith('-route');
  const tenants = stores.flatMap((s) => {
    const slot = slotFor(s);
    return slot
      ? [
          {
            place: '@' + s.id,
            title: n(s.name),
            level: slot.level,
            category: s.catId,
            offer: offers.some((o) => o.storeId === s.id) && entitled(db, s.id, 'profile', now),
            extra: s.name.en + ' ' + s.name.ar,
          },
        ]
      : [];
  });
  const destinations: Destination[] = [...directory, ...tenants, ...demoServices()];
  const link = 'v-tour-' + id.replace(/-route$/, '');
  const fromLink = id ? destinations.find((d) => tourLink(d.level, d.place) === link) : undefined;
  const labels = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    api = useRef<ReturnType<typeof createViewer> | null>(null);
  const [screen, setScreen] = useState<Screen>(
    () =>
      history.state?.mallScreen ??
      (fromLink ? { ...initial, level: fromLink.level, place: fromLink.place, routing: directRoute } : initial),
  );
  const previousMode = useRef({ inside: false, exterior: false });
  const [error, setError] = useState(false),
    [full, setFull] = useState(false),
    [listOpen, setListOpen] = useState(false);
  const { inside, exterior } = screen;
  const level = error ? Math.max(0, screen.level) : screen.level;
  const current = destinations.find((d) => d.level === level && d.place === screen.place);
  const place = current?.place || '',
    title = current?.title || '';
  const flat = error || !!screen.flat,
    routing = !!screen.routing && !!place;
  const visit=useVisitRoute(routing&&place.startsWith('@')?place.slice(1):'','v-tour-'+id);
  const navigating=routing&&!visit?.blocked;
  const trip = useTrip(screen, level, routing ? place : '', destinations, floors);
  const { current: routeLevel, path: routePoints } = trip;
  const keys = screen.query
    ? destinations.filter((d) => d.level === level && matches(d, screen.query!)).map((d) => d.place)
    : [];
  const keyList = JSON.stringify(keys);
  const exploded = !!screen.exploded && !flat;
  const tenant = stores.find((s) => '@' + s.id === place);
  const pro = tenant && entitled(db, tenant.id, 'profile', now);

  // Same-hash history keeps the app shell and WebGL context mounted during local Back/Forward.
  function move(next: Screen) {
    const save = (value: Screen) => history.pushState({ mallScreen: value, depth: (history.state?.depth || 0) + 1 }, '');
    if (next.place && screen.level !== next.level) save({ ...initial, level: next.level, flat: next.flat });
    const rank = (v: Screen) => (v.routing ? 3 : v.place ? 2 : v.level >= 0 ? 1 : 0);
    if (rank(next) > rank(screen)) save(next);
    else history.replaceState({ ...history.state, mallScreen: next }, '');
    setListOpen(false);
    if (next.place && !routing) setFull(false);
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
    // A visitor arriving from an assistant task should return directly to the conversation.
    if (!history.state?.mallScreen && fromLink && !fromAgent) {
      history.replaceState({ mallScreen: initial }, '');
      history.pushState({ mallScreen: { ...initial, level: fromLink.level }, depth: 1 }, '');
      const target = { ...initial, level: fromLink.level, place: fromLink.place };
      history.pushState({ mallScreen: target, depth: 2 }, '');
      if (directRoute) history.pushState({ mallScreen: { ...target, routing: true }, depth: 3 }, '');
    }
    const pop = (e: PopStateEvent) => {
      if (location.hash === '#v-tour' + (id ? '-' + id : '')) setScreen(e.state?.mallScreen ?? initial);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [id, fromLink, directRoute, fromAgent]);
  useEffect(() => {
    if (!full && !listOpen) return;
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setFull(false);
        setListOpen(false);
      }
    }
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [full, listOpen]);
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
    if (flat) return;
    previousMode.current = { inside, exterior: !!exterior };
    if (navigating) {
      api.current?.update(
        { ...initial, level: routeLevel },
        { points: routePoints, follow: !!screen.follow, replay: screen.replay || 0 },
      );
    } else
      api.current?.update(
        exterior ? { ...initial, exterior: true } : { level, place, inside, exploded, matches: JSON.parse(keyList) },
      );
  }, [
    level,
    place,
    inside,
    exterior,
    flat,
    error,
    exploded,
    keyList,
    navigating,
    routeLevel,
    routePoints,
    screen.follow,
    screen.replay,
  ]);
  const changeTrip = (data: Travel) => move({ ...screen, ...data, replay: (screen.replay || 0) + 1 });
  const endTrip = () => {
    setFull(false);
    if (fromAgent && !history.state?.depth) back('v-chat');
    else if (history.state?.depth) history.back();
    else move({ ...initial, level, place, flat });
  };
  const locate = () => {
    setReset((n) => n + 1);
    changeTrip({ arrive: false, follow: false });
  };
  const label = level < 0 ? t('كل الطوابق', 'All floors') : t('الطابق ' + floors[level], floors[level] + ' floor');
  const mode = exploded
    ? t('الطوابق', 'Floors')
    : exterior
      ? t('الواجهة', 'Exterior')
      : inside
        ? t('البهو', 'Atrium')
        : t('المجسّم', 'Model');
  const options = useRef<HTMLDialogElement>(null);
  const expand = full ? t('إنهاء ملء الشاشة', 'Exit full screen') : t('ملء الشاشة', 'Full screen');
  const buttons = [
    t('المجسّم', 'Model'),
    t('الواجهة', 'Exterior'),
    t('طوابق منفصلة', 'Exploded view'),
    t('داخل المول', 'Atrium'),
  ];
  const active = flat ? -1 : exterior ? 1 : exploded ? 2 : inside ? 3 : 0;
  const toDirectory = () => go('v-stores');
  const backStep = () => {
    if (full) setFull(false);
    else if (listOpen) setListOpen(false);
    else if (fromAgent && !history.state?.depth) back('v-chat');
    else if (history.state?.depth && !inside && !exterior && (place || (level >= 0 && !error))) history.back();
    else if (routing) move({ ...screen, routing: false });
    else if (place) choose(level, '', true);
    else if (inside || exterior || exploded) move({ ...initial, level });
    else if (level >= 0 && !error) move(initial);
    else if (!history.state?.depth && exit) exit();
    else toDirectory();
  };
  const setMode = (index: number) => {
    options.current?.close();
    move(index === 2 ? { ...initial, exploded: true } : { level, place, inside: index === 3, exterior: index === 1 });
  };
  const toggleMap = () => {
    if (routing) {
      if (error) setError(false);
      move({ ...screen, flat: !flat });
      return;
    }
    if (error) {
      setError(false);
      move({ ...screen, ...previousMode.current, flat: false, routing: false });
      return;
    }
    if (flat) move({ level, place, inside: false, query: screen.query });
    else
      move({
        ...screen,
        inside: false,
        exterior: false,
        exploded: false,
        flat: true,
        routing: false,
        level: Math.max(level, 0),
      });
  };
  const allPlaces = level < 0 || (error && screen.level < 0 && listOpen);
  const list = destinations.filter((d) => (allPlaces || d.level === level) && (!screen.query || matches(d, screen.query)));
  const all = () => {
    move({ ...initial, inside: inside && !flat, flat });
    if (flat) setListOpen(true);
  };
  const zoomTools = [
    ['in', t('تقريب', 'Zoom in')],
    ['out', t('إبعاد', 'Zoom out')],
    ['reset', t('إعادة ضبط الكاميرا', 'Reset camera')],
  ] as const;
  return (
    <section
      className={
        'mall-tour' +
        (routing ? ' navigating' : '') +
        (exploded ? ' exploded' : '') +
        (screen.query ? ' filtered' : '') +
        (full ? ' expanded' : '') +
        (flat ? ' flat' : '') +
        (place ? ' has-place' : '') +
        (listOpen ? ' list-open' : '')
      }
      aria-label={t('خريطة آيكون مول', 'Icon Mall map')}
    >
      {!routing && (
        <>
          <header className="tour-head">
            <button className="tour-back" aria-label={t('رجوع', 'Back')} onClick={backStep}>
              <MapIcon name="back" size={26} />
            </button>
            <h1>{t('خريطة المول', 'Mall map')}</h1>
            <button
              className="tour-brand"
              dir="ltr"
              aria-label={t('ICON AI · الرئيسية', 'ICON AI · Home')}
              onClick={() => go('v-home')}
            >
              ICON AI <Logo s={27} eye="#fff8f1" />
            </button>
          </header>
          <div className="tour-command">
            <FindPlace
              mapResults={(level, query) => move({ ...initial, level, flat: true, query })}
              floors={floors}
              destinations={destinations}
              choose={(l, p) => choose(l, p, true)}
              quick={(q, l) => move({ ...initial, level: l, query: q, flat })}
            />
            <button
              className="tour-options"
              aria-haspopup="dialog"
              aria-label={t('خيارات الخريطة', 'Map options')}
              onClick={() => options.current?.showModal()}
            >
              <MapIcon name="settings" size={24} />
            </button>
          </div>
        </>
      )}
      <dialog ref={options} className="tour-settings" aria-label={t('خيارات الخريطة', 'Map options')}>
        <header>
          <h2>{t('خيارات الخريطة', 'Map options')}</h2>
          <button aria-label={t('إغلاق', 'Close')} onClick={() => options.current?.close()}>
            <MapIcon name="close" />
          </button>
        </header>
        <div className="tour-modes">
          {buttons.map((name, i) => (
            <button key={i} disabled={error} aria-pressed={active === i} onClick={() => setMode(i)}>
              {name}
            </button>
          ))}
        </div>
        {!flat && (
          <>
            <div className="camera-actions">
              {(
                [
                  ['left', t('تدوير لليسار', 'Rotate left')],
                  ['right', t('تدوير لليمين', 'Rotate right')],
                  ['top', t('من الأعلى', 'Top view')],
                ] as const
              ).map(([a, name]) =>
                a === 'top' && inside ? null : (
                  <button
                    key={a}
                    data-action={a}
                    onClick={() => {
                      options.current?.close();
                      api.current?.act(a);
                    }}
                  >
                    {name}
                  </button>
                ),
              )}
            </div>
            <p className="tour-hint">
              {t(
                'اسحب للتدوير، واستخدم إصبعين للتقريب أو التحريك.',
                'Drag to rotate. Pinch or slide two fingers to zoom or pan.',
              )}
            </p>
          </>
        )}
        {mall.langs.includes('en') && mall.flags.english && (
          <button
            className="map-language"
            onClick={() => {
              options.current?.close();
              setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' });
            }}
          >
            {t('English', 'العربية')}
          </button>
        )}
        <p>{t('مجسّم ومسارات تجريبية حسب المخططات المتاحة.', 'Illustrative model and routes based on available plans.')}</p>
      </dialog>
      <div className={'tour-scene' + (inside && !flat ? ' in-hall' : '')}>
        <div className="scene-bar">
          <div className="tour-switch" dir="ltr">
            {['3D', '2D'].map((name, i) => (
              <button
                key={name}
                className={flat === (i === 0) ? 'map-toggle' : undefined}
                aria-pressed={flat === (i === 1)}
                onClick={() => {
                  if (flat === (i === 0)) toggleMap();
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {!routing && !flat && !inside && !exterior && !place && level < 0 && !exploded && (
            <button className="deck-toggle" onClick={() => setMode(2)}>
              <MapIcon name="layers" size={19} />
              {t('فصل الطوابق', 'Separate')}
            </button>
          )}
          {!flat && (inside || exterior || exploded) && (
            <button className="mode-name" onClick={() => setMode(0)}>
              {mode}
              <MapIcon name="close" size={16} />
            </button>
          )}
          <button
            className="tour-full"
            aria-label={expand}
            title={expand}
            aria-pressed={full}
            onClick={() => {
              setFull(!full);
              setListOpen(false);
            }}
          >
            <MapIcon name={full ? 'contract' : 'expand'} size={24} />
          </button>
        </div>
        {screen.query && !routing && (
          <button className="clear-map-filter" onClick={() => move({ ...screen, query: undefined })}>
            {t('مسح التصفية', 'Clear filter')} · {keys.length} <MapIcon name="close" size={16} />
          </button>
        )}
        {error && (
          <div className="tour-error" role="status">
            <span>{t('المخطط متاح، وتعذّر عرض 3D', '3D unavailable · Showing map')}</span>
            <button onClick={toggleMap}>{t('حاول ثانية', 'Retry')}</button>
          </div>
        )}
        {!error && (
          <div className="tour-stage" hidden={flat}>
            <canvas
              ref={canvas}
              role="img"
              aria-label={[mode, routing ? floors[trip.current] : label, !inside && title].filter(Boolean).join(' · ')}
            />
            <div ref={labels} className="tour-labels">
              {navigating && (
                <>
                  <span className="trail-stop" data-stop="start">
                    {trip.arrive
                      ? trip.transfer
                      : trip.origin === '0:gate'
                        ? t('المدخل', 'Entrance')
                        : t('أنت هنا', 'You are here')}
                  </span>
                  {trip.path.length > 1 && (
                    <span className="trail-stop" data-stop="end">
                      {trip.target}
                    </span>
                  )}
                </>
              )}
              {exploded &&
                floors.map((f, i) => (
                  <button
                    className="deck-tag"
                    data-deck={i}
                    key={i}
                    aria-label={(i || 'G') + ' · ' + f}
                    onClick={() => choose(i, '')}
                  >
                    {i || 'G'}
                  </button>
                ))}
              {level >= 0 &&
                !inside &&
                !exterior &&
                !place &&
                !routing &&
                destinations
                  .filter((d) => d.level === level && (!screen.query ? !d.facility : keys.includes(d.place)))
                  .map((d) => (
                    <button
                      key={d.place}
                      data-key={d.place}
                      title={d.title}
                      aria-label={d.title}
                      dir="auto"
                      hidden
                      onClick={() => choose(level, d.place)}
                    >
                      {d.title}
                    </button>
                  ))}
            </div>
            {place && !routing && !inside && !exterior && (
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
              {zoomTools.map(([a, name]) => (
                <button
                  key={a}
                  data-action={a}
                  aria-label={name}
                  title={name}
                  onClick={() => (routing && a === 'reset' ? changeTrip({ follow: false }) : api.current?.act(a))}
                >
                  <MapIcon name={a} size={a === 'reset' ? 24 : 21} />
                </button>
              ))}
            </div>
          </div>
        )}
        {flat && (
          <TourMap
            key={place + String(routing)}
            level={Math.max(level, 0)}
            place={place}
            destinations={destinations}
            floors={floors}
            query={screen.query}
            trip={navigating ? trip : undefined}
            reset={reset}
            choose={(l, p) => choose(l, p, true)}
          />
        )}
      </div>
      {routing ? (
        <RoutePanel
          visit={visit}
          trip={trip}
          points={destinations}
          floors={floors}
          change={changeTrip}
          end={endTrip}
          flat={flat}
          follow={screen.follow}
          locate={locate}
        />
      ) : (
        <div className="tour-sheet" hidden={full}>
          <SheetGrip details={!!place} open={listOpen} change={setListOpen} />
          <div className="floor-row" role="group" aria-label={t('اختر الطابق', 'Choose a floor')}>
            <button className="floor-all" aria-pressed={allPlaces} onClick={all}>
              {t('الكل', 'All')}
            </button>
            <div className="tour-levels">
              {floors.map((name, i) => (
                <button
                  key={i}
                  aria-label={(i || 'G') + ' · ' + name}
                  title={name}
                  aria-pressed={level === i && !allPlaces}
                  onClick={() =>
                    move({
                      inside: inside && !flat,
                      flat,
                      query: screen.query,
                      level: level === i && !flat ? -1 : i,
                      place: '',
                    })
                  }
                >
                  {i || 'G'}
                </button>
              ))}
            </div>
          </div>
          <div id="tour-floor-list" className="sheet-list" hidden={!listOpen || !!place}>
            {listOpen &&
              !place &&
              list.map((d) => (
                <button key={d.level + d.place} onClick={() => choose(d.level, d.place, true)}>
                  <bdi>{d.title}</bdi>
                  <span>{floors[d.level]}</span>
                </button>
              ))}
          </div>
          <div className="tour-detail" id="tour-detail" hidden={listOpen && !place} key={place}>
            <div className="tour-choices" aria-live="polite">
              {level >= 0 && (
                <>
                  {!inside || flat ? (
                    <select
                      aria-label={t('المحلات والمعالم', 'Stores and landmarks')}
                      dir="auto"
                      value={place}
                      onChange={(e) => choose(level, e.target.value, true)}
                    >
                      <option value="">{t('اختر وجهتك', 'Pick a place')}</option>
                      {destinations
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
                  <span
                    className="store-medallion"
                    aria-hidden="true"
                    style={{ background: pro ? tenant.color : undefined }}
                  >
                    {current?.facility ? '◇' : title.slice(0, 2).toUpperCase()}
                  </span>
                  <strong>
                    <bdi>{title}</bdi>
                  </strong>
                  {pro && mall.flags.favorites && (
                    <Fav kind="favStores" id={tenant.id} on={v.favStores.includes(tenant.id)} />
                  )}
                  <span>
                    {label}
                    {tenant ? ' · ' + tenant.unit : ''}
                  </span>
                </header>
                <div>
                  <button
                    className="route-action"
                    onClick={() => move({ ...initial, level, place, flat, routing: true, origin: manual })}
                  >
                    {t('كيف أوصل؟', 'Directions')}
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
                <button
                  className="set-here"
                  aria-pressed={manual === level + ':' + place}
                  onClick={() => setManual(manual === level + ':' + place ? undefined : level + ':' + place)}
                >
                  <MapIcon name="reset" size={17} />
                  {manual === level + ':' + place
                    ? t('أنت هنا · إلغاء', 'You are here · Clear')
                    : t('حدّد كنقطة بداية', 'Set as starting point')}
                </button>
                {current?.facility && <small>{t('موقع مرفق تجريبي', 'Simulated facility location')}</small>}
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
              <button onClick={toDirectory}>
                <MapIcon name="store" size={23} />
                {t('تصفّح دليل المحلات', 'Browse store directory')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
