import { t } from '../i18n';
import { Consumption } from './consumption';
import * as P from './platform';
import { Staff, common, v, type StaffProps, type Navigation } from '../Staff';
import { Tickets } from './tickets';

const navigation: Navigation = () => [
    ['', [v('home', t('منصتك اليوم', 'Overview'), 'platform', () => <P.PlatformHome />)]],
    [t('المولات', 'Malls'), [v('malls', t('المولات', 'Malls'), 'platform', () => <P.Malls />), v('mall', '', 'platform', (id) => <P.MallPage key={id} id={id} />, { hide: true }), v('billing', t('الاشتراكات والفواتير', 'Subscriptions & invoices'), 'platform', () => <P.PlatformBilling />)]],
    [t('الذكاء الاصطناعي', 'AI'), [v('ai', t('ربط الـAPI والنموذج', 'API and model'), 'platform', () => <P.AiConnection />), v('usage', t('الاستهلاك والتكلفة', 'Usage and cost'), 'platform', () => <Consumption />)]],
    [t('المنصة', 'Platform'), [v('users', t('الحسابات', 'Users'), 'platform', () => <P.PlatformUsers />), v('health', t('صحة النظام', 'System health'), 'platform', () => <P.Health />), v('support', t('دعم الزبائن', 'Customer support'), 'platform', () => <Tickets scope="platform" />), v('audit', t('سجل التغييرات', 'Audit log'), 'platform', () => <P.PlatformAudit />), ...common()]],
  ];

export default function Platform(props: StaffProps) {
  return <Staff {...props} navigation={navigation} />;
}
