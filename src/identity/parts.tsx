import type { ReactNode } from 'react';

type Tone = 'good' | 'warn' | 'bad' | '';
// "In the plan", "waiting", "stopped": the same three colours on every screen.
const tones: Record<string, Tone> = {
  approved: 'good',
  active: 'good',
  in: 'good',
  pending: 'warn',
  hold: 'bad',
  rejected: 'bad',
  out: 'bad',
};
export function Badge({ state = '', tone, children }: { state?: string; tone?: Tone; children: ReactNode }) {
  return <span className={'badge ' + (tone ?? tones[state] ?? '')}>{children}</span>;
}
/** Label on one side, value on the other. Rows without a value are left out. */
export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false);
  if (!shown.length) return null;
  return (
    <dl className="kv-rows">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
