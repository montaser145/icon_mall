import type {useVisitRoute} from '../../portals/Visit';
import { useMemo } from 'react';
import { visitorSpot } from '../../domain/selectors';
import { t, n } from '../../i18n';
import { useV } from '../../portals/visitorCards';
import { routeLine } from './paths';
import type { Destination } from './search';
import { MapIcon } from './MapIcon';

export type Travel = { origin?: string; via?: string; arrive?: boolean; follow?: boolean; replay?: number };
const qrPoints: Record<string, string> = { q1: 'gate', q2: 'service', q3: 'lift', q4: 'west', q5: 'lift' };
export function useTrip(state: Travel, level: number, place: string, points: Destination[], floors: string[]) {
  const { db, v, mall } = useV(),
    spot = visitorSpot(db, v),
    loc = v.loc;
  const floor = db.floors.find((f) => f.mallId === mall.id && f.id === spot?.floorId);
  // Unmapped demo units have no exact point. Preserve the floor and explicitly
  // start at its lift instead of silently routing from the main entrance.
  const key = loc?.kind === 'store' && points.some(d => d.level === floor?.level && d.place === '@' + loc.id)
    ? '@' + loc.id
    : loc?.kind === 'qr' && db.qrs.some(q => q.enabled && q.mallId === mall.id && q.id === loc.id)
      ? qrPoints[loc.id]
      : loc?.kind === 'entrance' && db.entrances.some(e => e.id === loc.id && e.mallId === mall.id && e.open)
        ? loc.id === 'en2' ? 'parking' : loc.id === 'en1' ? 'gate' : undefined
        : loc?.kind === 'floor' ? 'lift' : undefined;
  const here = floor && spot && floors[floor.level] && loc && (loc.kind !== 'qr' || key)
    ? { level: floor.level, key: key ?? 'lift', name: n(spot.label) + (!key || loc.kind === 'floor' ? t(' · عند المصعد',' · By the lift') : '') }
    : null;
  const chosen = points.find((d) => d.level + ':' + d.place === state.origin);
  const anchor = (!state.origin || state.origin === 'here') && here ? here : null;
  const origin = chosen?.place === '!gate' ? '0:gate' : anchor ? 'here' : chosen ? state.origin! : '0:gate',
    start = anchor?.level ?? chosen?.level ?? 0;
  const source = anchor?.key ?? chosen?.place ?? 'gate',
    via = state.via || 'lift',
    cross = start !== level;
  const arrive = cross && !!state.arrive,
    current = arrive ? level : start;
  const transfer = via === 'lift' ? t('المصعد', 'Elevator') : t('الدرج', 'Stairs');
  const from = arrive ? via : source,
    to = cross && !arrive ? via : place;
  const path = useMemo(() => (place ? routeLine(current, from, to) : []), [current, from, to, place]);
  const title = points.find((d) => d.level === level && d.place === place)?.title || '';
  const target = cross && !arrive ? transfer : title;
  const status =
    path.length === 1
      ? cross && !arrive
        ? t('أنت عند نقطة الانتقال', 'At the transfer point')
        : t('أنت عند نقطة الوصول', 'At the arrival point')
      : cross && !arrive
        ? t(
            'توجّه إلى ' + transfer + ' ثم انتقل إلى ' + floors[level],
            'Take the ' + transfer.toLowerCase() + ' to ' + floors[level],
          )
        : t('اتبع الخط إلى ' + title, 'Follow the line to ' + title);
  return { place, here, origin, start, via, cross, arrive, current, level, path, target, title, status, transfer };
}
export type Trip = ReturnType<typeof useTrip>;
export function RoutePanel({
  visit,
  trip: r,
  points,
  floors,
  change,
  end,
  flat,
  follow,
  locate,
}: {
  visit:ReturnType<typeof useVisitRoute>;
  trip: Trip;
  points: Destination[];
  floors: string[];
  change: (p: Travel) => void;
  end: () => void;
  flat: boolean;
  follow?: boolean;
  locate: () => void;
}) {
  if(visit?.blocked)return <section className="route-panel">{visit.rail}<button className="route-action" onClick={end}>{t('إنهاء المسار','End route')}</button></section>;
  const fields=(
        <div className="route-fields">
          <label>
            <span>{t('من', 'From')}</span>
            <select value={r.origin} onChange={(e) => change({ origin: e.target.value, arrive: false })}>
              {r.here && <option value="here">{r.here.name}</option>}
              <option value="0:gate">{t('المدخل الرئيسي', 'Main entrance')}</option>
              {floors.map((f, i) => (
                <optgroup key={f} label={f}>
                  {points
                    .filter((d) => d.level === i && d.place !== '!gate')
                    .map((d) => (
                      <option key={d.place} value={i + ':' + d.place}>
                        {f} · {d.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          {r.cross && (
            <label>
              <span>{t('عبر', 'Via')}</span>
              <select value={r.via} onChange={(e) => change({ via: e.target.value, arrive: false })}>
                <option value="lift">{t('المصعد', 'Elevator')}</option>
                <option value="stairs">{t('الدرج', 'Stairs')}</option>
              </select>
            </label>
          )}
          <button className="locate-start" aria-label={t('العودة لنقطة البداية', 'Return to start')} onClick={locate}>
            <MapIcon name="reset" />
          </button>
        </div>
  );
  return (
    <section className="route-panel">
      {visit?.rail}
      <div className="map-title">
        <strong>
          {r.cross ? (r.arrive ? '2/2' : '1/2') + ' · ' : ''}
          {floors[r.current]}
        </strong>
        <bdi>
          {r.cross && !r.arrive ? r.transfer + ' · ' : ''}
          {r.title}
        </bdi>
        <button className="route-action" onClick={end}>
          {t('إنهاء المسار', 'End route')}
        </button>
      </div>
      <div className="map-form">
        {visit?<details className="visit-settings">
          <summary>{t('نقطة البداية وخيارات الطريق','Starting point and route options')}</summary>
          {fields}
          <button className="route-action" onClick={end}>{t('إنهاء المسار','End route')}</button>
        </details>:fields}
        <p role="status">{r.status}</p>
        <div className="route-buttons">
          {visit&&(!r.cross||r.arrive)&&<button className="route-action visit-arrive" onClick={visit.arrive}>{t('وصلت','Arrived')}</button>}
          {r.cross && (
            <button className="route-step" onClick={() => change({ arrive: !r.arrive })}>
              {r.arrive ? t('اعرض البداية', 'View start') : t('اعرض الوصول', 'View arrival')} ·{' '}
              {floors[r.arrive ? r.start : r.level]}
            </button>
          )}
          {!flat && r.path.length > 1 && (
            <>
              <button className="follow-route" aria-pressed={!!follow} onClick={() => change({ follow: !follow })}>
                {follow ? t('نظرة عامة', 'Overview') : t('تتبّع', 'Follow')}
              </button>
              <button
                aria-label={t('أعد الرحلة', 'Replay route')}
                className="replay-route"
                onClick={() => change({ arrive: false })}
              >
                ↻
              </button>
            </>
          )}
        </div>
      </div>
      <small>{t('مسار تجريبي · نقطة البداية ثابتة', 'Demo route · Fixed starting point')}</small>
    </section>
  );
}
