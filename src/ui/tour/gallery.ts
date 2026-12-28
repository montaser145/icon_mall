import { unitKey } from './tenants';
import * as T from 'three';
import { outlines } from './outlines';
import { banner, labels } from './textures';

type Point = [number, number, number];
type Polygon = T.Vector2[];
type Tools = {
  start: (group: T.Group) => void;
  finish: () => void;
  add: (geometry: T.BufferGeometry, color: string, key?: 'stone' | 'window' | 'light' | 'tile') => void;
  block: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    key?: 'stone' | 'light',
    angle?: number,
  ) => void;
  front: (x: number, z: number, width: number, yaw: number, index: number, height: number) => void;
  quad: (a: Point, b: Point, c: Point, d: Point, color: string, key?: 'stone' | 'light' | 'glass') => void;
  rod: (a: Point, b: Point, r: number, color: string, key?: 'stone' | 'light') => void;
  plant: (x: number, z: number, size: number, palm?: boolean) => void;
  shadow: (x: number, z: number, w: number, d: number, y?: number) => void;
  hitMat: T.Material;
};
const cream = '#fff3db',
  wine = '#540f23',
  white = '#fffbec';
const colors = ['#a13843', '#e85729', '#176363', '#a55337', '#c46b7d', '#396c76', '#681a38', '#d58e36', '#398373'];
const center = (p: Polygon) => p.reduce((c, v) => c.add(v), new T.Vector2()).divideScalar(p.length);
const scale = (p: Polygon, x: number, z: number, c = center(p)) =>
  p.map((v) => new T.Vector2(c.x + (v.x - c.x) * x, c.y + (v.y - c.y) * z));
const shape = (p: Polygon) => new T.Shape(p.map((v) => new T.Vector2(v.x, -v.y)));
const volume = (p: Polygon, h: number) =>
  new T.ExtrudeGeometry(shape(p), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2);
