import { useState, type FormEvent } from 'react';
import { LoginFrame } from '../ui/LoginFrame';
import { Qr } from '../ui/Qr';
import { roleName } from '../ui/accessLabels';
import { t } from '../i18n';
import { api, digits, type Choice, type Identity } from './api';

export function Memberships({
  items,
  choose,
  current,
}: {
  items: Choice[];
  choose: (id: string) => void;
  current?: string | null;
}) {
  return (
    <div className="col">
      {items.map((m) => (
        <button
          type="button"
          className="btn choice"
          key={m.id}
          aria-pressed={m.id === current}
          disabled={m.id === current}
          onClick={() => choose(m.id)}
        >
          <b>
            {m.mallName}
            {m.storeName ? ' · ' + m.storeName : ''}
          </b>
          <span>
            {roleName(m.role)} {m.readOnly ? t('· قراءة فقط', '· Read only') : ''}
          </span>
        </button>
      ))}
    </div>
  );
}

type Setup = { totpURI: string; backupCodes: string[] };
type Props = {
  identity: Identity | null;
  toggle: () => void;
  busy: boolean;
  error: string;
  sms: boolean;
  clear: () => void;
  run: (fn: () => Promise<void>) => void;
  accept: (s: Identity | null) => void;
  logout: () => void;
};
export function SignIn({ identity, toggle, busy, error, sms, clear, run, accept, logout }: Props) {
  const [mode, setMode] = useState<'password' | 'phone' | 'code' | 'reset' | 'ticket' | 'backup'>('password');
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState('');
  const [setup, setSetup] = useState<Setup>();
  const [note, setNote] = useState('');
  const step = identity?.step;
  const verify = step === 'verify-mfa' || !!setup;
  const backup = mode === 'backup';
  const enroll = step === 'enroll-mfa' && !setup;
  const change = (m: typeof mode) => {
    clear();
    setNote('');
    setMode(m);
  };
  const title =
    step === 'select'
      ? t('اختر جهة العمل', 'Choose workspace')
      : enroll
        ? t('احمِ حسابك', 'Secure your account')
        : verify
          ? t('التحقق بخطوتين', 'Two-step verification')
          : mode === 'code'
            ? t('رمز الدخول', 'Sign-in code')
            : mode === 'reset' || mode === 'ticket'
              ? t('استعادة الحساب', 'Reset password')
              : t('تسجيل الدخول', 'Sign in');
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const value = (k: string) => String(fields.get(k) ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const code = digits(value('code'));
    const context = identity?.context;
    run(async () => {
      if (enroll) {
        setSetup(await api<Setup>('enrollMfa', { context, body: { password } }));
        return;
      }
      if (verify) {
        accept(await api<Identity>(backup ? 'recoverMfa' : 'verifyMfa', { context, body: { code } }));
        return;
      }
      if (mode === 'phone') {
        const data = await api<{ challengeId: string }>('find', { body: { phone } });
        setChallenge(data.challengeId);
        change('code');
        return;
      }
      if (mode === 'reset') {
        await api('requestReset', { body: { phone } });
        change('ticket');
        return;
      }
      if (mode === 'ticket') {
        await api('setPassword', { body: { resetTicket: value('ticket'), password } });
        change('password');
        setNote(t('تغيّرت كلمة السر. سجّل دخولك من جديد.', 'Password changed. Sign in again.'));
        return;
      }
      accept(
        await api<Identity>(mode === 'code' ? 'verify' : 'password', {
          body: mode === 'code' ? { challengeId: challenge, code } : { phone, password },
        }),
      );
    });
  }
  return (
    <LoginFrame head={title} toggle={toggle}>
      <form className="col" key={(step ?? '') + mode + String(verify)} onSubmit={submit}>
        <fieldset disabled={busy} className="col">
          {identity?.step === 'select' ? (
            <Memberships
              items={identity.memberships}
              choose={(membershipId) =>
                run(async () =>
                  accept(
                    await api<Identity>('select', { context: identity.context, body: { membershipId } }),
                  ),
                )
              }
            />
          ) : (
            <>
              {enroll && (
                <p>
                  {t(
                    'يتطلب حساب الإدارة تطبيق مصادقة. أدخل كلمة السر لربط التطبيق.',
                    'Enter your password to link the required authenticator app.',
                  )}
                </p>
              )}
              {setup && (
                <div className="col setup">
                  <p>
                    {t(
                      'امسح الرمز بتطبيق المصادقة أو أدخل المفتاح يدويًا.',
                      'Scan with your authenticator app or enter the setup key.',
                    )}
                  </p>
                  <Qr
                    text={setup.totpURI}
                    size={165}
                    label={t('رمز ربط تطبيق المصادقة', 'Authenticator setup QR')}
                  />
                  <details>
                    <summary>{t('عرض مفتاح الإعداد', 'Show setup key')}</summary>
                    <code dir="ltr">{new URL(setup.totpURI).searchParams.get('secret')}</code>
                  </details>
                  <details>
                    <summary>{t('احفظ رموز الاسترداد الآن', 'Save recovery codes now')}</summary>
                    <pre dir="ltr">{setup.backupCodes.join('\n')}</pre>
                  </details>
                  <label className="chk">
                    <input type="checkbox" required />
                    {t('حفظت رموز الاسترداد بمكان آمن', 'I saved my recovery codes securely')}
                  </label>
                </div>
              )}
              {!step && ['phone', 'reset', 'password'].includes(mode) && (
                <label className="f">
                  {t('رقم جوالك', 'Mobile number')}
                  <input
                    id="lp"
                    className="inp"
                    autoComplete="username"
                    type="tel"
                    dir="ltr"
                    placeholder="05XXXXXXXX"
                    pattern="05[0-9]{8}"
                    required
                    value={phone}
                    onChange={(e) => setPhone(digits(e.target.value).replace(/[ -]/g, ''))}
                  />
                </label>
              )}
              {mode === 'ticket' && (
                <label className="f">
                  {t('رمز استعادة الحساب', 'Reset ticket')}
                  <input name="ticket" autoComplete="one-time-code" required dir="ltr" className="inp" />
                </label>
              )}
              {(verify || mode === 'code') && (
                <label className="f">
                  {backup
                    ? t('رمز الاسترداد', 'Recovery code')
                    : verify
                      ? t('رمز تطبيق المصادقة', 'Authenticator code')
                      : t('رمز الرسالة', 'SMS code')}
                  <input
                    className="inp"
                    dir="ltr"
                    id="lc"
                    name="code"
                    inputMode={backup ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    required
                    maxLength={backup ? 128 : 6}
                    minLength={6}
                  />
                </label>
              )}
              {(enroll || (!verify && ['password', 'ticket'].includes(mode))) && (
                <label className="f">
                  {mode === 'ticket'
                    ? t('كلمة سر جديدة، 12 حرفًا على الأقل', 'New password, at least 12 characters')
                    : t('كلمة السر', 'Password')}
                  <input
                    className="inp"
                    dir="ltr"
                    id="lw"
                    type="password"
                    name="password"
                    minLength={12}
                    maxLength={128}
                    autoComplete={mode === 'ticket' ? 'new-password' : 'current-password'}
                    required
                  />
                </label>
              )}
              {note && <p role="status">{note}</p>}
              <button type="submit" className="btn main">
                {busy
                  ? t('لحظة…', 'Working…')
                  : enroll
                    ? t('ربط التطبيق', 'Set up authenticator')
                    : verify
                      ? t('تحقّق', 'Verify')
                      : mode === 'phone' || mode === 'reset'
                        ? t('أرسل الرمز', 'Send code')
                        : mode === 'ticket'
                          ? t('احفظ', 'Save')
                          : t('ادخل', 'Sign in')}
              </button>
              {!step && sms && (
                <div className="row">
                  {mode === 'password' ? (
                    <>
                      <button type="button" className="btn text" onClick={() => change('phone')}>
                        {t('الدخول برمز', 'Use a code')}
                      </button>
                      <button type="button" className="btn text" onClick={() => change('reset')}>
                        {t('نسيت كلمة السر؟', 'Forgot password?')}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn text" onClick={() => change('password')}>
                      {t('الدخول بكلمة السر', 'Use password')}
                    </button>
                  )}
                  {mode === 'code' && (
                    <button type="button" className="btn text" onClick={() => change('phone')}>
                      {t('أرسل رمزًا جديدًا', 'Request another code')}
                    </button>
                  )}
                </div>
              )}
              {step === 'verify-mfa' && !identity?.context && (
                <button
                  type="button"
                  className="btn text"
                  onClick={() => change(backup ? 'password' : 'backup')}
                >
                  {backup
                    ? t('استخدم تطبيق المصادقة', 'Use authenticator')
                    : t('استخدم رمز استرداد', 'Use recovery code')}
                </button>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="err">
              {error}
            </p>
          )}
          {step && (
            <button
              type="button"
              className="btn text"
              onClick={() => (identity?.context ? logout() : accept(null))}
            >
              {t('العودة للدخول', 'Return to login')}
            </button>
          )}
        </fieldset>
      </form>
    </LoginFrame>
  );
}
