import { t } from '../i18n';
import { ShopCampaigns } from './campaigns';
import * as S from './shop';
import { Staff, common, v, type StaffProps, type Navigation } from '../Staff';

const navigation: Navigation = () => [
    ['', [v('home', t('محلك اليوم', 'Dashboard'), 'm.dashboard', () => <S.ShopHome />), v('redeem', t('أكّد كوبونًا', 'Redeem coupon'), 'm.redeem', () => <S.Redeem />)]],
    [t('شو بتبيع', 'Selling'), [v('offers', t('عروضي', 'Offers'), 'm.offers', (id) => <S.ShopOffers id={id} />), v('offer', '', 'm.offers', (id) => <S.ShopOfferPage key={id} id={id} />, { hide: true }), v('product', '', 'm.products', (id) => <S.ShopProductPage key={id} id={id} />, { hide: true }), v('products', t('منتجاتي', 'Products'), 'm.products', (id) => <S.ShopProducts id={id} />), v('coupons', t('الكوبونات', 'Coupons'), 'm.coupons', (id) => <S.ShopCoupons id={id} />), v('campaigns', t('الظهور الممول', 'Sponsored'), 'm.offers', () => <ShopCampaigns />), v('reports', t('النتائج', 'Analytics'), 'm.analytics', () => <S.ShopReports />)]],
    [t('محلك', 'Your store'), [v('store', t('صفحة المحل', 'Storefront'), 'm.store', () => <S.ShopProfile />), v('billing', t('الاشتراك والدفع', 'Subscription & billing'), 'm.billing', () => <S.ShopBilling />), v('staff', t('الموظفون', 'Employees'), 'm.staff', () => <S.ShopStaff />), v('support', t('الدعم', 'Support'), 'm.settings', () => <S.ShopSupport />), ...common()]]
  ];

export default function Merchant(props: StaffProps) {
  return <Staff {...props} navigation={navigation} />;
}
