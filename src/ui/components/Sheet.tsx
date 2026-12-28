import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';
import { FOCUSABLE, useReturnFocus } from './hooks';
import './Sheet.css';

export interface SheetProps { open: boolean; onClose: () => void; title: string; children: ReactNode }

/**
 * APG modal dialog as a bottom sheet. Rendered at the end of the page (a portal) inside its own `.ui-new`
 * wrapper: a card's frosted glass (backdrop-filter) would otherwise trap the fixed overlay inside the card.
 */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const titleId = useId();
  const dlg = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  useReturnFocus(open, overlay);

  useEffect(() => {
    if (!open) return;
    const first = dlg.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? dlg.current)?.focus();
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || !dlg.current) return;
    const items = Array.from(dlg.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) { e.preventDefault(); return; }
    const firstEl = items[0]; const lastEl = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === firstEl || active === dlg.current)) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && active === lastEl) { e.preventDefault(); firstEl.focus(); }
  };

  return createPortal(
    <div className="ui-new ui-sheet__host"><div ref={overlay} className="ui-sheet__overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dlg} className="ui-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="ui-sheet__head">
          <h2 id={titleId} className="ui-sheet__title">{title}</h2>
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
        <div className="ui-sheet__body">{children}</div>
      </div>
    </div></div>,
    document.body,
  );
}
