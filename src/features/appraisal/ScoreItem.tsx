import type { ReactNode } from 'react';

export const KEY_WORDS = ['Unacceptable', 'Poor', 'Needs improvement', 'Good', 'Very good', 'Excellent'];

/* One item on the form: the 0 to 5 scale as six buttons, other people's scores under it
   (so the line manager scores with everyone's marks to hand), and "Worth discussing" when
   the employee and the line manager are two or more apart. */
export function ScoreItem({ title, target, value, editable, onChange, others = [], gap, children }: {
  title: ReactNode; target?: string; value?: number; editable: boolean; onChange?: (v: number) => void;
  others?: { name: string; v?: number }[]; gap?: number; children?: ReactNode;
}) {
  const label = typeof title === 'string' ? title : undefined;
  return (
    <div className="apr-it">
      <p>{title}</p>
      {target && <small>Target: {target}</small>}
      {editable ? (
        <div className="apr-sc" role="group" aria-label={label ? `Score for ${label}, from 0 to 5` : 'Score from 0 to 5'}>
          {KEY_WORDS.map((w, n) => (
            <button key={n} type="button" aria-pressed={value === n} aria-label={`${n}, ${w}`} onClick={() => onChange?.(n)}>{n}</button>
          ))}
        </div>
      ) : null}
      {editable && others.some((o) => typeof o.v === 'number') && (
        <div className="apr-mk" aria-hidden="true">
          {KEY_WORDS.map((_, n) => <div key={n}>{others.filter((o) => o.v === n).map((o) => <span key={o.name}>{o.name}</span>)}</div>)}
        </div>
      )}
      <div className="apr-it__mean">
        {typeof value === 'number' ? <b>{value}, {KEY_WORDS[value].toLowerCase()}</b> : <span className="apr__warn">Not scored yet</span>}
        {!editable && others.filter((o) => typeof o.v === 'number').map((o) => <small key={o.name}>{o.name} {o.v}</small>)}
        {editable && others.some((o) => typeof o.v === 'number') && (
          <span className="apr-sr">{others.filter((o) => typeof o.v === 'number').map((o) => `${o.name} gave ${o.v}`).join(', ')}</span>
        )}
        {typeof gap === 'number' && gap >= 2 && <span className="apr-chip apr-chip--warn">Worth discussing: {gap} apart</span>}
      </div>
      {children}
    </div>
  );
}
