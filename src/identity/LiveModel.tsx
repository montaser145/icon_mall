import { useEffect, useRef } from 'react';
import { getLang, n, t } from '../i18n';
import { createViewer } from '../ui/tour/viewer';
import { MapIcon } from '../ui/tour/MapIcon';
import type { Leg, Occupant, Floor } from './directoryTypes';

export default function LiveModel({
  units,
  level,
  pick,
  selected,
  leg,
  failed,
  floors,
  showLevel,
}: {
  floors: Floor[];
  showLevel: (i: number) => void;
  units: Occupant[];
  level: number;
  pick: (id: string) => void;
  selected: string;
  leg?: Leg;
  failed: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    labels = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createViewer> | null>(null);
  const callbacks = useRef({ pick, failed, showLevel });
  callbacks.current = { pick, failed, showLevel };
  const lang = getLang();
  useEffect(() => {
    const bindings = new Map(
      units.flatMap((u) => (u.shapeId ? [[u.shapeId, { id: u.id, title: n(u.name) }] as const] : [])),
    );
    try {
      viewer.current = createViewer(
        canvas.current!,
        labels.current!,
        (i, id) => (id ? callbacks.current.pick(id) : callbacks.current.showLevel(i)),
        () => callbacks.current.failed(),
        bindings,
      );
    } catch {
      callbacks.current.failed();
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [units, lang]);
  useEffect(() => {
    viewer.current?.update(
      { level, exploded: level === -1, inside: false, place: leg ? '' : selected },
      leg ? { points: leg.points, follow: false, replay: 0 } : undefined,
    );
  }, [level, selected, leg, units, lang]);
  return (
    <>
      <canvas ref={canvas} aria-label={t('مجسّم المول', '3D mall')} />
      <div ref={labels} className="tour-labels">
        {level === -1 &&
          floors
            .filter((f) => f.level >= 0 && f.level <= 5)
            .map((f) => (
              <button
                key={f.id}
                className="deck-tag"
                data-deck={f.level}
                aria-label={n(f.name)}
                onClick={() => showLevel(f.level)}
              >
                {f.level || 'G'}
              </button>
            ))}
        {!leg &&
          !selected &&
          units
            .filter((u) => u.shapeId?.startsWith(level + ':'))
            .map((u) => (
              <button
                type="button"
                data-key={u.id}
                hidden
                key={u.id}
                onClick={() => pick(u.id)}
                aria-label={n(u.name)}
              >
                {n(u.name)}
              </button>
            ))}
      </div>
      <div className="geo-tools" dir="ltr">
        {(['out', 'reset', 'in'] as const).map((action, i) => (
          <button
            className="ib"
            key={action}
            aria-label={[t('إبعاد', 'Zoom out'), t('ضبط العرض', 'Fit view'), t('تقريب', 'Zoom in')][i]}
            onClick={() => viewer.current?.act(action)}
          >
            <MapIcon name={action} />
          </button>
        ))}
      </div>
    </>
  );
}
