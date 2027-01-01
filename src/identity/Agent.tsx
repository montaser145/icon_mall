import { AgentTasks, AgentGuide } from '../ui/AgentTasks';
import { AddStop, type Journey } from './Journey';
import { useState, useEffect, useRef } from 'react';
import { getLang, t } from '../i18n';
import { MemoryPanel, type Memory, type Review } from './AgentMemory';
import { api, ApiFault, errorText, withDeadline } from './api';
import './agent.css';
type Card = {
  sponsored?: boolean;
  name: string;
  claimable?: boolean;
  itemId?: string;
  storeId?: string;
  floor?: string;
  unit?: number;
  way?: string;
  mapped?: boolean;
  place?: string;
  floorId?: string;
  title?: string;
  priceMinor?: number;
  beforeMinor?: number;
  quantity?: number;
  validUntil?: number;
};
type Answer = {
  memory: Memory;
  suggestion?: { total: number; missing: string[]; overflow: boolean };
  message: string;
  cards: Card[];
  currency: string;
  mode: string;
  action?: string;
  tool: string;
  from?: string;
  nextAt: number | null;
  asOf: number;
};
type Request = { nonce: string; payload: string; draft: string };
async function stream(
  base: string,
  request: Request,
  signal: AbortSignal,
  progress: (stage: string) => void,
) {
  return withDeadline(signal, 32000, async (deadline) => {
    const res = await fetch('/v1' + base + '/agent', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: deadline,
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'idempotency-key': request.nonce,
      },
      body: request.payload,
    });
    if (!res.ok || !res.body) throw new ApiFault(res.status);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) throw new ApiFault(503);
        pending += decoder.decode(chunk.value, { stream: true });
        let i;
        while ((i = pending.indexOf('\n\n')) >= 0) {
          const [type, data] = pending.slice(0, i).split('\n');
          pending = pending.slice(i + 2);
          const json = JSON.parse(data.slice(6));
          if (type === 'event: progress') progress(json.stage);
          if (type === 'event: error') throw new ApiFault(json.status);
          if (type === 'event: answer' && json.ok) return json.data as Answer;
        }
      }
    } finally {
      await reader.cancel();
    }
  });
}
export default function Agent({
  base,
  expired,
  j,
  homeDraft,
}: {
  homeDraft: { current: string };
  j: Journey;
  base: string;
  expired: () => void;
}) {
  const [initial] = useState(() => homeDraft.current);
  useEffect(() => {
    homeDraft.current = '';
  }, [homeDraft]);
  const [input, edit] = useState(initial),
    [consent, allow] = useState(false),
    [memory, update] = useState<Memory>(),
    [review, inspect] = useState<Review>(),
    [question, show] = useState(''),
    [work, send] = useState<{ request?: Request; command?: object; nonce?: string }>({}),
    [data, set] = useState<Answer>(),
    [issue, fail] = useState(''),
    [busy, wait] = useState(t('لحظة…', 'One moment…'));
  const lang = getLang();
  const active = memory?.active;
  function act(command: object) {
    if (busy) return;
    show('');
    wait(t('لحظة…', 'One moment…'));
    if ('op' in command && command.op === 'new') {
      allow(false);
      edit('');
    }
    send({ command, nonce: crypto.randomUUID() });
  }
  const field = useRef<HTMLInputElement>(null);
  const prompts = [
    t('رتبلي زيارة قهوة وهدية بميزانية ١٥٠ شيكل', 'Plan a visit for coffee and a gift under 150'),
    t('شو في عروض اليوم؟', 'Today’s offers'),
    t('وين أقرب قهوة؟', 'Nearest coffee'),
    t('وين المصعد؟', 'Find a lift'),
    t('دوام المول', 'Opening hours'),
  ];
  function ask(text: string) {
    if (!text.trim() || busy || review || !memory) return;
    show(text.trim());
    edit('');
    fail('');
    wait(t('لحظة…', 'One moment…'));
    set(undefined);
    send({
      request: {
        nonce: crypto.randomUUID(),
        draft: text.trim(),
        payload: JSON.stringify({
          message: text.trim(),
          consent,
          conversation: active?.id ?? crypto.randomUUID(),
          revision: active?.revision ?? 0,
          generation: active?.generation ?? 1,
          lang,
        }),
      },
    });
  }
  useEffect(() => {
    let c: AbortController | undefined,
      timer: number,
      ready = false,
      loading = false,
      revision: number | undefined,
      conversation: string | undefined;
    const load = async (initial: boolean) => {
      loading = true;
      c?.abort();
      clearTimeout(timer);
      c = new AbortController();
      const { signal } = c;
      const start = performance.now();
      try {
        let response: { memory: Memory; result?: Answer; review?: Review };
        if (initial && work.request) {
          const result = await stream(base, work.request, signal, (stage) => {
            const steps: Record<string, string> = {
              checking: t('براجع طلبك…', 'Checking your request…'),
              interpreting: t('بفهم شو بتدور عليه…', 'Interpreting your request…'),
              searching: t('ببحث في بيانات المول…', 'Searching mall data…'),
              inventory: t('بتحقق من الأسعار والتوفر…', 'Checking prices and availability…'),
              ranking: t('برتب الخيارات المناسبة…', 'Ranking matching options…'),
              planning: t('برتب محطات زيارتك…', 'Planning your stops…'),
            };
            if (!signal.aborted && steps[stage]) wait(steps[stage]);
          });
          response = { memory: result.memory, result };
        } else {
          response = await api(
            base + '/memory?lang=' + lang + (conversation ? '&conversation=' + conversation : ''),
            { body: initial ? work.command : undefined, nonce: work.nonce, signal },
          );
        }
        if (signal.aborted) return;
        const value = response.result;
        if (!initial && revision !== response.memory.active?.revision) {
          show('');
          inspect(undefined);
        }
        revision = response.memory.active?.revision;
        conversation = response.memory.active?.id;
        ready = true;
        fail('');
        update(response.memory);
        set(value);
        if (initial) inspect(response.review);
        if (value) {
          const due = Math.min(
            15000,
            ...[value.nextAt, ...value.cards.map((x) => x.validUntil)].flatMap((n) =>
              n ? [n - value.asOf - (performance.now() - start)] : [],
            ),
          );
          timer = window.setTimeout(
            () => {
              if (!document.hidden) void load(false);
            },
            Math.max(250, due + 10),
          );
        } else if (response.memory.saved || response.memory.threads.length) {
          timer = window.setTimeout(() => {
            if (!document.hidden) void load(false);
          }, 30000);
        }
      } catch (e) {
        if (signal.aborted) return;
        set(undefined);
        inspect(undefined);
        show('');
        const draft = work.request?.draft;
        if (initial && draft) edit((old) => old || draft);
        update(undefined);
        if (e instanceof ApiFault && e.status === 401) expired();
        else fail(errorText(e));
      } finally {
        if (!signal.aborted) {
          loading = false;
          wait('');
        }
      }
    };
    const resume = () => {
      if (!document.hidden && ready && !loading) void load(false);
    };
    void load(true);
    // Re-read state only. Never resubmit a potentially paid question on reconnect.
    const reconnect = () => {
      if (!document.hidden && !loading && !c?.signal.aborted) void load(false);
    };
    window.addEventListener('online', reconnect);
    document.addEventListener('visibilitychange', resume);
    return () => {
      c?.abort();
      clearTimeout(timer);
      window.removeEventListener('online', reconnect);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [base, expired, work, lang]);
  // Only a new tap on Home can enqueue a question. Never replay a paid turn on reload or retry.
  const pendingHome = useRef(!!initial);
  useEffect(() => {
    if (busy || !pendingHome.current) return;
    pendingHome.current = false;
    if (memory && !review && !issue && input === initial) ask(initial);
  });
  const items = (cards: Card[]) =>
    cards.flatMap((c) =>
      c.storeId && c.itemId && active
        ? [
            {
              source: 'assistant' as const,
              storeId: c.storeId,
              itemId: c.itemId,
              conversation: active.id,
              revision: active.revision,
            },
          ]
        : [],
    );
  const from = data?.from ? 'from=' + data.from : '';
  return (
    <section className="agent-live">
      <div className="ag-heading">
        <h1>{t('مساعد المول', 'Mall assistant')}</h1>
        <button
          className="geo-chip"
          disabled={!!busy || !!review || !active?.current}
          onClick={() => act({ op: 'new' })}
        >
          {t('محادثة جديدة', 'Start over')}
        </button>
      </div>
      {memory && (
        <MemoryPanel
          memory={memory}
          review={review}
          act={act}
          cancel={() => inspect(undefined)}
          busy={!!busy}
        />
      )}
      {!question && !data && !busy && !issue && !review && (
        <div className="ag-welcome">
          <div className="agent-greeting">
            <div>
              <p>{t('أهلًا فيك', 'Welcome')}</p>
              <h2>{t('كيف بقدر أساعدك؟', 'How can I help?')}</h2>
              <small>{t('احكيلي شو بدك وكم ميزانيتك', 'Tell me what you need and your budget')}</small>
            </div>
            <AgentGuide />
          </div>
          <AgentTasks
            choose={(task) => {
              if (task === 'way') {
                location.hash = 'v-map';
                return;
              }
              if (task === 'shop') {
                location.hash = 'v-stores';
                return;
              }
              if (task === 'plan') {
                location.hash = 'v-visit';
                return;
              }
              if (task === 'save') {
                location.hash = 'v-offers';
                return;
              }
              edit(
                task === 'food'
                  ? t('بدي أكل بميزانية ', 'Find food under ')
                  : t('بدي هدية بميزانية ', 'Find a gift under '),
              );
              field.current?.focus();
            }}
          />
          <h2>{t('جرّب تسألني', 'Try asking')}</h2>
          <div className="ag-chips">
            {prompts.map((x) => (
              <button key={x} className="geo-chip" onClick={() => ask(x)}>
                {x}
              </button>
            ))}
          </div>
        </div>
      )}
      {question && !review && (
        <p className="ag-question" dir="auto">
          {question}
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      {issue && (
        <div role="alert">
          {issue}
          <button
            className="geo-chip"
            onClick={() => {
              send({});
            }}
          >
            {t('تحديث المحادثة', 'Reload conversation')}
          </button>
        </div>
      )}
      {data && !review && (
        <div className="ag-result">
          {['budget', 'unavailable'].includes(data.mode) && (
            <small>
              {data.mode === 'budget'
                ? t(
                    'البحث المباشر متاح. حدّ الاستخدام لا يسمح بطلب مدفوع آخر.',
                    'Using local search. The budget cannot cover another model call.',
                  )
                : t('النموذج غير متاح. استخدمت البحث المحلي.', 'Model unavailable. Using local search.')}
            </small>
          )}
          <h2 role="status">{data.message}</h2>
          {data.action === 'clarify' && !!active?.optionCount && (
            <div className="ag-chips" data-choose>
              {Array.from({ length: active.optionCount }, (_, i) => (
                <button
                  key={i}
                  className="geo-chip"
                  disabled={!!busy}
                  onClick={() => ask(t('الخيار رقم ', 'Option ') + (i + 1))}
                >
                  {t('الخيار ', 'Option ')}
                  {i + 1}
                </button>
              ))}
            </div>
          )}
          {data.suggestion && (
            <div className="ag-memory">
              {data.suggestion.overflow && (
                <small>
                  {t(
                    'الخطة تسع ثلاث محطات. راجعت أول ثلاثة طلبات.',
                    'Plans hold three stops. Only the first three were checked.',
                  )}
                </small>
              )}
              {!!data.suggestion.missing.length && (
                <small>
                  {t('لم تتوفر ضمن الشروط', 'Could not include')} · {data.suggestion.missing.join('، ')}
                </small>
              )}
              {!!data.cards.length && (
                <>
                  <b>
                    {t('التكلفة المتوقعة', 'Estimated cost')}{' '}
                    <bdi dir="ltr">
                      {(data.suggestion.total / 100).toFixed(2)} {data.currency}
                    </bdi>
                  </b>
                  {data.cards.length > 1 && (
                    <AddStop j={j} add={items(data.cards)} budget={active?.current?.maxMinor} />
                  )}
                </>
              )}
            </div>
          )}
          {data.cards.map((c, i) => (
            <article key={i}>
              {(c.sponsored || (!data.suggestion && (data.cards.length > 1 || !!active?.selected))) && (
                <div className="ag-heading">
                  {!data.suggestion && (
                    <small className="ag-option">
                      {t('الخيار ', 'Option ')}
                      {active?.selected || i + 1}
                    </small>
                  )}
                  {c.sponsored && <span className="ag-sponsored">{t('مموّل', 'Sponsored')}</span>}
                </div>
              )}
              <div className="ag-heading">
                <b dir="auto">{c.title || c.name}</b>
                {c.priceMinor !== undefined && (
                  <strong dir="ltr">
                    {((c.priceMinor * (c.quantity ?? 1)) / 100).toFixed(2)} {data.currency}
                  </strong>
                )}
              </div>
              {c.title && <span dir="auto">{c.name}</span>}
              {c.quantity && c.quantity > 1 && (
                <span>
                  {t('الكمية', 'Quantity')} · {c.quantity}
                </span>
              )}
              {c.quantity && c.quantity > 1 && c.priceMinor !== undefined && (
                <small dir="ltr">
                  {c.quantity} × {(c.priceMinor / 100).toFixed(2)} {data.currency}
                </small>
              )}
              {c.floor && (
                <span>
                  {c.floor} {c.unit ? ' · ' + t('وحدة', 'Unit') + ' ' + c.unit : ''}
                </span>
              )}
              {c.way && <small dir="auto">{c.way}</small>}
              <div className="ag-chips">
                {c.claimable && (
                  <a
                    className="geo-chip cp-claim"
                    href={
                      '#v-coupons/' + c.itemId + (c.quantity && c.quantity > 1 ? '?qty=' + c.quantity : '')
                    }
                  >
                    {t('خذ الكوبون', 'Claim coupon')}
                  </a>
                )}
                {c.itemId && <AddStop j={j} add={items([c])} budget={active?.current?.maxMinor} />}
                {(c.mapped || c.place) && (
                  <a
                    className="geo-chip"
                    href={
                      c.place
                        ? '#v-map?floor=' + c.floorId + '&place=' + c.place + '&' + from
                        : '#v-map/' + c.storeId + (from ? '?' + from : '')
                    }
                  >
                    {t('ورّيني الطريق', 'Show route')}
                  </a>
                )}
                {c.title && (
                  <a className="geo-chip" href={'#v-catalog/' + c.storeId}>
                    {t('تفاصيل المحل', 'Store details')}
                  </a>
                )}
              </div>
            </article>
          ))}
          {data.action === 'set-location' && (
            <a className="geo-chip" href="#v-map">
              {t('حدّد موقعي', 'Set location')}
            </a>
          )}
          {(data.action === 'browse-directory' || data.mode === 'budget' || data.tool === 'directory') && (
            <a className="geo-chip" href="#v-stores">
              {t('تصفّح دليل المحلات', 'Browse directory')}
            </a>
          )}
        </div>
      )}
      {data && !review && data.tool === 'recommend' && (
        <div className="ag-chips">
          {active?.canUndo && (
            <button
              className="geo-chip"
              data-undo
              disabled={!!busy}
              onClick={() => ask(t('ارجع خطوة', 'Undo'))}
            >
              {t('تراجع خطوة', 'Undo last change')}
            </button>
          )}
          {!!active && (active.skipped > 0 || active.exclusions.length > 0) && (
            <button
              className="geo-chip"
              data-include
              disabled={!!busy}
              onClick={() => ask(t('الغي الاستثناءات', 'Clear exclusions'))}
            >
              {t('إلغاء الاستثناءات', 'Clear exclusions')}
            </button>
          )}
          {data.cards.length > 1 && !data.suggestion && !active?.current?.cheapest && (
            <button
              className="geo-chip"
              data-cheapest
              disabled={!!busy}
              onClick={() => ask(t('بدي الأرخص', 'Cheapest'))}
            >
              {t('الأرخص أولًا', 'Lowest price first')}
            </button>
          )}
          {data.cards.length > 0 && (
            <button className="geo-chip" disabled={!!busy} onClick={() => ask(t('غيرهم', 'Other options'))}>
              {t('خيارات أخرى', 'Other options')}
            </button>
          )}
          {active?.current?.maxMinor != null && (
            <button
              className="geo-chip"
              disabled={!!busy}
              onClick={() => ask(t('بدون ميزانية', 'Remove budget'))}
            >
              {t('إلغاء الميزانية', 'Remove budget')}
            </button>
          )}
          <button
            className="geo-chip"
            disabled={!!busy}
            onClick={() => {
              edit(t('ميزانيتي ', 'Budget '));
              field.current?.focus();
            }}
          >
            {t('تعديل الميزانية', 'Change budget')}
          </button>
        </div>
      )}
      {!review && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
        >
          <label className="ag-opt">
            <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
            {t(
              'أسمح بإرسال سؤالي إلى OpenAI لفهم الطلب عند الحاجة.',
              'Allow OpenAI to interpret my question when needed.',
            )}
          </label>
          <div>
            <input
              className="inp"
              ref={field}
              dir="auto"
              maxLength={400}
              aria-label={t('سؤالك', 'Your question')}
              placeholder={t('مثلاً، قهوة بأقل من ٢٠ شيكل', 'Coffee under 20')}
              value={input}
              onChange={(e) => edit(e.target.value)}
            />
            <button className="btn" disabled={!input.trim() || !!busy || !memory}>
              {t('اسأل', 'Ask')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
