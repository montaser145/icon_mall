import { buildGallery, type Occupants } from './gallery';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { plans } from './plan';
import { banner, labels, lightMap, marble, storefronts, tint } from './textures';

const H = 5.2,
  V = T.Vector3,
  milk = '#fff4dd',
  metal = '#737c83',
  gold = '#d5a46d',
  wine = '#571126';
type Point = [number, number, number];
type Material = 'stone' | 'window' | 'light' | 'glass' | 'tile' | 'shade';
export function buildMall(occupants?:Occupants) {
  const scene = new T.Scene(),
    levels: T.Group[] = [],
    shared = new T.Group(),
    shell = new T.Group(),
    roof = new T.Group();
  // The last two atlas cells are reserved for the roof sign.
  const signs=occupants?[...new Set(['ICON MALL','',...Array.from(occupants.values(),o=>o.title)])].slice(0,108):labels;
  const atlas = storefronts(signs),
    tile = marble(),
    soft = lightMap();
  const side = T.DoubleSide;
  const mats = {
    stone: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, side }),
    window: new T.MeshBasicMaterial({ map: atlas, vertexColors: true, side }),
    light: new T.MeshBasicMaterial({ vertexColors: true, side }),
    glass: new T.MeshPhongMaterial({
      transparent: true,
      opacity: 0.49,
      specular: '#fff9ea',
      shininess: 62,
      depthWrite: false,
      vertexColors: true,
      side,
    }),
    tile: new T.MeshStandardMaterial({ map: tile, roughness: 0.42, vertexColors: true, side }),
    shade: new T.MeshBasicMaterial({ map: soft, vertexColors: true, transparent: true, depthWrite: false, opacity: 0.43 }),
  };
  const glow = new T.SpriteMaterial({
    map: soft,
    color: 0xffdd8c,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const hitMat = new T.MeshBasicMaterial({ visible: false });
  // Batch static detail by floor and material. Keep picking proxies separate from the render batches.
  let group = new T.Group();
  const buckets = new Map<Material, T.BufferGeometry[]>();
  function finish() {
    for (const [key, list] of buckets) {
      const merged = mergeGeometries(list);
      group.add(new T.Mesh(merged, mats[key]));
      list.forEach((g) => g.dispose());
    }
    buckets.clear();
  }
  function add(g: T.BufferGeometry, color: string, key: Material = 'stone') {
    const geometry = g.index ? g.toNonIndexed() : g;
    if (g !== geometry) g.dispose();
    const c = new T.Color(color),
      rgb = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) c.toArray(rgb, i);
    geometry.setAttribute('color', new T.BufferAttribute(rgb, 3));
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(geometry);
  }
  function block(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: string,
    key: Material = 'stone',
    rot = 0,
  ) {
    add(new T.BoxGeometry(w, h, d).rotateY(rot).translate(x, y, z), col, key);
  }
  function rod(a: Point, b: Point, r: number, col: string, key: Material = 'stone', segments = 6) {
    const start = new V(...a),
      end = new V(...b),
      v = end.clone().sub(start),
      m = start.lerp(end, 0.5);
    if (v.length() < 0.001) return;
    const g = new T.CylinderGeometry(r, r, v.length(), segments);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new V(0, 1, 0), v.normalize()));
    add(g.translate(m.x, m.y, m.z), col, key);
  }
  function quad(a: Point, b: Point, c: Point, d: Point, color: string, key: Material = 'glass') {
    const g = new T.PlaneGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...d, ...c], 3));
    g.computeVertexNormals();
    add(g, color, key);
  }
  function shadow(x: number, z: number, w: number, d: number, y = 0.018) {
    add(new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z), '#672f26', 'shade');
  }
  function plant(x: number, z: number, size: number, palm = false) {
    const s = size;
    shadow(x, z, 2.4 * s, 1.75 * s);
    add(new T.CylinderGeometry(0.43 * s, 0.33 * s, 0.54 * s, 12).translate(x, 0.27 * s, z), milk);
    rod([x, 0.5 * s, z], [x, (palm ? 2.65 : 1.16) * s, z], s * 0.09, '#955e37');
    if (!palm) {
      for (let j = 0; j < 3; j++)
        add(
          new T.IcosahedronGeometry(0.51 * s, 1)
            .scale(0.89, 1.35, 0.94)
            .translate(x + Math.sin(j * 2.1) * s * 0.24, (1.1 + 0.21 * j) * s, z + 0.14 * s * Math.cos(j * 2.1)),
          ['#215647', '#488359', '#7cac57'][j],
        );
      return;
    }
    for (let j = 0; j < 15; j++) {
      const a = j * 2.4,
        l = 1.34 + 0.38 * Math.cos(j),
        rise = 0.41 + 0.25 * Math.sin(j);
      const point = (t: number, r: number): Point => [
        x + s * (l * Math.cos(a) * t - r * Math.sin(a)),
        s * (2.68 + rise * 4 * t * (1 - t) - 0.49 * t),
        z + s * (l * Math.sin(a) * t + r * Math.cos(a)),
      ];
      for (let n = 0; n < 6; n++) {
        const t = n / 6,
          b = t + 1 / 6;
        for (const d of [-1, 1])
          quad(
            point(t, 0),
            point(b, 0),
            point(b, 0.18 * d * Math.sin(b * Math.PI)),
            point(t, 0.18 * d * Math.sin(t * Math.PI)),
            d === 1 ? '#408355' : '#236443',
            'stone',
          );
      }
    }
  }
  function front(x: number, z: number, width: number, yaw: number, index: number, height: number) {
    const g = new T.PlaneGeometry(width, height),
      uv = g.attributes.uv;
    for (let j = 0; j < uv.count; j++)
      uv.setXY(
        j,
        ((index % 10) * 408 + 2 + uv.getX(j) * 404) / 4096,
        1 - (Math.floor(index / 10) * 184 + 2 + (1 - uv.getY(j)) * 180) / 2048,
      );
    add(g.rotateY(yaw).translate(x, height / 2, z), '#ffffff', 'window');
  }
  function unit(name: string, x: number, z: number, width: number, depth: number, yaw: number, kiosk = false) {
    const idx = occupants ? 1 : labels.indexOf(name),
      h = kiosk ? 2.52 : 4.16,
      w = width - 0.17,
      d = depth - 0.14;
    const pos = (u: number, v: number) => [
      x + u * Math.cos(yaw) + v * Math.sin(yaw),
      z - u * Math.sin(yaw) + v * Math.cos(yaw),
    ];
    const slab = (y: number, sw: number, sh: number, sd: number, color: string) =>
      block(x, y, z, sw, sh, sd, color, 'stone', yaw);
    shadow(x, z, Math.abs(Math.cos(yaw)) > 0.5 ? w * 1.42 : d * 1.6, Math.abs(Math.cos(yaw)) > 0.5 ? d * 1.65 : w * 1.4);
    slab(h / 2, w, h, d, tint(idx));
    for (const s of [1, -1]) {
      const [a, b] = pos(0, s * (d / 2 + 0.018));
      const count = Math.max(1, Math.ceil(w / 14));
      for (let j = 0; j < count; j++) {
        const [xx, zz] = pos(((j + 0.5 - count / 2) * w) / count, s * (d / 2 + 0.025));
        front(xx, zz, w / count - 0.09, yaw + (s < 0 ? Math.PI : 0), idx, h);
      }
      block(a, h - 0.91, b, w, 0.085, 0.25, '#ffdf97', 'light', yaw);
      const [tx, tz] = pos((s * w) / 2, 0);
      block(tx, h / 2, tz, 0.16, h, 0.16, milk, 'stone', yaw);
    }
    slab(h + 0.06, w + 0.12, 0.12, d + 0.12, milk);
    slab(h + 0.16, w - 0.11, 0.095, d - 0.11, tint(idx));
    slab(h + 0.24, w - 0.44, 0.12, d - 0.44, '#ffdfb8');
  }
  const well = new T.Shape();
  well.moveTo(-8, -9);
  well.lineTo(8, -9);
  well.quadraticCurveTo(12, -9, 12, -5);
  well.lineTo(12, 5);
  well.quadraticCurveTo(12, 9, 8, 9);
  well.lineTo(-8, 9);
  well.quadraticCurveTo(-12, 9, -12, 5);
  well.lineTo(-12, -5);
  well.quadraticCurveTo(-12, -9, -8, -9);
  const rail = well.getPoints(8);
  const shape = (k: number) => {
    const s = new T.Shape(),
      left = k < 2 ? -36 : -35,
      right = k % 2 === 0 ? 35 : 35.6;
    s.moveTo(left, -16);
    s.lineTo(-9, -16);
    s.lineTo(-6, -14.9);
    s.lineTo(7, -14.9);
    s.lineTo(10, -16.2);
    s.lineTo(right - 1, -16.2);
    s.quadraticCurveTo(right, -16.2, right, -15);
    s.lineTo(right, 16.8);
    s.quadraticCurveTo(34, 19, 26, 19);
    s.quadraticCurveTo(-6, 21, -22, 14.9);
    s.lineTo(-25, 11);
    s.lineTo(left + 2, 11);
    s.quadraticCurveTo(left, 11, left, 7);
    s.closePath();
    if (k !== 0) s.holes.push(well);
    return s;
  };
  function deck(k: number) {
    const s = shape(k);
    add(
      new T.ExtrudeGeometry(s, { depth: 0.64, bevelEnabled: false, curveSegments: 8 })
        .rotateX(-Math.PI / 2)
        .translate(0, -0.65, 0),
      milk,
    );
    add(new T.ShapeGeometry(s, 8).rotateX(-Math.PI / 2), '#ffffff', 'tile');
    const points = s.getPoints(8);
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1],
        b = points[j];
      rod([a.x, -0.53, -a.y], [b.x, -0.53, -b.y], 0.088, wine);
      rod([a.x, -0.34, -a.y], [b.x, -0.34, -b.y], 0.043, '#ffe6a7', 'light');
    }
    if (k === 0) return;
    for (let j = 1; j < rail.length; j++) {
      const a = rail[j - 1],
        b = rail[j],
        n = Math.ceil(a.distanceTo(b) / 1.6);
      for (let i = 0; i < n; i++) {
        const p = a.clone().lerp(b, i / n),
          q = a.clone().lerp(b, (i + 1) / n);
        const midX = Math.abs((p.x + q.x) / 2);
        const landing = k % 2 === 0 ? 1 : -1;
        if ((midX >= 6.4 && midX < (k === 5 ? 9.4 : 11.55) && p.y * landing > 7.16) || (p.y < 0 && midX < 2.95)) continue;
        quad([p.x, 0, p.y], [p.x, 1.1, p.y], [q.x, 1.1, q.y], [q.x, 0, q.y], '#70b7c4');
        rod([p.x, 0, p.y], [p.x, 1.1, p.y], 0.035, metal);
        rod([p.x, 1.1, p.y], [q.x, 1.1, q.y], 0.057, '#375861');
      }
      rod([a.x, -0.46, a.y], [b.x, -0.46, b.y], 0.066, '#ffe7b4', 'light');
    }
  }
  for (const [k, data] of plans.entries()) {
    group = new T.Group();
    levels.push(group);
    group.position.y = k * H;
    scene.add(group);
    deck(k);
    function row(names: string[], l: number, r: number, z: number, depth: number, yaw: number) {
      const list = names.length ? names : ['', '', '', ''];
      const weights = list.map((name) =>
        ['Piazza Italia', 'Iconic Multi-brand Store', 'KOTON', 'Maramieh Restaurant', 'Lemon Cafe'].includes(name) ? 2.6 : 1,
      );
      const span = (r - l) / weights.reduce((a, b) => a + b, 0);
      let start = l;
      list.forEach((name, i) => {
        const size = span * weights[i],
          mid = start + size / 2;
        start += size;
        if (Math.abs(yaw) === Math.PI / 2) unit(name, z, mid, size, depth, yaw);
        else unit(name, mid, z, size, depth, yaw);
      });
    }
    row(data.rear, -21, 26, -13.25, 4.36, 0);
    row(data.front, -21, 26, 12.4, 4.05, Math.PI);
    row(data.west, -9.6, 13.6, -28, 11.3, Math.PI / 2);
    row(data.east, -16.6, 14, 30.5, 7.6, -Math.PI / 2);
    data.kiosks?.forEach((name, j) => {
      if (name === 'Panorama Elevator') return;
      unit(name, j === 2 ? 18 : -17, -4 + j * 5, 4, 3.25, 0, true);
    });
    if (k === 5) {
      for (const x of [16.6, 20.4, 24.2])
        for (const z of [-6, -2, 2, 6]) {
          rod([x, 0, z], [x, 0.88, z], 0.1, metal);
          add(new T.CylinderGeometry(0.72, 0.72, 0.12, 16).translate(x, 0.92, z), '#c6874d');
          for (const d of [-1, 1]) {
            block(x + 0.98 * d, 0.33, z, 0.62, 0.64, 0.72, wine);
            block(x + 1.23 * d, 0.79, z, 0.14, 0.5, 0.72, wine);
          }
        }
    }
    for (const s of [-1, 1]) {
      for (const z of [-8, 0, 8]) {
        rod([s * 13.16, 0, z], [s * 13.16, H - 0.65, z], 0.39, '#d1c9ba', 'stone', 16);
        rod([s * 13.16, H - 0.89, z], [s * 13.16, H - 0.77, z], 0.411, '#ffdfa0', 'light', 16);
        plant(s * 14.7, z, 0.85);
      }
      for (const x of [-19, -5.4, 5.4, 21]) plant(x, s * 9.62, 0.62);
    }
    // The lift and landings are part of each deck, also visible in isolation.
    block(0, 1.84, -8.34, 5.8, 3.68, 1.28, '#344659');
    for (const x of [-1.85, 0, 1.85]) {
      block(x, 1.55, -7.67, 1.63, 3, 0.15, '#99bac1');
      block(x, 1.55, -7.56, 0.05, 3, 0.08, '#344659');
      for (const s of [-1, 1]) block(x + s * 0.76, 1.55, -7.56, 0.045, 3, 0.03, '#ffe7aa', 'light');
      block(x, 3.16, -7.54, 1.62, 0.07, 0.08, '#ffd472', 'light');
    }
    // A shared landing spans the incoming and outgoing flights on each side.
    for (const side of [-1, 1]) {
      const sign = k % 2 === 0 ? 1 : -1;
      const pair = k > 0 && k < 5;
      const x = side * (pair ? 9 : 7.9),
        half = pair ? 2.19 : 1.09;
      block(x, -0.34, sign * 7.91, half * 2 + 0.18, 0.65, 2.4, milk);
      block(x, -0.39, sign * 6.71, half * 2 + 0.18, 0.085, 0.08, '#ffe7b4', 'light');
      for (const u of [-half, half]) {
        quad([x + u, 0, sign * 6.75], [x + u, 0.99, sign * 6.75], [x + u, 0.99, sign * 9], [x + u, 0, sign * 9], '#82bfce');
        rod([x + u, 0.97, sign * 6.75], [x + u, 0.97, sign * 9], 0.056, metal);
      }
    }
    if (k === 0) {
      block(0, 0.04, -2, 11, 0.07, 6.9, '#a27554');
      for (const s of [-1, 1]) {
        plant(s * 5.35, 1.25, 2.27, true);
        for (let i = 0; i < 3; i++) {
          block(s * 3, 0.38, -4.1 + i * 2, 3, 0.6, 0.9, i === 1 ? '#973e31' : '#d99d73');
          block(s * 3, 0.74, -4.4 + i * 2, 3, 0.52, 0.26, '#b57146');
          block(s * 1.16, 0.32, -4.1 + i * 2, 0.57, 0.48, 0.8, milk);
        }
      }
      block(0, -0.86, 0, 74, 0.5, 42, '#f6d4aa');
      for (let j = 0; j < 5; j++) block(0, -0.12 - j * 0.19, 15.5 + j * 0.8, 12, 0.24, 1, milk);
      for (const x of [-13, 10]) plant(x, 19.25, 1.86, true);
      block(0, 3.29, 15.38, 12, 0.42, 2.1, wine);
      for (const x of [-5.6, 5.6]) rod([x, 0, 16], [x, 3.26, 16], 0.18, gold);
    }
    finish();
  }
  group = shared;
  scene.add(shared);
  const top = 6 * H;
  // Alternating lanes avoid crossing the flight directly below.
  for (let k = 0; k < 5; k++)
    for (const side of [-1, 1]) {
      const x = side * (k % 2 === 0 ? 7.9 : 10.1),
        y = k * H,
        dir = k % 2 === 0 ? -1 : 1;
      for (let i = 0; i < 32; i++)
        block(x, y + ((i + 0.5) * H) / 32 - 0.17, dir * (-6.75 + ((i + 0.5) * 13.5) / 32), 1.94, 0.35, 0.425, '#485160');
      quad(
        [x - 1, y - 0.55, -6.75 * dir],
        [x + 1, y - 0.55, -6.75 * dir],
        [x + 1, y + H - 0.55, 6.75 * dir],
        [x - 1, y + H - 0.55, 6.75 * dir],
        '#b6b7be',
        'stone',
      );
      for (const sign of [-1, 1]) {
        const X = x + sign;
        quad(
          [X, y, -6.75 * dir],
          [X, y + 0.97, -6.75 * dir],
          [X, y + H + 0.97, 6.75 * dir],
          [X, y + H, 6.75 * dir],
          '#82bfce',
        );
        quad(
          [X, y - 0.6, -6.75 * dir],
          [X, y, -6.75 * dir],
          [X, y + H, 6.75 * dir],
          [X, y + H - 0.6, 6.75 * dir],
          '#b9bcba',
          'stone',
        );
        rod([X, y + 0.98, -6.75 * dir], [X, y + H + 0.98, 6.75 * dir], 0.082, '#302f39');
        rod([X, y, -6.75 * dir], [X, y + H, 6.75 * dir], 0.045, '#fff6d5', 'light');
      }
    }
  for (const x of [-2.83, -0.93, 0.93, 2.83]) block(x, top / 2, -7.44, 0.11, top, 0.28, '#2e4b59');
  for (let k = 0; k < 6; k++) {
    const y = k * H;
    block(0, y + 4.31, -8.35, 5.76, 1.32, 1.25, '#548292');
    block(0, y + 4.95, -8.15, 5.89, 0.4, 1.6, '#304451');
    block(0, y + 4.77, -7.32, 5.89, 0.06, 0.09, '#ffda90', 'light');
  }
  for (const [i, [x, z]] of [
    [-3, 4],
    [-2, 3.8],
    [2.4, 4.7],
    [5, 6],
    [-4, 6.4],
    [0.8, -2],
    [0.35, -1.6],
    [3, 6.8],
  ].entries()) {
    const y = z < 0 ? 0.07 : 0;
    shadow(x, z, 1.2, 0.7, y + 0.025);
    for (const s of [-1, 1]) {
      rod([x + 0.1 * s, y + 0.79, z], [x + 0.15 * s, y + 0.08, z + s * 0.09], 0.075, '#292737');
      rod([x + 0.17 * s, y + 1.29, z], [x + 0.26 * s, y + 0.84, z - 0.07 * s], 0.058, '#925d45');
    }
    add(
      new T.CylinderGeometry(0.19, 0.23, 0.61, 8).translate(x, y + 1.09, z),
      ['#823a36', '#285469', '#d89837', '#2e6251'][i % 4],
    );
    add(new T.SphereGeometry(0.16, 12, 8).translate(x, y + 1.55, z), '#b97d5b');
    add(new T.SphereGeometry(0.167, 12, 8, 0, Math.PI * 2, 0, 1.33).translate(x, y + 1.58, z), '#33272e');
  }
  const slate = '#25394b';
  function sign(x: number, y: number, z: number, w: number, h: number) {
    const g = banner(w, h);
    block(x, y, z - 0.18, w + 0.08, h + 0.08, 0.3, wine);
    add(g.translate(x, y, z), '#ffffff', 'window');
  }
  sign(0, top - 1.72, -7.22, 6.22, 1.83);

  for (const [x, y, z, r] of [
    [-4.6, 22, 3, 0.58],
    [3.6, 20.4, 1, 0.54],
    [-3.4, 16.5, 1, 0.43],
    [0.5, 18, 4, 0.55],
    [-2, 20, -4, 0.36],
    [5.9, 23, 0, 0.55],
    [3.8, 14.5, -0.8, 0.48],
    [-4.6, 12.5, -1, 0.34],
    [2.5, 23.8, 1.2, 0.5],
    [-5.1, 13.8, -2, 0.59],
    [4.4, 12.7, 1.2, 0.52],
    [2.6, 27, -1, 0.59],
    [-3.1, 27.2, 2, 0.65],
  ]) {
    rod([x, y, z], [x, top + 3.2 * Math.cos((x * Math.PI) / 24), z], 0.017, '#b69d74');
    add(new T.SphereGeometry(r, 16, 12).translate(x, y, z), '#fff7de', 'light');
    for (let j = 0; j < 10; j++)
      add(
        new T.TorusGeometry(r * 1.02, 0.018, 4, 28)
          .rotateX(j * 0.67)
          .rotateZ(j * 0.83)
          .translate(x, y, z),
        '#ebbf72',
        'light',
      );
    const halo = new T.Sprite(glow);
    halo.scale.setScalar(6.4 * r);
    halo.position.set(x, y, z);
    group.add(halo);
  }
  finish();
  group = roof;
  scene.add(roof);
  const arch = (i: number, j: number): Point => [(i - 6) * 2, top + 3.2 * Math.sin((Math.PI * i) / 12), j * 2 - 10];
  for (let i = 0; i < 12; i++)
    for (let j = 0; j < 10; j++) {
      const a = arch(i, j),
        b = arch(i + 1, j),
        c = arch(i + 1, j + 1),
        d = arch(i, j + 1);
      quad(a, b, c, d, (i + j) % 3 === 0 ? '#6b9eaf' : '#3b728a');
      rod(a, b, 0.066, milk);
      rod(a, d, 0.066, milk);
      rod((i + j) % 2 ? a : b, (i + j) % 2 ? c : d, 0.047, milk);
      if (j === 9) rod(c, d, 0.12, milk);
      if (i === 11) rod(b, c, 0.12, milk);
    }
  // Seal both arched ends of the glazed vault.
  for (const edge of [0, 10])
    for (let i = 0; i < 12; i++) {
      const a = arch(i, edge),
        b = arch(i + 1, edge);
      quad([a[0], top, a[2]], a, b, [b[0], top, b[2]], '#7bb5d1');
      rod([a[0], top, a[2]], a, 0.045, milk);
      rod([a[0], top, a[2]], [b[0], top, b[2]], 0.093, milk);
    }
  for (const s of [-1, 1]) {
    for (const z of [-9.5, 0, 9.5]) rod([s * 12, top - H, z], [s * 12, top, z], 0.135, gold);
    block(s * 12, top - 0.05, 0, 0.35, 0.4, 20.3, milk);
  }
  finish();
  group = shell;
  scene.add(shell);
  // Exterior glazing and vertical stone fins. Remove the envelope in cutaway mode.
  shadow(0, 2, 111, 65, -1.14);
  const limestone = '#faf4eb';
  // Set the ribbon of glass into a continuous limestone surround.
  block(0, 15.25, 16.45, 72, 31.5, 0.48, limestone);
  block(0, 15.25, -20.06, 72, 31.5, 0.52, limestone);
  for (const side of [-1, 1]) {
    block(side * 35.94, 15.25, -1.75, 0.56, 31.5, 36.9, limestone);
    for (let i = 0; i <= 24; i++) {
      const z = -19.77 + i * 1.5;
      block(side * 36.23, 15.25, z, 0.045, 31.5, 0.037, '#bdb7ab');
    }
    for (let k = 0; k < 6; k++) {
      block(side * 36.25, 2 + k * H, -3, 0.1, 2.52, 25, slate);
      for (let j = 0; j < 13; j++) {
        block(side * 36.32, 2 + k * H, -14.53 + j * 1.92, 0.1, 2.3, 1.82, ['#57798b', '#3c596f', '#72919f'][j % 3]);
      }
      block(side * 36.44, 3.28 + k * H, -3, 0.59, 0.21, 25.3, milk);
      block(0, 2 + k * H, -20.35, 66, 2.55, 0.31, slate);
      for (let j = -16; j <= 16; j++) block(j * 2, 2 + k * H, -20.53, 1.91, 2.34, 0.09, '#587589');
    }
  }
  for (let j = 0; j < 31; j++) block(0, j + 0.33, 16.7, 72, 0.028, 0.05, '#c6c2bd');
  for (let j = -17; j < 18; j++) block(j * 2, 15.25, 16.7, 0.028, 31.5, 0.04, '#c6c2bd');
  const curve = (x: number) => Math.min(27.9, Math.max(0, 28 - 1.61 * (Math.log1p(Math.exp((x - 4) / 1.8)) * 1.8)));
  function ribbon(x: number, z: number, h: number) {
    const y = curve(x);
    return [x, Math.max(-0.5, y - h), z] as Point;
  }
  for (let j = 0; j < 54; j++) {
    const x = j - 32;
    for (const [h, d, z, color] of [
      [0, 21, 16.87, slate],
      [6.5, 2.55, 17.35, limestone],
      [13.9, 1.22, 17.3, '#cfc7b8'],
    ] as const) {
      const a = ribbon(x, z, h),
        b = ribbon(x + 1, z, h),
        c = ribbon(x + 1, z, h + d),
        d1 = ribbon(x, z, h + d);
      if (a[1] <= -0.5) continue;
      quad(d1, c, b, a, color, 'stone');
      rod(a, b, 0.12, h ? milk : metal);
      rod(d1, c, 0.09, h ? gold : metal);
    }
    const x1 = x + 0.026,
      x2 = x + 0.974;
    for (let k = 0; k < 7; k++) {
      const h = k * 3 + 0.12;
      if (curve(x1) <= h) continue;
      const glass = ['#698592', '#536f82', '#425f72', '#395365'][Math.min(3, Math.floor(k * 0.34 + (j % 7) * 0.24))];
      quad(
        ribbon(x1, 16.95, h + 2.85),
        ribbon(x2, 16.95, h + 2.85),
        ribbon(x2, 16.95, h),
        ribbon(x1, 16.95, h),
        glass,
        'stone',
      );
    }
  }
  // Recessed entrance and the canopy.
  block(-6, 5.81, 17.2, 27, 12, 0.64, slate);
  for (let i = 0; i < 14; i++) {
    block(-18.5 + i * 1.93, 5.81, 17.58, 1.82, 11.83, 0.14, i % 4 ? '#496679' : '#668694');
    block(-19.42 + i * 1.93, 5.81, 17.7, 0.105, 12, 0.14, gold);
  }
  for (let i = 1; i < 4; i++) block(-6, i * 3, 17.7, 27, 0.11, 0.18, slate);
  block(-5.9, 11.7, 18, 28.5, 1.25, 3.44, limestone);
  block(-5.9, 11.03, 18, 28.5, 0.19, 3.55, gold);
  block(-1, 3.74, 18, 15, 0.72, 3.9, slate);
  block(-1, 3.38, 19.94, 15, 0.096, 0.18, '#ffd778', 'light');
  for (const x of [-7.9, 5.9]) rod([x, -0.65, 19], [x, 3.4, 19], 0.19, gold);
  for (const x of [-18.5, 6.5]) rod([x, -0.65, 18.45], [x, 11, 18.45], 0.28, milk);
  for (const x of [17, 23, 29, -27, -32]) plant(x, 19.45, 3.35, true);
  for (const side of [-1, 1]) {
    block(side * 24.1, 30.86, -1.8, 24.2, 0.49, 36.8, limestone);
    block(0, 30.86, side === 1 ? 13.35 : -15.12, 24.05, 0.49, side === 1 ? 6.7 : 10.24, limestone);
    block(side * 12.02, 31.14, 0, 0.33, 0.36, 20.3, metal);
    block(0, 31.1, side * 10, 24.2, 0.28, 0.32, metal);
    for (let j = 0; j < 7; j++) block(side * 24.1, 31.12, -17 + j * 5, 24, 0.023, 0.063, '#b7b4b2');
  }
  const brand = new T.PlaneGeometry(14.5, 7.25),
    uv = brand.attributes.uv;
  for (let j = 0; j < 4; j++) uv.setXY(j, (1 + uv.getX(j) * 405) / 4096, 1 - (1 + (1 - uv.getY(j)) * 181) / 2048);
  add(brand.translate(25.5, 24.78, 17.05), '#ffffff', 'window');
  finish();
  const gallery = buildGallery({
    occupants,signs,
    start(g) {
      group = g;
      scene.add(g);
    },
    finish,
    add,
    block,
    rod,
    quad,
    front,
    plant,
    shadow,
    hitMat,
  });
  const marker = new T.Group();
  const tag = new T.MeshBasicMaterial({ color: '#ff481d' });
  marker.add(new T.Mesh(new T.ConeGeometry(0.29, 1.16, 18).rotateX(Math.PI).translate(0, 0.67, 0), tag));
  marker.add(new T.Mesh(new T.SphereGeometry(0.48, 22, 16).translate(0, 1.67, 0), tag));
  marker.add(new T.Mesh(new T.TorusGeometry(0.84, 0.085, 10, 32).rotateX(Math.PI / 2).translate(0, 0.17, 0), tag));
  scene.add(marker);
  const sun = new T.DirectionalLight('#fff2d9', 2.12);
  sun.position.set(-28, 43, 35);
  const rim = new T.DirectionalLight('#fff2de', 0.56);
  rim.position.set(26, 19, -35);
  scene.add(sun, rim, new T.HemisphereLight('#fffbf6', '#ffd4ad', 1.66));
  return {
    scene,
    levels,
    roof,
    shared,
    shell,
    gallery,
    marker,
    H,
    dispose() {
      scene.traverse((o) => {
        if (o instanceof T.Mesh) o.geometry.dispose();
      });
      for (const item of [...Object.values(mats), glow, hitMat, tag, atlas, tile, soft]) item.dispose();
      scene.clear();
    },
  };
}