function contains(p: Polygon, x: number, z: number) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i],
      b = p[j];
    if (a.y > z !== b.y > z && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function buildGallery({ start, finish, block, add, front, quad, rod, plant, shadow, hitMat }: Tools) {
  const levels: T.Group[] = [],
    picks: T.Mesh[] = [],
    anchors = new Map<string, T.Vector3>(),
    bounds: T.Vector3[][] = [];
  const penthouse = new T.Group(),
    supports = new T.Group(),
    spacing = 9.25;
  function slab(p: Polygon, y: number, h: number, color: string) {
    add(volume(p, h).translate(0, y, 0), color);
  }
  function face(p: Polygon, y: number, color: string, tile = false) {
    add(new T.ShapeGeometry(shape(p)).rotateX(-Math.PI / 2).translate(0, y, 0), color, tile ? 'tile' : 'stone');
  }
  function rail(a: T.Vector2, b: T.Vector2, y: number) {
    const pos = (v: T.Vector2, h: number): Point => [v.x, y + h, v.y];
    quad(pos(a, 0), pos(a, 1.4), pos(b, 1.4), pos(b, 0), '#4faaa7');
    rod(pos(a, 1.4), pos(b, 1.4), 0.074, '#966042');
    const bays = Math.ceil(a.distanceTo(b) / 2.6);
    for (let i = 0; i < bays; i++) {
      const v = a.clone().lerp(b, i / bays);
      rod(pos(v, 0), pos(v, 1.4), 0.041, '#a37151');
    }
  }
  function sign(x: number, y: number, z: number, w: number, h: number) {
    block(x, y, z, w, h, 0.56, wine);
    block(x, y + h / 2, z, w + 0.12, 0.15, 0.63, cream);
    const g = banner(w, h);
    add(g.translate(x, y, z + 0.29), white, 'window');
  }
  for (const [k, f] of outlines.entries()) {
    const level = new T.Group();
    start(level);
    levels.push(level);
    level.position.y = k * spacing;
    const pairs = (a: number[]) => Array.from({ length: a.length / 2 }, (_, i) => new T.Vector2(a[2 * i], a[2 * i + 1]));
    const box = new T.Box2().setFromPoints(pairs(f.base)),
      mid = box.getCenter(new T.Vector2()),
      width = box.max.x - box.min.x;
    // Correct the consistent plan skew and normalize scans with different pixel sizes.
    const convert = (v: T.Vector2) => {
      const x = (v.x - mid.x) / width;
      return new T.Vector2(x * 62.5, 88.75 * ((v.y - mid.y) / width + 0.092 * x));
    };
    const poly = (a: number[]) => {
      const p = pairs(a).map(convert);
      return T.ShapeUtils.isClockWise(p) ? p.reverse() : p;
    };
    const origin = new T.Vector2(),
      base = scale(poly(f.base), 1.025, 1.08, origin);
    const edge = k ? base : scale(base, 1.1, 1.39, origin);
    bounds.push(edge.flatMap((v) => [new T.Vector3(v.x, k ? -1.2 : -3, v.y), new T.Vector3(v.x, 5, v.y)]));
    if (k === 0) {
      slab(edge, -3, 1, '#bb7954');
      slab(edge, -2, 0.62, '#ffdda8');
      shadow(0, 2, 106, 70, -3.1);
      shadow(0, 3, 86, 53, -3.05);
      for (let i = -30; i <= 31; i += 3.75) {
        let z = 26;
        while (z > -19 && !contains(edge, i, z)) z -= 0.25;
        if (z < -16 || Math.abs(i - 5) < 5) continue;
        if (Math.abs(i) % 7.5 === 0) {
          block(i, -1.15, z - 1, 1.65, 0.56, 0.94, '#b36436');
          block(i, -0.81, z - 1, 1.8, 0.16, 1.02, cream);
        } else {
          block(i, -0.68, z - 1.46, 1.41, 1.39, 1.41, cream);
          plant(i, z - 1.46, 1.6, Math.abs(i) > 20 || i === -11.25);
        }
      }
      for (let j = 0; j < 6; j++) block(5, -0.19 - j * 0.24, 12.24 + j * 0.73, 8.6, 0.4, 0.8, cream);
      for (const x of [1.3, 8.7]) block(x, 1.42, 12.76, 0.43, 3.2, 0.43, cream);
      block(5, 3.21, 12.58, 9, 0.38, 3.65, '#6ba4a3');
      sign(5, 3.62, 14.4, 9.2, 1.58);
    }
    slab(base, -1.22, 0.3, '#ae7151');
    slab(base, -0.92, 0.89, cream);
    face(base, 0, white, true);
    base.forEach((a, i) => {
      const b = base[(i + 1) % base.length];
      if (a.distanceTo(b) < 0.3) return;
      rod([a.x, -0.65, a.y], [b.x, -0.65, b.y], 0.087, '#ffdc9c', 'light');
      if (k || a.x < 0 || a.x > 10) rail(a, b, 0);
    });
    const footprints: Polygon[] = [];
    for (const [i, u] of f.units.entries()) {
      const original = poly(u.p),
        area = Math.abs(T.ShapeUtils.area(original));
      const p = scale(original, area > 78 ? 0.964 : 0.92, 0.88),
        c = u.anchor ? convert(pairs(u.anchor)[0]) : center(original);
      footprints.push(p);
      const h = u.kind === 3 ? 1 : u.kind === 2 ? 4.88 : 4 + ((i * 2 + k) % 5) / 8;
      const color =
        u.name === 'KFC'
          ? '#ce2727'
          : u.name === 'KOTON'
            ? '#32202d'
            : colors[(5 * i + 4 * k + Math.floor(i / 3)) % colors.length];
      const key = unitKey(k, i, u.name);
      if (key) {
        const hit = new T.Mesh(volume(p, h + 0.22), hitMat);
        hit.userData = { name: key, level: k };
        level.add(hit);
        picks.push(hit);
        anchors.set(k + ':' + key, new T.Vector3(c.x, h + 0.43, c.y));
      }
      if (u.kind === 3) {
        slab(p, 0, 0.62, '#d69f71');
        face(scale(p, 0.96, 0.93), 0.65, '#81bec2');
        p.forEach((a, j) => rail(a, p[(j + 1) % p.length], 0.65));
        if (area > 62) {
          for (const side of [-1, 1]) {
            const z = c.y + side * 0.96;
            for (let j = 0; j < 18; j++)
              block(c.x - 4.68 + j * 0.55, 0.76 + j * 0.12, z, 0.55, 0.34, 1.78, j % 2 ? '#384551' : '#506069');
            for (const v of [z - 0.86, z + 0.86]) {
              quad([c.x - 5, 0.76, v], [c.x - 5, 1.66, v], [c.x + 5, 3.82, v], [c.x + 5, 2.92, v], '#87b9c3');
              rod([c.x - 5, 1.52, v], [c.x + 5, 3.68, v], 0.047, '#fff0b4', 'light');
              rod([c.x - 5, 1.66, v], [c.x + 5, 3.82, v], 0.12, wine);
            }
          }
        }
        continue;
      }
      const box = new T.Box2().setFromPoints(p);
      shadow(c.x, c.y, (box.max.x - box.min.x) * 1.75, (box.max.y - box.min.y) * 1.65);
      slab(p, 0, h, color);
      p.forEach((a, j) => {
        const b = p[(j + 1) % p.length],
          len = a.distanceTo(b);
        if (len < 0.88) return;
        const dx = (b.x - a.x) / len,
          dz = (b.y - a.y) / len;
        const pos = (s: number, y: number, d: number): Point => [a.x + s * dx + d * dz, y, a.y + s * dz - d * dx];
        const angle = Math.atan2(dz, -dx);
        const count = Math.ceil(len / 10.6);
        for (let bay = 0; bay < count; bay++) {
          const [x, , z] = pos(((bay + 0.5) * len) / count, 0, 0.025);
          front(x, z, len / count - 0.16, angle, labels.indexOf(u.name), h - 0.14);
        }
        rod(pos(0, h - 0.12, 0.03), pos(len, h - 0.12, 0.03), 0.083, cream, 'light');
        rod(pos(0, h - 1.1, 0.035), pos(len, h - 1.1, 0.035), 0.075, '#ffdc87', 'light');
        if (len > 3 && ((j + i + k) % 5 === 0 || (k === 5 && len < 12))) {
          const n = Math.min(17, Math.max(5, Math.round(len / 1.6) * 2 + 1));
          for (let v = 0; v < n; v++) {
            const l = (len * v) / n,
              r = (len * (v + 1)) / n,
              col = v % 2 ? white : color;
            quad(
              pos(l, h - 1.14, 0.04),
              pos(r, h - 1.14, 0.04),
              pos(r, h - 1.64, 0.83),
              pos(l, h - 1.64, 0.83),
              col,
              'light',
            );
            quad(
              pos(l, h - 1.64, 0.83),
              pos(r, h - 1.64, 0.83),
              pos(r, h - 1.97, 0.83),
              pos(l, h - 1.97, 0.83),
              col,
              'stone',
            );
          }
        }
      });
      face(p, h + 0.02, white);
      face(scale(p, 0.95, 0.93), h + 0.05, color);
      face(scale(p, 0.89, 0.86), h + 0.08, '#ffdeac');
      if (area > 70 && contains(p, c.x - 1.8, c.y - 1) && contains(p, c.x + 1.8, c.y + 1)) {
        block(c.x, h + 0.16, c.y, 4, 0.16, 2.42, cream);
        for (let j = 0; j < 4; j++) block(c.x + (j - 1.5) * 0.92, h + 0.29, c.y, 0.81, 0.13, 2.08, '#69a8ac');
      }
    }
    const trees: T.Vector2[] = [];
    for (let y = -110; y < 127; y += 12)
      for (let x = -228; x < 240; x += 12) {
        const a = x + 5 * Math.cos(13 * x + y),
          b = y + 6 * Math.sin(7 * x + y);
        const v = new T.Vector2(a / 8, b / 8);
        if (trees.length >= 18 || Math.sin(177 * a + b) < 0.25 || trees.some((t) => t.distanceTo(v) < 6.5)) continue;
        if (
          [
            [0, 0],
            [0.85, 0],
            [-0.85, 0],
            [0, 0.85],
            [0, -0.85],
          ].some(
            ([dx, dz]) => !contains(base, v.x + dx, v.y + dz) || footprints.some((p) => contains(p, v.x + dx, v.y + dz)),
          )
        )
          continue;
        if (trees.length % 5 === 1) {
          shadow(v.x, v.y, 2.9, 1.4);
          for (const d of [-0.72, 0.72]) block(v.x + d, 0.28, v.y, 0.16, 0.56, 0.62, wine);
          for (const d of [-0.24, 0, 0.24]) block(v.x, 0.59, v.y + d, 1.95, 0.14, 0.2, '#c58553');
        } else if (trees.length % 4 === 2) {
          shadow(v.x, v.y, 1.55, 1);
          for (const d of [-1, 1]) {
            rod([v.x + d * 0.1, 0.76, v.y], [v.x + d * 0.16, 0.06, v.y + d * 0.09], 0.084, wine);
            rod([v.x + d * 0.19, 1.17, v.y], [v.x + d * 0.3, 0.8, v.y], 0.074, '#b5714d');
          }
          add(new T.CylinderGeometry(0.2, 0.25, 0.64, 7).translate(v.x, 1, v.y), k % 2 ? '#297b74' : '#a92b40');
          add(new T.IcosahedronGeometry(0.19, 1).translate(v.x, 1.54, v.y), '#bb7750');
          add(new T.SphereGeometry(0.2, 8, 4, 0, Math.PI * 2, 0, 1.45).translate(v.x, 1.57, v.y), '#472433');
        } else plant(v.x, v.y, 1.52 + 0.27 * Math.cos(x + y));
        trees.push(v);
      }
    finish();
  }
  start(supports);
  // Set the columns back from the edge to preserve the visible shopfronts.
  for (let k = 0; k < 5; k++) {
    const current = bounds[k].filter((_, i) => i % 2 === 0).map((v) => new T.Vector2(v.x, v.z));
    const next = bounds[k + 1].filter((_, i) => i % 2 === 0).map((v) => new T.Vector2(v.x, v.z));
    for (const x of [-26, -17, -8, 3, 14, 25]) {
      for (const side of [-1, 1]) {
        let z = 21;
        while (z >= 0 && (!contains(current, x, z * side) || !contains(next, x, z * side))) z -= 0.32;
        if (z < 1.5) continue;
        const y = k * spacing;
        block(x, y + 4, (z - 0.63) * side, 0.39, 8.1, 0.39, '#ffeed5');
        block(x, y + 7.8, (z - 0.63) * side, 0.57, 0.42, 0.57, '#d29a66');
      }
    }
  }
  finish();
  start(penthouse);
  penthouse.position.y = 5 * spacing;
  const arch = (i: number, j: number): Point => [(i - 6) * 1.8, 5.7 + 2.35 * Math.sin((i * Math.PI) / 12), j * 1.5 - 6.4];
  for (let i = 0; i < 12; i++)
    for (let j = 0; j < 8; j++) {
      const a = arch(i, j),
        b = arch(i + 1, j),
        c = arch(i + 1, j + 1),
        d = arch(i, j + 1);
      quad(a, b, c, d, '#539caa');
      rod(a, b, 0.076, '#eff8ef');
      rod(a, d, 0.076, '#eff8ef');
      rod((i + j) % 2 ? a : b, (i + j) % 2 ? c : d, 0.055, white);
      if (j === 7) rod(c, d, 0.1, cream);
      if (i === 11) rod(b, c, 0.1, cream);
    }
  for (const x of [-10.8, 10.8]) for (const z of [-6.4, 5.6]) rod([x, 0, z], [x, 5.7, z], 0.15, '#ac664c');
  for (const x of [-9.8, 5.3]) block(x, 6.54, -11.2, 0.36, 7, 0.36, '#925732');
  sign(-2.25, 10.3, -11.2, 21.6, 3.8);
  finish();
  return { levels, supports, penthouse, anchors, picks, bounds, spacing };
}
