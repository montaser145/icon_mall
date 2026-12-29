import { buildTrail, type Trail } from './trail';
import { waypoint, world } from './paths';
import { demoServices } from './services';
import * as T from 'three';
import type { Occupants } from './gallery';
import { buildMall } from './model';
import type { View } from './plan';

export function createViewer(
  canvas: HTMLCanvasElement,
  labels: HTMLDivElement,
  pick: (level: number, place: string) => void,
  failed: () => void,
  occupants?:Occupants,
) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!context) throw new Error('WebGL 2 unavailable');
  const gl = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  const m = buildMall(occupants),
    iso = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 400),
    hall = new T.PerspectiveCamera(73, 1, 0.09, 180);
  const gallery = m.gallery;
  for (const d of occupants ? [] : demoServices()) {
    const [x, z] = world(d.level, waypoint(d.level, d.place));
    gallery.anchors.set(d.level + ':' + d.place, new T.Vector3(x, 0.55, z));
  }
  let trail: ReturnType<typeof buildTrail> | undefined,
    progress = 0,
    tracking = false,
    spread = 0,
    flight = 0,
    flightStart = 0;
  const plain = gallery.picks[0]?.material;
  const highlight = new T.MeshBasicMaterial({ color: '#ffcb32', transparent: true, opacity: 0.32, depthWrite: false });
  const section = [new T.Plane(new T.Vector3(0, 0, -1), 8.71)];
  let approach = 1;
  const pan = new T.Vector2(),
    basePan = new T.Vector2(),
    midpoint = new T.Vector2();
  const cores = navigator.hardwareConcurrency || 4;
  let ratio = Math.min(devicePixelRatio || 1, cores <= 4 ? 1.55 : 2.25);
  let visible = true;
  let slow = 0,
    frames = 0,
    last = 0;
  const ratios = new Map<string, number>();
  const measure = document.createElement('canvas').getContext('2d');
  if (measure) measure.font = '600 12px Arial';
  function radius(text: string) {
    if (!ratios.has(text))
      ratios.set(text, Math.min(69, Math.max(23, 17 + (measure?.measureText(text).width ?? text.length * 7) / 2)));
    return ratios.get(text)!;
  }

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
      if (!node.dataset.key) continue;
      const v = gallery.anchors.get(view.level + ':' + node.dataset.key)?.clone();
      node.hidden = true;
      if (!v) continue;
      v.y += view.level * gallery.spacing;
      v.project(iso);
      const x = ((v.x + 1) * w) / 2,
        y = ((1 - v.y) * h) / 2;
      let compact = false;
      let width = radius(node.textContent || '');
      const collides = (size: number) =>
        used.some(([cx, cy, r]) => Math.abs(y - cy) < 45 && Math.abs(x - cx) < size + r + 3);
      if (x < width || x > w - width || collides(width)) {
        compact = true;
        width = 17;
      }
      node.classList.toggle('mini-label', compact);
      if (
        x < width ||
        x > w - width ||
        y < 24 ||
        (y < 87 && (x - width < 144 || x + width > w - 75)) ||
        (y > h - 125 && x - width < 76) ||
        y > h - 24 ||
        (y > h - 85 && x + width > w - 76) ||
        collides(width)
      )
        continue;
      used.push([x, y, width]);
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.hidden = false;
    }
  }
  function draw() {
    if (!active || !visible || document.hidden || !canvas.clientHeight || !canvas.clientWidth) return;
    const { inside, level, place } = view,
      aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1),
      all = level < 0;
    const focus = gallery.anchors.get(level + ':' + place);
    const spacing = gallery.spacing + spread * 10;
    const trackPoint = trail?.move(progress);
    const open = !inside && !view.exterior;
    m.shell.visible = m.roof.visible = !open;
    m.shared.visible = inside;
    gallery.supports.visible = gallery.penthouse.visible = open && all && spread < 0.02;
    gallery.levels.forEach((f, i) => {
      f.position.y = i * spacing;
      f.visible = open && (all || level === i);
    });
    gl.clippingPlanes = inside && all ? section : [];
    m.marker.visible = !!focus && !inside && !trail;
    for (const hit of gallery.picks) {
      const selected =
        hit.userData.level === level && (hit.userData.name === place || view.matches?.includes(hit.userData.name));
      hit.material = selected ? highlight : plain;
    }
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
              v.y += i * spacing;
              extend(v);
            }
        });
        if (all && !view.exploded) for (const x of [-13, 8.6]) extend(new T.Vector3(x, gallery.spacing * 5 + 12.4, -11.2));
        width = box.max.x - box.min.x;
        height = box.max.y - box.min.y;
        const center = box.getCenter(new T.Vector2());
        at.copy(right).multiplyScalar(center.x).addScaledVector(up, center.y);
        if (trackPoint && tracking) at.lerp(trackPoint, 0.88);
        if (focus && !trail) at.lerp(focus.clone().add(new T.Vector3(0, level * gallery.spacing, 0)), approach);
      }
      // Fit the projected building, reserving room for floating controls even on short screens.
      const border = h < 360 && w > 310 ? 51 : 65;
      const clearance = all && w < 500 && h > 350 ? 18 : 0;
      const available = Math.max(h * 0.5, h - border * 2 - clearance);
      const half = Math.max(width / (aspect * 0.935), (height * h) / available) / (2 * zoom);
      const dx = Math.max(0, ((width * h) / (half * 2) - w) / 2);
      const dy = Math.max(0, ((height * h) / (half * 2) - available) / 2);
      pan.set(clamp(pan.x, -dx, dx), clamp(pan.y, -dy, dy));
      iso.setViewOffset(w, h, -pan.x, clearance / 2 - pan.y, w, h);
      iso.left = -half * aspect;
      iso.right = half * aspect;
      iso.top = half;
      iso.bottom = -half;
      iso.position.setFromSphericalCoords(110, Math.PI / 2 - pitch, yaw).add(at);
      iso.lookAt(at);
      iso.updateProjectionMatrix();
      gl.setClearColor(0, 0);
      gl.render(m.scene, iso);
      if (!all && !place && !trail) layoutLabels();
      const project = (p: T.Vector3) => {
        const v = p.clone().project(iso);
        return [((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2];
      };
      if (view.exploded) {
        labels.querySelectorAll<HTMLElement>('[data-deck]').forEach((node) => {
          const i = Number(node.dataset.deck);
          const [x, y] = project(new T.Vector3(-30, i * spacing + 1, 4));
          node.hidden = y < 85 || y > h - 28 || x < -10 || x > w + 40;
          node.style.left = clamp(x - 21, y > h - 130 ? 91 : 24, w - (y > h - 85 ? 91 : 24)) + 'px';
          node.style.top = clamp(y, 27, h - 27) + 'px';
        });
      }
      if (trail) {
        for (const node of labels.querySelectorAll<HTMLElement>('[data-stop]')) {
          const start = node.dataset.stop === 'start';
          const [x, y] = project(start ? trail.start : trail.end);
          node.hidden = x < 0 || x > w || y < 0 || y > h;
          node.style.left = clamp(x, node.offsetWidth / 2 + 3, w - node.offsetWidth / 2 - 3) + 'px';
          node.style.top = clamp(y + (start ? 26 : -26), 16, h - 16) + 'px';
        }
      }
      const pin = labels.parentElement?.querySelector<HTMLElement>('.tour-pin');
      if (pin && focus) {
        const xy = m.marker.position.clone().project(iso);
        pin.style.left = clamp(((xy.x + 1) * w) / 2, pin.offsetWidth / 2, w - pin.offsetWidth / 2) + 'px';
        pin.style.bottom = clamp(((1 + xy.y) * h) / 2 + 28, 48, Math.max(48, h - 101)) + 'px';
      }
    }
    canvas.dataset.rendered = inside ? 'hall' : view.exterior ? 'exterior' : 'model';
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    gl.setPixelRatio(Math.min(ratio, Math.sqrt(1800000 / (w * h))));
    pan.set(0, 0);
    gl.setSize(w, h, false);
    draw();
  }
  function animateTrail(time: number) {
    flight = 0;
    if (
      !active ||
      !trail ||
      !visible ||
      document.hidden ||
      !canvas.clientWidth ||
      progress >= 1 ||
      (motion.matches && !tracking)
    )
      return;
    if (!flightStart) flightStart = time;
    progress = Math.min(1, (time - flightStart) / trail.duration);
    draw();
    if (progress < 1) flight = requestAnimationFrame(animateTrail);
  }
  function resume() {
    if (!flight && trail && progress < 1 && (!motion.matches || tracking)) {
      flightStart = performance.now() - progress * trail.duration;
      flight = requestAnimationFrame(animateTrail);
    }
  }
  function update(next: View, route?: Trail) {
    cancelAnimationFrame(flight);
    flight = 0;
    trail?.dispose();
    trail = undefined;
    tracking = !!route?.follow;
    progress = 0;
    const prevSpread = spread;
    if (route) {
      trail = buildTrail(next.level, next.level * gallery.spacing, route);
      m.scene.add(trail.group);
      canvas.dataset.route = String(route.points.length);
      resume();
    } else delete canvas.dataset.route;
    canvas.dataset.exploded = String(!!next.exploded);
    cancelAnimationFrame(raf);
    cancel();
    pan.set(0, 0);
    const from = eye,
      animate = view.inside && next.inside && view.level >= 0 && next.level >= 0 && !motion.matches;
    const unfold =
      !motion.matches && prevSpread !== Number(!!next.exploded) && next.level < 0 && !next.exterior && !next.inside;
    const travel = !route && !!next.place && !next.inside && view.place !== next.place && !motion.matches;
    view = next;
    yaw = view.inside
      ? view.level === -1
        ? 0
        : -0.39
      : view.exterior
        ? 0.49
        : view.level < 0
          ? 0.29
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
          : 0.305
        : view.place
          ? 0.48
          : 0.84;
    if (route) {
      yaw = 0.12;
      pitch = 1.09;
    }
    if (next.exploded) {
      yaw = 0.23;
      pitch = 0.275;
    }
    zoom = tracking ? 1.85 : view.place && !view.inside ? 3.36 : 1;
    const targetZoom = zoom;
    const to = view.level === -1 ? 11.9 : view.level * m.H + 1.66;
    const start = performance.now();
    function frame(t: number) {
      const a = unfold || travel || (animate && from !== to) ? Math.min(1, Math.max(0, (t - start) / 460)) : 1;
      const ease = a * a * (3 - 2 * a);
      spread = prevSpread + (Number(!!next.exploded) - prevSpread) * ease;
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
    if (action === 'top' && !view.inside) {
      pitch = Math.PI / 2 - 0.001;
      yaw = 0;
      pan.set(0, 0);
      draw();
      return;
    }
    if (action === 'reset') {
      if (trail) {
        tracking = false;
        zoom = 1;
        yaw = 0.12;
        pitch = 1.09;
        pan.set(0, 0);
        draw();
        return;
      }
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
  function center() {
    const [a, b] = fingers.values();
    const r = canvas.getBoundingClientRect();
    return a
      .clone()
      .lerp(b, 0.5)
      .sub(new T.Vector2(r.left + r.width / 2, r.top + r.height / 2));
  }
  function down(e: PointerEvent) {
    stopApproach();
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, new T.Vector2(e.clientX, e.clientY));
    if (fingers.size > 1) {
      distance = gap();
      midpoint.copy(center());
      basePan.copy(pan);
      clearTimeout(tapTimer);
      lastTap = 0;
      initial = zoom;
      drag = null;
      return;
    }
    drag = { x: e.clientX, y: e.clientY, start: yaw, pitch };
  }
  function redraw() {
    if (!paint)
      paint = requestAnimationFrame((time) => {
        paint = 0;
        if (last && time - last < 200) {
          frames++;
          if (time - last > 34) slow++;
          if (frames === 12) {
            if (slow > 6 && ratio > 1) {
              ratio = Math.max(1, ratio * 0.78);
              gl.setPixelRatio(Math.min(ratio, Math.sqrt(1800000 / (canvas.clientWidth * canvas.clientHeight))));
            }
            frames = slow = 0;
          }
        }
        last = time;
        draw();
      });
  }
  function move(e: PointerEvent) {
    if (!fingers.has(e.pointerId)) return;
    fingers.get(e.pointerId)?.set(e.clientX, e.clientY);
    if (fingers.size === 2) {
      zoom = clamp((initial * gap()) / distance, 0.75, view.inside ? 2 : 4);
      if (!view.inside) {
        pan
          .copy(basePan)
          .sub(midpoint)
          .multiplyScalar(zoom / initial)
          .add(center());
        pan.x = clamp(pan.x, -canvas.clientWidth * 0.45, canvas.clientWidth * 0.45);
        pan.y = clamp(pan.y, -canvas.clientHeight * 0.4, canvas.clientHeight * 0.4);
      }
      redraw();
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
    redraw();
  }
  let lastTap = 0,
    tapTimer = 0;
  const tapPos = new T.Vector2();
  function up(e: PointerEvent) {
    fingers.delete(e.pointerId);
    if (!drag || !e.isPrimary) return;
    const click = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5;
    drag = null;
    if (!click) return;
    if (e.pointerType === 'touch') {
      const time = performance.now(),
        pos = new T.Vector2(e.clientX, e.clientY);
      clearTimeout(tapTimer);
      if (lastTap && time - lastTap < 270 && tapPos.distanceTo(pos) < 28) {
        lastTap = 0;
        zoom = zoom >= (view.inside ? 1.9 : 3.9) ? 1 : Math.min(zoom * 1.65, view.inside ? 2 : 4);
        pan.set(0, 0);
        draw();
        return;
      }
      lastTap = time;
      tapPos.copy(pos);
      tapTimer = window.setTimeout(() => {
        lastTap = 0;
        pickPoint(e);
      }, 275);
      return;
    }
    pickPoint(e);
  }
  function pickPoint(e: PointerEvent) {
    if (view.inside || trail || !active || !canvas.clientWidth) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height),
      iso,
    );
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
    clearTimeout(tapTimer);
    lastTap = 0;
  }
  function lost(e: Event) {
    e.preventDefault();
    active = false;
    cancelAnimationFrame(raf);
    failed();
  }
  const refresh = () => {
    if (!document.hidden) {
      draw();
      resume();
    }
  };
  const visibility = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) {
      draw();
      resume();
    }
  });
  visibility.observe(canvas);
  document.addEventListener('visibilitychange', refresh);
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
      cancel();
      visibility.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('webglcontextlost', lost);
      cancelAnimationFrame(flight);
      trail?.dispose();
      highlight.dispose();
      m.dispose();
      gl.dispose();
    },
  };
}
