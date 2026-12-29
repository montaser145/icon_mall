import type { ReactNode } from 'react';
import { getLang, t } from '../i18n';
import { Logo, ShopFront } from './art';
export function LoginFrame({
  head,
  expired,
  toggle,
  children,
}: {
  head: string;
  expired?: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <main className="login" data-portal="shop">
      <div style={{ padding: '20px clamp(16px,4vw,48px)', display: 'flex', flexDirection: 'column' }}>
        <div className="row between">
          <span className="row d ltr" style={{ fontSize: 24 }}>
            <Logo /> ICON AI
          </span>
          <button type="button" className="ib" style={{ fontWeight: 600 }} onClick={toggle}>
            {getLang() === 'ar' ? 'EN' : 'ع'}
          </button>
        </div>
        <h1 style={{ margin: '20px 0 0', fontSize: 'clamp(52px,8vw,104px)' }}>{head}</h1>
        <div style={{ maxWidth: 560, width: '100%', margin: 'auto' }}>
          <ShopFront name={t('محلك', 'Your store')} color="#F0381B" dim={!!expired} />
        </div>
      </div>
      <div className="panel on-wine">{children}</div>
    </main>
  );
}
