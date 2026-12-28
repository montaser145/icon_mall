import { useEffect, useState } from 'react';
import type { User } from '../domain/types';
import { auth, DEMO_CODE, DEMO_PASSWORD } from '../data/services';
import { getDB, setSession, useApp } from '../data/store';
import { call } from '../data/tx';
import { d, getLang, t } from '../i18n';
import { Logo, ShopFront } from '../ui/art';
import { ask, Btn, errText, Form, go, Page, ui } from '../ui/kit';
import { roleName } from '../ui/labels';

export const homeOf = (u: User) => ({ super: 'platform-home', admin: 'admin-home', finance: 'admin-home', moderator: 'admin-home', owner: 'shop-home', employee: 'shop-home', cashier: 'shop-redeem', visitor: 'v-home' })[u.role];
export const logout = () => ask({ title: t('تسجّل الخروج؟', 'Sign out?'), body: t('كل ما حفظته يبقى كما هو.', 'Everything you saved stays.'), yes: t('اخرج', 'Sign out') }, () => { auth.logout(); go('login'); });

export function Login({ expired }: { expired?: boolean }) {
  const { session } = useApp(), [step, setStep] = useState<'phone' | 'code' | 'pw' | 'recover' | 'new'>('phone'), [phone, setPhone] = useState(''), [x, setX] = useState(''), [er, setEr] = useState(''), [wait, setWait] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { if (wait <= 0) return; const i = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(i); }, [wait]);
  const enter = (u: User) => { const n = session.next; setSession({ next: '' }); go(n && n.split('-')[0] === homeOf(u).split('-')[0] ? n : homeOf(u)); };
  const to = (s: typeof step) => { setStep(s); setX(''); setEr(''); };
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setEr('');
    try {
      await call(() => {
        if (step === 'phone' || step === 'recover') { auth.find(phone); setWait(30); if (step === 'phone') to('code'); else { setStep('new'); setX(''); } }
        else if (step === 'code') enter(auth.verify(phone, x));
        else if (step === 'pw') enter(auth.password(phone, x));
        else { const [c, p] = x.split('|'); const u = auth.find(phone); if (c !== DEMO_CODE) throw Object.assign(new Error(), { code: 1 }); auth.setPassword(u.id, p ?? ''); ui.toast(t('تغيّرت كلمة السر', 'Password changed')); enter(auth.password(phone, p)); }
      });
    } catch (z) { setEr((z as { code?: number }).code ? t('الرمز غير صحيح', 'Incorrect code') : errText(z)); } finally { setBusy(false); }
  };
  const head = expired ? t('انتهت جلستك', 'Session expired') : { phone: t('افتح محلك', 'Sign in'), code: t('وصلك رمز', 'Enter the code'), pw: t('كلمة السر', 'Password'), recover: t('نسيتها؟ بسيطة', 'Reset password'), new: t('كلمة سر جديدة', 'New password') }[step];
  const inp = (id: string, l: string, v: string, set: (s: string) => void, type = 'text', big = false) => <div className="f"><label htmlFor={id}>{l}</label><input id={id} className="inp" dir="ltr" type={type} inputMode={type === 'password' ? undefined : 'numeric'} autoComplete="off" autoFocus aria-invalid={!!er || undefined} style={big ? { fontSize: 30, height: 68, textAlign: 'center', letterSpacing: '.08em' } : undefined} value={v} onChange={(e) => { set(e.target.value); setEr(''); }} /></div>;
  return <main className="login" data-portal="shop"><div style={{ padding: '20px clamp(16px,4vw,48px)', display: 'flex', flexDirection: 'column' }}><div className="row between"><span className="row d ltr" style={{ fontSize: 24 }}><Logo /> ICON AI</span><button type="button" className="ib" style={{ fontWeight: 600 }} onClick={() => setSession({ lang: getLang() === 'ar' ? 'en' : 'ar' })}>{getLang() === 'ar' ? 'EN' : 'ع'}</button></div><h1 style={{ margin: '20px 0 0', fontSize: 'clamp(52px,8vw,104px)' }}>{head}</h1><div style={{ maxWidth: 560, width: '100%', margin: 'auto' }}><ShopFront name={t('محلك', 'Your store')} color="#F0381B" dim={!!expired} /></div></div>
    <div className="panel on-wine"><form onSubmit={run} className="col" style={{ gap: 18 }}>{expired && <p>{t('لحماية حسابك خرجنا منه. ادخل من جديد وتكمل من نفس الصفحة.', 'We signed you out to protect your account. Sign in to continue where you left off.')}</p>}
      {(step === 'phone' || step === 'recover' || step === 'pw') && inp('lp', t('رقم جوالك', 'Mobile number'), phone, setPhone, 'tel', step !== 'pw')}
      {step === 'code' && <>{inp('lc', t(`الرمز المرسل إلى ${phone}`, `Code sent to ${phone}`), x, setX, 'text', true)}{session.demo && <p className="mute">{t(`الرسائل محاكاة في هذه النسخة. الرمز: ${DEMO_CODE}`, `SMS is simulated in this build. Code: ${DEMO_CODE}`)}</p>}</>}
      {step === 'pw' && inp('lw', t('كلمة السر', 'Password'), x, setX, 'password')}{step === 'pw' && session.demo && <p className="mute">{t('كلمة السر التجريبية:', 'Demo password:')} <span className="ltr">{DEMO_PASSWORD}</span></p>}
      {step === 'new' && <>{inp('nc', t(`الرمز المرسل إلى ${phone}`, `Code sent to ${phone}`), x.split('|')[0] ?? '', (v) => setX(`${v}|${x.split('|')[1] ?? ''}`))}{inp('np', t('كلمة السر الجديدة، 8 أحرف أو أكثر', 'New password, 8+ characters'), x.split('|')[1] ?? '', (v) => setX(`${x.split('|')[0] ?? ''}|${v}`), 'password')}{session.demo && <p className="mute">{t(`الرمز التجريبي: ${DEMO_CODE}`, `Demo code: ${DEMO_CODE}`)}</p>}</>}
      {er && <p className="err" role="alert">{er}</p>}
      <button type="submit" className="btn main" disabled={busy}>{busy ? t('لحظة...', 'Working...') : { phone: t('أرسل الرمز', 'Send code'), code: t('ادخل', 'Sign in'), pw: t('ادخل', 'Sign in'), recover: t('أرسل الرمز', 'Send code'), new: t('احفظ وادخل', 'Save and sign in') }[step]}</button>
      <div className="row">{step === 'code' && <Btn kind="text" sm disabled={wait > 0} onClick={() => { setWait(30); ui.toast(t('أُرسل رمز جديد (محاكاة)', 'New code sent (simulated)')); }}>{wait > 0 ? t(`إعادة الإرسال بعد ${wait}`, `Resend in ${wait}s`) : t('أعد إرسال الرمز', 'Resend code')}</Btn>}{step !== 'phone' && <Btn kind="text" sm onClick={() => to('phone')}>{t('الدخول برمز', 'Use a code')}</Btn>}{step === 'phone' && <Btn kind="text" sm onClick={() => to('pw')}>{t('الدخول بكلمة سر', 'Use a password')}</Btn>}{step === 'pw' && <Btn kind="text" sm onClick={() => to('recover')}>{t('نسيت كلمة السر', 'Forgot password')}</Btn>}<Btn kind="text" sm onClick={() => go('v-home')}>{t('أنا زائر', 'I am a visitor')}</Btn></div></form>
      <div style={{ marginTop: 28 }}><label className="chk"><input type="checkbox" checked={session.demo} onChange={(e) => setSession({ demo: e.target.checked })} />{t('وضع التجربة', 'Demo mode')}</label>{session.demo ? <><p className="mute" style={{ margin: '6px 0 8px' }}>{t('حسابات للتجربة، اضغط للدخول:', 'Demo accounts, tap to enter:')}</p><div className="picks">{['u-super', 'u-admin', 'u-fin', 'u-mod', 'u-s22', 'u-emp', 'u-cash'].map((id) => getDB().users.find((u) => u.id === id && u.active)).filter((u): u is User => !!u).map((u) => <Btn key={u.id} sm onClick={() => { auth.enter(u.id); enter(u); }}>{roleName(u.role)}</Btn>)}</div></> : <p className="mute">{t('هذه نسخة تجريبية بلا رسائل حقيقية. شغّل وضع التجربة لترى الحسابات والرموز.', 'This build sends no real messages. Turn on Demo mode to see accounts and codes.')}</p>}</div></div></main>;
}
export function Account() {
  const { me } = useApp(); if (!me) return null;
  return <Page title={t('حسابي', 'My account')} sub={`${roleName(me.role)}${t('، ', ', ')}${me.phone}`} actions={<Btn onClick={logout}>{t('تسجيل الخروج', 'Sign out')}</Btn>}><div className="cols"><Form key={me.id} page spec={{ title: t('بياناتي', 'My details'), initial: { name: d(me.name), email: me.email, ...me.notify }, fields: [{ k: 'name', label: t('الاسم', 'Name'), req: true }, { k: 'email', label: t('البريد', 'Email'), type: 'email' }, { k: 'offers', label: t('تنبيهات العروض والموافقات', 'Offers and approvals'), type: 'check' }, { k: 'billing', label: t('تنبيهات الاشتراك والدفعات', 'Subscription and payments'), type: 'check' }, { k: 'coupons', label: t('تنبيهات الكوبونات', 'Coupons'), type: 'check' }], run: (v) => auth.profile({ name: String(v.name), email: String(v.email ?? ''), notify: { offers: !!v.offers, billing: !!v.billing, coupons: !!v.coupons } }) }} />
    <Form page spec={{ title: t('كلمة السر', 'Password'), fields: [{ k: 'old', label: t('الحالية', 'Current'), type: 'password', req: true }, { k: 'pw', label: t('الجديدة', 'New'), type: 'password', req: true, hint: t('8 أحرف أو أكثر', '8 characters or more') }, { k: 'pw2', label: t('أعد كتابتها', 'Repeat it'), type: 'password', req: true, check: (x, v) => (x === v.pw ? '' : t('الكلمتان مختلفتان', 'Passwords do not match')) }], submit: t('غيّر كلمة السر', 'Change password'), done: t('تغيّرت كلمة السر', 'Password changed'), run: (v) => auth.changePassword(me.id, String(v.old), String(v.pw)) }} />
    <div className="card col"><h2>{t('اللغة', 'Language')}</h2><div className="picks"><button type="button" className="pick" aria-pressed={getLang() === 'ar'} onClick={() => setSession({ lang: 'ar' })}>العربية</button><button type="button" className="pick" aria-pressed={getLang() === 'en'} onClick={() => setSession({ lang: 'en' })}>English</button></div></div></div></Page>;
}
