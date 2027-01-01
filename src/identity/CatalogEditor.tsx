import { toLocal, instant } from './mallTime';
import { useState, type FormEvent } from 'react';
import { t, n } from '../i18n';
import { digits } from './api';
import { money, caption, type Kind, type Item, type Snapshot } from './catalogView';

function minor(raw: string) {
  const v = digits(raw).replace(/[٫,]/, '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw Error();
  const [whole, frac = ''] = v.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
async function thumbnail(file: File) {
  if (file.size > 12000000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw Error();
  const bitmap =
    typeof createImageBitmap === 'function' ? await createImageBitmap(file).catch(() => null) : null;
  const url = bitmap ? '' : URL.createObjectURL(file);
  const source = bitmap ?? new Image();

  try {
    if (source instanceof HTMLImageElement) {
      source.src = url;
      await source.decode();
    }
    if (!source.width || !source.height || source.width * source.height > 64000000) throw Error();
    const canvas = document.createElement('canvas'),
      scale = Math.min(1, 480 / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.62, 0.42, 0.25]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= 100000) return url;
    }
    throw Error();
  } finally {
    bitmap?.close();
    if (url) URL.revokeObjectURL(url);
  }
}
export type Editing = { kind: Kind; row?: Item };
export default function CatalogEditor({
  edit,
  page,
  save,
  cancel,
}: {
  edit: Editing;
  page: Snapshot;
  save: (body: object) => void;
  cancel: () => void;
}) {
  const { kind, row } = edit,
    d = row?.candidate,
    zone = page.timezone;
  const [type, choose] = useState<string>(d?.type ?? 'percent'),
    [link, select] = useState(d?.productId ?? '');
  const [image, preview] = useState(d?.image),
    [busy, working] = useState(false),
    [error, fail] = useState('');
  const linked = page.products.find((p) => p.id === link);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const read = (key: string) => String(f.get(key) ?? '').trim();
    try {
      const name = { ar: read('ar'), en: read('en') || read('ar') };
      const common = { name, image };
      const data =
        kind === 'profile'
          ? { ...common, desc: read('desc'), phone: digits(read('phone')), color: read('color') }
          : kind === 'product'
            ? {
                ...common,
                priceMinor: minor(read('price')),
                catId: read('category') || undefined,
                keywords: read('keywords')
                  .split(/[,،]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
                serves: Number(read('serves')) || undefined,
              }
            : {
                ...common,
                type,
                productId: link || undefined,
                beforeMinor: linked?.priceMinor ?? minor(read('before')),
                value:
                  type === 'bogo'
                    ? 1
                    : type === 'percent'
                      ? Number(digits(read('value')))
                      : minor(read('value')),
                start: instant(read('start'), zone),
                end: instant(read('end'), zone),
                qty: Number(read('qty')),
                perVisitor: Number(read('perVisitor')),
                terms: read('terms'),
              };
      fail('');
      save({ id: row?.id, data, submit: (e.nativeEvent as SubmitEvent).submitter?.id !== 'cat-draft' });
    } catch {
      fail(
        t(
          'راجع الأسعار والتواريخ. استخدم منزلتين عشريتين كحد أقصى.',
          'Check dates and prices. Use up to two decimal places.',
        ),
      );
    }
  }
  return (
    <form className="cat-panel cat-edit" onSubmit={submit}>
      <h2>{caption(kind)}</h2>
      <div className="cat-fields">
        <label>
          {t('الاسم بالعربية', 'Arabic name')}
          <input required maxLength={100} name="ar" defaultValue={d?.name.ar} />
        </label>
        <label>
          {t('الاسم بالإنجليزية (اختياري)', 'English name (optional)')}
          <input dir="ltr" maxLength={100} name="en" defaultValue={d?.name.en} />
        </label>
        {kind === 'product' && (
          <>
            <label>
              {t('السعر بالشيكل', 'Price in ILS')}
              <input
                required
                name="price"
                inputMode="decimal"
                dir="ltr"
                defaultValue={money(d?.priceMinor)}
              />
            </label>
            <label>
              {t('الفئة', 'Category')}
              <select name="category" defaultValue={d?.catId}>
                <option value="">{t('بدون فئة', 'Uncategorized')}</option>
                {page.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {n(c.name)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('كلمات البحث، مفصولة بفاصلة', 'Keywords, comma separated')}
              <input name="keywords" defaultValue={d?.keywords?.join('، ')} />
            </label>
            <label>
              {t('عدد الأشخاص (اختياري)', 'Servings (optional)')}
              <input type="number" min={1} max={1000} name="serves" defaultValue={d?.serves} />
            </label>
          </>
        )}
        {kind === 'profile' && (
          <>
            <label>
              {t('وصف المحل', 'Description')}
              <textarea required name="desc" maxLength={600} defaultValue={d?.desc} />
            </label>
            <label>
              {t('رقم التواصل', 'Phone')}
              <input required type="tel" dir="ltr" name="phone" defaultValue={d?.phone} />
            </label>
            <label>
              {t('لون المحل', 'Brand color')}
              <input type="color" name="color" defaultValue={d?.color ?? '#4b0d22'} />
            </label>
          </>
        )}
        {kind === 'offer' && (
          <>
            <label>
              {t('المنتج المرتبط', 'Linked product')}
              <select name="product" value={link} onChange={(e) => select(e.target.value)}>
                <option value="">{t('عرض مستقل', 'Standalone offer')}</option>
                {link && !linked && (
                  <option disabled value={link}>
                    {t('غير متاح، اختر بديلًا', 'Unavailable, choose again')}
                  </option>
                )}
                {page.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {n(p.name)} · {money(p.priceMinor)} ₪
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('السعر قبل العرض بالشيكل', 'Regular price in ILS')}
              <input
                key={link}
                name="before"
                required
                inputMode="decimal"
                readOnly={!!link}
                defaultValue={money(linked?.priceMinor ?? d?.beforeMinor)}
              />
            </label>
            <label>
              {t('نوع العرض', 'Offer type')}
              <select name="type" value={type} onChange={(e) => choose(e.target.value)}>
                {['percent', 'amount', 'price', 'bundle', 'bogo'].map((k) => (
                  <option key={k} value={k}>
                    {caption(k)}
                  </option>
                ))}
              </select>
            </label>
            {type !== 'bogo' && (
              <label>
                {type === 'percent'
                  ? t('الخصم %', 'Discount %')
                  : type === 'amount'
                    ? t('قيمة الخصم بالشيكل', 'Discount in ILS')
                    : t('السعر الجديد بالشيكل', 'New price in ILS')}
                <input
                  key={type}
                  required
                  name="value"
                  inputMode="decimal"
                  defaultValue={type === d?.type ? (type === 'percent' ? d?.value : money(d?.value)) : ''}
                />
              </label>
            )}
            <label>
              {t('يبدأ', 'Starts')} · {zone}
              <input
                type="datetime-local"
                required
                name="start"
                defaultValue={toLocal(d?.start ?? page.asOf, zone)}
              />
            </label>
            <label>
              {t('ينتهي', 'Ends')} · {zone}
              <input
                type="datetime-local"
                required
                name="end"
                defaultValue={toLocal(d?.end ?? page.asOf + 86400000, zone)}
              />
            </label>
            <label>
              {t('الكمية المتاحة', 'Total quantity')}
              <input type="number" required min={1} max={1000000} name="qty" defaultValue={d?.qty ?? 100} />
            </label>
            <label>
              {t('الحد لكل زائر', 'Limit per visitor')}
              <input type="number" required min={1} name="perVisitor" defaultValue={d?.perVisitor ?? 1} />
            </label>
            <label>
              {t('الشروط', 'Terms')}
              <textarea name="terms" maxLength={600} defaultValue={d?.terms} />
            </label>
          </>
        )}
        {(['gallery', 'camera'] as const).map((kind) => (
          <label key={kind}>
            {kind === 'camera'
              ? t('التقاط صورة', 'Take photo')
              : image
                ? t('استبدال الصورة', 'Replace photo')
                : t('صورة (اختياري)', 'Photo (optional)')}
            <input
              type="file"
              data-photo={kind}
              capture={kind === 'camera' ? 'environment' : undefined}
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                working(true);
                fail('');
                try {
                  preview(await thumbnail(file));
                } catch {
                  fail(
                    t('تعذرت قراءة الصورة. اختر صورة أصغر.', 'Cannot read image. Choose a smaller photo.'),
                  );
                } finally {
                  working(false);
                }
              }}
            />
          </label>
        ))}
      </div>
      {image && (
        <div className="cat-actions">
          <img src={image} alt={t('معاينة الصورة', 'Photo preview')} />
          <button type="button" className="btn" onClick={() => preview(undefined)}>
            {t('إزالة الصورة', 'Remove photo')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="cat-actions">
        <button type="submit" className="btn main" disabled={busy || (!!link && !linked)}>
          {t('أرسل للموافقة', 'Submit for review')}
        </button>
        <button type="submit" className="btn" disabled={busy || (!!link && !linked)} id="cat-draft">
          {t('حفظ كمسودة', 'Save draft')}
        </button>
        <button className="btn" type="button" onClick={cancel}>
          {t('إلغاء', 'Cancel')}
        </button>
      </div>
    </form>
  );
}
