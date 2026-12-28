import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { t } from '../../i18n';
import { MapIcon } from './MapIcon';
type Point = { x: number; y: number };
const clamp = (v: number, max: number) => Math.max(-max, Math.min(v, max));
export function PlanViewport({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null),
    fingers = useRef(new Map<number, Point>()),
    moved = useRef(false);
  const [view, set] = useState({ x: 0, y: 0, k: 1 });
  function update(k: number, from: Point = { x: 0, y: 0 }, to = from) {
    const b = box.current!;
    set((v) => {
      const scale = Math.max(1, Math.min(6, v.k * k));
      return {
        k: scale,
        x: clamp(to.x + ((v.x - from.x) * scale) / v.k, (b.clientWidth * (scale - 1)) / 2),
        y: clamp(to.y + ((v.y - from.y) * scale) / v.k, (b.clientHeight * (scale - 1)) / 2),
      };
    });
  }
  function point(e: PointerEvent) {
    const b = box.current!.getBoundingClientRect();
    return { x: e.clientX - b.x - b.width / 2, y: e.clientY - b.y - b.height / 2 };
  }
  function pose() {
    const [a, b = a] = [...fingers.current.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  const release = (e: PointerEvent) => fingers.current.delete(e.pointerId);
  return (
    <div className="plan-viewport" ref={box} data-scale={view.k.toFixed(2)}>
      <div
        className="plan-touch"
        onPointerDown={(e) => {
          if (!fingers.current.size) moved.current = false;
          fingers.current.set(e.pointerId, point(e));
          if (fingers.current.size > 1) moved.current = true;
          (e.target as Element).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const old = fingers.current.get(e.pointerId);
          if (!old) return;
          const p = point(e);
          if (!moved.current && Math.hypot(p.x - old.x, p.y - old.y) < 5) return;
          moved.current = true;
          const a = pose();
          fingers.current.set(e.pointerId, p);
          const b = pose();
          update(b.d / a.d, a, b);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onClickCapture={(e) => {
          if (e.detail && moved.current) e.stopPropagation();
        }}
      >
        <div style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')' }}>{children}</div>
      </div>
      <div className="plan-tools" dir="ltr">
        <button aria-label={t('تقريب المخطط', 'Zoom in on plan')} onClick={() => update(1.5)}>
          <MapIcon name="in" />
        </button>
        <button aria-label={t('إبعاد المخطط', 'Zoom out of plan')} onClick={() => update(1 / 1.5)}>
          <MapIcon name="out" />
        </button>
        <button aria-label={t('ضبط المخطط', 'Fit plan')} onClick={() => update(0)}>
          <MapIcon name="reset" />
        </button>
      </div>
    </div>
  );
}
