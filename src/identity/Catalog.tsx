import { useState, useEffect, useRef } from 'react';
import { t } from '../i18n';
import { api, errorText, type Active } from './api';
import { caption, Details, stamp, type Kind, type Snapshot, type Item } from './catalogView';
import CatalogEditor, { type Editing } from './CatalogEditor';

const permission = { product: 'm.products', offer: 'm.offers', profile: 'm.store' } as const;
const kinds = Object.keys(permission) as Kind[];
type Action = (path: string, body: object, row?: Item) => void;
function Review({
  item: i,
  s,
  send,
  selected,
  toggle,
}: {
  item: Item;
  s: Active;
  send: Action;
  selected: boolean;
  toggle: () => void;
}) {
  const [reason, write] = useState('');
  const ref = { id: i.id, kind: i.kind };
  return (
    <>
      {s.permissions.includes('content') && !i.held && (
        <label className="cat-check">
          <input type="checkbox" checked={selected} onChange={toggle} />
          {t('تحديد للتعليق', 'Select for hold')}
        </label>
      )}
      {(s.permissions.includes('content') || i.state === 'pending') && (
        <label>
          {t('سبب الرفض أو التعليق أو الرفع', 'Reason for rejection, hold or release')}
          <input value={reason} maxLength={400} onChange={(e) => write(e.target.value)} />
        </label>
      )}
      <div className="cat-actions">
        {i.state === 'pending' && s.permissions.includes('moderation') && (
          <>
            <button className="btn main" onClick={() => send('admin/review', { ...ref, ok: true }, i)}>
              {t('موافقة', 'Approve')}
            </button>
            <button
              className="btn"
              disabled={!reason.trim()}
              onClick={() => send('admin/review', { ...ref, ok: false, reason }, i)}
            >
              {t('رفض', 'Reject')}
            </button>
          </>
        )}
        {s.permissions.includes('content') && (
          <button
            className="btn"
            disabled={!reason.trim()}
            onClick={() => send('admin/hold', { ...ref, on: !i.held, reason }, i)}
          >
            {i.held ? caption('release') : caption('hold')}
          </button>
        )}
      </div>
    </>
  );
}
function Controls({
  i,
  enabled,
  edit,
  send,
}: {
  i: Item;
  enabled: boolean;
  edit: (value: Editing) => void;
  send: Action;
}) {
  const ref = { id: i.id, kind: i.kind };
  return (
    <div className="cat-actions">
      {i.kind === 'product' && (
        <form
          className="cat-actions"
          onSubmit={(e) => {
            e.preventDefault();
            const units = Number(new FormData(e.currentTarget).get('units'));
            send('shop/stock', { id: i.id, units, stock: units ? 'in' : 'out' }, i);
          }}
        >
          <label>
            {t('عدد القطع في المخزون', 'Units on hand')}
            <input
              name="units"
              type="number"
              required
              min={i.inventory?.held ?? 0}
              max={1000000}
              defaultValue={i.units ?? ''}
            />
          </label>
          <button type="submit" className="btn">
            {t('حفظ الكمية', 'Update quantity')}
          </button>
        </form>
      )}
      {i.state === 'pending' ? (
        <button className="btn" onClick={() => send('shop/withdraw', ref, i)}>
          {t('سحب الطلب', 'Withdraw')}
        </button>
      ) : (
        enabled && (
          <button className="btn main" onClick={() => edit({ kind: i.kind, row: i })}>
            {i.state === 'rejected' ? t('تصحيح وإعادة إرسال', 'Correct & resubmit') : t('تعديل', 'Edit')}
          </button>
        )
      )}
      {i.kind === 'product' && (
        <button
          className="btn"
          onClick={() => send('shop/stock', { id: i.id, stock: i.stock === 'in' ? 'out' : 'in' }, i)}
        >
          {i.stock === 'in' ? t('تسجيل النفاد', 'Mark sold out') : t('إعادة للمخزون', 'Restock')}
        </button>
      )}
      {enabled && i.kind !== 'profile' && (
        <button className="btn" onClick={() => send('shop/duplicate', ref, i)}>
          {t('نسخ كمسودة', 'Duplicate draft')}
        </button>
      )}
      {i.approved && (
        <label>
          {t('حالة النشر', 'Publication')}
          <select
            value={i.pub}
            onChange={(e) => send('shop/publication', { ...ref, pub: e.target.value }, i)}
          >
            {['active', 'paused', 'ended', 'archived'].map((p) => (
              <option disabled={p === 'active' && (!enabled || i.held)} key={p} value={p}>
                {caption(p)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
export default function Catalog({
  s,
  run,
  initialKind = '',
  initialState,
  create = false,
}: {
  create?: boolean;
  initialKind?: string;
  initialState?: string;
  s: Active;
  run: (f: () => Promise<void>) => void;
}) {
  const merchant = !!s.storeId;
  const requested = useRef<Kind | null>(
    create && (initialKind === 'product' || initialKind === 'offer') ? initialKind : null,
  );
  const [state, filter] = useState(initialState ?? (merchant ? '' : 'pending')),
    [kind, pick] = useState(initialKind);
  const [stack, move] = useState<string[]>([]),
    [version, refresh] = useState(0);
  const [edit, change] = useState<Editing>(),
    [notice, report] = useState('');
  const [selected, mark] = useState<string[]>([]),
    [reason, write] = useState('');
  const url =
    '/views/catalog?' +
    new URLSearchParams({
      ...(state ? { state } : {}),
      ...(kind ? { kind } : {}),
      ...(stack.length ? { after: stack.at(-1)! } : {}),
    });
  const [response, set] = useState<{ url: string; page?: Snapshot; error?: string }>();
  const page = response?.url === url ? response.page : undefined;
  useEffect(() => {
    const controller = new AbortController();
    api<Snapshot>(url, { context: s.context, signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        set({ url, page });
        const k = requested.current;
        requested.current = null;
        if (
          merchant &&
          !s.readOnly &&
          k &&
          s.permissions.includes(permission[k]) &&
          page.features.includes(k)
        )
          change({ kind: k });
      })
      .catch((e) => {
        if (!controller.signal.aborted) set({ url, error: errorText(e) });
      });
    return () => controller.abort();
  }, [s.context, url, version, merchant, s.permissions, s.readOnly]);
  function reset(next: string[] = []) {
    mark([]);
    write('');
    move(next);
    set(undefined);
    refresh((v) => v + 1);
  }
  function open(value?: Editing) {
    change(value);
    report('');
    window.scrollTo(0, 0);
  }
  const send: Action = (path, body, row) =>
    run(async () => {
      report('');
      await api('/commands/' + path, { context: s.context, body, revision: row?.revision });
      change(undefined);
      reset();
      report(t('حُفظ التغيير.', 'Changes saved.'));
    });
  const allowed = kinds.filter((k) => s.permissions.includes(permission[k]) && page?.features.includes(k));
  const rows =
    page?.items
      .filter((i) => selected.includes(i.id))
      .map(({ id, revision, kind }) => ({ id, revision, kind })) ?? [];
  return (
    <section className="catalog">
      {notice && <p role="status">{notice}</p>}
      {!page ? (
        response?.error ? (
          <div role="alert">
            {response.error}
            <button className="btn" onClick={() => reset()}>
              {t('إعادة المحاولة', 'Retry')}
            </button>
          </div>
        ) : (
          <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p>
        )
      ) : edit ? (
        <CatalogEditor
          edit={edit}
          page={page}
          cancel={() => open()}
          save={(body) => send('shop/' + edit.kind, body, edit.row)}
        />
      ) : (
        <>
          <div className="cat-actions">
            {merchant &&
              !s.readOnly &&
              allowed
                .filter((k) => k !== 'profile' || !page.profile)
                .map((k) => (
                  <button className="btn main" key={k} onClick={() => open({ kind: k })}>
                    {k === 'product'
                      ? t('إضافة منتج', 'Add product')
                      : k === 'offer'
                        ? t('إنشاء عرض', 'Create offer')
                        : caption(k)}
                  </button>
                ))}
            {merchant && page.profile && (
              <button
                className="btn"
                onClick={() => {
                  pick('profile');
                  filter('');
                  reset();
                }}
              >
                {caption('profile')}
              </button>
            )}
            <button className="btn" onClick={() => reset()}>
              {t('تحديث القائمة', 'Refresh list')}
            </button>
          </div>
          {merchant && !allowed.length && (
            <p>
              {t(
                'النشر غير متاح حاليًا لهذا المحل. تواصل مع إدارة المول.',
                'Publishing is unavailable. Contact mall management.',
              )}
            </p>
          )}
          <div className="cat-fields">
            <label>
              {t('نوع المحتوى', 'Content')}
              <select
                value={kind}
                onChange={(e) => {
                  pick(e.target.value);
                  reset();
                }}
              >
                <option value="">{t('الكل', 'All')}</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {caption(k)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('حالة المراجعة', 'Review status')}
              <select
                name="state"
                value={state}
                onChange={(e) => {
                  filter(e.target.value);
                  reset();
                }}
              >
                <option value="">{t('الكل', 'All')}</option>
                {['pending', 'approved', 'rejected', 'draft'].map((k) => (
                  <option key={k} value={k}>
                    {caption(k)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!!rows.length && (
            <div className="cat-panel">
              <label>
                {t('سبب تعليق المحدد', 'Reason for batch hold')}
                <input maxLength={400} value={reason} onChange={(e) => write(e.target.value)} />
              </label>
              <button
                className="btn"
                disabled={!reason.trim()}
                onClick={() => send('admin/suspendSelected', { rows, reason })}
              >
                {t('تعليق المحدد', 'Hold selected')} ({rows.length})
              </button>
            </div>
          )}
          {!page.items.length && (
            <p role="status">{t('لا توجد عناصر بهذه الحالة.', 'No matching entries.')}</p>
          )}
          <div className="cat-grid">
            {page.items.map((i) => (
              <article className="cat-panel" key={i.id + ':' + i.revision} data-kind={i.kind}>
                <div className="cat-actions">
                  <span className="cat-tag">{caption(i.kind)}</span>
                  <b>{i.storeName}</b>
                  <span>{caption(i.state)}</span>
                  {i.held && <b>{caption('hold')}</b>}
                  {i.kind === 'product' && <span>{caption(i.stock)}</span>}
                  {i.inventory && (
                    <small data-inventory>
                      {t('محجوز', 'Reserved')} {i.inventory.held} · {t('متاح', 'Available')}{' '}
                      {i.inventory.available ?? t('غير محدد', 'Untracked')}
                    </small>
                  )}
                  {i.units != null && (
                    <span>
                      {t('القطع', 'Units')} · {i.units}
                    </span>
                  )}
                  {i.approved && i.pub !== 'active' && <span>{caption(i.pub)}</span>}
                  {i.approved?.end && i.approved.end <= page.asOf && (
                    <span>{t('انتهت مدة العرض', 'Offer expired')}</span>
                  )}
                  {i.priceChanged && (
                    <b>
                      {t(
                        'مخفي عن الزوار: تغيّر سعر المنتج. عدّل العرض وأعد إرساله.',
                        'Hidden from visitors: the product price changed. Edit and resubmit this offer.',
                      )}
                    </b>
                  )}
                  {i.approved?.start && i.approved.start > page.asOf && (
                    <span>{t('مجدول', 'Scheduled')}</span>
                  )}
                </div>
                {i.approved && i.state !== 'approved' && (
                  <>
                    <b>{t('النسخة المعتمدة', 'Approved version')}</b>
                    <Details
                      data={i.approved}
                      zone={page.timezone}
                      productName={i.approvedProductName}
                      categories={page.categories}
                      staff
                    />
                    <b>{t('التعديل المقترح', 'Proposed changes')}</b>
                  </>
                )}
                <Details
                  data={i.candidate}
                  zone={page.timezone}
                  productName={i.productName}
                  categories={page.categories}
                  staff
                />
                {i.history[0]?.reason && <p>{i.history[0].reason}</p>}
                {!s.readOnly &&
                  (merchant ? (
                    <Controls i={i} enabled={allowed.includes(i.kind)} edit={open} send={send} />
                  ) : (
                    <Review
                      item={i}
                      s={s}
                      send={send}
                      selected={selected.includes(i.id)}
                      toggle={() =>
                        mark(
                          selected.includes(i.id) ? selected.filter((x) => x !== i.id) : [...selected, i.id],
                        )
                      }
                    />
                  ))}
                <details>
                  <summary>{t('سجل المراجعة', 'Review history')}</summary>
                  {i.history.map((h) => (
                    <p key={h.revision}>
                      {caption(h.action)} · {stamp(h.at, page.timezone)} {h.reason}
                    </p>
                  ))}
                </details>
              </article>
            ))}
          </div>
          <div className="cat-actions">
            {stack.length > 0 && (
              <button className="btn" onClick={() => reset(stack.slice(0, -1))}>
                {t('السابق', 'Previous')}
              </button>
            )}
            {page.after && (
              <button className="btn" onClick={() => reset([...stack, page.after!])}>
                {t('التالي', 'Next')}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
