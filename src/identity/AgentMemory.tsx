import { getLang, t } from '../i18n';

type Filters = {
  minMinor?: number | null;
  maxMinor: number | null;
  people: number | null;
  floor: number | null;
  offersOnly: boolean;
};
type Summary = Filters & { cheapest?: boolean; query: string; near: boolean; tool: string };
type Thread = { id: string; revision: number; pinned: boolean; topic: string; tool: string; at: number };
export type Memory = {
  days: number;
  currency: string;
  active: null | {
    id: string;
    revision: number;
    generation: number;
    current: Summary | null;
    exclusions: string[];
    skipped: number;
    optionCount: number;
    selected: number;
    canUndo: boolean;
    canSave: boolean;
    history: Summary[];
  };
  threads: Thread[];
  saved: null | { revision: string; filters: Filters };
};
export type Review = {
  proof: string;
  action: 'save' | 'remove' | 'delete' | 'forget';
  filters?: Filters;
  topic?: string;
  expiresAt: number;
};
const terms = new Map<string, [string, string]>([
  ['ورد', ['ورد', 'Roses']],
  ['قهوه', ['قهوة', 'Coffee']],
  ['بيتزا', ['بيتزا', 'Pizza']],
  ['برجر', ['برجر', 'Burgers']],
  ['لابتوب', ['لابتوب', 'Laptops']],
  ['نظارات', ['نظارات', 'Glasses']],
  ['احذيه', ['أحذية', 'Shoes']],
  ['مطاعم', ['مطاعم', 'Restaurants']],
  ['مصعد', ['مصعد', 'Elevator']],
  ['تلفون', ['هاتف', 'Phone']],
  ['شاحن', ['شاحن', 'Charger']],
  ['رياضي', ['رياضي', 'Sports']],
  ['حمام', ['دورات المياه', 'Restrooms']],
  ['درج', ['درج', 'Stairs']],
  ['مدخل', ['مدخل', 'Entrance']],
]);
function topic(query: string, tool: string) {
  if (query) {
    if (!['recommend', 'facilities', 'directory'].includes(tool)) return query;
    return query
      .split(' ')
      .map((w) => {
        const pair = terms.get(w);
        return pair ? t(...pair) : w;
      })
      .join(' ');
  }
  switch (tool) {
    case 'recommend':
      return t('اقتراحات', 'Recommendations');
    case 'knowledge':
      return t('معلومات المول', 'Mall information');
    case 'directory':
      return t('الدليل', 'Directory');
    case 'events':
      return t('الفعاليات', 'Events');
    default:
      return t('بحث', 'Search');
  }
}
function describe(f: Filters, currency: string) {
  return [
    !!f.minMinor && t('من ', 'From ') + '\u2066' + (f.minMinor / 100).toFixed(2) + ' ' + currency + '\u2069',
    f.maxMinor !== null &&
      t('حتى ', 'Up to ') + '\u2066' + (f.maxMinor / 100).toFixed(2) + ' ' + currency + '\u2069',
    f.people !== null && t('عدد الأشخاص ', 'Party of ') + f.people,
    f.floor !== null && t('الطابق ', 'Floor ') + f.floor,
    f.offersOnly && t('العروض فقط', 'Offers only'),
  ]
    .filter(Boolean)
    .join(' · ');
}
export function MemoryPanel({
  memory,
  review,
  act,
  cancel,
  busy,
}: {
  memory: Memory;
  review?: Review;
  act: (body: object) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const { active, saved, threads, currency, days } = memory;
  const request = active?.current;
  const target = { conversation: active?.id, revision: active?.revision };
  const describeRequest = (s: Summary) =>
    [
      topic(s.query, s.tool),
      describe(s, currency),
      s.near && t('الأقرب', 'Nearest'),
      s.cheapest && t('الأرخص', 'Lowest price'),
    ]
      .filter(Boolean)
      .join(' · ');
  const retention = days
    ? t('مدة الاحتفاظ بالأيام', 'Retention in days') + ' · ' + days
    : t('لهذه الجلسة فقط', 'This session only');
  if (review)
    return (
      <section className="ag-memory ag-review" aria-live="polite">
        <b>
          {
            {
              save: t('حفظ هذه التفضيلات؟', 'Save these preferences?'),
              remove: t('مسح التفضيلات المحفوظة؟', 'Remove saved preferences?'),
              forget: t('نسيان سياق المحادثة؟', 'Forget this context?'),
              delete: t('حذف المحادثة؟', 'Delete conversation?'),
            }[review.action]
          }
        </b>
        <p>
          {review.filters
            ? describe(review.filters, currency)
            : review.topic && topic(review.topic, 'recommend')}
        </p>
        <small>
          {review.action === 'save'
            ? retention +
              ' · ' +
              t(
                'تُستبدل التفضيلات السابقة، وتُطبّق فقط عند اختيارك.',
                'Replaces saved preferences. Apply them only when you choose.',
              )
            : review.action === 'remove'
              ? t('يبقى سياق بحثك الحالي.', 'Your current search stays.')
              : t(
                  'سيُمسح سياق البحث وسجل المحادثة وتبقى التفضيلات المحفوظة.',
                  'Search context and history will be erased. Saved preferences stay.',
                )}
        </small>
        <div className="ag-chips">
          <button className="btn" disabled={busy} onClick={() => act({ op: 'confirm', proof: review.proof })}>
            {t('تأكيد', 'Confirm')}
          </button>
          <button className="geo-chip" onClick={cancel} disabled={busy}>
            {t('إلغاء', 'Cancel')}
          </button>
        </div>
      </section>
    );
  return (
    <section className="ag-memory">
      {request && (
        <div className="ag-current">
          <b>{t('بحثك الحالي', 'Current search')}</b> <span dir="auto">{describeRequest(request)}</span>
          {!!active.exclusions.length && (
            <small>{t('باستثناء ', 'Except ') + active.exclusions.join('، ')}</small>
          )}
          {!!active.skipped && (
            <small>
              {t('خيارات مستبعدة', 'Skipped results')} · {active.skipped}
            </small>
          )}
        </div>
      )}
      <details>
        <summary>
          {t('الذاكرة والمحادثات', 'Memory and chats')} <small>{retention}</small>
        </summary>
        <div className="ag-stack">
          {saved && (
            <div>
              <b>{t('تفضيلاتي', 'My preferences')}</b>
              <p>{describe(saved.filters, currency)}</p>
              <div className="ag-chips">
                {request?.tool === 'recommend' && (
                  <button
                    className="geo-chip"
                    disabled={busy}
                    onClick={() => act({ op: 'reuse', ...target, preference: saved.revision })}
                  >
                    {t('طبّق على البحث', 'Apply to search')}
                  </button>
                )}
                <button
                  className="geo-chip"
                  disabled={busy}
                  onClick={() => act({ op: 'remove', preference: saved.revision })}
                >
                  {t('مسح التفضيلات', 'Remove preferences')}
                </button>
              </div>
            </div>
          )}
          {!saved && (
            <small>
              {t(
                'ما في تفضيلات محفوظة. منحتفظ بملخّصات البحث فقط.',
                'No saved preferences. Only search summaries are kept.',
              )}
            </small>
          )}
          {request && (
            <div className="ag-chips">
              {active.canSave && (
                <button
                  className="geo-chip"
                  disabled={busy}
                  onClick={() => act({ op: 'prepare', action: 'save', ...target })}
                >
                  {t('حفظ التفضيلات', 'Save preferences')}
                </button>
              )}
              <button
                className="geo-chip"
                disabled={busy}
                onClick={() => act({ op: 'prepare', action: 'forget', ...target })}
              >
                {t('انسَ السياق', 'Forget context')}
              </button>
            </div>
          )}
          {active && active.history.length > 1 && (
            <details>
              <summary>{t('تعديلات البحث', 'Search history')}</summary>
              <ol>
                {active.history.map((s, i) => (
                  <li key={i}>
                    {describeRequest(s)}{' '}
                    {i < active.history.length - 1 && (
                      <button
                        className="geo-chip"
                        disabled={busy}
                        onClick={() => act({ op: 'restore', ...target, index: i })}
                      >
                        {t('استرجاع البحث', 'Restore search')}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {threads.map((x) => {
            const item = { conversation: x.id, revision: x.revision };
            return (
              <div key={x.id} className="ag-past">
                <b dir="auto">{topic(x.topic, x.tool)}</b>{' '}
                <small>
                  {new Date(x.at).toLocaleString(getLang() === 'ar' ? 'ar-u-nu-latn-ca-gregory' : 'en-GB', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </small>
                <div className="ag-chips">
                  {x.id !== active?.id && (
                    <button
                      className="geo-chip"
                      disabled={busy}
                      onClick={() => act({ op: 'resume', ...item })}
                    >
                      {t('متابعة', 'Resume')}
                    </button>
                  )}
                  <button
                    className="geo-chip"
                    disabled={busy}
                    onClick={() => act({ op: 'pin', pinned: !x.pinned, ...item })}
                  >
                    {x.pinned ? t('إلغاء التثبيت', 'Unpin') : t('تثبيت', 'Pin')}
                  </button>
                  <button
                    className="geo-chip"
                    disabled={busy}
                    onClick={() => act({ op: 'prepare', action: 'delete', ...item })}
                  >
                    {t('حذف', 'Delete')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </details>
    </section>
  );
}
