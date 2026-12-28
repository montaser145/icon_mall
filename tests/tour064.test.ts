import { slots } from '../src/ui/tour/tenants';
import { expect, it } from 'vitest';
import { askedPlace, directory, matches, tourLink } from '../src/ui/tour/search';
import { demoServices, levelNames } from '../src/ui/tour/services';
import { maps, walk, routeLine, waypoint, world } from '../src/ui/tour/paths';
import { buildTrail } from '../src/ui/tour/trail';

it('recognises location questions without turning an offer or a category into a recommendation', () => {
  for (const q of ['وين بلاقي بيتزا؟', 'وين بلاقي مطعم بيتزا؟', 'where can I find pizza?']) {
    expect(directory.filter((x) => matches(x, q)).map((x) => x.place)).toEqual(['Pizza']);
  }
  expect(askedPlace('وين مطعم KFC؟ وكيف بوصل له من مكاني؟')?.place).toBe('KFC');
  for (const q of ['اقترح مطعم بيتزا', 'عروض كنتاكي', 'وين بلاقي بيتزا؟']) expect(askedPlace(q)).toBeUndefined();
  expect(directory.some((x) => matches(x, '@offers'))).toBe(false);
});
it('provides separate service points and unique links across all six floors', () => {
  const services = demoServices();
  expect(levelNames()).toHaveLength(6);
  expect(services).toHaveLength(21);
  const all = [...directory, ...services];
  expect(new Set(all.map((d) => tourLink(d.level, d.place))).size).toBe(all.length);
  for (const d of services) {
    expect(matches(d, '@services')).toBe(true);
    expect(world(d.level, waypoint(d.level, d.place)).every(Number.isFinite)).toBe(true);
    expect(waypoint(d.level, d.place)).toEqual(waypoint(d.level, d.place.slice(1)));
  }
});
it('preserves both endpoints and stays outside shop interiors on all floors', () => {
  for (const d of [...directory, ...demoServices(), ...slots.map((s) => ({ place: '@' + s.id, level: s.level }))]) {
    for (const via of ['stairs', 'lift']) {
      const path = walk(d.level, via, d.place),
        line = routeLine(d.level, via, d.place);
      expect(line[0]).toEqual(path[0]);
      expect(line.at(-1)).toEqual(path.at(-1));
      const f = maps[d.level];
      for (let k = 1; k < line.length; k++) {
        const [x, y] = line[k - 1],
          [a, b] = line[k];
        const steps = Math.ceil((Math.hypot(x - a, y - b) * 360) / f.w);
        for (let j = 1; j < steps; j++) {
          const u = x + ((a - x) * j) / steps,
            v = y + ((b - y) * j) / steps;
          const contains = (p: number[]) => {
            let inside = false;
            for (let i = 0, h = p.length - 2; i < p.length; h = i, i += 2) {
              if (p[i] > u !== p[h] > u && v < ((p[h + 1] - p[i + 1]) * (u - p[i])) / (p[h] - p[i]) + p[i + 1])
                inside = !inside;
            }
            return inside;
          };
          if (!contains(f.base) || f.units.some((unit) => contains(unit.p))) throw Error([d.place, via, k].join(' '));
        }
      }
    }
  }
});
it('moves the 3D marker and releases geometry for normal and zero-length trips', () => {
  for (const to of ['KFC', 'lift']) {
    const points = routeLine(5, 'lift', to);
    const trail = buildTrail(5, 20, { points, follow: true, replay: 0 });
    expect(trail.move(0)).toEqual(trail.start);
    const half = trail.move(0.5);
    expect(half.toArray().every(Number.isFinite)).toBe(true);
    if (to === 'KFC') expect(half.distanceTo(trail.start)).toBeGreaterThan(0);
    expect(trail.move(1)).toEqual(trail.end);
    let freed = 0;
    for (const mesh of trail.group.children)
      if ('geometry' in mesh) (mesh as import('three').Mesh).geometry.addEventListener('dispose', () => freed++);
    trail.dispose();
    expect(freed).toBe(trail.group.children.length);
  }
});
