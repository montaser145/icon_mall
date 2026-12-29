import {lazy} from 'react';
import {Deferred} from './ui/Deferred';
import {auth} from './data/visitorServices';
import {useApp} from './data/store';
import {t} from './i18n';
import {Icon} from './ui/art';
import {ask,Btn,Empty,go,Page,ui} from './ui/kit';
import { roleName } from './ui/labels';
import type { User } from './domain/types';

export const homeOf = (u: User) => ({ super: 'platform-home', admin: 'admin-home', finance: 'admin-home', moderator: 'admin-home', owner: 'shop-home', employee: 'shop-home', cashier: 'shop-redeem', visitor: 'v-home' })[u.role];
export const logout = () => ask({ title: t('تسجّل الخروج؟', 'Sign out?'), body: t('كل ما حفظته يبقى كما هو.', 'Everything you saved stays.'), yes: t('اخرج', 'Sign out') }, () => { auth.logout(); go('login'); });

const DevPanel=lazy(()=>import('./DevPanel'));
export const DevBtn = () => { const { session } = useApp(); return session.demo ? <button type="button" className="ib" aria-label={t('أدوات التجربة', 'Testing tools')} title={t('أدوات التجربة', 'Testing tools')} onClick={() => ui.show(t('أدوات التجربة', 'Testing tools'), <Deferred><DevPanel /></Deferred>, { wide: true })}><Icon k="flask" /></button> : null; };

export function Denied() {
  const { me } = useApp();
  return <Page title={t('هاي مش إلك', 'No access')}><Empty title={t('حسابك لا يفتح هذه الصفحة', 'Your account cannot open this page')} body={t(`أنت داخل كـ${roleName(me!.role)}. اطلب من المدير إضافة الصلاحية.`, `You are signed in as ${roleName(me!.role)}. Ask an administrator for access.`)} action={<div className="row"><Btn kind="main" onClick={() => go(homeOf(me!))}>{t('إلى صفحتي', 'Go to my page')}</Btn><Btn onClick={logout}>{t('ادخل بحساب آخر', 'Use another account')}</Btn></div>} /></Page>;
}
