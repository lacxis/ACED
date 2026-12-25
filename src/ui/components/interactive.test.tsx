import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Ring, HoldButton, SwipeCard, Sheet, Calendar, CommandBar, useCommandShortcut } from './index';

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// jsdom has no PointerEvent, so fireEvent.pointer* would drop clientX. A MouseEvent subclass carries it.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill;
}

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Ring', () => {
  it('ring has accessible label', () => {
    render(<Ring value={0.5} label="Today" sublabel="4h 10m worked" />);
    const img = screen.getByRole('img');
    expect(img.getAttribute('aria-label')).toBe('Today, 4h 10m worked');
  });
});

describe('HoldButton', () => {
  beforeEach(() => { vi.useFakeTimers(); mockReducedMotion(false); });

  it('hold works with Space', () => {
    const onComplete = vi.fn();
    render(<HoldButton label="Hold to clock in" onComplete={onComplete} />);
    const btn = screen.getByRole('button', { name: /hold to clock in/i });
    fireEvent.keyDown(btn, { key: ' ' });
    act(() => { vi.advanceTimersByTime(800); });
    fireEvent.keyUp(btn, { key: ' ' });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('hold works with Enter and early release cancels', () => {
    const onComplete = vi.fn();
    render(<HoldButton label="Hold" onComplete={onComplete} />);
    const btn = screen.getByRole('button', { name: /hold/i });
    fireEvent.keyDown(btn, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(400); });
    expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThan(30);
    fireEvent.keyUp(btn, { key: 'Enter' });
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  });

  it('pointer hold completes once', () => {
    const onComplete = vi.fn();
    render(<HoldButton label="Hold" onComplete={onComplete} />);
    const btn = screen.getByRole('button', { name: /hold/i });
    fireEvent.pointerDown(btn);
    act(() => { vi.advanceTimersByTime(900); });
    fireEvent.pointerUp(btn);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('disabled does not start', () => {
    const onComplete = vi.fn();
    render(<HoldButton label="Hold" onComplete={onComplete} disabled />);
    fireEvent.keyDown(screen.getByRole('button', { name: /hold/i }), { key: ' ' });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('reduced motion has no animation class', () => {
    mockReducedMotion(true);
    const { container, unmount } = render(<HoldButton label="Hold" onComplete={() => {}} />);
    expect(container.querySelector('.ui-hold__fill')).toBeTruthy();
    expect(container.querySelector('.ui-hold__fill--animated')).toBeNull();
    unmount();
    mockReducedMotion(false);
    const r2 = render(<HoldButton label="Hold" onComplete={() => {}} />);
    expect(r2.container.querySelector('.ui-hold__fill--animated')).toBeTruthy();
  });
});

describe('SwipeCard', () => {
  function setWidth(w: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: w, height: 80, top: 0, left: 0, right: w, bottom: 80, x: 0, y: 0, toJSON: () => ({}) });
  }
  const swipe = (el: Element, dx: number) => {
    fireEvent.pointerDown(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 100 + dx, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100 + dx, pointerId: 1 });
  };

  it('swipe past threshold approves, once the card has flown off', async () => {
    setWidth(300);
    const a = vi.fn(); const d = vi.fn();
    render(<SwipeCard title="Leave request" onApprove={a} onDecline={d} />);
    const card = screen.getByTestId('swipe-surface');
    swipe(card, 120);
    expect(screen.getByRole('article').className).toContain('ui-swipe--gone');
    await waitFor(() => expect(a).toHaveBeenCalledTimes(1));
    expect(d).not.toHaveBeenCalled();
    swipe(card, -120);
    expect(d).toHaveBeenCalledTimes(1);
  });

  it('pointercancel resets and never approves or declines', () => {
    setWidth(300);
    const a = vi.fn(); const d = vi.fn();
    render(<SwipeCard title="Leave request" onApprove={a} onDecline={d} />);
    const card = screen.getByTestId('swipe-surface');
    fireEvent.pointerDown(card, { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(card, { clientX: 260, pointerId: 1 });
    fireEvent.pointerCancel(card, { clientX: 260, pointerId: 1 });
    fireEvent.pointerUp(card, { clientX: 260, pointerId: 1 });
    expect(a).not.toHaveBeenCalled();
    expect(d).not.toHaveBeenCalled();
    expect(card.style.getPropertyValue('--swipe-x')).toBe('0px');
  });

  it('short swipe does nothing', () => {
    setWidth(300);
    const a = vi.fn(); const d = vi.fn();
    render(<SwipeCard title="Leave request" onApprove={a} onDecline={d} />);
    swipe(screen.getByTestId('swipe-surface'), 60);
    expect(a).not.toHaveBeenCalled();
    expect(d).not.toHaveBeenCalled();
  });

  it('swipe card buttons approve and decline', async () => {
    const user = userEvent.setup();
    const a = vi.fn(); const d = vi.fn();
    render(<SwipeCard title="Leave request" meta="3 days" onApprove={a} onDecline={d} />);
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(a).toHaveBeenCalledTimes(1));
    expect(d).toHaveBeenCalledTimes(1);
  });
});

describe('Sheet', () => {
  it('sheet traps focus and Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open sheet</button>
          <Sheet open={open} onClose={() => setOpen(false)} title="Details">
            <button>First</button><button>Last</button>
          </Sheet>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open sheet' });
    await user.click(opener);
    const dlg = screen.getByRole('dialog', { name: 'Details' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(opener.hasAttribute('inert')).toBe(true); // the page behind can't be reached
    // tab around many times: focus never leaves the dialog
    for (let i = 0; i < 6; i++) { await user.tab(); expect(dlg.contains(document.activeElement)).toBe(true); }
    for (let i = 0; i < 6; i++) { await user.tab({ shift: true }); expect(dlg.contains(document.activeElement)).toBe(true); }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(opener.hasAttribute('inert')).toBe(false);
  });
});

describe('Calendar', () => {
  it('calendar arrow keys move by day and week', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Calendar month="2026-12" marks={{ '2026-12-25': 'holiday' }} onSelect={onSelect} />);
    const day = (n: string) => screen.getByRole('button', { name: new RegExp(`^\\w+ ${n}$`) });
    day('1 December 2026').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(day('2 December 2026'));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(day('9 December 2026'));
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(day('8 December 2026'));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(day('1 December 2026'));
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('2026-12-01');
  });

  it('every day has a full-date label including its mark', () => {
    render(<Calendar month="2026-12" marks={{ '2026-12-25': 'holiday' }} />);
    expect(screen.getByRole('button', { name: 'Friday 25 December 2026, holiday' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Monday 30 November 2026' })).toBeTruthy();
  });

  it('marks are hidden shapes, one per kind, so the visible text is only the day number', () => {
    const marks = { '2026-12-07': 'holiday', '2026-12-08': 'leave', '2026-12-09': 'away', '2026-12-10': 'pending' } as const;
    render(<Calendar month="2026-12" marks={marks} />);
    const shapes = new Set<string>();
    for (const [date, mark] of Object.entries(marks)) {
      const d = Number(date.slice(8));
      const btn = screen.getByRole('button', { name: new RegExp(`^\\w+ ${d} December 2026, ${mark}$`) });
      expect(btn.textContent).toBe(String(d)); // no marker letter
      const svg = btn.querySelector('svg.ui-cal__mark');
      expect(svg, mark).not.toBeNull();
      expect(svg!.getAttribute('aria-hidden')).toBe('true');
      shapes.add(svg!.innerHTML);
    }
    expect(shapes.size).toBe(4);
  });
});

describe('CommandBar', () => {
  it('filters, runs the active item with Enter, and Escape closes', async () => {
    const user = userEvent.setup();
    const run = vi.fn(); const onClose = vi.fn();
    render(<CommandBar open onClose={onClose} items={[
      { id: 'a', label: 'Settle', run: () => {} },
      { id: 'b', label: 'Leave planner', hint: 'G L', run },
    ]} />);
    const input = screen.getByRole('combobox');
    expect(document.activeElement).toBe(input);
    await user.type(input, 'le');
    const opts = screen.getAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual([expect.stringContaining('Leave planner'), expect.stringContaining('Settle')]);
    expect(input.getAttribute('aria-activedescendant')).toBe(opts[0].id);
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('returns focus to the opener on Escape and after running a command', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (<><button onClick={() => setOpen(true)}>Open bar</button>
        <CommandBar open={open} onClose={() => setOpen(false)} items={[{ id: 'a', label: 'One', run }]} /></>);
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open bar' });
    await user.click(opener);
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(opener);
    await user.click(opener);
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('Tab stays in the modal command bar; query resets on reopen; aria-expanded tracks options', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(true);
      return (<><button onClick={() => setOpen(true)}>Open bar</button>
        <CommandBar open={open} onClose={() => setOpen(false)} items={[{ id: 'a', label: 'One', run: () => {} }]} /></>);
    }
    render(<Harness />);
    const input = screen.getByRole('combobox');
    await user.tab(); await user.tab({ shift: true });
    expect(document.activeElement).toBe(input);
    await user.type(input, 'zzz');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Open bar' }));
    const again = screen.getByRole('combobox') as HTMLInputElement;
    expect(again.value).toBe('');
    expect(again.getAttribute('aria-expanded')).toBe('true');
  });

  it('ring defs ids are unique per instance', () => {
    const { container } = render(<><Ring value={0.3} label="A" /><Ring value={0.6} label="B" /></>);
    const ids = Array.from(container.querySelectorAll('[id]')).map((e) => e.id);
    expect(ids.length).toBe(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('arrow keys move the active option; Escape closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<CommandBar open onClose={onClose} items={[{ id: 'a', label: 'One', run: () => {} }, { id: 'b', label: 'Two', run: () => {} }]} />);
    const input = screen.getByRole('combobox');
    await user.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1].id);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('Ctrl+K and Cmd+K call the shortcut handler', () => {
    const open = vi.fn();
    function H() { useCommandShortcut(open); return null; }
    render(<H />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(window, { key: 'k' });
    expect(open).toHaveBeenCalledTimes(2);
  });
});
