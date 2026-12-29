import { queryFor } from './requestSummary';
import { visitor } from '../data/visitorServices';
import { lazy, useLayoutEffect, useRef, useState } from 'react';
import { visitorSpot } from '../domain/selectors';
import { draft } from '../ui/nav';
import { n, t, getLang } from '../i18n';
import { ui } from '../ui/kit';
import { Deferred } from '../ui/Deferred';
import { Icon } from '../ui/art';
import { useV } from './visitorCards';

const Panel = lazy(() => import('./AgentPanel'));
type Run = (text: string) => void;
export const openAgent = (task: string, title: string, finish: Run) =>
  ui.show(
    title,
    <Deferred>
      <Panel task={task} finish={finish} />
    </Deferred>,
  );
const labels = () => ({
  food: t('شو آكل؟', 'Find food'),
  shop: t('تسوّق', 'Shopping'),
  gift: t('اختار هدية', 'Find a gift'),
  way: t('خذني لمكان', 'Directions'),
  save: t('وفّر عليّ', 'Find deals'),
  plan: t('خطّط زيارتي', 'Plan a visit'),
});
export function TaskGrid({ send, inSheet = false }: { send: Run; inSheet?: boolean }) {
  return (
    <div className="agent-tasks">
      {Object.entries(labels()).map(([task, label]) => (
        <button
          type="button"
          data-task={task}
          key={task}
          onClick={() => {
            if (inSheet) ui.close();
            openAgent(task, label, send);
          }}
        >
          <svg fill="none" viewBox="0 0 64 58" aria-hidden="true">
            <use href={'./agent.svg#' + task} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  );
}
export function AgentStart({ send }: { send: Run }) {
  const { db, v, now, mall } = useV(),
    spot = visitorSpot(db, v);
  const hour = new Date(now).getHours();
  const greeting =
    hour < 5 || hour >= 18
      ? t('مسا الخير', 'Good evening')
      : hour < 12
        ? t('صباح الخير', 'Good morning')
        : t('أهلًا فيك', 'Good afternoon');
  const prompts = [
    spot ? t('أقرب قهوة', 'Nearest coffee') : t('شو في عروض اليوم؟', 'What offers are available today?'),
    hour < 12
      ? t('قهوة بأقل من 30 شيكل', 'Coffee under 30 ILS')
      : t('عروض بيتزا بأقل من 80 شيكل', 'Pizza offers under 80 ILS'),
  ];
  return (
    <section className="chat-intro">
      <div className="agent-greeting">
        <div>
          <p>{greeting}</p>
          <h1>{t('كيف بقدر أساعدك؟', 'How can I help?')}</h1>
          <small>
            {spot ? t('أنت عند ', 'You’re at ') + n(spot.label) : t('أنا مساعدك في ', 'Your guide to ') + n(mall.name)}
          </small>
        </div>
        <svg className="agent-guide" fill="none" viewBox="0 0 170 150" aria-hidden="true">
          <use href="./agent.svg#guide" />
        </svg>
      </div>
      {v.savedRequest && <div className="saved-pref">
        <button onClick={()=>send(queryFor(v.savedRequest!))}>{t('تفضيلاتي','My preferences')} · {queryFor(v.savedRequest)}</button>
        <button aria-label={t('احذف التفضيلات المحفوظة','Delete saved preferences')} onClick={()=>visitor.saveRequest()}>×</button>
      </div>}
      <TaskGrid send={send} />
      <h2>{t('جرّب تسألني', 'Try asking')}</h2>
      <div className="sugg">
        {prompts.map((q) => (
          <button key={q} onClick={() => send(q)}>
            {q}
            <Icon k={getLang() === 'ar' ? 'send' : 'sendr'} s={19} />
          </button>
        ))}
      </div>
    </section>
  );
}

export function useChatViewport() {
  const [compact, set] = useState(innerHeight <= 500);
  useLayoutEffect(() => {
    const viewport = window.visualViewport,
      root = document.querySelector<HTMLElement>('.v:has(.agent)')!;
    const resize = () => {
      const height = viewport && viewport.scale === 1 ? viewport.height : innerHeight;
      root.style.setProperty('--agent-height', height + 'px');
      root.style.setProperty('--agent-y', (viewport && viewport.scale === 1 ? viewport.offsetTop : 0) + 'px');
      set(height <= 500);
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    window.addEventListener('resize', resize);
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      window.removeEventListener('resize', resize);
      root.style.removeProperty('--agent-height');
      root.style.removeProperty('--agent-y');
    };
  }, []);
  return compact;
}
export function AgentInput({
  scope,
  busy,
  offline,
  send,
  stop,
}: {
  scope: string;
  busy: boolean;
  offline: boolean;
  send: Run;
  stop: () => void;
}) {
  const [q, set] = useState(() => String(draft.get(scope)?.message ?? ''));
  const ref = useRef<HTMLTextAreaElement>(null);
  const change = (value: string) => {
    set(value);
    if (value) draft.set(scope, { message: value });
    else draft.clear(scope);
  };
  useLayoutEffect(() => {
    const node = ref.current!;
    const resize = () => {
      node.style.height = 'auto';
      if (node.value) node.style.height = node.scrollHeight + 'px';
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [q]);
  const insert = (value: string) => {
    change(q ? q.trimEnd() + ' ' + value : value);
    requestAnimationFrame(() => ref.current?.focus());
  };
  const photo = t('ابحث بصورة', 'Search with an image'),
    mic = t('رسالة صوتية', 'Voice message');
  return (
    <form
      className="agent-compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (!q.trim() || busy) return;
        change('');
        send(q);
        ref.current?.blur();
      }}
    >
      <button type="button" className="agent-photo" aria-label={photo} onClick={() => openAgent('image', photo, insert)}>
        <AgentIcon name="image" />
      </button>
      <label className="vh" htmlFor="cq">
        {t('رسالتك', 'Your message')}
      </label>
      <textarea
        rows={1}
        id="cq"
        value={q}
        ref={ref}
        dir="auto"
        enterKeyHint="send"
        placeholder={offline ? t('النت فصل', 'You are offline') : t('احكيلي شو بدك…', 'Ask me anything…')}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <button type="button" className="agent-mic" aria-label={mic} onClick={() => openAgent('voice', mic, insert)}>
        <AgentIcon name="mic" />
      </button>
      {busy ? (
        <button key="stop" type="button" className="agent-stop" aria-label={t('أوقف الطلب', 'Stop request')} onClick={stop}>
          <span />
        </button>
      ) : (
        <button key="send" type="submit" className="agent-send" disabled={!q.trim()} aria-label={t('أرسل', 'Send')}>
          <AgentIcon name="send" />
        </button>
      )}
    </form>
  );
}
const paths = {
  image:
    'M6 3H18Q21 3 21 6V18Q21 21 18 21H6Q3 21 3 18V6Q3 3 6 3ZM4 17L9 12L13 16L16 13L21 18M14 8a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0',
  mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0M12 18v4',
  send: 'M12 20V4m-7 7 7-7 7 7',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  pin: 'M12 22S4 15 4 10a8 8 0 0 1 16 0c0 5-8 12-8 12ZM9 10a3 3 0 0 1 6 0 3 3 0 0 1-6 0',
  plus: 'M5 12h14M12 5v14',
  tasks: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
};
export function AgentIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
