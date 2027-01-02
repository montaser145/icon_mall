import { home, portalOf } from './portal';
import { useUnread } from './Unread';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { ROLE_PERMS, effectivePermissions, type Perm } from '../domain/permissions';
import { getLang, t } from '../i18n';
import { roleName, permName } from '../ui/accessLabels';
import { StaffFrame } from '../ui/StaffFrame';
import { StaffIcon } from '../ui/StaffIcon';
import { Icon } from '../ui/art';
import {
  api,
  errorText,
  ApiFault,
  type Active,
  type Profile,
  type Member,
  type Mall,
  type Identity,
} from './api';
import { Memberships } from './SignIn';

import type { Structure as Snapshot } from './directoryTypes';
import type { Summary } from './CouponActivity';
const Pilot = lazy(() => import('./Pilot'));
const Register = lazy(() => import('./Register'));
const CouponActivity = lazy(() => import('./CouponActivity'));
const Operations = lazy(() => import('./Operations'));
const Reports = lazy(() => import('./Reports'));
const Campaigns = lazy(() => import('./Campaigns'));
const AgentSettings = lazy(() => import('./AgentSettings'));
const Billing = lazy(() => import('./Billing'));
const Catalog = lazy(() => import('./Catalog'));
const Structure = lazy(() => import('./Structure'));
type Props = {
  s: Active;
  route: string;
  toggle: () => void;
  busy: boolean;
  error: string;
  logout: () => void;
  go: (route: string) => void;
  run: (fn: () => Promise<void>) => void;
  accept: (s: Identity | null, stay?: boolean) => void;
  sync: () => void;
};
function Read<T>({
  url,
  s,
  children,
  sync,
}: {
  url: string;
  s: Active;
  children: (value: T) => ReactNode;
  sync: () => void;
}) {
  const [data, set] = useState<T>();
  const [error, fail] = useState('');
  const [retry, attempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<T>(url, { context: s.context, signal: controller.signal })
      .then((x) => {
        if (!controller.signal.aborted) set(x);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiFault && [401, 403, 409].includes(e.status)) sync();
        fail(errorText(e));
      });
    return () => controller.abort();
  }, [url, s.context, retry, sync]);
  if (error)
    return (
      <div role="alert">
        {error}
        <button
          type="button"
          className="btn"
          onClick={() => {
            fail('');
            attempt(retry + 1);
          }}
        >
          {t('أعد المحاولة', 'Retry')}
        </button>
      </div>
    );
  return data ? children(data) : <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>;
}
function Account({ profile, s, run, accept }: Props & { profile: Profile }) {
  const [notice, setNotice] = useState('');
  const [rev, setRev] = useState(profile.revision);
  const notify = {
    support: t('الدعم والردود', 'Support and replies'),
    ...(s.permissions.some((p) => p === 'platform' || p === 'ai')
      ? { budget: t('تنبيهات الميزانية', 'Budget alerts') }
      : {}),
    offers: t('العروض والموافقات', 'Offers and approvals'),
    billing: t('الاشتراك والدفعات', 'Billing and payments'),
    coupons: t('الكوبونات', 'Coupons'),
  };
  return (
    <div className="cols">
      <form
        className="card col"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const settings = {
            ...profile.notify,
            ...Object.fromEntries(Object.keys(notify).map((k) => [k, f.has(k)])),
          };
          setNotice('');
          run(async () => {
            const result = await api<{ revision: string }>('profile', {
              context: s.context,
              revision: rev,
              body: { email: f.get('email'), name: f.get('name'), notify: settings },
            });
            setRev(result.revision);
            setNotice(t('حُفظت بياناتك.', 'Profile saved.'));
            accept({ ...s, name: String(f.get('name')).trim() }, true);
          });
        }}
      >
        <h2>{t('بياناتي', 'My details')}</h2>
        <label className="f">
          {t('الاسم', 'Name')}
          <input className="inp" required name="name" defaultValue={profile.name} maxLength={120} />
        </label>
        <label className="f">
          {t('البريد الإلكتروني', 'Email')}
          <input
            className="inp"
            dir="ltr"
            required
            type="email"
            name="email"
            defaultValue={profile.email ?? ''}
          />
        </label>
        {Object.entries(notify).map(([key, label]) => (
          <label key={key} className="chk">
            <input type="checkbox" name={key} defaultChecked={profile.notify[key] !== false} />
            {label}
          </label>
        ))}
        <button type="submit" className="btn main" disabled={s.readOnly}>
          {t('احفظ التغييرات', 'Save changes')}
        </button>
        {notice && <p role="status">{notice}</p>}
      </form>
      <form
        className="card col"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(async () => {
            await api('changePassword', {
              context: s.context,
              body: { currentPassword: f.get('old'), password: f.get('next') },
            });
            accept(null);
          });
        }}
      >
        <h2>{t('كلمة السر', 'Password')}</h2>
        <p className="mute">
          {t(
            'استخدم 12 حرفًا على الأقل. بعد التغيير سجّل الدخول مجددًا.',
            'Use at least 12 characters. Sign in again after changing it.',
          )}
        </p>
        {['old', 'next', 'confirm'].map((name, i) => (
          <label key={name} className="f">
            {
              [
                t('الحالية', 'Current password'),
                t('الجديدة', 'New password'),
                t('أعد كتابتها', 'Repeat password'),
              ][i]
            }
            <input
              className="inp"
              type="password"
              name={name}
              autoComplete={i ? 'new-password' : 'current-password'}
              minLength={12}
              maxLength={128}
              required
              dir="ltr"
              onInput={(e) => {
                const f = e.currentTarget.form!;
                const repeat = f.elements.namedItem('confirm') as HTMLInputElement;
                repeat.setCustomValidity(
                  repeat.value !== (f.elements.namedItem('next') as HTMLInputElement).value
                    ? t('الكلمتان مختلفتان', 'Passwords do not match')
                    : '',
                );
              }}
            />
          </label>
        ))}
        <button type="submit" className="btn main">
          {t('غيّر كلمة السر', 'Change password')}
        </button>
      </form>
    </div>
  );
}
function Team({ all, s, run }: Props & { all: Member[] }) {
  const [rows, setRows] = useState(all.slice(0, 30));
  const [more, setMore] = useState(all.length > 30);
  const [changed, setChanged] = useState('');
  return (
    <div className="card col">
      {!rows.length && <p>{t('لا يوجد موظفون', 'No staff')}</p>}
      {rows.map((m) => {
        const grants = effectivePermissions(m.role, m.permissions);
        const editable =
          ['moderator', 'finance', 'cashier', 'employee'].includes(m.role) &&
          grants.every((p) => s.permissions.includes(p)) &&
          !s.readOnly;
        const line = (
          <>
            <b>{m.name}</b> · {roleName(m.role)} · {m.active ? t('فعّال', 'Active') : t('موقوف', 'Disabled')}
          </>
        );
        if (!editable) return <div key={m.id}>{line}</div>;
        return (
          <details className="person" key={m.id}>
            <summary>{line}</summary>
            <form
              className="col"
              onChange={() => setChanged('')}
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const picked = data.getAll('perm') as Perm[];
                // Everything selected means the role default, so the person also gets permissions added to the role later.
                const permissions = picked.length === ROLE_PERMS[m.role].length ? null : picked;
                const active = data.has('active');
                run(async () => {
                  const result = await api<{ revision: string }>('access', {
                    context: s.context,
                    revision: String(m.revision),
                    body: { id: m.id, active, permissions },
                  });
                  setRows(
                    rows.map((x) =>
                      x.id === m.id ? { ...m, permissions, active, revision: Number(result.revision) } : x,
                    ),
                  );
                  setChanged(m.id);
                });
              }}
            >
              <label className="chk">
                <input type="checkbox" name="active" defaultChecked={m.active} />
                {t('السماح بالدخول', 'Allow access')}
              </label>
              <div className="picks">
                {ROLE_PERMS[m.role]
                  .filter((p) => s.permissions.includes(p))
                  .map((p) => (
                    <label key={p} className="chk">
                      <input type="checkbox" name="perm" value={p} defaultChecked={grants.includes(p)} />
                      {permName(p)}
                    </label>
                  ))}
              </div>
              <button type="submit" className="btn main">
                {t('احفظ الصلاحيات', 'Save permissions')}
              </button>
              {changed === m.id && <p role="status">{t('تم تحديث الصلاحيات', 'Permissions saved')}</p>}
            </form>
          </details>
        );
      })}
      {more && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            run(async () => {
              const next = await api<Member[]>('/staff?after=' + rows.at(-1)!.id, { context: s.context });
              setRows([...rows, ...next.slice(0, 30)]);
              setMore(next.length > 30);
            })
          }
        >
          {t('عرض المزيد', 'Load more')}
        </button>
      )}
    </div>
  );
}
type Dashboard = { features?: string[]; [key: string]: number | string[] | undefined };
const Manage = lazy(() => import('./Manage'));
export function Workspace(props: Props) {
  const { route, s, toggle, run, accept, busy, error, logout, go, sync } = props;
  const portal = portalOf(s);
  const selected = s.memberships.find((m) => m.id === s.selection);
  const start = home(s).split('-')[1];
  const rawPage = route.startsWith(portal + '-') ? route.slice(portal.length + 1) : 'denied';
  // Resolve bookmarked portal routes before applying the same permission checks as navigation.
  const aliases = new Map<string, string>(
    portal === 'shop'
      ? [
          ['offers', 'catalog'],
          ['products', 'catalog'],
          ['store', 'catalog'],
          ['offer', 'catalog'],
          ['product', 'catalog'],
        ]
      : portal === 'admin'
        ? [
            ['moderation', 'catalog'],
            ['content', 'catalog'],
            ['subs', 'billing'],
            ['finance', 'billing'],
            ['categories', 'structure'],
            ['stores', 'manage'],
            ['store', 'manage'],
            ['knowledge', 'ai'],
          ]
        : [['mall', 'malls']],
  );
  const [slug, query] = rawPage.split('?');
  const page = slug.startsWith('support/') ? 'support' : (aliases.get(slug) ?? slug);
  const activeOnly = new URLSearchParams(query).get('active') === '1';
  const filter = new URLSearchParams(query).get('state');
  const initialState =
    filter === 'pending' || filter === 'rejected' ? filter : slug === 'content' ? '' : undefined;
  const initialKind =
    slug === 'offers' || slug === 'offer'
      ? 'offer'
      : slug === 'products' || slug === 'product'
        ? 'product'
        : slug === 'store'
          ? 'profile'
          : '';
  const unread = useUnread(s.preview ? '' : '/views', s.context);
  const items = [{ k: start, label: start === 'redeem' ? t('الكاشير', 'Cashier') : t('الرئيسية', 'Home') }];
  if (start !== 'redeem' && s.permissions.includes('m.redeem'))
    items.push({ k: 'redeem', label: t('الكاشير', 'Cashier') });
  if (s.permissions.includes('m.coupons')) items.push({ k: 'coupons', label: t('الكوبونات', 'Coupons') });
  if (s.permissions.includes('platform')) items.push({ k: 'malls', label: t('المولات', 'Malls') });
  if (s.permissions.includes(s.storeId ? 'm.staff' : 'staff'))
    items.push({ k: 'staff', label: t('الموظفون', 'Staff') });
  if (s.permissions.some((p) => ['m.store', 'm.products', 'm.offers', 'moderation', 'content'].includes(p)))
    items.push({ k: 'catalog', label: s.storeId ? t('الكتالوج', 'Catalog') : t('المراجعة', 'Review') });
  if (s.permissions.some((p) => ['subs', 'finance', 'm.billing', 'platform'].includes(p)))
    items.push({ k: 'billing', label: t('الفوترة', 'Billing') });
  if (s.permissions.includes('ai') || s.permissions.includes('platform'))
    items.push({ k: 'ai', label: t('المساعد', 'Agent') });
  if (s.permissions.some((k) => k === 'platform' || k === 'm.offers' || k === 'campaigns'))
    items.push({ k: 'campaigns', label: t('الحملات', 'Campaigns') });
  if (
    s.role === 'admin' &&
    !s.preview &&
    (['staff', 'structure', 'subs', 'moderation', 'ai'] as const).every((p) => s.permissions.includes(p))
  )
    items.push({ k: 'pilot', label: t('التجربة الميدانية', 'Field pilot') });
  if (
    !s.preview &&
    (s.role === 'super' ||
      s.permissions.includes('m.store') ||
      (s.permissions.includes('stores') &&
        (s.permissions.includes('staff') || s.permissions.includes('structure'))))
  )
    items.push({
      k: 'manage',
      label: s.storeId
        ? t('إدارة محلي', 'My store')
        : s.role === 'super'
          ? t('إدارة المنصة', 'Platform setup')
          : t('إدارة المحلات', 'Store management'),
    });
  if (s.permissions.includes('structure')) items.push({ k: 'structure', label: t('الخريطة', 'Map') });
  if (s.memberships.length > 1) items.push({ k: 'switch', label: t('تبديل الجهة', 'Switch') });
  if (!s.preview)
    items.push({ k: 'inbox', label: t('الإشعارات', 'Inbox') + (unread ? ' (' + unread + ')' : '') });
  if (s.permissions.some((p) => ['platform', 'm.billing', 'm.settings', 'settings'].includes(p)))
    items.push({ k: 'support', label: t('الدعم', 'Support') });
  if (s.permissions.includes('platform') || s.permissions.includes('audit'))
    items.push({ k: 'audit', label: t('السجل', 'Audit') });
  if (!s.preview && s.permissions.includes('platform'))
    items.push({ k: 'usage', label: t('الاستهلاك', 'Usage') });
  if (!s.preview && s.permissions.includes(s.storeId ? 'm.analytics' : 'reports'))
    items.push({ k: 'reports', label: t('التقارير', 'Reports') });
  if (!s.preview) items.push({ k: 'account', label: t('حسابي', 'Account') });
  const current = items.find((x) => x.k === page);
  const visible = (key: string) => items.some((i) => i.k === key);
  const groups = [
    { label: '', keys: ['home', 'redeem', 'pilot', 'inbox'] },
    {
      label: s.storeId ? t('شو بتبيع', 'Selling') : t('التشغيل', 'Operations'),
      keys: ['catalog', 'coupons', 'campaigns', 'manage', 'structure', 'malls'],
    },
    { label: t('الإدارة', 'Management'), keys: ['billing', 'ai', 'reports', 'usage', 'staff', 'audit'] },
    { label: t('الحساب', 'Account'), keys: ['support', 'switch', 'account'] },
  ]
    .map(({ label, keys }) => ({ label, items: items.filter((item) => keys.includes(item.k)) }))
    .filter((group) => group.items.length);
  const shortcuts = items.filter((i) =>
    ['redeem', 'catalog', 'billing', 'manage', 'structure', 'ai', 'malls', 'reports', 'usage'].includes(i.k),
  );
  const heroTitle = s.storeId
    ? t('محلك اليوم', 'Your store today')
    : portal === 'platform'
      ? t('منصتك اليوم', 'Platform overview')
      : t('المول اليوم', 'Mall overview');
  useEffect(() => {
    document
      .querySelector('.staff-dock:has([data-key="inbox"]) [aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [page]);
  const to = (op: string, body: object) =>
    run(async () => accept(await api<Identity>(op, { context: s.context, body })));
  const label = selected?.storeName || selected?.mallName || 'ICON AI';
  return (
    <StaffFrame
      portal={portal}
      page={page}
      id={s.context}
      cur={page}
      brand={label}
      links={groups}
      dock={items}
      go={go}
      home={home(s)}
      actions={
        <>
          <span className="grow staff-identity">
            <b>{s.name}</b>
            <br />
            {roleName(s.role)}
          </span>
          <button className="ib" onClick={toggle}>
            {getLang() === 'ar' ? 'EN' : 'ع'}
          </button>
          <button className="ib" aria-label={t('تسجيل الخروج', 'Sign out')} disabled={busy} onClick={logout}>
            <Icon k="logout" />
          </button>
        </>
      }
    >
      {s.preview ? (
        <div className="now">
          <b>{t('معاينة للقراءة فقط', 'Read-only preview')}</b>
          <button className="btn" disabled={busy} onClick={() => to('endPreview', {})}>
            {t('ارجع إلى منصتك', 'End preview')}
          </button>
        </div>
      ) : (
        s.readOnly && (
          <div className="banner">{t('المول موقوف. القراءة فقط.', 'Mall suspended. Read only.')}</div>
        )
      )}
      <main key={route} tabIndex={-1} id="main">
        <div className="head">
          <h1>
            {page === 'home' && current
              ? heroTitle
              : (current?.label ?? t('لا تملك صلاحية فتح هذه الصفحة', 'No access'))}
          </h1>
          <p className="sub">{[selected?.mallName, selected?.storeName].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="body">
          {error && (
            <div role="alert" className="row">
              {error}
              <button className="btn" onClick={() => location.reload()}>
                {t('تحديث', 'Refresh')}
              </button>
            </div>
          )}
          {!current ? (
            <button className="btn" onClick={() => go(home(s))}>
              {t('إلى صفحتي', 'Go to my page')}
            </button>
          ) : (
            <fieldset disabled={busy} className="col">
              {['inbox', 'support', 'audit'].includes(page) && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Operations
                    key={route}
                    view={page}
                    ticket={rawPage.split('/')[1]}
                    base="/views"
                    s={s}
                    portal={portal}
                    sync={sync}
                  />
                </Suspense>
              )}
              {page === 'manage' && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Manage key={s.context} s={s} sync={sync} />
                </Suspense>
              )}
              {page === 'pilot' && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Pilot s={s} />
                </Suspense>
              )}
              {page === 'redeem' && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Register s={s} sync={sync} />
                </Suspense>
              )}
              {page === 'coupons' && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Read<Summary> url="/views/coupons" s={s} sync={sync}>
                    {(data) => <CouponActivity data={data} />}
                  </Read>
                </Suspense>
              )}
              {page === 'home' && (
                <div className="card col">
                  <h2>
                    {t('أهلًا', 'Welcome')}, {s.name}
                  </h2>
                  {s.preview ? (
                    <Read<{ mall: Mall }> url="/scope" s={s} sync={sync}>
                      {(data) => <h3>{data.mall.name}</h3>}
                    </Read>
                  ) : (
                    <>
                      {(visible('catalog') || visible('malls')) && (
                        <Read<Dashboard> s={s} sync={sync} url="/views/dashboard">
                          {(data) => (
                            <>
                              {s.storeId && !s.readOnly && (
                                <div className="live-actions" data-create>
                                  {s.permissions.includes('m.offers') && data.features?.includes('offer') && (
                                    <button className="btn main" onClick={() => go('shop-offers?new=1')}>
                                      <StaffIcon name="offers" />
                                      {t('إنشاء عرض', 'Create offer')}
                                    </button>
                                  )}
                                  {s.permissions.includes('m.products') &&
                                    data.features?.includes('product') && (
                                      <button className="btn" onClick={() => go('shop-products?new=1')}>
                                        <StaffIcon name="products" />
                                        {t('إضافة منتج', 'Add product')}
                                      </button>
                                    )}
                                </div>
                              )}
                              <div className="stats store-snapshot" data-dashboard>
                                {(visible('malls')
                                  ? [
                                      ['malls', t('المولات', 'Malls'), 'malls'],
                                      ['active', t('اشتراكات فعّالة', 'Active malls'), 'malls?active=1'],
                                    ]
                                  : [
                                      [
                                        'pending',
                                        t('بانتظار الموافقة', 'Pending review'),
                                        'catalog?state=pending',
                                      ],
                                      ['rejected', t('مرفوضة', 'Rejected'), 'catalog?state=rejected'],
                                      ...(s.storeId
                                        ? [
                                            ['offers', t('عروضي', 'Offers'), 'offers'],
                                            ['products', t('منتجاتي', 'Products'), 'products'],
                                          ]
                                        : []),
                                    ]
                                ).map(([k, label, target]) => (
                                  <button
                                    className="stat"
                                    key={k}
                                    data-stat={k}
                                    onClick={() => go(portal + '-' + target)}
                                  >
                                    <b>{data[k]}</b>
                                    <small>{label}</small>
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </Read>
                      )}
                      <div className="live-actions" data-shortcuts>
                        {shortcuts.map((i) => (
                          <button className="btn" key={i.k} onClick={() => go(portal + '-' + i.k)}>
                            <StaffIcon name={i.k === 'manage' ? 'store' : i.k} />
                            {i.label}
                          </button>
                        ))}
                        {visible('catalog') && s.permissions.includes('m.store') && (
                          <button className="btn" onClick={() => go('shop-store')}>
                            <StaffIcon name="store" />
                            {t('صفحة المحل', 'Storefront')}
                          </button>
                        )}
                        {visible('catalog') && s.permissions.includes('content') && (
                          <button className="btn" onClick={() => go('admin-content')}>
                            <StaffIcon name="content" />
                            {t('المحتوى', 'Content')}
                          </button>
                        )}
                      </div>
                      {visible('pilot') && (
                        <a href="#admin-pilot" className="btn main">
                          {t('فحص جاهزية التجربة', 'Check pilot readiness')}
                        </a>
                      )}
                      <p>{t('الصلاحيات المفعّلة لحسابك', 'Your active permissions')}</p>
                      <div className="row">
                        {s.permissions.map((p) => (
                          <span className="badge" key={p}>
                            {permName(p)}
                          </span>
                        ))}
                      </div>
                      <button className="btn main" onClick={() => go(portal + '-account')}>
                        {t('إدارة حسابي', 'Manage account')}
                      </button>
                    </>
                  )}
                </div>
              )}
              {page === 'account' && (
                <Read<Profile> url="/profile" s={s} sync={sync}>
                  {(data) => <Account profile={data} {...props} />}
                </Read>
              )}
              {page === 'ai' && (
                <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
                  <AgentSettings s={s} run={run} key={s.context} />
                </Suspense>
              )}
              {(page === 'reports' || page === 'usage') && (
                <Suspense fallback={<p role="status">…</p>}>
                  <Reports key={s.context} s={s} sync={sync} />
                </Suspense>
              )}
              {page === 'campaigns' && (
                <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
                  <Campaigns key={s.context} s={s} sync={sync} />
                </Suspense>
              )}
              {page === 'billing' && (
                <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
                  <Billing key={s.context} s={s} run={run} />
                </Suspense>
              )}
              {page === 'catalog' && (
                <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
                  <Catalog
                    key={s.context + route}
                    initialKind={initialKind}
                    create={new URLSearchParams(query).get('new') === '1'}
                    initialState={initialState}
                    s={s}
                    run={run}
                  />
                </Suspense>
              )}
              {page === 'structure' && (
                <Read<Snapshot> url="/views/admin-structure" s={s} sync={sync}>
                  {(initial) => (
                    <Suspense fallback={<p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>}>
                      <Structure initial={initial} s={s} run={run} />
                    </Suspense>
                  )}
                </Read>
              )}
              {page === 'staff' && (
                <Read<Member[]> url="/staff" s={s} sync={sync}>
                  {(data) => <Team all={data} {...props} />}
                </Read>
              )}
              {page === 'switch' && (
                <Memberships
                  items={s.memberships}
                  current={s.selection}
                  choose={(membershipId) => to('select', { membershipId })}
                />
              )}
              {page === 'malls' && (
                <Read<Mall[]> url="/platform/malls" s={s} sync={sync}>
                  {(malls) => (
                    <div className="card col">
                      <div className="row">
                        {[false, true].map((onlyActive) => (
                          <button
                            key={String(onlyActive)}
                            className="btn"
                            aria-pressed={onlyActive === activeOnly}
                            onClick={() => go('platform-malls' + (onlyActive ? '?active=1' : ''))}
                          >
                            {onlyActive ? t('الفعّالة', 'Active') : t('كل المولات', 'All malls')}
                          </button>
                        ))}
                      </div>
                      {!malls.some((m) => !activeOnly || m.active) && (
                        <p role="status">{t('لا توجد مولات مطابقة', 'No matching malls')}</p>
                      )}
                      {malls
                        .filter((m) => !activeOnly || m.active)
                        .map((m) => (
                          <div className="row between" key={m.id}>
                            <b>{m.name}</b>
                            <button className="btn" onClick={() => to('preview', { mallId: m.id })}>
                              {t('معاينة', 'Preview')}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </Read>
              )}
            </fieldset>
          )}
        </div>
      </main>
    </StaffFrame>
  );
}
