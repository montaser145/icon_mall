import * as T from 'three';
import { world } from './paths';

export type Trail = { points: [number, number][]; follow: boolean; replay: number };
export function buildTrail(level: number, y: number, trail: Trail) {
  const group = new T.Group();
  const points = trail.points.map((p) => {
    const [x, z] = world(level, p);
    return new T.Vector3(x, y + 0.5, z);
  });
  const line = new T.CurvePath<T.Vector3>();
  for (let i = 1; i < points.length; i++) line.add(new T.LineCurve3(points[i - 1], points[i]));
  const duration = Math.min(11000, Math.max(3600, line.getLength() * 205));
  const objects: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[] = [];
  // Render over roofs so an aisle remains visible even at a low camera angle.
  function add(g: T.BufferGeometry, c: string, pos?: T.Vector3) {
    const mesh = new T.Mesh(
      g,
      new T.MeshBasicMaterial({ color: c, depthTest: false, depthWrite: false, transparent: true }),
    );
    if (pos) mesh.position.copy(pos);
    mesh.renderOrder = 40 + objects.length;
    objects.push(mesh);
    group.add(mesh);
    return mesh;
  }
  if (points.length > 1) {
    for (const [radius, color] of [
      [0.62, '#ffffff'],
      [0.39, '#5d1232'],
    ] as const)
      add(new T.TubeGeometry(line, Math.max(24, Math.ceil(line.getLength() * 5)), radius, 8, false), color);
  }
  const start = points[0],
    end = points.at(-1)!;
  function spot(pos: T.Vector3, color: string) {
    add(new T.SphereGeometry(1.34, 20, 12), '#ffffff', pos);
    add(new T.SphereGeometry(1.02, 20, 12), color, pos);
  }
  spot(start, '#00705a');
  if (points.length > 1) spot(end, '#de3e21');
  const pulse = add(new T.RingGeometry(1.4, 1.7, 32).rotateX(-Math.PI / 2), '#00705a', start);
  const dot = add(new T.SphereGeometry(0.66, 16, 12), '#ffcc36', start);
  dot.visible = false;
  return {
    group,
    duration,
    start,
    end,
    move(progress: number) {
      dot.visible = points.length > 1 && progress > 0 && progress < 1;
      if (dot.visible) line.getPoint(progress, dot.position);
      pulse.scale.setScalar(1 + 0.55 * ((progress * 5) % 1));
      pulse.material.opacity = 1 - ((progress * 5) % 1);
      return dot.visible ? dot.position : progress >= 1 ? end : start;
    },
    dispose() {
      group.removeFromParent();
      for (const o of objects) {
        o.geometry.dispose();
        o.material.dispose();
      }
    },
  };
}
