import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { render, screen, within, act, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, Chip, Tabs, ErrorState, ToastProvider, useToast } from './index';
import { contrastRatio } from '../contrast';
import { galleryEnabled } from '@/features/gallery/galleryEnabled';

describe('core components', () => {
  afterEach(cleanup);

  it('button is at least 44px tall', () => {
    const css = readFileSync('src/ui/components/Button.css', 'utf8');
    expect(css).toMatch(/\.ui-btn\s*\{[^}]*min-height:\s*44px/);
    render(<Button>Go</Button>);
    expect(screen.getByRole('button', { name: 'Go' }).className).toContain('ui-btn');
  });

  it('busy button is disabled and aria-busy', () => {
    render(<Button busy>Save</Button>);
    const b = screen.getByRole('button', { name: 'Save' });
    expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(b.getAttribute('aria-busy')).toBe('true');
  });

  it('chip always shows its label', () => {
    render(<Chip status="late" label="Late" />);
    expect(screen.getByText('Late')).toBeTruthy();
  });

  it('tabs move with arrow keys', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [v, setV] = useState('a');
      return <Tabs tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]} value={v} onChange={setV} />;
    }
    render(<Harness />);
    const tab = (n: string) => screen.getByRole('tab', { name: n });
    tab('A').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tab('B'));
    expect(tab('B').getAttribute('aria-selected')).toBe('true');
    expect(tab('B').getAttribute('tabindex')).toBe('0');
    expect(tab('A').getAttribute('tabindex')).toBe('-1');
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(tab('C'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tab('A'));
    await user.keyboard('{End}{Home}');
    expect(document.activeElement).toBe(tab('A'));
    expect(tab('A').getAttribute('aria-selected')).toBe('true');
  });

  it('error state retry calls onRetry', async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Boom" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('Boom');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('toast is announced', () => {
    function Trigger() {
      const t = useToast();
      return <button onClick={() => t.show('Saved!')}>fire</button>;
    }
    const { container } = render(<ToastProvider><Trigger /></ToastProvider>);
    act(() => { screen.getByText('fire').click(); });
    const region = container.ownerDocument.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(within(region).getByText('Saved!')).toBeTruthy();
  });

  it('gallery route hidden in production build', () => {
    expect(galleryEnabled({ dev: false, context: 'production' })).toBe(false);
    expect(galleryEnabled({ dev: false, context: '' })).toBe(false);
    expect(galleryEnabled({ dev: false, context: 'deploy-preview' })).toBe(true);
    expect(galleryEnabled({ dev: true, context: '' })).toBe(true);
  });

  it('danger button and active tab pass AA in both themes', () => {
    const btn = readFileSync('src/ui/components/Button.css', 'utf8');
    const danger = /\.ui-btn--danger\s*\{\s*background:\s*(#[0-9a-f]{6});\s*color:\s*(#[0-9a-f]{3,6})/i.exec(btn);
    expect(danger).not.toBeNull();
    expect(contrastRatio(danger![1], danger![2])).toBeGreaterThanOrEqual(4.5);
    const tabs = readFileSync('src/ui/components/Tabs.css', 'utf8');
    expect(/\.ui-tab--on\s*\{\s*color:\s*var\(--ink\)/.test(tabs)).toBe(true);
    const tokens = readFileSync('src/ui/tokens.css', 'utf8');
    const ink = (t: string) => new RegExp(t + '[^}]*--ink:\\s*(#[0-9a-f]{6})', 'i').exec(tokens)![1];
    const bg = (t: string) => new RegExp(t + '[^}]*--bg:\\s*(#[0-9a-f]{6})', 'i').exec(tokens)![1];
    const panel = new RegExp('light"\\] \\.ui-new[^}]*--panel:\\s*(#[0-9a-f]{6})', 'i').exec(tokens)![1];
    for (const t of ['dark"\\] \\.ui-new', 'light"\\] \\.ui-new']) {
      expect(contrastRatio(ink(t), bg(t))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(ink('light"\\] \\.ui-new'), panel)).toBeGreaterThanOrEqual(4.5);
  });

  it('tabs: first tab is tabbable when value matches none', () => {
    render(<Tabs tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} value="zzz" onChange={() => {}} />);
    expect(screen.getByRole('tab', { name: 'A' }).getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('tab', { name: 'B' }).getAttribute('tabindex')).toBe('-1');
  });
});

describe('toast action', () => {
  it('shows an action button that fires and stays visible', () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    function Trigger() {
      const t = useToast();
      return <button onClick={() => t.show('New version', 'info', { label: 'Reload', onClick })}>fire</button>;
    }
    render(<ToastProvider><Trigger /></ToastProvider>);
    act(() => { screen.getByText('fire').click(); });
    act(() => { vi.advanceTimersByTime(10_000); });
    act(() => { screen.getByRole('button', { name: 'Reload' }).click(); });
    expect(onClick).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe('toast pinned action', () => {
  it('comes back after a transient toast expires', () => {
    vi.useFakeTimers();
    function Trigger() {
      const t = useToast();
      return <>
        <button onClick={() => t.show('New version', 'info', { label: 'Reload', onClick: () => {} })}>pin</button>
        <button onClick={() => t.show('Saved')}>other</button>
      </>;
    }
    render(<ToastProvider><Trigger /></ToastProvider>);
    act(() => { screen.getByText('pin').click(); });
    act(() => { screen.getByText('other').click(); });
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    act(() => { vi.advanceTimersByTime(4100); });
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    vi.useRealTimers();
  });
});

describe('toast context', () => {
  afterEach(cleanup);
  it('showing a toast does not re-render the components that use it', () => {
    cleanup();
    let renders = 0;
    function Trigger() {
      const t = useToast();
      renders++;
      return <button onClick={() => t.show('Saved')}>show saved</button>;
    }
    render(<ToastProvider><Trigger /></ToastProvider>);
    const before = renders;
    act(() => { screen.getByText('show saved').click(); });
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(renders).toBe(before);
  });
});
