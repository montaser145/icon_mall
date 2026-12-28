import { useMemo, useState } from 'react';
import { t, n } from '../../i18n';
import { visitorSpot } from '../../domain/selectors';
import { useV } from '../../portals/visitorCards';
import { maps, walk } from './paths';
import { matches, type Destination } from './search';

export function TourMap({
  level,
  place,
  destinations,
  choose,
  floors,
  query,
  routing,
}: {
  level: number;
  place: string;
  destinations: Destination[];
  choose: (l: number, p: string) => void;
  floors: string[];
  query?: string;
  routing: boolean;
}) {
  const { db, v, mall } = useV();
  const spot = visitorSpot(db, v);
  const floor = db.floors.find((f) => f.id === spot?.floorId && f.mallId === mall.id);
  const loc = v.loc;
  const valid =
    floor &&
    maps[floor.level] &&
    (loc?.kind !== 'qr' || db.qrs.some((q) => q.id === loc.id && q.mallId === mall.id && q.enabled));
  const [origin, setOrigin] = useState(valid ? 'here' : '0:gate');
  const [via, setVia] = useState('lift');
  const [arrive, setArrive] = useState(false);
  const here = origin === 'here' && valid;
  const start = here ? floor.level : Number(origin.split(':')[0]) || 0;
  const source = here
    ? loc?.kind === 'store' && destinations.some((d) => d.place === '@' + loc.id)
      ? '@' + loc.id
      : loc?.kind === 'qr'
        ? ({ q1: 'gate', q2: 'service', q3: 'lift', q4: 'west', q5: 'lift' } as Record<string, string>)[loc.id] || 'gate'
        : 'gate'
    : origin.split(':')[1] || 'gate';
  const cross = routing && start !== level;
  const current = cross && !arrive ? start : Math.max(0, level);
  const map = maps[current];
  const route = useMemo(
    () => (routing ? walk(current, cross && arrive ? via : source, cross && !arrive ? via : place) : []),
    [current, via, arrive, source, place, cross, routing],
  );
  const title = (key: string) => destinations.find((d) => d.level === current && d.place === key)?.title;
  const transfer = via === 'lift' ? t('المصعد', 'Elevator') : t('الدرج', 'Stairs');
  const results = query ? destinations.filter((d) => d.level === current && matches(d, query)) : [];
  const target = cross && !arrive ? transfer : title(place);
  return (
    <div className="map-panel">
      <div className="map-title">
        <strong>{floors[current]}</strong>
        <bdi>
          {query
            ? t('نتائج هذا الطابق', 'On this floor') + ' · ' + results.length
            : target || t('اختر وجهتك', 'Pick a place')}
        </bdi>
      </div>
      <svg
        className="tour-map"
        role="img"
        aria-label={floors[current] + ' ' + (target || '')}
        viewBox={[map.x - 36, map.y - 40, map.w + 72, map.h + 90].join(' ')}
      >
        <polygon points={map.base.join(' ')} fill="#fffdf4" stroke="#c89362" strokeWidth="6" />
        {map.units.map((u, i) => {
          const label = title(u.key);
          return (
            <polygon
              key={i}
              points={u.p.join(' ')}
              data-match={(query && results.some((d) => d.place === u.key)) || undefined}
              fill={
                query
                  ? results.some((d) => d.place === u.key)
                    ? '#d63524'
                    : '#efdcca'
                  : u.key && u.key === place && current === level
                    ? '#df361b'
                    : u.kind === 3
                      ? '#96c9c4'
                      : label
                        ? ['#efaaa3', '#f6c0a1', '#df8d98'][i % 3]
                        : '#e4d7c6'
              }
              stroke="#fff9eb"
              strokeWidth="5"
              style={{ cursor: label && !routing ? 'pointer' : 'default' }}
              onClick={() => {
                if (label && !routing) choose(current, u.key);
              }}
            >
              {label && <title>{label}</title>}
            </polygon>
          );
        })}
        {!routing &&
          map.units.map((u) => {
            const name = title(u.key);
            if (!name) return null;
            const axis = (axis: number) => u.p.filter((_, i) => i % 2 === axis);
            const xs = axis(0),
              ys = axis(1);
            const size = map.w * 0.034,
              width = Math.max(...xs) - Math.min(...xs);
            const [x, y] = u.anchor || [xs.reduce((a, b) => a + b) / xs.length, ys.reduce((a, b) => a + b) / ys.length];
            if (u.key === place)
              return (
                <circle
                  key={u.key}
                  cx={x}
                  cy={y}
                  r={size * 0.48}
                  fill="white"
                  stroke="#8f2425"
                  strokeWidth={size * 0.15}
                  pointerEvents="none"
                />
              );
            if (width < name.length * size * 0.61) return null;
            return (
              <text
                key={u.key}
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="middle"
                direction="ltr"
                pointerEvents="none"
                fontSize={size}
                fontWeight="bold"
                fill="#4b0d22"
              >
                {name}
              </text>
            );
          })}
        {route.length > 0 && (
          <g strokeLinecap="round" strokeLinejoin="round">
            <polyline points={route.join(' ')} fill="none" stroke="white" strokeWidth="18" />
            <polyline className="tour-walk" points={route.join(' ')} fill="none" stroke="#53162f" strokeWidth="12" />
            {[route[0], route.at(-1)!].map(([x, y], i) => (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={map.w * 0.018}
                stroke="white"
                strokeWidth="7"
                fill={i ? '#de391b' : '#196955'}
              />
            ))}
          </g>
        )}
      </svg>
      {query && (
        <div className="mapped-results">
          {results.map((d) => (
            <button key={d.place} onClick={() => choose(level, d.place)}>
              {d.title}
            </button>
          ))}
        </div>
      )}
      {routing && (
        <div className="map-form">
          <label>
            {t('من', 'From')}
            <select
              value={origin}
              onChange={(e) => {
                setOrigin(e.target.value);
                setArrive(false);
              }}
            >
              {valid && <option value="here">{n(spot!.label)}</option>}
              <option value="0:gate">{t('المدخل الرئيسي', 'Main entrance')}</option>
              {floors.map((f, l) => (
                <optgroup key={f} label={f}>
                  {destinations
                    .filter((d) => d.level === l)
                    .map((d) => (
                      <option key={d.place} value={l + ':' + d.place}>
                        {f} · {d.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          {cross && (
            <label>
              {t('عبر', 'Via')}
              <select value={via} onChange={(e) => setVia(e.target.value)}>
                <option value="lift">{t('المصعد', 'Elevator')}</option>
                <option value="stairs">{t('الدرج', 'Stairs')}</option>
              </select>
            </label>
          )}
          <p role="status">
            {route.length === 1
              ? cross && !arrive
                ? t('أنت عند نقطة الانتقال', 'At the transfer point')
                : t('أنت عند نقطة الوصول', 'At the arrival point')
              : t('اتبع المسار من الأخضر إلى الأحمر', 'Follow green to red')}
            {cross && ' · ' + transfer + ' · ' + floors[level]}
          </p>
          {cross && (
            <button className="route-step" onClick={() => setArrive(!arrive)}>
              {arrive ? t('اعرض البداية', 'View start') : t('اعرض الوصول', 'View arrival')} ·{' '}
              {floors[arrive ? start : level]}
            </button>
          )}
        </div>
      )}
      <small>{t('مخطط ومسارات تجريبية تقريبية', 'Illustrative plan and demo routes')}</small>
    </div>
  );
}
