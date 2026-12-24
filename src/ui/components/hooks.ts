import { useEffect, useRef, useState, type RefObject } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

/** Live value of prefers-reduced-motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/** While `open`, remember the focused element and give focus back to it when closed or unmounted. */
/** Everything on the page outside `el`, except the live region that announces toasts. */
function outside(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
    for (const s of Array.from(n.parentElement?.children ?? [])) {
      if (s !== n && s instanceof HTMLElement && !s.hasAttribute('inert') && !s.classList.contains('ui-toast-region')) out.push(s);
    }
  }
  return out;
}

/** Give focus back on close. With `modal`, the page behind it can't be reached until then. */
export function useReturnFocus(open: boolean, modal?: RefObject<HTMLElement>) {
  const prev = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    prev.current = document.activeElement as HTMLElement | null;
    const behind = modal?.current ? outside(modal.current) : [];
    behind.forEach((e) => e.setAttribute('inert', ''));
    // The page has to be reachable again before focus can go back to it.
    return () => { behind.forEach((e) => e.removeAttribute('inert')); prev.current?.focus?.(); prev.current = null; };
  }, [open, modal]);
}

export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
