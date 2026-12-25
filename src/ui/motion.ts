import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './components/hooks';

/** True the first time `key` is asked about on a given day, then false until tomorrow. A welcome, not a habit. */
export function onceToday(key: string, today: string): boolean {
  try {
    const k = `aced-seen:${key}`;
    if (localStorage.getItem(k) === today) return false;
    localStorage.setItem(k, today);
    return true;
  } catch { return false; }
}

/** Counts up to `to` over `ms` with a strong ease-out, but only when `play`; otherwise shows `to` at once. */
export function useCountUp(to: number, play: boolean, ms = 700): number {
  const [n, setN] = useState(play && !prefersReducedMotion() ? 0 : to);
  const started = useRef(false);
  useEffect(() => {
    if (!play || started.current || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') { setN(to); return; }
    started.current = true;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const x = Math.min(1, (t - t0) / ms);
      setN(Math.round(to * (1 - (1 - x) ** 3)));
      if (x < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, play, ms]);
  return n;
}
