import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import './Ring.css';
import './ClockRing.css';

const C = 150;
const R = 112;
const START = 420; // the dial runs 7 am to 7 pm
const SPAN = 720;
export const HOLD_MS = 800;

const clampMin = (m: number) => Math.min(START + SPAN - 1, Math.max(START, m));
const xy = (min: number, r: number) => {
  const a = ((min - START) / SPAN) * Math.PI * 2 - Math.PI / 2;
  return [(C + r * Math.cos(a)).toFixed(1), (C + r * Math.sin(a)).toFixed(1)] as const;
};
const pt = (min: number, r: number) => xy(min, r).join(' ');
const arc = (from: number, to: number, r: number) => {
  const a = clampMin(from); const b = Math.max(clampMin(to), a + 0.6);
  return `M${pt(a, r)}A${r} ${r} 0 ${b - a > SPAN / 2 ? 1 : 0} 1 ${pt(b, r)}`;
};
const tick = (min: number, r0: number, r1: number) => `M${pt(min, r0)}L${pt(min, r1)}`;
const MINUTES = Array.from({ length: 60 }, (_, i) => tick(START + i * 12, R + 13, R + 17)).join('');
const HOURS = Array.from({ length: 12 }, (_, i) => tick(START + i * 60, R + 12, R + 21)).join('');
const LABELS = [0, 3, 6, 9].map((h) => ({ at: START + h * 60, text: String(((6 + h) % 12) + 1) }));

export interface ClockRingProps {
  nowMin: number;
  /** Working band and late line, in minutes of the day. */
  start: number; end: number; late: number;
  fill?: { from: number; to: number; saved: boolean };
  kicker: string; value: string; hint: string;
  /** Without onHold the centre is plain text. */
  onHold?: () => void;
  /** Let go too early: the caller offers a plain button instead. */
  onShort?: () => void;
  busy?: boolean;
  /** The first few days: the centre pulses so a new starter sees it is the button. */
  teach?: boolean;
  /** Pressed onto the ring once the server has the time: "In 8:05 On time". */
  stamp?: { top: string; value: string; bottom: string } | null;
}

/** A short buzz where the phone supports it. Never throws. */
export function buzz(pattern: number | number[]) {
  try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
}

/** The Today dial. Hold the centre (finger, mouse, Space or Enter) for 0.8 s to act. */
export function ClockRing({ nowMin, start, end, late, fill, kicker, value, hint, onHold, onShort, busy = false, teach = false, stamp = null }: ClockRingProps) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cb = useRef({ onHold, onShort });
  cb.current = { onHold, onShort };

  const stop = useCallback(() => {
    if (timer.current === null) return false;
    clearTimeout(timer.current); timer.current = null; setHolding(false);
    return true;
  }, []);
  const begin = () => {
    if (busy || timer.current !== null) return;
    setHolding(true);
    buzz(8);
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); buzz([14, 40, 22]); cb.current.onHold?.(); }, HOLD_MS);
  };
  const release = () => { if (stop()) cb.current.onShort?.(); };
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  const isKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';
  // A click with no pointer behind it comes from a screen reader or switch, where holding isn't possible.
  const onClick = (e: MouseEvent) => { if (e.detail === 0) cb.current.onShort?.(); };
  const [nx, ny] = xy(clampMin(nowMin), R);

  const text = (
    <>
      <span className="ui-clock__k">{kicker}</span>{' '}
      <span className="ui-clock__v">{value}</span>{' '}
      {hint && <span className={`ui-clock__a${onHold ? ' is-action' : ''}`}>{busy ? 'One moment…' : hint}</span>}
    </>
  );
  return (
    <div className={`ui-ring ui-clock${holding ? ' is-holding' : ''}${onHold ? ' is-live' : ''}${teach && onHold && !holding ? ' is-teach' : ''}`}>
      <svg viewBox="0 0 300 300" aria-hidden="true">
        <defs>
          <linearGradient id="clock-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff8a2a" /><stop offset="1" stopColor="#ffd08a" /></linearGradient>
        </defs>
        <circle className="ui-ring__track" cx={C} cy={C} r={R} />
        <path className="ui-clock__band" d={arc(start, end, R)} />
        <g className="ui-ring__min"><path className="ui-ring__tick" d={MINUTES} /></g>
        <path className="ui-ring__hr" d={HOURS} />
        {LABELS.map((l) => {
          const [x, y] = xy(l.at, R + 34);
          return <text key={l.at} className="ui-clock__lbl" x={x} y={y} textAnchor="middle" dominantBaseline="middle">{l.text}</text>;
        })}
        <path className="ui-clock__late" d={tick(late, R - 15, R + 15)} />
        {fill && <path className={`ui-clock__fill${fill.saved ? ' is-saved' : ''}`} d={arc(fill.from, fill.to, R)} />}
        <circle className="ui-clock__now" r="7" cx={nx} cy={ny} />
        <circle className="ui-clock__hold" cx={C} cy={C} r="96" pathLength={100} />
      </svg>
      {onHold ? (
        <button
          type="button" className="ui-clock__mid" disabled={busy} aria-busy={busy || undefined}
          onPointerDown={(e) => { if (!e.button) begin(); }} onPointerUp={release} onPointerCancel={stop} onPointerLeave={stop}
          onKeyDown={(e) => { if (isKey(e)) { e.preventDefault(); if (!e.repeat) begin(); } }}
          onKeyUp={(e) => { if (isKey(e)) { e.preventDefault(); release(); } }}
          onBlur={stop} onClick={onClick} onContextMenu={(e) => e.preventDefault()}
        >{text}</button>
      ) : <div className="ui-clock__mid">{text}</div>}
      {stamp && (
        <div className="ui-clock__stamp" role="status">
          <span>{stamp.top}</span><b>{stamp.value}</b><span>{stamp.bottom}</span>
        </div>
      )}
    </div>
  );
}
