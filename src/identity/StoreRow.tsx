import type { ReactNode } from 'react';
import { n, t } from '../i18n';
import type { Label } from './directoryTypes';

const tones = ['#F0381B', '#1F6B57', '#8A2645', '#D9861F', '#3E6FA3', '#5F1730'];
// Each category keeps one colour bar. It groups the list and says nothing about the store.
const colour = (key = '') =>
  key ? tones[[...key].reduce((sum, c) => sum + c.charCodeAt(0), 0) % tones.length] : '#A58A93';
export function StoreRow({
  store: s,
  floor,
  tone,
  heart,
  children,
}: {
  store: { id: string; name: Label; unit: number; shapeId: string | null; hasCatalog?: boolean; way?: Label };
  floor: string;
  tone?: string;
  heart?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article>
      <span className="bar-tone" style={{ background: colour(tone) }} aria-hidden="true" />
      <div className="grow">
        <h3>
          <bdi>{n(s.name)}</bdi>
        </h3>
        <p className="mute">
          {floor} · {t('وحدة', 'Unit')} {s.unit}
        </p>
        {n(s.way) && <p className="mute">{n(s.way)}</p>}
        {(children || s.hasCatalog) && (
          <div className="row store-acts">
            {children}
            {s.hasCatalog && (
              <a className="geo-chip" href={'#v-catalog/' + s.id}>
                {t('المنتجات والعروض', 'Products & offers')}
              </a>
            )}
          </div>
        )}
      </div>
      {heart}
      {s.shapeId ? (
        <a className="btn sm" href={'#v-map/' + s.id}>
          {t('الخريطة', 'Map')}
        </a>
      ) : (
        <small className="mute">{t('غير محدد على الخريطة', 'Unmapped')}</small>
      )}
    </article>
  );
}
