import { useState, useEffect } from 'react';
import { n, t, getLang } from '../i18n';
import { api, errorText, ApiFault } from './api';
import type { Named } from './directoryTypes';

type Info = {
  asOf: number;
  timezone: string;
  categories: Named[];
  hours: { days: number[]; opens: number; closes: number };
  events: { name: string; location: string; until: number }[];
};
const time = (m: number) => [Math.floor(m / 60), m % 60].map((v) => String(v).padStart(2, '0')).join(':');
export function MallInfo({
  base,
  expired,
  choose,
}: {
  base: string;
  expired: () => void;
  choose: (id: string) => void;
}) {
  const [info, set] = useState<Info>(),
    [error, warn] = useState(''),
    [version, reload] = useState(0);
  useEffect(() => {
    let receivedAt = 0;
    let timer: number, controller: AbortController | undefined;
    function read() {
      controller?.abort();
      clearTimeout(timer);
      if (document.hidden) return;
      // Retain the layout on refresh while dropping time-limited events immediately.
      const elapsed = performance.now() - receivedAt;
      set((old) =>
        old && old.events.some((e) => e.until <= old.asOf + elapsed)
          ? { ...old, events: old.events.filter((e) => e.until > old.asOf + elapsed) }
          : old,
      );
      controller = new AbortController();
      const { signal } = controller;
      const started = performance.now();
      api<Info>(base + '/home', { signal })
        .then((data) => {
          if (signal.aborted) return;
          warn('');
          const elapsed = performance.now() - started;
          const events = data.events.filter((e) => e.until > data.asOf + elapsed);
          receivedAt = started;
          set({ ...data, events });
          const delay = events.length ? Math.min(60000, events[0].until - data.asOf - elapsed) : 60000;
          timer = window.setTimeout(read, Math.max(100, delay + 10));
        })
        .catch((e) => {
          if (signal.aborted) return;
          if (e instanceof ApiFault && e.status === 401) expired();
          else {
            set(undefined);
            warn(errorText(e));
          }
        });
    }
    read();
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      controller?.abort();
      clearTimeout(timer);
      window.removeEventListener('online', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [base, expired, version]);
  if (error)
    return (
      <p role="alert">
        {error}{' '}
        <button className="geo-chip" onClick={() => reload((v) => v + 1)}>
          {t('أعد المحاولة', 'Retry')}
        </button>
      </p>
    );
  if (!info) return <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>;
  const { categories, hours, events } = info;
  const days = t('الأحد الإثنين الثلاثاء الأربعاء الخميس الجمعة السبت', 'Sun Mon Tue Wed Thu Fri Sat').split(
    ' ',
  );
  return (
    <section className="col live-info" data-mall-info>
      {!!categories.length && (
        <>
          <h2>{t('تسوّق حسب الفئة', 'Browse by category')}</h2>
          <div className="row">
            {categories.map((c) => (
              <button key={c.id} className="geo-chip" onClick={() => choose(c.id)}>
                {n(c.name)}
              </button>
            ))}
          </div>
        </>
      )}
      {!!events.length && (
        <>
          <h2>{t('فعاليات الآن', 'Happening now')}</h2>
          {events.map((event, i) => (
            <article className="card" key={i}>
              <h3>{event.name}</h3>
              <p>
                {event.location} · {t('حتى', 'Until')}{' '}
                {new Date(event.until).toLocaleString(getLang(), {
                  timeZone: info.timezone,
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </p>
            </article>
          ))}
        </>
      )}
      <div className="card col">
        <h2>{t('معلومات المول', 'Mall information')}</h2>
        {hours.days.length > 0 && (
          <p>
            {hours.days.length === 7 ? t('يوميًا', 'Daily') : hours.days.map((d) => days[d]).join(' · ')}{' '}
            <bdi dir="ltr">
              {time(hours.opens)} – {time(hours.closes)}
            </bdi>
          </p>
        )}
        <div className="row">
          <a className="geo-chip" href="#v-map">
            {t('الطوابق والمرافق', 'Floors & facilities')}
          </a>
          <a className="geo-chip" href="#v-support">
            {t('تواصل مع الإدارة', 'Contact management')}
          </a>
        </div>
      </div>
    </section>
  );
}
