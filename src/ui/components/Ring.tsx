import './Ring.css';

const R = 110;
const C = 150;
const pt = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};
const line = (deg: number, r0: number, r1: number, cls: string) => {
  const [x1, y1] = pt(deg, r0); const [x2, y2] = pt(deg, r1);
  return <line key={`${cls}${deg}`} className={cls} x1={x1.toFixed(1)} y1={y1.toFixed(1)} x2={x2.toFixed(1)} y2={y2.toFixed(1)} />;
};
const MINUTES = Array.from({ length: 60 }, (_, i) => i * 6);
const HOURS = Array.from({ length: 12 }, (_, i) => i * 30);

export interface RingProps {
  /** 0..1 */
  value: number;
  label: string;
  sublabel?: string;
  /** Render the minute ticks element (Linen shows it, Aurora hides it by CSS). Default true. */
  ticks?: boolean;
}

/**
 * Progress ring. Aurora: orange gradient fill with glow. Linen: thin track, butt-capped fill and minute ticks.
 * The theme switch is pure CSS (Ring.css); the gradient/glow defs are always present.
 * The def ids are fixed (not per instance): every Ring defines identical ones, so duplicates are harmless.
 */
export function Ring({ value, label, sublabel, ticks = true }: RingProps) {
  const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const aria = sublabel ? `${label}, ${sublabel}` : label;
  return (
    <div className="ui-ring">
      <svg viewBox="0 0 300 300" role="img" aria-label={aria}>
        <defs>
          <linearGradient id="aced-ring-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff8a2a" /><stop offset="1" stopColor="#ffd08a" /></linearGradient>
          <filter id="aced-ring-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <circle className="ui-ring__track" cx={C} cy={C} r={R} />
        {ticks && <g className="ui-ring__min">{MINUTES.map((d) => line(d, R + 13, R + 17, 'ui-ring__tick'))}</g>}
        <g>{HOURS.map((d) => line(d, R + 12, R + 21, 'ui-ring__hr'))}</g>
        {v > 0 && (
          <circle
            className="ui-ring__fill" cx={C} cy={C} r={R} pathLength={100}
            strokeDasharray={`${(v * 100).toFixed(2)} 100`} transform={`rotate(-90 ${C} ${C})`}
          />
        )}
      </svg>
      <div className="ui-ring__text" aria-hidden="true">
        <span className="ui-ring__label">{label}</span>
        {sublabel && <span className="ui-ring__sub">{sublabel}</span>}
      </div>
    </div>
  );
}
