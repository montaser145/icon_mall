import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiFault, digits, errorText, type Active } from './api';
import { description, PromiseDetails, type Outcome, type Quote } from './Coupon';
import { n, t } from '../i18n';
import { toLocal } from './mallTime';
import type { Label } from './directoryTypes';

type Result = {
  inventory?: { physical: number | null; held: number; available: number | null };
  result: Outcome;
  quote?: Quote;
  replayed?: boolean;
  attemptId: string;
  mine?: boolean;
  usedAt?: number;
  title?: Label;
  timezone?: string;
};
const normalize = (x: string) => digits(x).toUpperCase().replace(/[ -]/g, '');
const valid = (x: string) => /^[A-Z0-9]{12}$/.test(x);
async function decode(source: CanvasImageSource, width: number, height: number) {
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 960 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const value = normalize(jsQR(image.data, image.width, image.height)?.data ?? '');
  return valid(value) ? value : '';
}
function Camera({ stop, read }: { stop: (failure: boolean) => void; read: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let ended = false,
      stream: MediaStream | undefined,
      timer: number;
    const close = () => stream?.getTracks().forEach((track) => track.stop());
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (ended) {
          close();
          return;
        }
        const el = video.current!;
        el.srcObject = stream;
        await el.play();
        const frame = async () => {
          if (ended) return;
          try {
            const value = el.videoWidth && (await decode(el, el.videoWidth, el.videoHeight));
            if (ended) return;
            if (value) {
              read(value);
              return;
            }
            timer = window.setTimeout(frame, 200);
          } catch {
            if (!ended) stop(true);
          }
        };
        await frame();
      } catch {
        if (!ended) stop(true);
      }
    };
    void start();
    const hide = () => {
      if (document.hidden) stop(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      ended = true;
      close();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [read, stop]);
  return (
    <>
      <video ref={video} aria-label={t('كاميرا الكاشير', 'Scanner camera')} muted playsInline autoPlay />
      <button className="btn" onClick={() => stop(false)}>
        {t('إيقاف الكاميرا', 'Stop camera')}
      </button>
    </>
  );
}
export default function Register({ s, sync }: { s: Active; sync: () => void }) {
  const [code, fill] = useState(''),
    [result, set] = useState<Result>(),
    [error, warn] = useState('');
  const [camera, scan] = useState(false),
    [busy, wait] = useState(false),
    [retry, uncertain] = useState(false);
  const lock = useRef(false),
    key = useRef(''),
    doubt = useRef(false);
  const stop = useCallback((failure: boolean) => {
    scan(false);
    if (failure)
      warn(
        t(
          'تعذّر تشغيل الكاميرا. اختر صورة الرمز أو أدخله يدوياً.',
          'Camera unavailable. Select a QR image or type the code.',
        ),
      );
  }, []);
  const request = useCallback(
    async (op: 'check' | 'redeem', value: string) => {
      if (lock.current || !valid(value)) return;
      lock.current = true;
      wait(true);
      fill(value);
      scan(false);
      warn('');
      if (op === 'check') {
        key.current = crypto.randomUUID();
        set(undefined);
      }
      try {
        const response = await api<Result>('/commands/shop/' + op, {
          context: s.context,
          body: { code: value },
          nonce: op === 'redeem' ? key.current : undefined,
        });
        set(response);
        doubt.current = false;
        uncertain(false);
      } catch (e) {
        if (e instanceof ApiFault && [401, 403, 409].includes(e.status)) sync();
        // While a result is unknown, no refusal of the question itself is an answer to it.
        if (
          op === 'redeem' &&
          (!(e instanceof ApiFault) ||
            e.status >= 500 ||
            e.status === 429 ||
            (doubt.current && e.status !== 422))
        ) {
          doubt.current = true;
          uncertain(true);
          warn(
            t(
              'تعذّر معرفة نتيجة الصرف. تحقّق من نفس العملية قبل تسليم العرض.',
              'Unknown result. Reconcile this transaction before handing over the offer.',
            ),
          );
        } else {
          set(undefined);
          doubt.current = false;
          uncertain(false);
          warn(errorText(e));
        }
      } finally {
        lock.current = false;
        wait(false);
      }
    },
    [s.context, sync],
  );
  const read = useCallback(
    (v: string) => {
      void request('check', v);
    },
    [request],
  );
  async function upload(file: File) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn('');
    let value = '';
    try {
      if (file.size > 12 * 1024 * 1024) throw Error();
      const img = await createImageBitmap(file);
      try {
        value = await decode(img, img.width, img.height);
      } finally {
        img.close();
      }
    } catch {
      value = '';
    }
    lock.current = false;
    wait(false);
    if (!value)
      warn(t('لم أقرأ كوبوناً صالحاً من الصورة. جرّب الإدخال اليدوي.', 'Unreadable QR. Try manual entry.'));
    else read(value);
  }
  const checked = result?.quote;
  function reset() {
    fill('');
    warn('');
    set(undefined);
    uncertain(false);
  }
  return (
    <section className="cp-shell">
      <fieldset disabled={s.readOnly || busy} className="cp-card">
        {error && <div role="alert">{error}</div>}
        {busy && <p role="status">{t('لحظة…', 'Please wait…')}</p>}
        {camera ? (
          <Camera read={read} stop={stop} />
        ) : result ? (
          <>
            <strong className="cp-outcome" data-result={checked ? 'checked' : result.result} role="status">
              {checked
                ? description('valid')
                : result.result === 'valid'
                  ? result.replayed
                    ? t('تم تأكيد الصرف السابق', 'Previous redemption confirmed')
                    : t('تم الصرف بنجاح', 'Redeemed successfully')
                  : description(result.result)}
            </strong>
            {result.inventory && (
              <div className="cp-details" data-inventory>
                <span>
                  {t('المخزون الفعلي', 'On hand')} · {result.inventory.physical ?? t('غير محدد', 'Untracked')}
                </span>
                <span>
                  {t('محجوز', 'Reserved')} · {result.inventory.held}
                </span>
                <strong>
                  {t('المتاح للحجز', 'Available to reserve')} ·{' '}
                  {result.inventory.available ?? t('غير محدد', 'Untracked')}
                </strong>
              </div>
            )}
            {checked && (
              <>
                <PromiseDetails q={checked} />
                <bdi dir="ltr" className="cp-code">
                  {code}
                </bdi>
                <button className="btn main cp-redeem" onClick={() => request('redeem', code)}>
                  {retry
                    ? t('تحقّق من نتيجة الصرف', 'Reconcile redemption')
                    : t('تأكيد الصرف', 'Confirm redemption')}
                </button>
              </>
            )}
            {result.result === 'used' && result.usedAt && (
              <p className="cp-used">
                <b dir="auto">{n(result.title)}</b> ·{' '}
                <bdi dir="ltr">{toLocal(result.usedAt, result.timezone!).replace('T', ' ')}</bdi>
                <br />
                {result.mine
                  ? t('صُرف من حسابك أنت.', 'Redeemed from your own account.')
                  : t('صُرف من حساب موظف آخر.', 'Redeemed from another staff account.')}
              </p>
            )}
            {!retry && (
              <button className="btn cp-reset" onClick={reset}>
                {checked ? t('تراجع', 'Back') : t('الزبون التالي', 'Next customer')}
              </button>
            )}
          </>
        ) : (
          <>
            <form
              className="cp-details"
              onSubmit={(e) => {
                e.preventDefault();
                read(code);
              }}
            >
              <label htmlFor="cp-input">{t('رمز الكوبون', 'Coupon code')}</label>
              <input
                id="cp-input"
                className="inp cp-code"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="characters"
                placeholder="XXXX XXXX XXXX"
                maxLength={16}
                value={code}
                onChange={(e) => {
                  fill(normalize(e.target.value));
                  warn('');
                }}
              />
              <button type="submit" className="btn main cp-check" disabled={!valid(code)}>
                {t('تحقّق من الكوبون', 'Check coupon')}
              </button>
            </form>
            <button
              className="btn cp-scan"
              onClick={() => {
                warn('');
                scan(true);
              }}
            >
              {t('مسح بالكاميرا', 'Scan with camera')}
            </button>
            <label className="cp-details">
              {t('قراءة صورة الرمز', 'Read a QR image')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void upload(f);
                }}
              />
            </label>
            <small>
              {t(
                'المسح للتحقق فقط. يتم الصرف بعد التأكيد.',
                'Scanning checks the code. Confirm separately to redeem.',
              )}
            </small>
          </>
        )}
      </fieldset>
    </section>
  );
}
