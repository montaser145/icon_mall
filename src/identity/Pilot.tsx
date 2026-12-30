import { useEffect, useState, useRef } from 'react';
import { api, errorText, type Active } from './api';
import { n, t, getLang } from '../i18n';
import type { Label } from './directoryTypes';
import { Qr } from '../ui/Qr';
import './pilot.css';

type Shop = {
  id: string;
  name: string;
  accuracy: string | null;
  visible: boolean;
  openNow: boolean;
  mapped: boolean;
  connected: boolean;
  merchant: boolean;
  cashier: boolean;
  offer: boolean;
  plan: boolean;
};
type Report = {
  checked: string;
  map: number | null;
  active: boolean;
  maintenance: boolean;
  providerConfigured: boolean;
  caps: boolean;
  agent: boolean;
  connected: boolean;
  anchors: { slug: string; floor: Label; name: Label }[];
  shops: Shop[];
};
export default function Pilot({ s }: { s: Active }) {
  const [report, set] = useState<Report>();
  const [error, fail] = useState('');
  const [attempt, reload] = useState(0);
  const [filter, search] = useState('');
  const [zone, choose] = useState('');
  const [only, restrict] = useState(false);
  const poster = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    set(undefined);
    fail('');
    api<Report>('/views/pilot', { context: s.context, signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) set(d);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(errorText(e));
      });
    return () => controller.abort();
  }, [s.context, attempt]);
  const refresh = (
    <button className="btn" onClick={() => reload((i) => i + 1)}>
      {t('تحديث الفحص', 'Refresh checks')}
    </button>
  );
  if (error)
    return (
      <div role="alert">
        {error} {refresh}
      </div>
    );
  if (!report) return <p role="status">{t('جارٍ فحص المول…', 'Checking mall…')}</p>;
  const checks = [
    [report.maintenance, t('صيانة الخادم', 'Server maintenance')],
    [report.active, t('اشتراك المول', 'Mall subscription')],
    [report.map !== null, t('خريطة منشورة', 'Published map')],
    [report.connected, t('ربط رموز الموقع بمسارات دون درج', 'Linked step-free QR routes')],
    [report.agent, t('تشغيل المساعد وتحديد الدوام', 'Assistant enabled with hours')],
    [
      report.providerConfigured && report.caps,
      t('إعداد المزوّد وسقوف الإنفاق', 'Provider and budget caps configured'),
    ],
  ] as const;
  const labels = {
    visible: t('السماح بالتوصية', 'Recommendation visibility'),
    mapped: t('الموقع', 'Location'),
    connected: t('المسار', 'Route'),
    merchant: t('صلاحية النشر', 'Publisher'),
    cashier: t('صلاحية الصرف', 'Redemption staff'),
    plan: t('باقة العروض والكوبونات والمساعد', 'Offer, coupon and AI plan'),
    offer: t('عرض سارٍ بمخزون', 'In-stock offer'),
  };
  const shops = report.shops.map((shop) => ({
    ...shop,
    gaps: (Object.keys(labels) as (keyof typeof labels)[]).filter((k) => !shop[k]),
  }));
  const ready = shops.filter((shop) => !shop.gaps.length).length;
  const live = shops.filter(
    (s) =>
      !s.gaps.length && s.openNow && report.active && report.agent && report.connected && report.maintenance,
  );
  const matches = shops.filter(
    (shop) =>
      (!only || !live.includes(shop)) && shop.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const anchor = report.anchors.find((a) => a.slug === zone) ?? report.anchors[0];
  const url = new URL('/', location.origin);
  url.searchParams.set('mall', s.mallId!);
  if (anchor) url.searchParams.set('zone', anchor.slug);
  url.hash = 'v-agent';
  function download() {
    const svg = poster.current?.querySelector('svg');
    if (!svg) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
    );
    link.download = 'ICON-' + anchor.slug + '.svg';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return (
    <div className="pilot col">
      <section className="pilot-head col">
        <div className="row between">
          <b>{t('تجربة المول', 'Mall pilot')}</b>
          {refresh}
        </div>
        <h2>
          {ready} / {shops.length} {t('محل اجتاز فحوص البيانات', 'stores passed data checks')}
        </h2>
        <strong data-live-count>
          {live.length} / {shops.length} {t('جاهز للتوصية الآن', 'Ready for discovery now')}
        </strong>
        <p>
          {t(
            'اختَر من 5 إلى 10 محلات للتجربة. تحقّق ميدانيًا من الأسعار والدوام والمداخل قبل توزيع الرموز.',
            'Choose 5–10 stores. Confirm prices, hours and entrances on site before distributing codes.',
          )}
        </p>
        <small>
          {t('وقت الفحص', 'Checked')} · {new Date(report.checked).toLocaleString(getLang())}
        </small>
      </section>
      <section className="card col">
        <h2>{t('فحوص التشغيل', 'System checks')}</h2>
        <ul className="pilot-checks">
          {checks.map(([ok, label]) => (
            <li key={label}>
              <span>{label}</span>
              <b data-pass={ok}>{ok ? t('مكتمل', 'OK') : t('راجع الإعداد', 'Check')}</b>
            </li>
          ))}
        </ul>
        <p>
          {!report.providerConfigured || !report.caps
            ? t(
                'لا تعتمد على الاستدعاءات المدفوعة. اختبر البحث المحلي والدليل.',
                'Test local search and the directory. Paid calls are not configured.',
              )
            : t(
                'تحقّق من الرصيد ومن زمن رد المزوّد الفعلي قبل الإطلاق.',
                'Verify remaining budget and live provider latency before launch.',
              )}
        </p>
        <div className="row">
          <a href="#admin-structure">{t('الخريطة', 'Map')}</a>
          <a href="#admin-ai">{t('المساعد', 'Assistant')}</a>
          <a href="#admin-billing">{t('الاشتراكات', 'Subscriptions')}</a>
        </div>
      </section>
      <section className="card col">
        <h2>{t('دخول الزائر إلى المساعد', 'Visitor access to assistant')}</h2>
        {!anchor ? (
          <p>{t('لا توجد رموز فعّالة.', 'No active codes.')}</p>
        ) : (
          <>
            <label className="f">
              {t('نقطة الدخول', 'Entry point')}
              <select
                name="pilotZone"
                className="inp"
                value={anchor.slug}
                onChange={(e) => choose(e.target.value)}
              >
                {report.anchors.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {n(a.floor)} · {n(a.name)} · {a.slug}
                  </option>
                ))}
              </select>
            </label>
            <div className="print-qr" ref={poster}>
              <b dir="ltr">ICON AI</b>
              <strong>{t('امسح الرمز واسأل مساعد المول', 'Scan to ask the mall assistant')}</strong>
              <Qr text={url.href} size={224} label={t('رمز دخول المساعد', 'Assistant QR')} />
              <b>
                {n(anchor.floor)} · {n(anchor.name)}
              </b>
              <small dir="ltr">
                {anchor.slug} · {location.host}
              </small>
            </div>
            <div className="row">
              <a href={url.href} rel="noreferrer" target="_blank" className="btn main">
                {t('تجربة الرمز', 'Try code')}
              </a>
              <button className="btn" onClick={download}>
                {t('تنزيل الرمز', 'Download QR')}
              </button>
              <button className="btn" onClick={() => window.print()}>
                {t('طباعة', 'Print')}
              </button>
            </div>
          </>
        )}
      </section>
      <section className="card col">
        <h2>{t('متابعة المحلات', 'Store checks')}</h2>
        <label className="f">
          {t('اسم المحل', 'Store name')}
          <input type="search" className="inp" value={filter} onChange={(e) => search(e.target.value)} />
        </label>
        <label className="row">
          <input type="checkbox" checked={only} onChange={(e) => restrict(e.target.checked)} />
          {t('غير الجاهزة الآن فقط', 'Not ready now')}
        </label>
        <p role="status">
          {matches.length} {t('نتيجة', 'results')}
        </p>
        <ul className="pilot-stores">
          {matches.map((shop) => (
            <li key={shop.id}>
              <strong dir="auto">{shop.name}</strong>
              {shop.gaps.length ? (
                <p>
                  {t('ينقصه', 'Missing')} · {shop.gaps.map((k) => labels[k]).join(' · ')}
                </p>
              ) : (
                <b data-pass="true">{t('بيانات مكتملة', 'Data complete')}</b>
              )}
              <small data-open={shop.openNow}>
                {shop.openNow
                  ? t('مفتوح حسب الدوام', 'Open per schedule')
                  : t('مغلق أو الدوام غير محدد', 'Closed or hours unavailable')}
              </small>
              {shop.accuracy === 'approximate' && <small>{t('الموقع تقريبي', 'Approximate location')}</small>}
            </li>
          ))}
        </ul>
      </section>
      <section className="card col">
        <h2>{t('اختبار ميداني مطلوب', 'On-site checks required')}</h2>
        <ol>
          {[
            t(
              'جرّب الرمز والمسار على آيفون وأندرويد عبر واي فاي المول وبيانات الهاتف.',
              'Check QR and directions on iPhone and Android using mall Wi-Fi and cellular data.',
            ),
            t(
              'طابق كل مسار مع المداخل والمصاعد والموقع الفعلي للمحل.',
              'Walk each route and verify entrances, lifts and store locations.',
            ),
            t(
              'جرّب عرضًا معتمدًا وإصدار كوبون ورفض الصرف المكرر عند الكاشير.',
              'Test an approved offer, issue a coupon and verify duplicate redemption is refused.',
            ),
            t(
              'راجع النسخ الاحتياطي والاستعادة ومسؤول الدعم مع فريق التشغيل.',
              'Confirm backup, restore and support ownership with operations.',
            ),
          ].map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </section>
    </div>
  );
}
