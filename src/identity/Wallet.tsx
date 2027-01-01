import { useEffect, useState, useRef } from 'react';
import { api, ApiFault, errorText, uuid } from './api';
import { Qr } from '../ui/Qr';
import { t } from '../i18n';
import { PromiseDetails, description, type Quote, type Outcome } from './Coupon';

type Ticket = Quote & { id: string; code?: string; state: Exclude<Outcome, 'valid' | 'invalid'> | 'ready' };
type WalletData = { asOf: number; coupons: Ticket[]; quote?: Quote; until?: number; proof?: string };
export default function Wallet({
  base,
  offer,
  quantity,
  cancel,
  expired,
}: {
  base: string;
  offer: string;
  quantity: number;
  cancel: boolean;
  expired: () => void;
}) {
  const url = base + '/coupons';
  const [data, set] = useState<WalletData>(),
    [error, warn] = useState(''),
    [busy, wait] = useState(false),
    [reload, refresh] = useState(0);
  const [selected, choose] = useState('');
  const confirming = useRef(false);
  const key = useRef('');
  useEffect(() => {
    let controller: AbortController | undefined, timer: number;
    const update = async () => {
      if (document.hidden || confirming.current) return;
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const start = performance.now();
      try {
        const d = await api<WalletData>(url, {
          signal,
          body: offer
            ? cancel
              ? { op: 'cancel', id: offer }
              : { op: 'claim', offerId: offer, quantity }
            : undefined,
        });
        if (signal.aborted) return;
        const elapsed = performance.now() - start;
        warn('');
        set(d);
        if (offer) {
          key.current = uuid();
          timer = window.setTimeout(
            () => {
              set(undefined);
              warn(t('انتهت مهلة التأكيد. راجع التفاصيل من جديد.', 'Confirmation expired. Review again.'));
            },
            Math.max(0, d.until! - d.asOf - elapsed),
          );
        } else {
          const ready = d.coupons.filter((c) => c.state === 'ready');
          const ends = Math.min(...ready.map((c) => c.expiresAt - d.asOf - elapsed));
          // Quick while a code is shown, so it closes soon after the cashier used it.
          timer = window.setTimeout(
            () => {
              const now = d.asOf + performance.now() - start;
              set({
                ...d,
                coupons: d.coupons.map((c) =>
                  c.state === 'ready' && c.expiresAt <= now ? { ...c, state: 'expired', code: undefined } : c,
                ),
              });
              void update();
            },
            Math.max(100, Math.min(ready.length ? 10000 : 60000, ends + 10)),
          );
        }
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiFault && e.status === 401) return expired();
        if (offer) set(undefined);
        else {
          // The code must stay readable at the till without a network. The cashier's check decides.
          warn(
            t(
              'لا يوجد اتصال الآن. الرمز ما زال ظاهرًا، والكاشير يتحقق منه.',
              'No connection. Your code stays here and the cashier checks it.',
            ),
          );
          timer = window.setTimeout(() => void update(), 10000);
        }
        if (offer)
          warn(
            e instanceof ApiFault && [409, 410].includes(e.status)
              ? t(
                  'تعذّر إتمام الطلب. راجع صلاحية العرض وحصتك في كوبوناتي.',
                  'Check the current offer and your wallet.',
                )
              : errorText(e),
          );
      }
    };
    const resume = () => {
      if (!offer) void update();
    };
    void update();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearTimeout(timer);
      controller?.abort();
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [offer, quantity, cancel, expired, reload, url]);
  async function confirm() {
    if (confirming.current || !data?.proof) return;
    const current = location.hash;
    confirming.current = true;
    wait(true);
    warn('');
    try {
      await api(url, { body: { op: 'confirm', proof: data.proof }, nonce: key.current });
      if (location.hash === current) location.replace('#v-coupons');
    } catch (e) {
      if (e instanceof ApiFault && e.status === 401) expired();
      else if (e instanceof ApiFault && e.status < 500) {
        set(undefined);
        warn(t('تغيّرت حالة الكوبون أو العرض. راجع المحفظة.', 'Coupon or offer changed. Check your wallet.'));
      } else
        warn(
          t(
            'النتيجة غير مؤكدة. أعد نفس التأكيد أو راجع كوبوناتي.',
            'Outcome unknown. Retry this confirmation or check your wallet.',
          ),
        );
    } finally {
      confirming.current = false;
      wait(false);
    }
  }
  const [tab, show] = useState('');
  const groups: [string, string, (c: Ticket) => boolean][] = [
    ['', t('الكل', 'All'), () => true],
    ['ready', t('جاهزة', 'Ready'), (c) => c.state === 'ready'],
    ['used', t('استخدمتها', 'Used'), (c) => c.state === 'used'],
    ['ended', t('انتهت', 'Ended'), (c) => c.state !== 'ready' && c.state !== 'used'],
  ];
  const list = data?.coupons.filter(groups.find((g) => g[0] === tab)![2]) ?? [];
  const shown = selected || data?.coupons.find((c) => c.code)?.id;
  return (
    <section className="cp-shell">
      <h1>
        {offer
          ? cancel
            ? t('إلغاء الكوبون', 'Cancel coupon')
            : t('مراجعة الكوبون', 'Review coupon')
          : t('كوبوناتي', 'My coupons')}
      </h1>
      {error && (
        <div role="alert">
          {error}{' '}
          {!data && (
            <button className="geo-chip" onClick={() => refresh((x) => x + 1)}>
              {t('تحديث', 'Refresh')}
            </button>
          )}
        </div>
      )}
      {!data && !error && <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}
      {data?.quote && (
        <article className="cp-card">
          <PromiseDetails q={data.quote} />
          <p>
            {cancel
              ? t('بعد الإلغاء لا يمكن صرف الرمز.', 'This code cannot be redeemed once cancelled.')
              : t(
                  'سيُصدر كوبون واحد بهذا السعر. لا يتم تحصيل أي مبلغ الآن.',
                  'One coupon will be issued at this price. No payment is taken now.',
                )}
          </p>
          <button className="btn main cp-confirm" disabled={busy} onClick={confirm}>
            {cancel ? t('تأكيد الإلغاء', 'Confirm cancellation') : t('تأكيد الإصدار', 'Confirm claim')}
          </button>
        </article>
      )}
      {offer ? (
        <a href="#v-coupons" className="btn">
          {t('العودة إلى كوبوناتي', 'Back to wallet')}
        </a>
      ) : (
        data && (
          <>
            <div className="tabs" role="group" aria-label={t('الكوبونات', 'Coupons')}>
              {groups.map(([k, label]) => (
                <button type="button" key={k} aria-pressed={tab === k} onClick={() => show(k)}>
                  {label}
                </button>
              ))}
            </div>
            {!list.length && (
              <div className="empty">
                <h2>{tab ? t('لا شيء هنا', 'Nothing here') : t('ما عندك كوبونات بعد', 'No coupons yet')}</h2>
                <p>{t('خذ كوبونًا من أي عرض، وتلاقيه هون.', 'Claim one from any offer and find it here.')}</p>
                <a className="btn dark" href="#v-catalog">
                  {t('شوف العروض', 'See offers')}
                </a>
              </div>
            )}
            <div className="cp-list">
              {list.map((c) => (
                <article className="cp-card" key={c.id} data-state={c.state}>
                  <strong role="status" className={'badge ' + (c.state === 'ready' ? 'good' : '')}>
                    {c.state === 'ready' ? t('جاهز للصرف', 'Ready to use') : description(c.state)}
                  </strong>
                  <PromiseDetails q={c} />
                  {c.code && (
                    <>
                      {shown === c.id ? (
                        <>
                          <div className="cp-qr">
                            <Qr text={c.code} size={184} label={t('رمز الكوبون', 'Coupon QR')} />
                          </div>
                          <bdi className="cp-code" dir="ltr">
                            {c.code.match(/.{4}/g)?.join(' ')}
                          </bdi>
                          <small>{t('اعرض الرمز للكاشير فقط.', 'Show this code only to the cashier.')}</small>
                          <div className="cp-line">
                            <a className="geo-chip" href={'#v-map/' + c.storeId}>
                              {t('موقع المحل', 'Store map')}
                            </a>
                            <a className="geo-chip" href={'#v-cancel/' + c.id}>
                              {t('إلغاء الكوبون', 'Cancel coupon')}
                            </a>
                          </div>
                        </>
                      ) : (
                        <button className="btn" onClick={() => choose(c.id)}>
                          {t('عرض الرمز', 'Show code')}
                        </button>
                      )}
                    </>
                  )}
                </article>
              ))}
            </div>
          </>
        )
      )}
    </section>
  );
}
