import type { Role, Perm } from '../domain/permissions';
import { t } from '../i18n';
export const roleName = (r: Role) =>
  ({
    super: t('صاحب المنصة', 'Platform owner'),
    admin: t('مدير المول', 'Mall administrator'),
    finance: t('موظف مالية', 'Finance officer'),
    moderator: t('مراجع محتوى', 'Content moderator'),
    owner: t('صاحب محل', 'Store owner'),
    employee: t('موظف محل', 'Store employee'),
    cashier: t('كاشير', 'Cashier'),
    visitor: t('زائر', 'Visitor'),
  })[r];
export const permName = (p: Perm) =>
  (
    ({
      platform: t('المنصة', 'Platform'),
      'm.dashboard': t('لوحة المحل', 'Dashboard'),
      'm.settings': t('الإعدادات', 'Settings'),
      'm.store': t('صفحة المحل', 'Storefront'),
      'm.products': t('المنتجات', 'Products'),
      'm.offers': t('العروض', 'Offers'),
      'm.staff': t('الموظفون', 'Staff'),
      'm.redeem': t('صرف الكوبون', 'Redeem coupons'),
      'm.billing': t('الاشتراك', 'Billing'),
      'm.analytics': t('التقارير', 'Reports'),
      'm.coupons': t('الكوبونات', 'Coupons'),
      dashboard: t('اليوم', 'Dashboard'),
      stores: t('المحلات', 'Stores'),
      categories: t('التصنيفات', 'Categories'),
      moderation: t('الموافقات', 'Approvals'),
      campaigns: t('الحملات الممولة', 'Sponsored campaigns'),
      content: t('المحتوى المنشور', 'Published content'),
      subs: t('الاشتراكات', 'Subscriptions'),
      finance: t('المالية', 'Finance'),
      ai: t('المساعد', 'Assistant'),
      knowledge: t('معرفة المساعد', 'Knowledge'),
      convs: t('المحادثات', 'Conversations'),
      structure: t('طوابق المول', 'Mall structure'),
      reports: t('التقارير', 'Reports'),
      staff: t('الموظفون', 'Staff'),
      audit: t('سجل التغييرات', 'Audit log'),
      settings: t('الإعدادات', 'Settings'),
    }) as Record<string, string>
  )[p] ?? p;
