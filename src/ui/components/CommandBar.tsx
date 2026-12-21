import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { filterCommands, type CommandItem } from '../logic/commandFilter';
import { useReturnFocus } from './hooks';
import './CommandBar.css';

export type { CommandItem };
export interface CommandBarProps { open: boolean; onClose: () => void; items: CommandItem[]; placeholder?: string; empty?: string }

/** Binds Ctrl+K / Cmd+K to `open`. The caller decides where to mount it. */
export function useCommandShortcut(open: () => void) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
}

/** APG combobox (list autocomplete) with a listbox popup; DOM focus stays on the input. */
export function CommandBar({ open, onClose, items, placeholder = 'Type a command…', empty = 'No matching commands' }: CommandBarProps) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  useReturnFocus(open, overlay); // declared before the focus effect so it records the opener, not the input
  useEffect(() => { if (open) input.current?.focus(); else { setQuery(''); setActive(0); } }, [open]);

  const shown = useMemo(() => filterCommands(items, query), [items, query]);
  if (!open) return null;

  const idx = Math.min(active, Math.max(0, shown.length - 1));
  const optId = (i: number) => `${uid}-opt-${i}`;
  const run = (it: CommandItem) => { onClose(); it.run(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(shown.length ? (idx + 1) % shown.length : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(shown.length ? (idx - 1 + shown.length) % shown.length : 0); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[idx]) run(shown[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'Tab') e.preventDefault(); // modal: the input is the only tab stop
  };

  return (
    <div ref={overlay} className="ui-cmd__overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ui-cmd" role="dialog" aria-modal="true" aria-label="Command bar">
        <input
          ref={input} className="ui-cmd__input" role="combobox" aria-expanded={shown.length > 0} aria-controls={listId} aria-autocomplete="list"
          aria-label={placeholder.replace(/…$/, '')} aria-activedescendant={shown.length ? optId(idx) : undefined}
          value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKeyDown}
          placeholder={placeholder}
        />
        <ul id={listId} role="listbox" aria-label="Commands" className="ui-cmd__list">
          {shown.map((it, i) => (
            <Fragment key={it.id}>
              {it.group && it.group !== shown[i - 1]?.group && <li role="presentation" className="ui-cmd__group">{it.group}</li>}
              <li id={optId(i)} role="option" aria-selected={i === idx} className={`ui-cmd__opt${i === idx ? ' ui-cmd__opt--on' : ''}`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => run(it)}>
                <span>{it.label}</span>{it.hint && <small className="ui-cmd__hint">{it.hint}</small>}
              </li>
            </Fragment>
          ))}
        </ul>
        {shown.length === 0 && <p className="ui-cmd__none" role="status">{empty}</p>}
        <p className="ui-cmd__keys" aria-hidden="true"><kbd>↑</kbd> <kbd>↓</kbd> to move, <kbd>Enter</kbd> to choose, <kbd>Esc</kbd> to close</p>
      </div>
    </div>
  );
}
