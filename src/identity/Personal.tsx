import { useEffect, useState, useRef } from 'react';
import { n, t } from '../i18n';
import { api, errorText, ApiFault } from './api';
import type { Label } from './directoryTypes';

type Favorite = { id: string; name: Label; floorName: Label; unit: number; shapeId: string | null };
type State = { revision: string; favorites: Favorite[]; days: number };
export function usePersonal(base: string, enabled: boolean, expired: () => void) {
  const [data, set] = useState<State>(),
    [error, warn] = useState(''),
    [working, busy] = useState(false),
    [version, reload] = useState(0);
  const url = base + '/personal';
  const generation = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const sequence = generation.current;
    const c = new AbortController();
    const refresh = () => reload((v) => v + 1);
    addEventListener('online', refresh);
    addEventListener('focus', refresh);
    api<State>(url, { signal: c.signal })
      .then((v) => {
        if (!c.signal.aborted && generation.current === sequence) {
          set(v);
          warn('');
        }
      })
      .catch((e) => {
        if (!c.signal.aborted && generation.current === sequence) {
          if (e instanceof ApiFault && e.status === 401) expired();
          else warn(errorText(e));
        }
      });
    return () => {
      c.abort();
      removeEventListener('online', refresh);
      removeEventListener('focus', refresh);
    };
  }, [url, enabled, version, expired]);
  async function update(body: { op: string; [key: string]: unknown }) {
    if (working) return false;
    generation.current++;
    busy(true);
    warn('');
    try {
      const next = await api<State>(url, { body });
      set(next);
      return true;
    } catch (e) {
      if (e instanceof ApiFault && e.status === 401) expired();
      else
        warn(
          e instanceof ApiFault && e.status === 409
            ? body.op === 'clear'
              ? t(
                  'تغيّرت بياناتك. حدّث الصفحة وراجع المسح مجددًا.',
                  'Data changed. Refresh and review before clearing.',
                )
              : t('وصلت إلى 100 محل. احذف محلًا لإضافة آخر.', '100 stores saved. Remove one to add another.')
            : errorText(e),
        );
      return false;
    } finally {
      generation.current++;
      busy(false);
    }
  }
  const button = (id: string, name: Label) => {
    const active = !!data?.favorites.some((f) => f.id === id);
    return (
      <button
        type="button"
        className="geo-chip fav"
        data-favorite
        disabled={!data || working}
        aria-pressed={active}
        aria-label={
          (active ? t('إزالة من المفضلة', 'Remove favorite') : t('إضافة للمفضلة', 'Add favorite')) +
          ' · ' +
          n(name)
        }
        onClick={() => update({ op: 'favorite', storeId: id, save: !active })}
      >
        <span aria-hidden>{active ? '♥' : '♡'}</span>
        {active ? t('محفوظ', 'Saved') : t('حفظ', 'Save')}
      </button>
    );
  };
  return {
    data,
    working,
    update,
    button,
    issue: error ? (
      <p role="alert">
        {error}{' '}
        <button className="geo-chip" onClick={() => reload((v) => v + 1)}>
          {t('تحديث', 'Retry')}
        </button>
      </p>
    ) : null,
  };
}
export function Personal({
  model,
  privacy,
  clearedLocation,
}: {
  clearedLocation: () => void;
  model: ReturnType<typeof usePersonal>;
  privacy: boolean;
}) {
  const [confirm, ask] = useState(''),
    [cleared, done] = useState(false);
  const { data, working, button, update } = model;
  if (!data) return model.issue ? null : <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>;
  if (privacy)
    return (
      <section className="card col" data-privacy>
        <h1>{t('الخصوصية وبيانات الجهاز', 'Privacy and device data')}</h1>
        <p>
          {t(
            'ملف تعريف لهذا المتصفح يربطك بمفضلتك وكوبوناتك. يستخدم المساعد موقع الرمز لتحديد المسار، ولا يرسل سؤالك لمزوّد خارجي إلا بموافقتك.',
            'A browser cookie links your favorites and coupons. The assistant uses the QR location for directions and only sends your question to an external model with consent.',
          )}
        </p>
        <p>
          {data.days
            ? t('مدة حفظ ذاكرة المساعد بالأيام', 'Assistant memory retention in days') + ' · ' + data.days
            : t('ذاكرة المساعد لهذه الجلسة فقط.', 'Assistant memory lasts for this session only.')}
        </p>
        <p>
          {t(
            'المسح يزيل المفضلة وسجل المساعد وتفضيلاتك وموقع الجلسة في هذا المول. تبقى الكوبونات وخطة الزيارة وتذاكر الدعم وسجلات العمليات.',
            'Clearing removes favorites, assistant history, preferences and this session’s location for this mall. Coupons, visit plans, support and transaction records remain.',
          )}
        </p>
        {cleared && <p role="status">{t('تم مسح البيانات المحددة.', 'Selected data cleared.')}</p>}
        {confirm ? (
          <>
            <strong>{t('لا يمكن التراجع عن المسح.', 'This cannot be undone.')}</strong>
            <button
              className="btn main"
              data-confirm-clear
              disabled={working}
              onClick={async () => {
                if (await update({ op: 'clear', confirmed: true, revision: confirm })) {
                  done(true);
                  ask('');
                  clearedLocation();
                }
              }}
            >
              {t('تأكيد المسح', 'Confirm clear')}
            </button>
            <button className="geo-chip" disabled={working} onClick={() => ask('')}>
              {t('إلغاء', 'Cancel')}
            </button>
          </>
        ) : (
          <button
            className="geo-chip"
            data-clear
            onClick={() => {
              done(false);
              ask(data.revision);
            }}
          >
            {t('مسح بياناتي المحددة', 'Clear selected data')}
          </button>
        )}
        <a href="#v-home" className="geo-chip">
          {t('الرئيسية', 'Home')}
        </a>
      </section>
    );
  return (
    <section className="col" data-visitor-home>
      <div className="personal-hero">
        <h1>{t('شو حاب تلاقي اليوم؟', 'What are you looking for?')}</h1>
        <a className="geo-chip" href="#v-agent">
          {t('اسأل المساعد', 'Ask the assistant')}
        </a>
        <a className="geo-chip" href="#v-visit">
          {t('خطة زيارتي', 'My visit')}
        </a>
      </div>
      <div className="geo-heading">
        <h2>
          {t('محلاتي المفضلة', 'Favorite stores')} · {data.favorites.length}
        </h2>
      </div>
      {!data.favorites.length && (
        <p className="card">
          {t(
            'اضغط على القلب في الدليل لحفظ محلاتك هنا.',
            'Tap the heart in the directory to save stores here.',
          )}
        </p>
      )}
      <div className="geo-list">
        {data.favorites.map((f) => (
          <article key={f.id}>
            <div>
              <b dir="auto">{n(f.name)}</b>
              <p>
                {n(f.floorName)} · {t('وحدة', 'Unit')} {f.unit}
              </p>
              {f.shapeId && (
                <a className="geo-chip" href={'#v-map/' + f.id}>
                  {t('الخريطة', 'Map')}
                </a>
              )}
            </div>
            {button(f.id, f.name)}
          </article>
        ))}
      </div>
      <a className="geo-chip" href="#v-privacy">
        {t('الخصوصية وبيانات الجهاز', 'Privacy and device data')}
      </a>
    </section>
  );
}
