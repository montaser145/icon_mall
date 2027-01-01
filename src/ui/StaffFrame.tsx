import '../staff.css';
import { StaffIcon } from './StaffIcon';
import { Icon, Logo } from './art';
import { t } from '../i18n';
import { useEffect, useState, type ReactNode, type KeyboardEvent } from 'react';

type Link = { k: string; label: string; count?: number };
type Props = {
  page: string;
  portal: string;
  id?: string;
  cur: string;
  brand: string;
  links: { label: string; items: Link[] }[];
  dock: Link[];
  go: (route: string) => void;
  home: string;
  actions: ReactNode;
  children: ReactNode;
};
export function StaffFrame({
  page,
  portal,
  id,
  cur,
  brand,
  links,
  dock,
  go,
  home,
  actions,
  children,
}: Props) {
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    setMenu(false);
  }, [page, id]);
  useEffect(() => {
    if (!menu) return;
    const desktop = matchMedia('(min-width: 1024px)');
    const close = () => setMenu(false);
    desktop.addEventListener('change', close);
    const from = document.querySelector<HTMLElement>('.top .menu');
    const current =
      document.querySelector<HTMLElement>('.drawer [aria-current=page]') ??
      document.querySelector<HTMLElement>('.drawer .close-menu');
    current?.focus();
    return () => {
      desktop.removeEventListener('change', close);
      if (from?.isConnected && !desktop.matches && document.activeElement === document.body)
        from.focus({ preventScroll: true });
    };
  }, [menu]);
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') setMenu(false);
    if (e.key !== 'Tab') return;
    const l = [...e.currentTarget.querySelectorAll('button')],
      a = document.activeElement;
    if (e.shiftKey ? a === l[0] : a === l.at(-1)) {
      e.preventDefault();
      (e.shiftKey ? l.at(-1) : l[0])?.focus();
    }
  };
  const navigate = (k: string) => {
    setMenu(false);
    go(`${portal}-${k}`);
  };
  const shortLabel = (x: Link) =>
    (
      ({
        home: t('الرئيسية', 'Home'),
        redeem: t('الكاشير', 'Redeem'),
        moderation: t('المراجعة', 'Review'),
        usage: t('الاستهلاك', 'Usage'),
        health: t('الحالة', 'Status'),
        content: t('المنشور', 'Live'),
        subs: t('الاشتراكات', 'Plans'),
        products: t('المنتجات', 'Products'),
        offers: t('العروض', 'Offers'),
      }) as Record<string, string>
    )[x.k] ?? x.label;
  const side = (
    <nav className="side" aria-label={t('القائمة', 'Menu')}>
      <div className="side-heading">
        <button
          type="button"
          className="brand"
          onClick={() => {
            setMenu(false);
            go(home);
          }}
        >
          <Logo eye="var(--wine)" />
          <span>{brand}</span>
        </button>
        <button
          type="button"
          className="ib close-menu"
          aria-label={t('إغلاق القائمة', 'Close menu')}
          onClick={() => setMenu(false)}
        >
          <Icon k="x" />
        </button>
      </div>
      {links.map((group) => (
        <div key={group.label}>
          {group.label && <h4>{group.label}</h4>}
          {group.items.map((x) => (
            <button
              key={x.k}
              type="button"
              className="nav"
              data-nav={x.k}
              aria-current={cur === x.k ? 'page' : undefined}
              onClick={() => navigate(x.k)}
            >
              <StaffIcon name={x.k} />
              <span className="grow">{x.label}</span>
              {!!x.count && <span className="c n">{x.count}</span>}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
  return (
    <div className="shell" data-portal={portal} data-page={page}>
      <div style={{ display: 'contents' }}>{side}</div>
      <div className="workspace" inert={menu}>
        <a
          className="skip"
          href="#main"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('main')?.focus();
          }}
        >
          {t('إلى المحتوى', 'Skip to content')}
        </a>
        <header className="top">
          <button
            type="button"
            className="ib menu"
            aria-label={t('القائمة', 'Menu')}
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Icon k="menu" />
          </button>
          {actions}
        </header>
        {children}
        {dock.length > 1 && (
          <nav className="staff-dock" aria-label={t('اختصارات', 'Shortcuts')}>
            {dock.map((x) => (
              <button
                type="button"
                key={x.k}
                data-key={x.k}
                aria-current={cur === x.k ? 'page' : undefined}
                onClick={() => navigate(x.k)}
              >
                <StaffIcon name={x.k} size={22} />
                <span>{shortLabel(x)}</span>
              </button>
            ))}
          </nav>
        )}
      </div>
      {menu && (
        <div
          className="drawer"
          role="dialog"
          aria-modal="true"
          aria-label={t('القائمة', 'Menu')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenu(false);
          }}
          onKeyDown={trap}
        >
          {side}
        </div>
      )}
    </div>
  );
}
