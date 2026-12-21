import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { render, screen, within, act, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, Chip, Tabs, ErrorState, ToastProvider, useToast } from './index';
import { galleryEnabled } from '@/features/gallery/GalleryPage';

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
});
