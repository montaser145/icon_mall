import { t } from '../i18n';
import './agentTasks.css';

export function AgentGuide() {
  return (
    <svg className="agent-guide" fill="none" viewBox="0 0 170 150" aria-hidden="true">
      <use href="./agent.svg#guide" />
    </svg>
  );
}
const labels = () => ({
  food: t('شو آكل؟', 'Find food'),
  shop: t('تسوّق', 'Shopping'),
  gift: t('اختار هدية', 'Find a gift'),
  way: t('خذني لمكان', 'Directions'),
  save: t('وفّر عليّ', 'Find deals'),
  plan: t('خطّط زيارتي', 'Plan a visit'),
});
export function AgentTasks({ choose }: { choose: (task: string, label: string) => void }) {
  return (
    <div className="agent-tasks">
      {Object.entries(labels()).map(([task, label]) => (
        <button type="button" data-task={task} key={task} onClick={() => choose(task, label)}>
          <svg fill="none" viewBox="0 0 64 58" aria-hidden="true">
            <use href={'./agent.svg#' + task} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  );
}
