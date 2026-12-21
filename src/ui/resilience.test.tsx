import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { Suspense } from 'react';
import { render, screen, act, cleanup, renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorBoundary } from './ErrorBoundary';
import { useConnection } from '@/data/connection';
import { ConnectionBanner } from './components/ConnectionBanner';
import { MemoryRouter, useNavigate, useLocation } from 'react-router-dom';
import { lazyRoute, isChunkLoadError } from '@/data/lazyRoute';
import { RouteErrorBoundary } from './RouteErrorBoundary';

vi.mock('@/firebase/config', () => ({ db: {} }));
vi.mock('firebase/database', () => ({ ref: vi.fn(), onValue: vi.fn() }));

function Boom(): never {
  throw new Error('boom');
}

/** A fake `.info/connected` feed the tests can drive. */
function fakeDb() {
  let push: (v: boolean) => void = () => {};
  const subscribe = (cb: (v: boolean) => void) => {
    push = cb;
    return () => {};
  };
  return { subscribe, set: (v: boolean) => act(() => push(v)) };
}

function setOnLine(v: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: v });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  setOnLine(true);
});

describe('error boundary', () => {
  it('boundary shows error state and reload', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong on this screen.');
    expect(consoleError).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('connection status', () => {
  beforeEach(() => vi.useFakeTimers());

  it('offline when navigator offline', () => {
    setOnLine(false);
    const db = fakeDb();
    const { result } = renderHook(() => useConnection(db.subscribe));
    expect(result.current).toBe('offline');
    setOnLine(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(result.current).toBe('online');
    setOnLine(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(result.current).toBe('offline');
  });

  it('offline when database disconnected after debounce', () => {
    const db = fakeDb();
    const { result } = renderHook(() => useConnection(db.subscribe));
    expect(result.current).toBe('online');
    db.set(false);
    act(() => { vi.advanceTimersByTime(2900); });
    expect(result.current).toBe('online');
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current).toBe('offline');
    db.set(true);
    expect(result.current).toBe('online');
  });

  it('a blip shorter than 3 s never shows offline', () => {
    const db = fakeDb();
    const { result } = renderHook(() => useConnection(db.subscribe));
    db.set(false);
    act(() => { vi.advanceTimersByTime(1500); });
    db.set(true);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current).toBe('online');
  });

  it('banner silent when online, status message when offline', () => {
    const db = fakeDb();
    const { container } = render(<ConnectionBanner subscribe={db.subscribe} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('status')).toBeNull();
    db.set(false);
    act(() => { vi.advanceTimersByTime(3100); });
    const status = screen.getByRole('status');
    expect(status.textContent).toBe("You're offline. Clock-ins are saved and sent when you're back.");
    expect(status.closest('.ui-new')).toBeTruthy();
  });
});

describe('chunk load recovery', () => {
  const chunkError = () => new TypeError('Failed to fetch dynamically imported module: /assets/x.js');

  function renderLazy(importer: () => Promise<{ default: () => JSX.Element }>) {
    const Lazy = lazyRoute(importer);
    return render(
      <ErrorBoundary><Suspense fallback={<span>loading</span>}><Lazy /></Suspense></ErrorBoundary>,
    );
  }

  it('chunk load failure reloads once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });

    renderLazy(() => Promise.reject(chunkError()));
    await act(async () => { await Promise.resolve(); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('aced-chunk-reload')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();

    // second failure inside the 60 s window: no reload, error reaches the boundary
    renderLazy(() => Promise.reject(chunkError()));
    await act(async () => { await Promise.resolve(); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong on this screen.');
  });

  it('only chunk errors reload, and a stale guard does not block a reload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    sessionStorage.setItem('aced-chunk-reload', String(Date.now() - 61_000));
    renderLazy(() => Promise.reject(new Error('x') as never));
    await act(async () => { await Promise.resolve(); });
    // not a chunk error: boundary, no reload
    expect(reload).not.toHaveBeenCalled();
    cleanup();
    const err = Object.assign(new Error('Loading chunk 3 failed'), { name: 'ChunkLoadError' });
    renderLazy(() => Promise.reject(err));
    await act(async () => { await Promise.resolve(); });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('chunk error detection', () => {
  it('matches Chrome, Firefox and Safari messages', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /a.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: /a.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('x is not a function'))).toBe(false);
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(false);
  });
});

describe('route error boundary', () => {
  it('navigating to another screen clears a crashed screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Nav() {
      const go = useNavigate();
      return <button onClick={() => go('/ok')}>go</button>;
    }
    render(
      <MemoryRouter initialEntries={['/bad']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Nav />
        <RouteErrorBoundary><Switch /></RouteErrorBoundary>
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('fine')).toBeTruthy();
  });
});

function Switch() {
  const { pathname } = useLocation();
  if (pathname === '/bad') throw new Error('boom');
  return <span>fine</span>;
}
