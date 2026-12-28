import { MapIcon } from './MapIcon';
import { useRef, useState } from 'react';
import { t } from '../../i18n';
import { matches, type Destination } from './search';

export function FindPlace({
  floors,
  choose,
  destinations,
  mapResults,
}: {
  destinations: Destination[];
  mapResults: (level: number, query: string) => void;
  floors: string[];
  choose: (level: number, place: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const label = t('ابحث في كل الطوابق', 'Search all floors');

  const results = destinations.filter((r) => matches(r, query));
  return (
    <>
      <button
        className="tour-find"
        aria-haspopup="dialog"
        title={label}
        type="button"
        onClick={() => {
          dialog.current?.showModal();
          dialog.current?.querySelector('input')?.focus();
        }}
      >
        <MapIcon name="search" />
        <span>{t('ابحث عن محل أو مطعم', 'Find a store or café')}</span>
      </button>
      <dialog className="tour-search" ref={dialog} aria-label={label}>
        <div>
          <input
            type="search"
            aria-label={label}
            placeholder={t('اسم المحل أو الفئة', 'Store or category')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" aria-label={t('إغلاق', 'Close')} onClick={() => dialog.current?.close()}>
            ×
          </button>
        </div>
        {query.trim() && results.length > 1 && (
          <button
            type="button"
            className="show-matches"
            onClick={() => {
              dialog.current?.close();
              mapResults(results[0].level, query);
            }}
          >
            {t('اعرض النتائج على المخطط', 'Map results')} · {results.length}
          </button>
        )}
        <section key={query}>
          {results.map(({ level, place, title }) => (
            <button
              key={level + place}
              type="button"
              onClick={() => {
                dialog.current?.close();
                choose(level, place);
              }}
            >
              <bdi>{title}</bdi>
              <span>{floors[level]}</span>
            </button>
          ))}
          {!results.length && (
            <p role="status">
              {t('ما لقينا اسم مطابق بالمخطط. جرّب اسم ثاني.', 'No match in these plans. Try another name.')}
            </p>
          )}
        </section>
      </dialog>
    </>
  );
}
