import { outlines } from './outlines.ts';
import { unitKey } from './tenants.ts';

type XY = [number, number];
export const maps = outlines.map(({ base, units }, level) => {
  const xs = base.filter((_, i) => !(i % 2)),
    ys = base.filter((_, i) => i % 2);
  const x = Math.min(...xs),
    y = Math.min(...ys),
    w = Math.max(...xs) - x,
    h = Math.max(...ys) - y;
  return { base, x, y, w, h, units: units.map((u, i) => ({ ...u, key: unitKey(level, i, u.name) })) };
});
function within(p: number[], x: number, y: number) {
  let yes = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > y !== p[j + 1] > y && x < p[i] + ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1])) yes = !yes;
  }
  return yes;
}
// Used for offline graph generation and the isolated demo. Rasterize the supplied outlines once, then walk the main connected aisle network.
const cache = new Map<number, ReturnType<typeof grid>>();
function grid(level: number) {
  const f = maps[level],
    stride = 181,
    step = f.w / (stride - 1);
  const points = new Map<number, XY>();
  for (let row = 1; row * step < f.h; row++)
    for (let col = 1; col < stride - 1; col++) {
      const x = f.x + col * step,
        y = f.y + row * step;
      if (within(f.base, x, y) && !f.units.some((u) => within(u.p, x, y))) points.set(row * stride + col, [x, y]);
    }
  const walls = [f.base, ...f.units.map((u) => u.p)];
  function clear([x, y]: XY, [endX, endY]: XY) {
    const dx = endX - x,
      dy = endY - y;
    for (const wall of walls) {
      for (let i = 0, j = wall.length - 2; i < wall.length; j = i, i += 2) {
        const sx = wall[i] - wall[j],
          sy = wall[i + 1] - wall[j + 1],
          det = dx * sy - dy * sx;
        if (!det) continue;
        const a = wall[j] - x,
          b = wall[j + 1] - y;
        const t = (a * sy - b * sx) / det,
          u = (a * dy - b * dx) / det;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return false;
      }
    }
    return true;
  }
  // Two free cells can still be separated by a thin shop corner.
  const edges = new Map<number, number[]>();
  for (const n of points.keys()) edges.set(n, []);
  for (const [n, point] of points) {
    for (const k of [n + 1, n + stride]) {
      const other = points.get(k);
      if (other && clear(point, other)) {
        edges.get(n)!.push(k);
        edges.get(k)!.push(n);
      }
    }
  }
  const neighbors = (n: number) => edges.get(n)!;
  const seen = new Set<number>();
  let aisle: number[] = [];
  for (const i of points.keys()) {
    if (seen.has(i)) continue;
    const q = [i];
    seen.add(i);
    for (const n of q)
      for (const k of neighbors(n))
        if (!seen.has(k)) {
          seen.add(k);
          q.push(k);
        }
    if (q.length > aisle.length) aisle = q;
  }
  function nearest(key: string) {
    key = key.replace(/^!/, '');
    const u = key.startsWith('#') ? f.units[Number(key.slice(1))] : f.units.find((u) => u.key === key);
    const poly = u?.p;
    const anchor =
      u?.anchor ||
      (poly
        ? [0, 1].map((axis) => (poly.filter((_, i) => i % 2 === axis).reduce((a, b) => a + b, 0) * 2) / poly.length)
        : null);
    const hubs: Record<string, XY> = {
      lift: [0.4, 0.57],
      stairs: [0.73, 0.47],
      gate: [0.68, 0.86],
      service: [0.52, 0.6],
      west: [0.24, 0.58],
      wc: [0.82, 0.64],
      parking: [0.13, 0.56],
    };
    const [a, b] = hubs[key] || hubs.gate;
    const [x, y] = anchor || [f.x + a * f.w, f.y + b * f.h];
    let best = Infinity,
      index = aisle[0];
    for (const n of aisle) {
      const [px, py] = points.get(n)!;
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < best) {
        best = d;
        index = n;
      }
    }
    return index;
  }
  return { nearest, neighbors, points, clear };
}
export function walk(level: number, from: string, to: string) {
  if (!cache.has(level)) cache.set(level, grid(level));
  const { nearest, neighbors, points } = cache.get(level)!;
  const start = nearest(from),
    end = nearest(to);
  const queue = [start],
    prev = new Map([[start, -1]]);
  for (const i of queue) {
    if (i === end) break;
    for (const n of neighbors(i))
      if (!prev.has(n)) {
        prev.set(n, i);
        queue.push(n);
      }
  }
  const path: XY[] = [];
  for (let i = end; i !== -1; i = prev.get(i)!) path.push(points.get(i)!);
  return path.reverse();
}

// Identical plan to world transform for store geometry, pick targets and walking paths.
export function world(level: number, [x, y]: XY): XY {
  const f = maps[level],
    dx = (x - f.x) / f.w - 0.5;
  return [62.5 * dx, 88.75 * ((y - f.y - f.h / 2) / f.w + 0.092 * dx)];
}
export function waypoint(level: number, key: string) {
  return walk(level, key, key)[0];
}

// Remove grid stair-steps only when the entire shortcut stays in the same aisle.
export function routeLine(level: number, from: string, to: string) {
  const path = walk(level, from, to);
  const { clear } = cache.get(level)!;
  const line = [path[0]];
  for (let i = 0; i < path.length - 1;) {
    let end = path.length - 1;
    while (end > i + 1 && !clear(path[i], path[end])) end--;
    line.push(path[end]);
    i = end;
  }
  return line;
}
