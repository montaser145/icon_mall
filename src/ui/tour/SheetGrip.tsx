import { useEffect, useRef } from 'react';
import { t } from '../../i18n';
import { MapIcon } from './MapIcon';

export function SheetGrip({ open, change, details }: { details?: boolean; open: boolean; change: (open: boolean) => void }) {
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const grip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = grip.current;
    if (!node) return;
    // Keep a sheet swipe from starting a browser fling that consumes the next tap.
    function claimSwipe(event: TouchEvent) {
      if (event.cancelable && start.current !== null && Math.abs(event.touches[0].clientY - start.current) > 8)
        event.preventDefault();
    }
    node.addEventListener('touchmove', claimSwipe, { passive: false });
    return () => node.removeEventListener('touchmove', claimSwipe);
  }, []);
  return (
    <button
      ref={grip}
      className="sheet-grip"
      aria-expanded={open}
      aria-controls={details ? 'tour-detail' : 'tour-floor-list'}
      aria-label={
        details
          ? t('تفاصيل الوجهة', 'Place details') +
            ' · ' +
            (open ? t('طي التفاصيل', 'Collapse details') : t('توسيع التفاصيل', 'Expand details'))
          : t('اختر الطابق', 'Choose a floor') +
            ' · ' +
            (open ? t('طي قائمة المحلات', 'Collapse places') : t('عرض قائمة المحلات', 'Show places'))
      }
      onPointerDown={(e) => {
        if (!e.isPrimary) return;
        start.current = e.clientY;
        dragged.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (start.current === null || !e.isPrimary) return;
        const dy = e.clientY - start.current;
        start.current = null;
        if (Math.abs(dy) > 18) {
          dragged.current = true;
          change(dy < 0);
        }
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
      onClick={(e) => {
        if (!dragged.current || e.detail === 0) change(!open);
        dragged.current = false;
      }}
    >
      <span>{details ? t('تفاصيل الوجهة', 'Place details') : t('اختر الطابق', 'Choose a floor')}</span>
      <MapIcon name="layers" size={24} />
    </button>
  );
}
