import * as T from 'three';
import { buildMall } from './model';
import type { View } from './plan';

export function createViewer(
  canvas: HTMLCanvasElement,
  labels: HTMLDivElement,
  pick: (level: number, place: string) => void,
  failed: () => void,
) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!context) throw new Error('WebGL 2 unavailable');
  const gl = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const m = buildMall(),
    iso = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 400),
    hall = new T.PerspectiveCamera(73, 1, 0.09, 180);
  const gallery = m.gallery;
  const section = [new T.Plane(new T.Vector3(0, 0, -1), 8.71)];
  let approach = 1;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const ray = new T.Raycaster();
  let view: View = { inside: false, level: -1, place: '' },
    yaw = 0.49,
    pitch = 0.49,
    zoom = 1,
    eye = 11.9;
  let paint = 0,
    raf = 0,
    active = true,
    drag: { x: number; y: number; start: number; pitch: number } | null = null;
  const clamp = T.MathUtils.clamp;
  // Project live HTML labels instead of baking tiny text onto floor plans.
  function layoutLabels() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const used: number[][] = [];
    for (const node of labels.querySelectorAll('button')) {
      const v = gallery.anchors.get(view.level + ':' + node.textContent)?.clone();
      node.hidden = true;
      if (!v) continue;
      v.y += view.level * gallery.spacing;
      v.project(iso);
      const x = ((v.x + 1) * w) / 2,
        y = ((1 - v.y) * h) / 2;
      const width = Math.min(66, 12 + node.textContent.length * 3.3);
      if (
        x < width ||
        x > w - width ||
        y < 16 ||
        y > h - 77 ||
        used.some(([cx, cy, r]) => Math.abs(y - cy) < 34 && Math.abs(x - cx) < width + r + 4)
      )
        continue;
      used.push([x, y, width]);
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.hidden = false;
    }
  }
  function draw() {
    if (!active) return;
    const { inside, level, place } = view,
      aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1),
      all = level < 0;
    const focus = gallery.anchors.get(level + ':' + place);
    const open = !inside && !view.exterior;
    m.shell.visible = m.roof.visible = !open;
    m.shared.visible = inside;
    gallery.supports.visible = gallery.penthouse.visible = open && all;
    gallery.levels.forEach((f, i) => {
      f.visible = open && (all || level === i);
    });
    gl.clippingPlanes = inside && all ? section : [];
    m.marker.visible = !!focus && !inside;
    if (focus) m.marker.position.copy(focus).y += level * gallery.spacing;
    m.levels.forEach((f) => {
      f.visible = inside;
    });
    if (inside) {
      hall.aspect = aspect;
      hall.fov = clamp(78 - 20 * Math.log2(Math.max(0.68, aspect)) - 17 * (zoom - 1), 48, 94);
      if (all) {
        const w = canvas.clientWidth,
          h = canvas.clientHeight;
        hall.fov = clamp(76 - 5 * Math.log2(Math.max(0.65, aspect)) - 28 * (zoom - 1), 39, 85);
        hall.setViewOffset(w, h, 0, 28, w, h);
      } else hall.clearViewOffset();
      hall.position.set(0, eye, all ? 26.2 : 8.22);
      hall.rotation.set(all ? clamp(pitch, -0.26, 0.34) : pitch, all ? clamp(yaw, -0.48, 0.48) : yaw, 0, 'YXZ');
      hall.updateProjectionMatrix();
      gl.setClearColor('#d5edf6', 1);
      gl.render(m.scene, hall);
    } else {
      const h = canvas.clientHeight,
        w = canvas.clientWidth;
      const at = new T.Vector3(0, 16, 0);
      let width = 74 * Math.abs(Math.cos(yaw)) + 42 * Math.abs(Math.sin(yaw));
      let height = 37 * Math.cos(pitch) + (42 * Math.abs(Math.cos(yaw)) + 74 * Math.abs(Math.sin(yaw))) * Math.sin(pitch);
      if (open) {
        const right = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        const up = new T.Vector3(-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw));
        const box = new T.Box2();
        const extend = (p: T.Vector3) => box.expandByPoint(new T.Vector2(p.dot(right), p.dot(up)));
        gallery.bounds.forEach((points, i) => {
          if (all || level === i)
            for (const p of points) {
              const v = p.clone();
              v.y += i * gallery.spacing;
              extend(v);
            }
        });
        if (all) for (const x of [-13, 8.6]) extend(new T.Vector3(x, gallery.spacing * 5 + 12.4, -11.2));
        width = box.max.x - box.min.x;
        height = box.max.y - box.min.y;
        const center = box.getCenter(new T.Vector2());
        at.copy(right).multiplyScalar(center.x).addScaledVector(up, center.y);
        if (focus) at.lerp(focus.clone().add(new T.Vector3(0, level * gallery.spacing, 0)), approach);
      }
      const half = (Math.max(width / aspect, (height * h) / (h - 61)) * 0.535) / zoom;
      iso.setViewOffset(w, h, 0, 26, w, h);
      iso.left = -half * aspect;
      iso.right = half * aspect;
      iso.top = half;
      iso.bottom = -half;
      iso.position.setFromSphericalCoords(110, Math.PI / 2 - pitch, yaw).add(at);
      iso.lookAt(at);
      iso.updateProjectionMatrix();
      gl.setClearColor(0, 0);
      gl.render(m.scene, iso);
      if (!all && !place) layoutLabels();
    }
    canvas.dataset.rendered = inside ? 'hall' : view.exterior ? 'exterior' : 'model';
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    gl.setPixelRatio(Math.min(Math.max(devicePixelRatio, 1.35), 2.5, Math.sqrt(2100000 / (w * h))));
    gl.setSize(w, h, false);
    draw();
  }
  function update(next: View) {
    cancelAnimationFrame(raf);
    cancel();
    const from = eye,
      animate = view.inside && next.inside && view.level >= 0 && next.level >= 0 && !motion.matches;
    const travel = !!next.place && !next.inside && view.place !== next.place && !motion.matches;
    view = next;
    yaw = view.inside
      ? view.level === -1
        ? 0
        : -0.39
      : view.exterior
        ? 0.49
        : view.level < 0
          ? 0.56
          : view.place
            ? -0.42
            : 0.28;
    pitch = view.inside
      ? view.level === -1
        ? 0.073
        : view.level === 5
          ? 0.06
          : view.level < 2
            ? 0.44
            : -0.19
      : view.level < 0
        ? view.exterior
          ? 0.49
          : 0.366
        : view.place
          ? 0.48
          : 0.84;
    zoom = view.place && !view.inside ? 3.36 : 1;
    const targetZoom = zoom;
    const to = view.level === -1 ? 11.9 : view.level * m.H + 1.66;
    const start = performance.now();
    function frame(t: number) {
      const a = travel || (animate && from !== to) ? Math.min(1, Math.max(0, (t - start) / 460)) : 1;
      const ease = a * a * (3 - 2 * a);
      approach = travel ? ease : 1;
      if (travel) zoom = 1 + (targetZoom - 1) * ease;
      eye = from + (to - from) * ease;
      draw();
      if (a < 1) raf = requestAnimationFrame(frame);
    }
    frame(start);
  }
  function stopApproach() {
    if (approach < 1) {
      cancelAnimationFrame(raf);
      approach = 1;
      draw();
    }
  }
  function act(action: string) {
    stopApproach();
    if (action === 'reset') {
      update(view);
      return;
    }
    if (action === 'left' || action === 'right') {
      yaw += (action === 'left' ? 1 : -1) * (view.inside && view.level < 0 ? 0.22 : 0.38);
      if (view.inside && view.level < 0) yaw = clamp(yaw, -0.48, 0.48);
    } else zoom = clamp(zoom * (action === 'in' ? 1.24 : 1 / 1.24), 0.75, view.inside ? 2 : 4);
    draw();
  }
  const fingers = new Map<number, T.Vector2>();
  let distance = 0,
    initial = 1;
  function gap() {
    const [a, b] = fingers.values();
    return Math.max(1, a.distanceTo(b));
  }
  function down(e: PointerEvent) {
    stopApproach();
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, new T.Vector2(e.clientX, e.clientY));
    if (fingers.size > 1) {
      distance = gap();
      initial = zoom;
      drag = null;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, start: yaw, pitch };
  }
  function move(e: PointerEvent) {
    fingers.get(e.pointerId)?.set(e.clientX, e.clientY);
    if (fingers.size === 2) {
      zoom = clamp((initial * gap()) / distance, 0.75, view.inside ? 2 : 4);
      if (!paint)
        paint = requestAnimationFrame(() => {
          paint = 0;
          draw();
        });
      return;
    }
    if (!drag || !e.isPrimary) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) < 5) return;
    yaw = drag.start + dx * (view.inside ? 0.005 : -0.008);
    pitch = clamp(drag.pitch + dy * 0.005, view.inside ? -0.94 : 0.17, view.inside ? 0.94 : 1.46);
    if (view.inside && view.level < 0) {
      yaw = clamp(yaw, -0.48, 0.48);
      pitch = clamp(pitch, -0.26, 0.34);
    }
    if (!paint)
      paint = requestAnimationFrame(() => {
        paint = 0;
        draw();
      });
  }
  function up(e: PointerEvent) {
    fingers.delete(e.pointerId);
    if (!drag || !e.isPrimary) return;
    const click = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5;
    drag = null;
    if (!click || view.inside) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height), iso);
    if (view.level === -1) {
      if (!view.exterior) {
        const hit = ray.intersectObjects([...gallery.levels, gallery.penthouse], true)[0];
        if (hit) {
          const k = gallery.levels.findIndex((l) => l === hit.object.parent);
          pick(k < 0 ? 5 : k, '');
        }
        return;
      }
      const hit = ray.intersectObjects([m.shell, m.roof], true).find((h) => h.point.y >= 0);
      if (hit) pick(clamp(Math.floor(hit.point.y / m.H), 0, 5), '');
      return;
    }
    const hit = ray.intersectObjects(
      gallery.picks.filter((p) => p.parent?.visible),
      false,
    )[0];
    if (hit) pick(hit.object.userData.level, hit.object.userData.name);
  }
  function cancel() {
    drag = null;
    fingers.clear();
  }
  function lost(e: Event) {
    e.preventDefault();
    active = false;
    cancelAnimationFrame(raf);
    failed();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('webglcontextlost', lost);
  resize();
  return {
    update,
    act,
    dispose() {
      active = false;
      cancelAnimationFrame(paint);
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('webglcontextlost', lost);
      m.dispose();
      gl.dispose();
    },
  };
}
