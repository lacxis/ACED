import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createHold } from '../logic/hold';
import { useReducedMotion } from './hooks';
import './HoldButton.css';

export interface HoldButtonProps {
  label: string;
  holdMs?: number;
  onComplete: () => void;
  disabled?: boolean;
}

/** Press and hold (pointer, or Space/Enter) to confirm. Completes the moment the hold time is reached. */
export function HoldButton({ label, holdMs = 800, onComplete, disabled = false }: HoldButtonProps) {
  const hold = useMemo(() => createHold(holdMs, () => Date.now()), [holdMs]);
  const [progress, setProgress] = useState(0);
  const reduced = useReducedMotion();
  const raf = useRef<number | null>(null);
  const holding = useRef(false);
  const done = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const stopLoop = () => { if (raf.current !== null) { cancelAnimationFrame(raf.current); raf.current = null; } };

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onCompleteRef.current();
  }, []);

  const tick = useCallback(() => {
    const p = hold.progress();
    setProgress(p);
    if (p >= 1) { raf.current = null; finish(); return; }
    raf.current = requestAnimationFrame(tick);
  }, [hold, finish]);

  const begin = () => {
    if (disabled || holding.current) return;
    holding.current = true;
    done.current = false;
    hold.start();
    setProgress(0);
    raf.current = requestAnimationFrame(tick);
  };

  const end = () => {
    if (!holding.current) return;
    holding.current = false;
    stopLoop();
    if (hold.release() === 'complete') finish();
    setProgress(0);
  };

  useEffect(() => () => stopLoop(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) begin();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    end();
  };

  const pct = Math.round(progress * 100);
  return (
    <div className="ui-hold">
      <button
        type="button" className="ui-hold__btn" disabled={disabled}
        onPointerDown={begin} onPointerUp={end} onPointerCancel={end} onPointerLeave={end}
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={end}
        onContextMenu={(e) => e.preventDefault()}
      >
        {label}
      </button>
      <div className="ui-hold__bar" role="progressbar" aria-label={`${label} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <svg className="ui-hold__svg" width="100%" height="100%" aria-hidden="true">
          <rect className={`ui-hold__fill${reduced ? '' : ' ui-hold__fill--animated'}`} x="0" y="0" width={`${pct}%`} height="100%" />
        </svg>
      </div>
    </div>
  );
}
