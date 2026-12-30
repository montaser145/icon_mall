import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiFault, errorText, digits } from './api';
import { n, t } from '../i18n';
import type { Label } from './directoryTypes';
import './journey.css';

type Add = {
  storeId: string;
  itemId?: string;
  source: 'assistant' | 'catalog' | 'directory';
  conversation?: string;
  revision?: number;
};
type Stop = {
  id: string;
  storeId: string;
  paidMinor: number | null;
  state: 'done' | 'todo' | 'skipped';
  situation: 'ready' | 'changed' | 'unavailable';
  quote: null | {
    name: Label;
    title: Label | null;
    unit: number;
    floorId: string;
    floorName: Label;
    way: Label;
    priceMinor: number | null;
    quantity: number;
    nodeId: string | null;
  };
};
type Plan = {
  stops: Stop[];
  revision: string | null;
  budget: number | null;
  total: number;
  paid: number;
  remaining: number | null;
  over: boolean;
  incomplete: boolean;
};
type Data = {
  plan: Plan | null;
  asOf?: number;
  expiresAt?: number;
  nextAt?: number;
  version?: string;
  mapRevision?: number;
  currency?: string;
  origin?: string | null;
};
type Preview = Data & { review: Plan; proof: string; until: number };
const number = (value: string) => {
  const raw = digits(value.trim()).replace(/[٫,]/g, '.');
  return /^\d{1,7}(\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : null;
};
const amount = (minor: number, currency: string) => (
  <bdi dir="ltr">
    {(minor / 100).toFixed(2)} {currency}
  </bdi>
);
const status = (s: Stop) =>
  s.state === 'done'
    ? t('وصلت', 'Visited')
    : s.state === 'skipped'
      ? t('تم التخطي', 'Skipped')
      : s.situation === 'unavailable'
        ? t('غير متاحة', 'Unavailable')
        : s.situation === 'changed'
          ? t('تغيّرت التفاصيل', 'Details changed')
          : t('بانتظار الزيارة', 'Upcoming');
const routeTo = (stop: Stop) => '#v-map/' + stop.storeId + '?stop=' + stop.id;
export function useJourney(base: string, expired: () => void) {
  const [data, set] = useState<Data>(),
    [review, preview] = useState<Preview>(),
    [pending, wait] = useState(false),
    [issue, warn] = useState(''),
    [offline, fail] = useState(false);
  const serial = useRef(0),
    working = useRef(false);
  const draft = useRef<Add[]>([]);
  const last = useRef({ command: '', nonce: '' });
  const endpoint = base + '/journey';
  const refresh = useCallback(
    async (clear = true) => {
      if (working.current) return;
      const seq = ++serial.current;
      try {
        const reply = await api<Data>(endpoint);
        if (seq !== serial.current) return;
        set(reply);
        if (clear) warn('');
        fail(false);
        preview((old) =>
          old && (old.plan?.revision ?? null) !== (reply.plan?.revision ?? null) ? undefined : old,
        );
      } catch (e) {
        if (seq !== serial.current) return;
        if (e instanceof ApiFault && e.status === 401) expired();
        else {
          fail(true);
          warn(errorText(e));
        }
      }
    },
    [endpoint, expired],
  );
  useEffect(() => {
    void refresh();
    const resume = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    const invalidate = () => {
      serial.current++;
    };
    return () => {
      invalidate();
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [refresh]);
  useEffect(() => {
    if (!data && !offline) return;
    const delay = data?.asOf
      ? Math.min(data.expiresAt ?? Infinity, data.nextAt ?? Infinity) - data.asOf
      : Infinity;
    const timer = setTimeout(
      () => {
        if (!document.hidden) void refresh();
      },
      // The server names the moment a price ends. Without a plan there is nothing to watch.
      offline ? 15000 : data?.plan ? Math.max(200, Math.min(delay + 20, 60000)) : 2147483647,
    );
    return () => clearTimeout(timer);
  }, [data, refresh, offline, pending]);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(
      () => {
        preview(undefined);
        warn(t('انتهت مهلة المراجعة. راجع الخطة من جديد.', 'Review expired. Check your plan again.'));
      },
      Math.max(0, review.until - review.asOf!),
    );
    return () => clearTimeout(timer);
  }, [review]);
  const active = data?.plan,
    revision = active?.revision ?? null;
  const next = active?.stops.find((s) => s.state === 'todo');
  async function send(command: object) {
    if (working.current) return;
    working.current = true;
    wait(true);
    warn('');
    const seq = ++serial.current;
    let reconcile = false;
    try {
      // The same step sent again after a lost answer keeps its number, so it is never done twice.
      const text = JSON.stringify(command);
      if (last.current.command !== text) last.current = { command: text, nonce: crypto.randomUUID() };
      const value = await api<Data & Partial<Preview>>(endpoint, {
        body: command,
        nonce: last.current.nonce,
      });
      last.current = { command: '', nonce: '' };
      if (seq !== serial.current) return;
      set(value);
      fail(false);
      if (value.proof) preview(value as Preview);
      else {
        draft.current = [];
        preview(undefined);
      }
      return true;
    } catch (e) {
      if (seq !== serial.current) return;
      // A dropped connection keeps the reviewed plan on screen, ready to confirm again.
      if (e instanceof ApiFault) {
        preview(undefined);
        last.current = { command: '', nonce: '' };
      }
      if (e instanceof ApiFault && e.status === 401) expired();
      else {
        warn(
          e instanceof ApiFault && e.status === 422
            ? t(
                'تحقق من الميزانية. اختر حتى ٣ محلات مختلفة.',
                'Check your budget and choose up to three distinct stores.',
              )
            : errorText(e),
        );
        reconcile = true;
      }
    } finally {
      working.current = false;
      wait(false);
      if (reconcile) void refresh(false);
    }
  }
  function prepare(add: Add[] = [], budget = active?.budget ?? null) {
    draft.current = add;
    location.hash = 'v-visit';
    return send({ op: 'prepare', add, budget, revision });
  }
  const edit = (cmd: object) => send({ ...cmd, revision });
  const cancel = () => {
    draft.current = [];
    preview(undefined);
    warn('');
  };
  return {
    active,
    next,
    data,
    review,
    pending: pending || offline || !data,
    issue,
    refresh,
    prepare,
    edit,
    cancel,
    revise: (budget: number | null) => prepare(review ? draft.current : [], budget),
    confirm: () => review && send({ op: 'confirm', proof: review.proof }),
    arrive: async () => {
      if (next && (await edit({ op: 'arrive', stopId: next.id }))) location.hash = 'v-visit';
    },
  };
}
export type Journey = ReturnType<typeof useJourney>;
export function AddStop({ j, add, budget }: { j: Journey; add: Add[]; budget?: number | null }) {
  if (!add.length) return null;
  const existing = j.active?.stops ?? [];
  const choices = add.filter((x) => !existing.some((s) => s.storeId === x.storeId));
  if (!choices.length || choices.length + existing.length > 3)
    return (
      <a className="geo-chip" href="#v-visit">
        {choices.length ? t('عدّل خطة الزيارة', 'Edit plan') : t('ضمن خطتي', 'In my plan')}
      </a>
    );
  return (
    <button
      className="geo-chip journey-add"
      disabled={j.pending}
      onClick={() => j.prepare(choices, j.active ? j.active.budget : (budget ?? null))}
    >
      {add.length > 1 ? t('مراجعة الخطة', 'Review plan') : t('أضف لخطتي', 'Add to visit')}
    </button>
  );
}
export function VisitLink({ j }: { j: Journey }) {
  const { active: p, next } = j;
  return (
    <a className="visit-link" href="#v-visit">
      <b>{p ? t('زيارتي النشطة', 'Active visit') : t('خطة زيارتي', 'My visit plan')}</b>
      {p && (
        <span>
          {next?.quote ? n(next.quote.name) : next ? status(next) : t('المحطات مكتملة', 'All stops handled')}{' '}
          ·{' '}
          <bdi dir="ltr">
            {p.stops.filter((s) => s.state !== 'todo').length} / {p.stops.length}
          </bdi>
        </span>
      )}
      <span aria-hidden="true">‹</span>
    </a>
  );
}
function Money({
  initial,
  label,
  save,
  disabled,
  optional = false,
}: {
  initial: number | null;
  label: string;
  save: (value: number | null) => void;
  disabled: boolean;
  optional?: boolean;
}) {
  const [input, change] = useState(initial === null ? '' : (initial / 100).toFixed(2));
  const value = number(input);
  return (
    <form
      className="visit-money"
      onSubmit={(e) => {
        e.preventDefault();
        save(value);
      }}
    >
      <label>
        {label}
        <input
          className="inp"
          inputMode="decimal"
          dir="ltr"
          maxLength={10}
          value={input}
          placeholder="0.00"
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <button className="geo-chip" disabled={disabled || (value === null && (!optional || !!input.trim()))}>
        {optional ? t('راجع التعديل', 'Review change') : t('تأكيد المصروف', 'Confirm spend')}
      </button>
    </form>
  );
}
export function JourneyPage({ j }: { j: Journey }) {
  const { active, review, data, next, pending, issue, edit } = j;
  const [ending, finish] = useState(false);
  const plan = review?.review ?? active,
    currency = review?.currency ?? data?.currency ?? '';
  const todo = plan?.stops.filter((s) => s.state === 'todo') ?? [];
  function move(id: string, delta: number) {
    const ids = todo.map((s) => s.id);
    const i = ids.indexOf(id);
    [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
    void edit({ op: 'reorder', stopIds: ids });
  }
  return (
    <section className="journey">
      <h1>
        {review
          ? t('مراجعة الخطة', 'Review your visit')
          : active
            ? t('زيارتي النشطة', 'Active visit')
            : t('خطة زيارتي', 'My visit plan')}
      </h1>
      {issue && (
        <div role="alert">
          {issue}{' '}
          <button className="geo-chip" onClick={() => void j.refresh()}>
            {t('تحديث', 'Refresh')}
          </button>
        </div>
      )}
      {pending && !issue && <p role="status">{t('لحظة…', 'Just a moment…')}</p>}
      {plan ? (
        <>
          <div className="visit-card visit-total">
            <b>{review ? t('قبل التأكيد', 'Before confirming') : t('تقدّم الزيارة', 'Visit progress')}</b>
            <div className="visit-track" aria-hidden="true">
              {plan.stops.map((x) => (
                <i key={x.id} data-state={x.state} />
              ))}
            </div>
            <div>
              {t('الإجمالي المتوقع', 'Estimated total')} {amount(plan.total, currency)}
            </div>
            {!review && (
              <div>
                {t('المصروف المسجّل', 'Recorded spend')} {amount(plan.paid, currency)}
              </div>
            )}
            {plan.budget !== null && (
              <div>
                {t('الميزانية', 'Budget')} {amount(plan.budget, currency)}
                <br />
                {t('المتبقي بعد الصرف', 'Left after spending')} {amount(plan.remaining!, currency)}
              </div>
            )}
            {plan.incomplete && (
              <small>
                {t('التقدير لا يشمل المحطات دون سعر.', 'Unpriced stops are excluded from the estimate.')}
              </small>
            )}
            {plan.over && (
              <strong role="status">
                {t('الإجمالي يتجاوز الميزانية. راجع الخطة.', 'Above budget. Review your plan.')}
              </strong>
            )}
            <details>
              <summary>{t('تعديل الميزانية', 'Change budget')}</summary>
              <Money
                key={review?.proof ?? active?.revision}
                initial={plan.budget}
                optional
                disabled={pending}
                label={t('اتركها فارغة لإلغاء الحدّ', 'Leave empty for no limit')}
                save={j.revise}
              />
            </details>
          </div>
          {plan.stops.map((s, i) => {
            const q = s.quote,
              index = todo.indexOf(s),
              current = next?.id === s.id;
            return (
              <section key={s.id} className="visit-card visit-stop" data-current={!review && current}>
                <div className="geo-heading">
                  <b>
                    {i + 1} · {q ? n(q.name) : t('محطة غير متاحة', 'Unavailable stop')}
                  </b>
                  <small>
                    {!review && current && s.situation === 'ready'
                      ? t('المحطة التالية', 'Next stop')
                      : status(s)}
                  </small>
                </div>
                {q && (
                  <>
                    {q.title && (
                      <div>
                        {n(q.title)} × {q.quantity} · {amount(q.priceMinor!, currency)}
                      </div>
                    )}
                    <small>
                      {n(q.floorName)} · {t('وحدة', 'Unit')} {q.unit} {n(q.way) && <> · {n(q.way)}</>}
                    </small>
                  </>
                )}
                {!review && s.state === 'todo' && (
                  <>
                    <div className="ag-chips">
                      {current && s.situation === 'ready' && (
                        <>
                          {q?.nodeId ? (
                            <a className="btn visit-route" href={routeTo(s)}>
                              {t('ابدأ المسار', 'Start route')}
                            </a>
                          ) : (
                            <small>
                              {t('المخطط غير متاح. اتبع وصف الموقع.', 'No map. Follow the directions.')}
                            </small>
                          )}
                          <button className="geo-chip visit-arrive" disabled={pending} onClick={j.arrive}>
                            {t('وصلت', 'I’ve arrived')}
                          </button>
                        </>
                      )}
                      {s.situation === 'changed' && (
                        <button className="geo-chip" disabled={pending} onClick={() => j.prepare()}>
                          {t('مراجعة التغييرات', 'Review changes')}
                        </button>
                      )}
                      {current && (
                        <button
                          className="geo-chip"
                          disabled={pending}
                          onClick={() => edit({ op: 'skip', stopId: s.id })}
                        >
                          {t('تخطّي', 'Skip')}
                        </button>
                      )}
                      {index > 0 && (
                        <button className="geo-chip" disabled={pending} onClick={() => move(s.id, -1)}>
                          {t('قدّم المحطة', 'Move earlier')}
                        </button>
                      )}
                      {index < todo.length - 1 && (
                        <button className="geo-chip" disabled={pending} onClick={() => move(s.id, 1)}>
                          {t('أخّر المحطة', 'Move later')}
                        </button>
                      )}
                    </div>
                  </>
                )}
                {!review && s.state !== 'todo' && s.paidMinor === null && (
                  <button
                    className="geo-chip visit-undo"
                    disabled={pending}
                    onClick={() => edit({ op: 'undo', stopId: s.id })}
                  >
                    {t('تراجع', 'Undo')}
                  </button>
                )}
                {!review && s.state !== 'done' && (
                  <button
                    className="geo-chip"
                    disabled={pending}
                    onClick={() => edit({ op: 'remove', stopId: s.id })}
                  >
                    {t('إزالة من الخطة', 'Remove stop')}
                  </button>
                )}
                {!review && s.state === 'done' && (
                  <>
                    <Money
                      key={s.paidMinor}
                      initial={s.paidMinor}
                      label={t('كم صرفت؟', 'Amount spent')}
                      disabled={pending}
                      save={(paidMinor) => edit({ op: 'spend', stopId: s.id, paidMinor })}
                    />
                    <small>
                      {t('للمتابعة فقط، لا يتم تحصيل أي مبلغ.', 'For tracking only. No payment is taken.')}
                    </small>
                  </>
                )}
              </section>
            );
          })}
          {review ? (
            <div className="visit-card">
              <small>
                {t(
                  'التأكيد خلال ٥ دقائق. الأسعار والتوفر قد يتغيّران، والخطة لا تحجز المنتجات.',
                  'Confirm within 5 minutes. Prices and stock can change. No items are reserved.',
                )}
              </small>
              <button className="btn visit-confirm" disabled={pending} onClick={j.confirm}>
                {active
                  ? t('تأكيد التعديل', 'Confirm changes')
                  : t('تأكيد وبدء الزيارة', 'Confirm and start')}
              </button>
              <button className="geo-chip" onClick={j.cancel} disabled={pending}>
                {t('إلغاء', 'Cancel')}
              </button>
            </div>
          ) : (
            <>
              <small>
                {t(
                  'خطتك متاحة على هذا الجهاز حتى منتصف الليل بتوقيت المول.',
                  'Your visit stays on this device until midnight at the mall.',
                )}
              </small>
              <div className="ag-chips">
                {plan.stops.length < 3 && (
                  <a href="#v-stores" className="geo-chip">
                    {t('أضف محطة', 'Add stop')}
                  </a>
                )}
                <button className="geo-chip" disabled={pending} onClick={() => finish(!ending)}>
                  {ending ? t('تراجع', 'Cancel') : t('إنهاء الخطة', 'Finish plan')}
                </button>
                {ending && (
                  <button
                    className="btn"
                    disabled={pending}
                    onClick={() => {
                      finish(false);
                      void edit({ op: 'finish' });
                    }}
                  >
                    {t('تأكيد الإنهاء', 'Confirm finish')}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        !pending && (
          <div className="visit-card visit-total">
            <h2>{t('شو حاب تزور اليوم؟', 'Where would you like to go?')}</h2>
            <p>
              {t(
                'اختار حتى ٣ محطات من الدليل أو اطلب من المساعد يرتّبها حسب ميزانيتك.',
                'Pick up to three stops or ask for a plan within your budget.',
              )}
            </p>
            <a href="#v-agent" className="btn">
              {t('خطّط مع المساعد', 'Plan with the assistant')}
            </a>
            <a href="#v-stores" className="geo-chip">
              {t('تصفّح المحلات', 'Browse stores')}
            </a>
          </div>
        )
      )}
    </section>
  );
}
