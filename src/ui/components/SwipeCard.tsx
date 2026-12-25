import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { prefersReducedMotion } from './hooks';
import { swipeOutcome } from '../logic/swipe';
import { Button } from './Button';
import './SwipeCard.css';

export interface SwipeCardProps {
  title: string;
  meta?: string;
  onApprove: () => void;
  onDecline: () => void;
  children?: ReactNode;
}

/** Swipe right to approve, left to decline. The Approve / Decline buttons are always there too. */
export function SwipeCard({ title, meta, onApprove, onDecline, children }: SwipeCardProps) {
  const surface = useRef<HTMLDivElement>(null);
  const startX = useRef<number | null>(null);
  const dx = useRef(0);
  const [gone, setGone] = useState(false);
  // Approving sends the card off to the right in green; the list drops it once the move is over.
  const approve = () => {
    if (gone) return;
    if (prefersReducedMotion()) { onApprove(); return; }
    setGone(true);
    setTimeout(onApprove, 260);
  };

  // The drag offset is the one dynamic value: set as a CSS custom property on the element (no inline style object).
  const setX = (x: number) => { dx.current = x; surface.current?.style.setProperty('--swipe-x', `${x}px`); };

  const down = (e: PointerEvent) => {
    startX.current = e.clientX;
    surface.current?.setPointerCapture?.(e.pointerId);
    surface.current?.classList.add('ui-swipe--drag');
  };
  const move = (e: PointerEvent) => {
    if (startX.current === null) return;
    setX(e.clientX - startX.current);
  };
  const reset = () => {
    startX.current = null;
    surface.current?.classList.remove('ui-swipe--drag');
    setX(0);
  };
  const end = () => {
    if (startX.current === null) return;
    const width = surface.current?.getBoundingClientRect().width ?? 0;
    const out = swipeOutcome(dx.current, width);
    reset();
    if (out === 'approve') approve();
    else if (out === 'decline') onDecline();
  };

  return (
    <article className={`ui-swipe${gone ? ' ui-swipe--gone' : ''}`} aria-label={title}>
      <div ref={surface} className="ui-swipe__surface" data-testid="swipe-surface" onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={reset}>
        <h2 className="ui-swipe__title">{title}</h2>
        {meta && <p className="ui-swipe__meta">{meta}</p>}
        {children}
      </div>
      <div className="ui-swipe__actions">
        <Button variant="ghost" onClick={onDecline}>Decline</Button>
        <Button onClick={approve}>Approve</Button>
      </div>
    </article>
  );
}
