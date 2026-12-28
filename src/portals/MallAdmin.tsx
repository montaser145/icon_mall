import { t } from '../i18n';
import * as A from './admin';
import * as B from './assistant';
import { AdminCampaigns } from './campaigns';
import * as M from './mall';
import * as F from './money';
import { Staff, common, v, type StaffProps, type Navigation } from '../Staff';
import { Tickets } from './tickets';

const navigation: Navigation = (count, pend) => [
    ['', [v('home', t('اليوم', 'Today'), 'dashboard', () => <A.AdminHome />), v('moderation', t('الموافقات', 'Approvals'), 'moderation', () => <A.Moderation />, { count })]],
    [t('المحلات', 'Stores'), [v('stores', t('المحلات', 'Stores'), 'stores', (id) => <A.AdminStores id={id} />), v('store', '', 'stores', (id) => <A.AdminStore key={id} id={id} />, { hide: true }), v('categories', t('التصنيفات', 'Categories'), 'categories', () => <A.Categories />), v('content', t('المنشور الآن', 'Published content'), 'content', (id) => <A.Content id={id} />), v('campaigns', t('الحملات الممولة', 'Sponsored campaigns'), 'campaigns', () => <AdminCampaigns />, { count: pend })]],
    [t('المال', 'Money'), [v('subs', t('الاشتراكات', 'Subscriptions'), 'subs', (id) => <F.Subs id={id} />), v('finance', t('المالية', 'Finance'), 'finance', (id) => <F.Finance key={id} id={id} />)]],
    [t('المساعد', 'Assistant'), [v('ai', t('إعداد المساعد', 'Assistant settings'), 'ai', () => <B.AiPage />), v('knowledge', t('شو يعرف', 'Knowledge'), 'knowledge', () => <B.Knowledge />), v('convs', t('المحادثات', 'Conversations'), 'convs', () => <B.Convs />)]],
    [t('المول', 'Mall'), [v('structure', t('الطوابق وQR', 'Floors & QR'), 'structure', (id) => <M.Structure key={id} id={id} />), v('reports', t('التقارير', 'Reports'), 'reports', () => <M.AdminReports />), v('support', t('الشكاوى والدعم', 'Support'), 'settings', () => <Tickets scope="admin" />), v('staff', t('الموظفون', 'Staff'), 'staff', () => <M.AdminStaff />), v('audit', t('سجل التغييرات', 'Audit log'), 'audit', () => <M.AuditPage />), v('settings', t('الإعدادات', 'Settings'), 'settings', () => <M.AdminSettings />), ...common()]],
  ];

export default function MallAdmin(props: StaffProps) {
  return <Staff {...props} navigation={navigation} />;
}
