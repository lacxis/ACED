import type { ReactNode } from 'react';

/* The five-stage dial from the approved mockup: self-review, project manager, line manager,
   result and reply, HR sign-off. Finished stages fill; the current one is drawn in ink. */
const pt = (deg: number, r: number) => {
  const t = ((deg - 90) * Math.PI) / 180;
  return `${(110 + r * Math.cos(t)).toFixed(1)} ${(110 + r * Math.sin(t)).toFixed(1)}`;
};
const SEG = 72, GAP = 5;

export function StageDial({ step, big, text }: { step: number; big: ReactNode; text: string }) {
  const done = Math.min(step, 5);
  return (
    <div className="apr-dial">
      <svg viewBox="0 0 220 220" role="img" aria-label={`${done} of 5 stages finished`}>
        {Array.from({ length: 60 }, (_, i) => <path key={i} className="apr-dial__tk" d={`M${pt(i * 6, 82)}L${pt(i * 6, i % 5 ? 86 : 90)}`} />)}
        {Array.from({ length: 5 }, (_, i) => (
          <path key={`a${i}`} className={`apr-dial__arc${i < done ? ' is-done' : i === step ? ' is-now' : ''}`}
            d={`M${pt(i * SEG + GAP, 100)}A100 100 0 0 1 ${pt((i + 1) * SEG - GAP, 100)}`} />
        ))}
      </svg>
      <div className="apr-dial__mid"><div className="apr-dial__big">{big}</div><small>{text}</small></div>
    </div>
  );
}
