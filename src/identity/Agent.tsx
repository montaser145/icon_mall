import { AddStop, type Journey } from './Journey';
import { useState, useEffect, useRef } from 'react';
import { getLang, t } from '../i18n';
import { Icon } from '../ui/art';
import { useChatViewport } from '../ui/useChatViewport';
import { takeQuestion } from './ask';
import { Picture } from './picture';
import { MemoryPanel, type Memory, type Review } from './AgentMemory';
import { api, ApiFault, errorText, withDeadline, uuid } from './api';
import '../portals/agent.css';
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
export default function Agent({ base, expired, j }: { j: Journey; base: string; expired: () => void }) {
  const [input, edit] = useState(''),
    [consent, allow] = useState(false),
    [memory, update] = useState<Memory>(),
    [review, inspect] = useState<Review>(),
    [question, show] = useState(''),
    [work, send] = useState<{ request?: Request; command?: object; nonce?: string }>({}),
    [data, set] = useState<Answer>(),
    [issue, fail] = useState(''),
    [again, retry] = useState(false),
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
    send({ command, nonce: uuid() });
  }
  const field = useRef<HTMLInputElement>(null);
  useChatViewport();
  const log = useRef<HTMLDivElement>(null);
  const tasks: [string, string, string][] = [
    ['food', t('شو آكل؟', 'Find food'), t('بدي أكل', 'Food')],
    ['gift', t('اختار هدية', 'Find a gift'), t('بدي هدية', 'A gift')],
    ['save', t('وفّر عليّ', 'Find deals'), t('شو في عروض اليوم؟', 'Today’s offers')],
    ['way', t('خذني لمكان', 'Directions'), t('وين المصعد؟', 'Find a lift')],
    ['shop', t('أقرب قهوة', 'Nearest coffee'), t('وين أقرب قهوة؟', 'Nearest coffee')],
    [
      'plan',
      t('خطّط زيارتي', 'Plan a visit'),
      t('رتبلي زيارة قهوة وهدية بميزانية ١٥٠ شيكل', 'Plan a visit for coffee and a gift under 150'),
    ],
  ];
  const prompts = [t('بيتزا بأقل من 80 شيكل', 'Pizza under 80'), t('دوام المول', 'Opening hours')];
  function ask(text: string) {
    if (!text.trim() || busy || review || !memory) return;
    show(text.trim());
    edit('');
    fail('');
    wait(t('لحظة…', 'One moment…'));
    set(undefined);
    send({
      request: {
        nonce: uuid(),
        draft: text.trim(),
        payload: JSON.stringify({
          message: text.trim(),
          consent,
          conversation: active?.id ?? uuid(),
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
      running = false,
      revision: number | undefined,
      conversation: string | undefined;
    const load = async (initial: boolean) => {
      c?.abort();
      clearTimeout(timer);
      c = new AbortController();
      const { signal } = c;
      running = true;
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
          const asked = work.request.draft;
          if (!signal.aborted) edit((old) => (old === asked ? '' : old));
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
        if (value?.cards.length) {
          // The server names the moment a price or offer ends. Otherwise once a minute is enough.
          const due = Math.min(
            60000,
            ...[value.nextAt, ...value.cards.map((x) => x.validUntil)].flatMap((n) =>
              n ? [n - value.asOf - (performance.now() - start)] : [],
            ),
          );
          timer = window.setTimeout(
            () => {
              if (document.hidden) return;
              // Take ended offers away at once. The rest stays readable while it is checked again.
              const now = value.asOf + performance.now() - start;
              set({ ...value, cards: value.cards.filter((x) => !x.validUntil || x.validUntil > now) });
              void load(false);
            },
            Math.max(250, due + 10),
          );
        } else if (response.memory.saved || response.memory.threads.length) {
          timer = window.setTimeout(() => {
            if (!document.hidden) void load(false);
          }, 60000);
        }
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiFault && e.status === 401) return expired();
        inspect(undefined);
        // The conversation changed elsewhere, for example in another tab. Only then is this screen out of date.
        const outdated = e instanceof ApiFault && [404, 409].includes(e.status);
        if (outdated) {
          set(undefined);
          show('');
          update(undefined);
        }
        // The question goes back into the box, so nothing has to be typed again.
        const draft = work.request?.draft;
        if (draft && (initial || outdated)) edit((old) => old || draft);
        retry(!outdated && initial);
        fail(errorText(e));
        // A dropped connection erases nothing. Look again by itself.
        if (!outdated && !initial)
          timer = window.setTimeout(() => !document.hidden && void load(false), 15000);
      } finally {
        if (!signal.aborted) {
          running = false;
          wait('');
        }
      }
    };
    const resume = () => {
      // Returning to the page must not cancel a question that is still being answered.
      if (!document.hidden && ready && !running) void load(false);
    };
    void load(true);
    // Re-read state only. Never resubmit a potentially paid question on reconnect.
    const reconnect = () => {
      if (!document.hidden && !running && !c?.signal.aborted) void load(false);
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
  // A question from the home page waits here until the conversation is ready, then goes out once.
  const first = useRef(ask);
  first.current = ask;
  const open = !!memory && !busy && !review;
  useEffect(() => {
    if (!open) return;
    const q = takeQuestion();
    if (q) first.current(q);
  }, [open]);
  useEffect(() => {
    const box = log.current;
    if (!box) return;
    const last =
      box.querySelector<HTMLElement>('.ag-question') ?? box.querySelector<HTMLElement>('.ag-review');
    box.scrollTop = last
      ? last.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 10
      : 0;
  }, [question, data?.message, review]);
  const hour = new Date().getHours();
  const welcome = !question && !data && !busy && !issue && !review;
  const from = data?.from ? 'from=' + data.from : '';
  return (
    <section className={'agent-live chat agent' + (welcome ? '' : ' ongoing')}>
      {!welcome && <h1 className="vh">{t('مساعد المول', 'Mall assistant')}</h1>}
      <div className="agent-bar">
        <a className="agent-location" href="#v-map">
          <Icon k="map" s={18} />
          <span>{t('الخريطة', 'Map')}</span>
        </a>
        <a href="#v-visit">{j.active ? t('زيارتي النشطة', 'Active visit') : t('خطتي', 'My plan')}</a>
        <button
          type="button"
          className="agent-new"
          disabled={!!busy || !!review || !active?.current}
          onClick={() => act({ op: 'new' })}
        >
          {t('محادثة جديدة', 'Start over')}
        </button>
      </div>
      <div className="log" ref={log} role="log" aria-label={t('المحادثة', 'Conversation')} tabIndex={0}>
        {memory && (
          <MemoryPanel
            memory={memory}
            review={review}
            act={act}
            cancel={() => inspect(undefined)}
            busy={!!busy}
          />
        )}
        {welcome && (
          <div className="chat-intro ag-welcome">
            <div className="agent-greeting">
              <div>
                <p>
                  {hour < 5 || hour >= 18
                    ? t('مسا الخير', 'Good evening')
                    : hour < 12
                      ? t('صباح الخير', 'Good morning')
                      : t('أهلًا فيك', 'Good afternoon')}
                </p>
                <h1>{t('كيف بقدر أساعدك؟', 'How can I help?')}</h1>
                <small>
                  {t(
                    'احكيلي شو بدك وكم ميزانيتك، وبفرجيك الخيارات ومكانها.',
                    'Tell me what you need and your budget. I’ll show options and where to go.',
                  )}
                </small>
              </div>
              <svg className="agent-guide" fill="none" viewBox="0 0 170 150" aria-hidden="true">
                <use href="./agent.svg#guide" />
              </svg>
            </div>
            <div className="agent-tasks">
              {tasks.map(([k, label, q]) => (
                <button type="button" key={k} disabled={!memory} onClick={() => ask(q)}>
                  <svg fill="none" viewBox="0 0 64 58" aria-hidden="true">
                    <use href={'./agent.svg#' + k} />
                  </svg>
                  {label}
                </button>
              ))}
            </div>
            <h2>{t('جرّب تسألني', 'Try asking')}</h2>
            <div className="sugg">
              {prompts.map((x) => (
                <button type="button" key={x} disabled={!memory} onClick={() => ask(x)}>
                  {x}
                  <Icon k={getLang() === 'ar' ? 'send' : 'sendr'} s={19} />
                </button>
              ))}
            </div>
          </div>
        )}
        {question && !review && (
          <p className="me ag-question" dir="auto">
            {question}
          </p>
        )}
        {busy && (
          <div className="typing">
            <i />
            <i />
            <i />
            <p role="status">{busy}</p>
          </div>
        )}
        {issue && (
          <div role="alert" className="ag-issue">
            {issue}
            <button
              className="btn sm"
              onClick={() => {
                wait(t('لحظة…', 'One moment…'));
                fail('');
                // The same question keeps its number, so an answer that was already paid for is not paid again.
                send(again ? { ...work } : {});
              }}
            >
              {again ? t('إعادة المحاولة', 'Retry') : t('تحديث المحادثة', 'Reload conversation')}
            </button>
          </div>
        )}
        {data && !review && (
          <div className="bot ag-result">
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
            {data.cards.length > 0 && (
              <div className="ag-cards" data-count={data.cards.length}>
                {data.cards.map((c, i) => (
                  <article key={i}>
                    {c.itemId && (
                      <span className="pic">
                        <Picture
                          names={[
                            { ar: c.title ?? '', en: '' },
                            { ar: c.name, en: '' },
                          ]}
                          w={110}
                        />
                      </span>
                    )}
                    <div className="ag-body">
                      {(c.sponsored ||
                        (!data.suggestion && (data.cards.length > 1 || !!active?.selected))) && (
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
                        <b>
                          <bdi>{c.title || c.name}</bdi>
                        </b>
                        {c.priceMinor !== undefined && (
                          <strong dir="ltr">
                            {((c.priceMinor * (c.quantity ?? 1)) / 100).toFixed(2)} {data.currency}
                          </strong>
                        )}
                      </div>
                      {c.title && <bdi>{c.name}</bdi>}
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
                              '#v-coupons/' +
                              c.itemId +
                              (c.quantity && c.quantity > 1 ? '?qty=' + c.quantity : '')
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
                    </div>
                  </article>
                ))}
              </div>
            )}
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
      </div>
      {!review && (
        <form
          className="ask"
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
        >
          {data && !review && data.tool === 'recommend' && (
            <div className="chips">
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
                <button
                  className="geo-chip"
                  disabled={!!busy}
                  onClick={() => ask(t('غيرهم', 'Other options'))}
                >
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
          <div className="agent-compose">
            <input
              ref={field}
              dir="auto"
              maxLength={400}
              autoComplete="off"
              enterKeyHint="send"
              aria-label={t('سؤالك', 'Your question')}
              placeholder={t('احكيلي شو بدك…', 'Ask about stores or offers…')}
              value={input}
              onChange={(e) => edit(e.target.value)}
            />
            <button
              className="agent-send"
              aria-label={t('اسأل', 'Ask')}
              disabled={!input.trim() || !!busy || !memory}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                aria-hidden="true"
              >
                <path d="M12 20V4M5 11l7-7 7 7" />
              </svg>
            </button>
          </div>
          <label className="ag-opt">
            <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
            {t(
              'أسمح بإرسال سؤالي وملخص بحثي الحالي إلى OpenAI لفهم الطلب عند الحاجة.',
              'Allow OpenAI to interpret my question and current search when needed.',
            )}
          </label>
        </form>
      )}
    </section>
  );
}
