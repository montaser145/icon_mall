import { useEffect, useState, useRef, type ReactNode } from 'react';
import { Icon } from '../ui/art';
import { getLang, n, t } from '../i18n';
import { api, errorText, ApiFault } from './api';
import type { Label } from './directoryTypes';
import { StoreRow } from './StoreRow';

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
        className="ib fav"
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
        <Icon k="heart" fill={active} />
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
type Model = ReturnType<typeof usePersonal>;
export function Saved({ model }: { model: Model }) {
  const { data, button } = model;
  return (
    <section className="vw v-page" data-visitor-saved>
      <h1>{t('المفضلة', 'Favourites')}</h1>
      {!data ? (
        !model.issue && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
      ) : data.favorites.length ? (
        <div className="lines geo-list">
          {data.favorites.map((f) => (
            <StoreRow key={f.id} store={f} floor={n(f.floorName)} heart={button(f.id, f.name)} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <h2>{t('ما حفظت شيئًا بعد', 'Nothing saved yet')}</h2>
          <p>{t('اضغط القلب على أي محل في الدليل.', 'Tap the heart on any store in the directory.')}</p>
          <a className="btn dark" href="#v-stores">
            {t('شوف الدليل', 'Open directory')}
          </a>
        </div>
      )}
    </section>
  );
}
export function Settings({
  model,
  toggle,
  clearedLocation,
  children,
}: {
  clearedLocation: () => void;
  toggle: () => void;
  model: Model;
  children: ReactNode;
}) {
  const [confirm, ask] = useState(''),
    [cleared, done] = useState(false);
  const { data, working, update } = model;
  return (
    <section className="vw v-page" data-privacy>
      <h1>{t('إعداداتك', 'Your settings')}</h1>
      <div className="lines">
        <div>
          <h3 className="grow">{t('اللغة', 'Language')}</h3>
          <div className="picks">
            {(['ar', 'en'] as const).map((l) => (
              <button
                type="button"
                className="pick"
                key={l}
                aria-pressed={getLang() === l}
                onClick={() => getLang() !== l && toggle()}
              >
                {l === 'ar' ? 'العربية' : 'English'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="grow">
            <h3>{t('خصوصيتك', 'Your privacy')}</h3>
            <p>
              {t(
                'ملف تعريف لهذا المتصفح يربطك بمفضلتك وكوبوناتك. يستخدم المساعد موقع الرمز لتحديد المسار، ولا يرسل سؤالك لمزوّد خارجي إلا بموافقتك.',
                'A browser cookie links your favorites and coupons. The assistant uses the QR location for directions and only sends your question to an external model with consent.',
              )}
            </p>
            {data && (
              <p className="mute">
                {data.days
                  ? t('مدة حفظ ذاكرة المساعد بالأيام', 'Assistant memory retention in days') +
                    ' · ' +
                    data.days
                  : t('ذاكرة المساعد لهذه الجلسة فقط.', 'Assistant memory lasts for this session only.')}
              </p>
            )}
          </div>
        </div>
        {data && (
          <div>
            <div className="grow col">
              <h3>{t('امسح بياناتي', 'Clear my data')}</h3>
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
                  <div className="row">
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
                    <button className="btn" disabled={working} onClick={() => ask('')}>
                      {t('إلغاء', 'Cancel')}
                    </button>
                  </div>
                </>
              ) : (
                <button
                  className="btn v-start"
                  data-clear
                  onClick={() => {
                    done(false);
                    ask(data.revision);
                  }}
                >
                  {t('مسح بياناتي المحددة', 'Clear selected data')}
                </button>
              )}
            </div>
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
