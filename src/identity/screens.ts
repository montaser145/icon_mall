import { t } from '../i18n';

// The questions at the top of each screen, worded as in the preview.
export function heading(portal: string, page: string): string | undefined {
  const own: Record<string, string> = {
    'shop-home': t('كيف محلك اليوم؟', 'How is your store today?'),
    'shop-catalog': t('شو عندك؟', 'Your products and offers'),
    'shop-billing': t('كيف اشتراكك؟', 'Your subscription'),
    'shop-campaigns': t('بدك تظهر أول؟', 'Sponsored placement'),
    'shop-manage': t('هيك بيشوفوك', 'Your storefront'),
    'shop-staff': t('مين يشتغل معك؟', 'Your team'),
    'shop-reports': t('شو جاب عرضك؟', 'What did your offers bring?'),
    'shop-support': t('محتاج مساعدة؟', 'Need help?'),
    'admin-home': t('شو صاير بالمول؟', "What's happening?"),
    'admin-catalog': t('شو بدها موافقتك؟', 'Approvals'),
    'admin-billing': t('مين مشترك معنا؟', 'Subscriptions and invoices'),
    'admin-campaigns': t('مين يظهر أول؟', 'Sponsored campaigns'),
    'admin-manage': t('مين عندنا؟', 'Stores'),
    'admin-structure': t('وين الزائر بيسأل؟', 'Mall structure'),
    'admin-staff': t('مين يدير معك؟', 'Staff'),
    'admin-ai': t('كيف يحكي المساعد؟', 'Assistant'),
    'admin-reports': t('شو تقول الأرقام؟', 'Reports'),
    'admin-support': t('شو بيشتكوا؟', 'Support'),
    'admin-pilot': t('جاهزين للتجربة؟', 'Pilot readiness'),
    'platform-home': t('كيف منصتك اليوم؟', 'Your platform today'),
    'platform-malls': t('مين زبائنك؟', 'Malls'),
    'platform-billing': t('مين جدّد معك؟', 'Subscriptions and invoices'),
    'platform-campaigns': t('مين يظهر أول؟', 'Sponsored campaigns'),
    'platform-manage': t('مين ينضم اليوم؟', 'Platform setup'),
    'platform-ai': t('مين يشغّل المساعد؟', 'AI connection'),
    'platform-usage': t('كم يكلفك الذكاء؟', 'AI usage and cost'),
    'platform-support': t('شو بيشتكوا؟', 'Support'),
  };
  const shared: Record<string, string> = {
    redeem: t('رقم الكوبون؟', 'Coupon code?'),
    coupons: t('مين أخذ كوبونًا؟', 'Coupons'),
    inbox: t('شو الجديد؟', "What's new?"),
    audit: t('مين غيّر شو؟', 'Audit log'),
    account: t('حسابي', 'My account'),
    switch: t('وين تشتغل الآن؟', 'Choose workspace'),
  };
  return own[portal + '-' + page] ?? shared[page];
}
// Menu sections, in the preview's order. A page that is not named here goes to the last section.
export const sections = (portal: string): [string, string[]][] =>
  portal === 'shop'
    ? [
        ['', ['home', 'redeem']],
        [t('شو بتبيع', 'Selling'), ['catalog', 'coupons', 'campaigns', 'reports']],
        [t('محلك', 'Your store'), ['manage', 'billing', 'staff', 'support', 'inbox', 'switch', 'account']],
      ]
    : portal === 'admin'
      ? [
          ['', ['home', 'catalog', 'pilot']],
          [t('المحلات', 'Stores'), ['manage', 'campaigns']],
          [t('المال', 'Money'), ['billing']],
          [t('المساعد', 'Assistant'), ['ai', 'reports']],
          [t('المول', 'Mall'), ['structure', 'support', 'staff', 'audit', 'inbox', 'switch', 'account']],
        ]
      : [
          ['', ['home']],
          [t('المولات', 'Malls'), ['malls', 'manage', 'billing', 'campaigns']],
          [t('الذكاء الاصطناعي', 'AI'), ['ai', 'usage']],
          [t('المنصة', 'Platform'), ['support', 'audit', 'staff', 'inbox', 'switch', 'account']],
        ];
// Four shortcuts at the bottom of a phone. The menu holds every page.
export const shortcuts = (portal: string) =>
  portal === 'shop'
    ? ['home', 'catalog', 'coupons', 'redeem', 'billing', 'staff']
    : portal === 'admin'
      ? [
          'home',
          'catalog',
          'manage',
          'billing',
          'campaigns',
          'structure',
          'ai',
          'reports',
          'support',
          'staff',
        ]
      : ['home', 'malls', 'usage', 'billing'];
