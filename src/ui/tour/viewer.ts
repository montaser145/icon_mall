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
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const ray = new T.Raycaster();
  let view: View = { inside: false, level: -1, place: '' },
    yaw = 0.49,
    pitch = 0.49,
    zoom = 1,
    eye = 19.45;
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
      const v = m.anchors.get(view.level + ':' + node.textContent)?.clone();
      node.hidden = true;
      if (!v) continue;
      v.y += view.level * m.H;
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
    const focus = m.anchors.get(level + ':' + place);
    m.shell.visible = all || inside;
    m.roof.visible = m.shared.visible = inside || all;
    m.marker.visible = !!focus && !inside;
    if (focus) m.marker.position.copy(focus).y += level * m.H;
    m.levels.forEach((f, i) => {
      f.visible = inside || all || i === level;
    });
    if (inside) {
      hall.aspect = aspect;
      hall.fov = clamp(78 - 20 * Math.log2(Math.max(0.68, aspect)) - 17 * (zoom - 1), 48, 94);
      hall.position.set(-0.4, eye, all ? -6.65 : 8.22);
      hall.rotation.set(pitch, yaw, 0, 'YXZ');
      hall.updateProjectionMatrix();
      gl.setClearColor('#d5edf6', 1);
      gl.render(m.scene, hall);
    } else {
      const at = new T.Vector3(0, all ? 16 : level * m.H + 2, 0);
      if (focus) at.copy(focus).y += level * m.H;
      const width = 74 * Math.abs(Math.cos(yaw)) + 40 * Math.abs(Math.sin(yaw));
      const height =
        (all ? 37 : 8) * Math.cos(pitch) + (40 * Math.abs(Math.cos(yaw)) + 74 * Math.abs(Math.sin(yaw))) * Math.sin(pitch);
      const h = canvas.clientHeight,
        w = canvas.clientWidth;
      const half = (Math.max(width / aspect, (height * h) / (h - 58)) * 0.524) / zoom;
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
    canvas.dataset.rendered = inside ? 'hall' : 'model';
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
      animate = view.inside && next.inside && !motion.matches;
    view = next;
    yaw = view.inside ? (view.level === -1 ? Math.PI : -0.39) : view.level < 0 ? 0.49 : 0.22;
    pitch = view.inside
      ? view.level === -1
        ? 0.09
        : view.level === 5
          ? 0.06
          : view.level < 2
            ? 0.44
            : -0.19
      : view.level < 0
        ? 0.49
        : 1.08;
    zoom = view.place && !view.inside ? 2.95 : 1;
    const to = view.level === -1 ? 19.45 : view.level * m.H + 1.66;
    const start = performance.now();
    function frame(t: number) {
      const a = animate && from !== to ? Math.min(1, Math.max(0, (t - start) / 460)) : 1;
      eye = from + (to - from) * (a * a * (3 - 2 * a));
      draw();
      if (a < 1) raf = requestAnimationFrame(frame);
    }
    frame(start);
  }
  function act(action: string) {
    if (action === 'reset') {
      update(view);
      return;
    }
    if (action === 'left' || action === 'right') yaw += (action === 'left' ? 1 : -1) * 0.38;
    else zoom = clamp(zoom * (action === 'in' ? 1.24 : 1 / 1.24), 0.75, view.inside ? 2 : 4);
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
      const hit = ray.intersectObjects([m.shell, m.roof], true).find((h) => h.point.y >= 0);
      if (hit) pick(clamp(Math.floor(hit.point.y / m.H), 0, 5), '');
      return;
    }
    const hit = ray.intersectObjects(
      m.picks.filter((p) => p.parent?.visible),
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
