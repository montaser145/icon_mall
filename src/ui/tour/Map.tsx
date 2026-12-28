import { t } from '../../i18n';
import { maps, waypoint } from './paths';
import { matches, type Destination } from './search';
import { PlanViewport } from './PlanViewport';
import type { Trip } from './Navigation';

export function TourMap({
  level,
  place,
  destinations,
  choose,
  floors,
  query,
  trip,
  reset,
}: {
  level: number;
  place: string;
  destinations: Destination[];
  choose: (l: number, p: string) => void;
  floors: string[];
  query?: string;
  trip?: Trip;
  reset: number;
}) {
  const routing = !!trip,
    current = trip?.current ?? level,
    map = maps[current],
    route = trip?.path ?? [];
  const stops = route.length > 1 ? [route[0], route.at(-1)!] : route;
  const title = (key: string) => destinations.find((d) => d.level === current && d.place === key)?.title;

  const results = query ? destinations.filter((d) => d.level === current && matches(d, query)) : [];
  const target = trip?.target ?? title(place);
  return (
    <div className="map-panel">
      {!routing && (
        <div className="map-title">
          <strong>{floors[current]}</strong>
          <bdi>
            {query
              ? t('نتائج هذا الطابق', 'On this floor') + ' · ' + results.length
              : target || t('اختر وجهتك', 'Pick a place')}
          </bdi>
        </div>
      )}
      <PlanViewport key={current + ':' + reset}>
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
              {stops.map(([x, y], i) => (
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
          {!routing &&
            destinations
              .filter((d) => d.level === current && d.facility && (d.place === place || results.includes(d)))
              .map((d) => {
                const [x, y] = waypoint(current, d.place);
                return (
                  <g key={d.place} onClick={() => choose(current, d.place)}>
                    <circle cx={x} cy={y} r={map.w * 0.033} fill="#57162a" stroke="white" strokeWidth="6" />
                    <text x={x} y={y} fontSize={map.w * 0.03} textAnchor="middle" dominantBaseline="middle" fill="white">
                      {
                        { '!lift': '↕', '!stairs': '▟', '!parking': 'P', '!wc': 'WC', '!gate': 'G', '!service': 'i' }[
                          d.place
                        ]
                      }
                    </text>
                  </g>
                );
              })}
          {route.length > 0 &&
            stops.map(([x, y], i) => (
              <text key={i} x={x} y={y} fontSize={map.w * 0.026} textAnchor="middle" dominantBaseline="middle" fill="white">
                {i ? '⚑' : '●'}
              </text>
            ))}
        </svg>
      </PlanViewport>
      {query && (
        <div className="mapped-results">
          {results.map((d) => (
            <button key={d.place} onClick={() => choose(level, d.place)}>
              {d.title}
            </button>
          ))}
        </div>
      )}
      {!routing && <small>{t('مخطط تجريبي تقريبي', 'Illustrative demo plan')}</small>}
    </div>
  );
}
