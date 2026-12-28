import { FindPlace } from './FindPlace';
import { useEffect, useRef, useState } from 'react';
import { getLang, t } from '../../i18n';
import { places, type View } from './plan';
import { createViewer } from './viewer';
import './tour.css';

export default function MallTour({ exit }: { exit?: () => void }) {
  const en = getLang() === 'en';
  const floors = en
    ? ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth']
    : ['الأرضي', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'];
  const labels = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    api = useRef<ReturnType<typeof createViewer> | null>(null);
  const [view, setView] = useState<View>({ level: -1, inside: false, place: '' });
  const [error, setError] = useState(false);
  const { level, inside, place, exterior } = view;
  useEffect(() => {
    if (error || !canvas.current || !labels.current) return;
    try {
      api.current = createViewer(
        canvas.current,
        labels.current,
        (level, place) => setView({ level, place, inside: false }),
        () => setError(true),
      );
    } catch {
      setError(true);
    }
    return () => {
      api.current?.dispose();
      api.current = null;
    };
  }, [error]);
  useEffect(() => {
    api.current?.update(view);
  }, [view, error]);
  const label = level === -1 ? t('كل الطوابق', 'All floors') : t('الطابق ' + floors[level], floors[level] + ' floor');
  const mode = exterior ? t('الواجهة', 'Exterior') : inside ? t('البهو', 'Atrium') : t('المجسّم', 'Model');
  const tools = [
    ['left', '↶', t('تدوير لليسار', 'Rotate left')],
    ['out', '−', t('إبعاد', 'Zoom out')],
    ['reset', '⌂', t('إعادة ضبط الكاميرا', 'Reset camera')],
    ['in', '+', t('تقريب', 'Zoom in')],
    ['right', '↷', t('تدوير لليمين', 'Rotate right')],
  ];
  return (
    <section className="mall-tour" aria-label={t('جولة آيكون مول', 'Icon Mall tour')}>
      <div className="tour-head">
        <h1 dir="ltr">ICON MALL</h1>
        {!error && (
          <div className="tour-modes">
            <button
              type="button"
              aria-pressed={!inside && !exterior}
              onClick={() => setView({ ...view, inside: false, exterior: false })}
            >
              {t('المجسّم', 'Model')}
            </button>
            <button
              type="button"
              aria-pressed={!!exterior}
              onClick={() => setView({ level: -1, inside: false, exterior: true, place: '' })}
            >
              {t('الواجهة', 'Exterior')}
            </button>
            <button type="button" aria-pressed={inside} onClick={() => setView({ ...view, inside: true, exterior: false })}>
              {t('داخل المول', 'Atrium')}
            </button>
          </div>
        )}
      </div>
      {error ? (
        <div className="tour-error" role="status">
          <p>
            {t(
              'تعذّر عرض الجولة ثلاثية الأبعاد. يمكنك تصفّح أسماء المحلات حسب الطابق.',
              '3D unavailable. You can still browse the floor listings.',
            )}
          </p>
          <button type="button" onClick={() => setError(false)}>
            {t('حاول ثانية', 'Try again')}
          </button>
        </div>
      ) : (
        <div className="tour-stage">
          <canvas ref={canvas} role="img" aria-label={[mode, label, !inside && place].filter(Boolean).join(' · ')} />
          <div ref={labels} className="tour-labels">
            {level >= 0 &&
              !inside &&
              !place &&
              places[level].map((name) => (
                <button type="button" dir="ltr" hidden key={name} onClick={() => setView({ ...view, place: name })}>
                  {name}
                </button>
              ))}
          </div>
          {!!place && !inside && (
            <button
              className="tour-pin"
              dir="auto"
              onClick={() => setView({ ...view, place: '' })}
              aria-label={t('إلغاء اختيار ', 'Clear selection ') + place}
            >
              {place} ×
            </button>
          )}
          <div className="tour-tools" dir="ltr">
            {tools.map(([a, s, name]) => (
              <button type="button" key={a} aria-label={name} title={name} onClick={() => api.current?.act(a)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="tour-levels" role="group" aria-label={t('اختر طابقاً', 'Choose a floor')}>
        {floors.map((name, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={level === i}
            onClick={() => setView({ inside, level: level === i ? -1 : i, place: '' })}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="tour-choices" aria-live="polite">
        {level < 0 && <FindPlace floors={floors} choose={(level, place) => setView({ level, place, inside: false })} />}
        {level >= 0 ? (
          <button type="button" onClick={() => setView({ inside, level: -1, place: '' })}>
            {t('كل الطوابق', 'All floors')}
          </button>
        ) : (
          <span className="tour-hint">
            {error ? t('اختر طابقًا', 'Select a floor') : t('اسحب لتغيير زاوية الرؤية', 'Drag to change the view')}
          </span>
        )}
        {level >= 0 && (!inside || error) && (
          <select
            aria-label={t('المحلات والمعالم', 'Stores and landmarks')}
            dir="auto"
            value={place}
            onChange={(e) => setView({ ...view, place: e.target.value })}
          >
            <option value="">{t('اختر وجهتك', 'Pick a place')}</option>
            {places[level].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {level >= 0 && inside && !error && (
          <button type="button" onClick={() => setView({ ...view, inside: false })}>
            {t('محلات الطابق', 'Floor stores')}
          </button>
        )}
      </div>
      <div className="tour-foot">
        <small>{t('تصوّر تقريبي للمول حسب المخططات المتاحة', 'Illustrative model based on the available plans')}</small>
        {exit && (
          <button type="button" onClick={exit}>
            {t('رجوع للدليل', 'Back to directory')}
          </button>
        )}
      </div>
    </section>
  );
}
