import { useState, type FormEvent } from 'react';
import { api, type Active } from './api';
import { n, t } from '../i18n';
import { Qr } from '../ui/Qr';
import type { Label, Structure as Snapshot } from './directoryTypes';

function Names({ value }: { value?: Label }) {
  return (
    <>
      {(['ar', 'en'] as const).map((k) => (
        <label key={k} className="f">
          {k === 'ar' ? t('الاسم بالعربية', 'Arabic name') : t('الاسم بالإنجليزية', 'English name')}
          <input
            className="inp"
            name={k}
            dir={k === 'ar' ? 'rtl' : 'ltr'}
            required
            maxLength={100}
            defaultValue={value?.[k]}
          />
        </label>
      ))}
    </>
  );
}
export default function Structure({
  initial,
  s,
  run,
}: {
  initial: Snapshot;
  s: Active;
  run: (f: () => Promise<void>) => void;
}) {
  const [data, set] = useState(initial);
  const [notice, saved] = useState(false);
  const [store, choose] = useState(data.stores[0]?.id ?? '');
  const [next, move] = useState('');
  const [level, floor] = useState(data.floors[0]?.id ?? '');
  const [landmark, selectLandmark] = useState('');
  const point = data.landmarks.find((p) => p.id === landmark);
  const anchors = data.places.filter((p) => p.floorId === level);
  const [code, qr] = useState(data.qrs[0]?.id ?? '');
  const row = data.directory.find((x) => x.id === store);
  const unit = data.units.find((x) => x.id === next);
  const other = data.directory.find((x) => x.id === unit?.storeId);
  const current = data.floors.find((x) => x.id === level);
  const selected = data.qrs.find((x) => x.id === code);
  const floorName = (id: string) => n(data.floors.find((f) => f.id === id)?.name);
  const label = (id: string) => {
    const p = data.places.find((x) => x.id === id);
    return p ? floorName(p.floorId) + ' · ' + n(p.name) : '';
  };
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('mall', s.mallId!);
  url.hash = 'v-stores';
  const link = url.href;
  if (selected) url.searchParams.set('zone', selected.slug);
  function send(body: { kind: string; [key: string]: unknown }) {
    saved(false);
    run(async () => {
      const result = await api<{ id: string }>('/commands/admin/structure', {
        context: s.context,
        revision: String(data.map.revision),
        body,
      });
      if (typeof BroadcastChannel === 'function') {
        const events = new BroadcastChannel('icon.directory');
        events.postMessage(s.mallId);
        events.close();
      }
      set(await api<Snapshot>('/views/admin-structure', { context: s.context }));
      if (body.kind === 'qr') qr(result.id);
      if (body.kind === 'floor') floor(result.id);
      move('');
      saved(true);
    });
  }
  function submit(kind: string) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const field = (key: string) => String(form.get(key) ?? '');
      const name = { ar: field('ar'), en: field('en') };
      switch (kind) {
        case 'place':
          send({ kind, type: field('type'), floorId: level, name, anchor: field('anchor') || undefined });
          break;
        case 'placeEdit':
          send({ kind, id: landmark, active: form.has('active'), name });
          break;
        case 'qr':
          send({ kind, nodeId: field('node'), slug: field('slug') });
          break;
        case 'unit':
          send({ kind, floorId: level, number: Number(field('number')) });
          break;
        case 'rename':
          send({ kind, id: level, name });
          break;
        case 'floor':
          send({ kind, level: Number(field('level')), name });
          break;
        case 'category':
          send({ kind, name });
          break;
        case 'listing':
          send({
            kind,
            storeId: store,
            unitId: row?.unitId ?? field('unit'),
            categoryId: field('category'),
            name,
            listed: form.has('listed'),
            way: { ar: field('way-ar'), en: field('way-en') },
          });
          break;
      }
    };
  }
  const save = (
    <button type="submit" className="btn main">
      {t('حفظ', 'Save')}
    </button>
  );
  const unitOptions = data.units.map((u) => (
    <option key={u.id} value={u.id} disabled={u.id === row?.unitId || (!row && !!u.storeId)}>
      {floorName(u.floorId)} · {u.number}
      {u.storeId ? ' — ' + n(data.directory.find((d) => d.id === u.storeId)?.name) : ''}
      {!u.shapeId ? t(' · دون مخطط', ' · unmapped') : ''}
    </option>
  ));
  return (
    <div className="structure col">
      <div className="row between">
        <a className="btn" href={link} target="_blank" rel="noreferrer">
          {t('افتح دليل الزائر', 'Open directory')}
        </a>
        {notice && <span role="status">{t('حُفظ التعديل', 'Changes saved')}</span>}
      </div>
      <fieldset disabled={s.readOnly} className="cols" onChange={() => saved(false)}>
        <section className="card col">
          <h2>{t('رموز الموقع', 'Location codes')}</h2>
          <label className="f">
            {t('الرمز', 'Code')}
            <select className="inp" name="qrId" value={code} onChange={(e) => qr(e.target.value)}>
              {data.qrs.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.slug}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <>
              <div className="print-qr">
                <b>{label(selected.nodeId)}</b>
                {selected.enabled ? (
                  <Qr text={url.href} size={196} />
                ) : (
                  <p>{t('الرمز موقوف', 'Code disabled')}</p>
                )}
              </div>
              <div className="row">
                <button
                  className="btn"
                  onClick={() => send({ kind: 'toggle', id: code, enabled: !selected.enabled })}
                >
                  {selected.enabled ? t('إيقاف الرمز', 'Disable code') : t('تفعيل الرمز', 'Enable code')}
                </button>
                {selected.enabled && (
                  <>
                    <a className="btn" href={url.href} target="_blank" rel="noreferrer">
                      {t('تجربة الرمز', 'Test code')}
                    </a>
                    <button className="btn" onClick={() => window.print()}>
                      {t('طباعة', 'Print')}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          <details>
            <summary>{t('إضافة رمز', 'Create code')}</summary>
            <form className="col" onSubmit={submit('qr')}>
              <label className="f">
                {t('الموقع', 'Location')}
                <select className="inp" required name="node">
                  {data.places.map((p) => (
                    <option value={p.id} key={p.id}>
                      {label(p.id)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="f">
                {t('معرّف الرابط', 'Link identifier')}
                <input
                  name="slug"
                  className="inp"
                  required
                  dir="ltr"
                  placeholder="gate-a"
                  pattern="[a-z0-9][a-z0-9\x2d]{0,63}"
                />
              </label>
              {save}
            </form>
          </details>
        </section>
        <section className="card col">
          <h2>{t('المحلات والوحدات', 'Stores and units')}</h2>
          <label className="f">
            {t('المحل', 'Store')}
            <select
              className="inp"
              name="store"
              value={store}
              onChange={(e) => {
                choose(e.target.value);
                move('');
              }}
            >
              {data.stores.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                  {!x.active && t(' · موقوف', ' · suspended')}
                </option>
              ))}
            </select>
          </label>
          {row && (
            <>
              <b>
                {floorName(row.floorId)} · {row.unit} ·{' '}
                {row.listed ? t('منشور', 'Listed') : t('مخفي', 'Hidden')}
              </b>
              <label className="f">
                {t('نقل إلى', 'Move to')}
                <select className="inp" name="move" value={next} onChange={(e) => move(e.target.value)}>
                  <option value="">{t('اختر الوحدة', 'Choose unit')}</option>
                  {unitOptions}
                </select>
              </label>
              {next && (
                <>
                  {other && (
                    <p>
                      {t('سيتم تبديل الموقع مع ', 'Swap locations with ')}
                      {n(other.name)}
                    </p>
                  )}
                  <button
                    className="btn"
                    onClick={() => send({ kind: 'move', unitId: next, storeId: store, swapWith: other?.id })}
                  >
                    {other ? t('تأكيد التبديل', 'Confirm swap') : t('تأكيد النقل', 'Confirm move')}
                  </button>
                </>
              )}
              {s.permissions.includes('stores') && (
                <details key={'vacate' + store}>
                  <summary>{t('المحل غادر المول؟', 'Store left the mall?')}</summary>
                  <p>
                    {t(
                      'يختفي المحل من الدليل وتصبح وحدته متاحة لمحل آخر. يمكنك إضافته من جديد لاحقًا.',
                      'Removes the store from the directory and frees its unit. You can list it again later.',
                    )}
                  </p>
                  <button className="btn" onClick={() => send({ kind: 'vacate', storeId: store })}>
                    {t('إخلاء الوحدة', 'Free the unit')}
                  </button>
                </details>
              )}
            </>
          )}
          {store && s.permissions.includes('stores') && (
            <details key={store + data.map.revision}>
              <summary>
                {row ? t('تعديل بيانات الدليل', 'Edit listing') : t('إضافة إلى الدليل', 'List store')}
              </summary>
              <form className="col" onSubmit={submit('listing')}>
                <Names value={row?.name} />
                {!row && (
                  <label className="f">
                    {t('الوحدة', 'Unit')}
                    <select name="unit" required className="inp">
                      <option value="">—</option>
                      {unitOptions}
                    </select>
                  </label>
                )}
                <label className="f">
                  {t('الفئة', 'Category')}
                  <select name="category" className="inp" required defaultValue={row?.categoryId}>
                    {data.categories.map((x) => (
                      <option key={x.id} value={x.id}>
                        {n(x.name)}
                      </option>
                    ))}
                  </select>
                </label>
                {(['ar', 'en'] as const).map((k) => (
                  <label className="f" key={k}>
                    {t('وصف الطريق', 'Directions')} · {k}
                    <input className="inp" name={'way-' + k} defaultValue={row?.way[k]} maxLength={200} />
                  </label>
                ))}
                <label className="chk">
                  <input type="checkbox" defaultChecked={row?.listed ?? true} name="listed" />
                  {t('ظاهر في الدليل', 'Listed in directory')}
                </label>
                {save}
              </form>
            </details>
          )}
          {s.permissions.includes('categories') && (
            <details>
              <summary>{t('إضافة فئة', 'Add category')}</summary>
              <form className="col" onSubmit={submit('category')}>
                <Names />
                {save}
              </form>
            </details>
          )}
        </section>
        <section className="card col">
          <h2>{t('الطوابق', 'Floors')}</h2>
          <label className="f">
            {t('الطابق', 'Floor')}
            <select className="inp" value={level} onChange={(e) => floor(e.target.value)}>
              {data.floors.map((f) => (
                <option key={f.id} value={f.id}>
                  {n(f.name)}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <>
              <details key={level}>
                <summary>{t('تعديل الاسم', 'Rename')}</summary>
                <form className="col" onSubmit={submit('rename')}>
                  <Names value={current.name} />
                  {save}
                </form>
              </details>
              <details>
                <summary>{t('وحدة جديدة دون مخطط', 'New unmapped unit')}</summary>
                <form className="col" onSubmit={submit('unit')}>
                  <label>
                    {t('رقم الوحدة', 'Unit number')}
                    <input name="number" required type="number" min={1} max={99999} className="inp" />
                  </label>
                  {save}
                </form>
              </details>
            </>
          )}
          <details>
            <summary>{t('إضافة طابق دون مخطط', 'Add unmapped floor')}</summary>
            <form className="col" onSubmit={submit('floor')}>
              <Names />
              <label>
                {t('رقم الطابق', 'Level')}
                <input name="level" required type="number" min={-10} max={200} className="inp" />
              </label>
              {save}
            </form>
          </details>
        </section>
        <section className="card col">
          <h2>{t('المداخل والمرافق', 'Entrances and facilities')}</h2>
          <label className="f">
            {t('الموقع', 'Place')}
            <select
              className="inp"
              name="landmark"
              value={landmark}
              onChange={(e) => selectLandmark(e.target.value)}
            >
              <option value="">{t('إضافة موقع', 'New location')}</option>
              {data.landmarks.map((x) => (
                <option value={x.id} key={x.id}>
                  {floorName(x.floorId)} · {n(x.name)}
                  {!x.active ? ' ×' : ''}
                </option>
              ))}
            </select>
          </label>
          <form
            key={landmark + level + data.map.revision}
            data-place
            className="col"
            onSubmit={submit(point ? 'placeEdit' : 'place')}
          >
            {point ? (
              <label>
                <input type="checkbox" name="active" defaultChecked={point.active} />
                {t('نشط · التعطيل يوقف رموز الموقع', 'Active · disabling also stops QR codes')}
              </label>
            ) : (
              <>
                <label className="f">
                  {t('الطابق', 'Floor')}
                  <select className="inp" value={level} onChange={(e) => floor(e.target.value)}>
                    {data.floors.map((f) => (
                      <option key={f.id} value={f.id}>
                        {n(f.name)}
                      </option>
                    ))}
                  </select>
                </label>
                <select name="type" className="inp" aria-label={t('نوع الموقع', 'Place type')}>
                  <option value="entrance">{t('مدخل', 'Entrance')}</option>
                  <option value="facility">{t('مرفق', 'Facility')}</option>
                </select>
                {anchors.length > 0 ? (
                  <label className="f">
                    {t('استخدم نفس موقع النقطة على الخريطة', 'Use the same map position as')}
                    <select className="inp" name="anchor" required>
                      {anchors.map((a) => (
                        <option key={a.id} value={a.id}>
                          {n(a.name)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <small>
                    {t('أول نقطة في الطابق، دون مسار مرسوم.', 'First floor point, no mapped route yet.')}
                  </small>
                )}
              </>
            )}
            <Names value={point?.name} />
            {save}
          </form>
        </section>
      </fieldset>
    </div>
  );
}
