// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import type { Employee } from '@/types';

const h = vi.hoisted(() => ({
  authCb: null as null | ((u: unknown) => void),
  meCb: null as null | ((me: unknown) => void),
  meUnsubs: 0,
  signOut: vi.fn(async () => {}),
  pending: { in: false, out: false },
}));

vi.mock('@/firebase/config', () => ({ auth: { currentUser: null } }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_a: unknown, cb: (u: unknown) => void) => { h.authCb = cb; return () => {}; },
  signInWithEmailAndPassword: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  signOut: h.signOut,
}));
vi.mock('@/services/db', () => ({
  subscribeMe: (_uid: string, cb: (me: unknown) => void) => { h.meCb = cb; return () => { h.meUnsubs++; }; },
}));
vi.mock('@/data/clockQueue', () => ({
  hasPendingClock: async (_uid: string, action: 'in' | 'out') => h.pending[action],
}));

import { AuthProvider, useAuth } from './AuthContext';

const me: Employee = {
  uid: 'u1', firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', department: 'SAP', position: 'Consultant',
  roles: { employee: true }, reportingManager: 'm1',
};

function Probe() {
  const a = useAuth();
  return (
    <div>
      <span data-testid="status">{a.status}</span>
      <span data-testid="offline">{String(a.offline)}</span>
      <span data-testid="name">{a.user ? `${a.user.firstName} ${a.user.lastName}` : ''}</span>
      <button onClick={() => void a.signOut()}>out</button>
    </div>
  );
}
const text = (id: string) => screen.getByTestId(id).textContent;
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}
function setOnLine(v: boolean) { Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: v }); }
function signInAs(uid: string) { act(() => h.authCb!({ uid, email: `${uid}@example.com` })); }

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', memoryStorage());
  h.pending = { in: false, out: false };
  h.signOut.mockClear();
  h.meUnsubs = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setOnLine(true);
});

describe('auth offline cold start', () => {
  it('caches the minimal profile whenever the database answers', () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => h.meCb!(me));
    expect(text('status')).toBe('ready');
    expect(JSON.parse(localStorage.getItem('aced-me:u1')!)).toEqual({
      uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: { employee: true }, reportingManager: 'm1',
    });
  });

  it('offline with a cached profile: ready from the cache after 3 s, marked offline', () => {
    localStorage.setItem('aced-me:u1', JSON.stringify({ uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: { employee: true } }));
    setOnLine(false);
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => { vi.advanceTimersByTime(2900); });
    expect(text('status')).toBe('loading');
    act(() => { vi.advanceTimersByTime(200); });
    expect(text('status')).toBe('ready');
    expect(text('offline')).toBe('true');
    expect(text('name')).toBe('Ada Obi');
    // Back online, the database answers: the live profile replaces the cache.
    act(() => h.meCb!({ ...me, firstName: 'Adaeze' }));
    expect(text('offline')).toBe('false');
    expect(text('name')).toBe('Adaeze Obi');
  });

  it('offline with no cached profile: a plain offline status, not endless loading', () => {
    setOnLine(false);
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => { vi.advanceTimersByTime(3100); });
    expect(text('status')).toBe('offline');
    act(() => h.meCb!(me));
    expect(text('status')).toBe('ready');
  });

  it('signal bars but no data: ready from the cache after 3 s, though the phone says it is online', () => {
    localStorage.setItem('aced-me:u1', JSON.stringify({ uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: {} }));
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => { vi.advanceTimersByTime(3100); });
    expect(text('status')).toBe('ready');
    expect(text('offline')).toBe('true');
    act(() => h.meCb!(me));
    expect(text('offline')).toBe('false');
  });

  it('online but slow with nothing cached: keeps loading, then says offline if the network drops', () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => { vi.advanceTimersByTime(5000); });
    expect(text('status')).toBe('loading');
    setOnLine(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(text('status')).toBe('offline');
  });

  it('sign-in itself stuck on a dead connection: shows the last signed-in person, with no flash of Loading after', () => {
    const first = render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => h.meCb!(me));
    first.unmount(); // app closed

    render(<AuthProvider><Probe /></AuthProvider>); // reopened: Firebase has not said who is signed in
    act(() => { vi.advanceTimersByTime(3100); });
    expect(text('status')).toBe('ready');
    expect(text('offline')).toBe('true');
    expect(text('name')).toBe('Ada Obi');
    signInAs('u1');
    expect(text('status')).toBe('ready');
    act(() => h.meCb!(me));
    expect(text('offline')).toBe('false');
  });

  it('after a sign-out nobody is shown while sign-in is stuck', () => {
    const first = render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => h.meCb!(me));
    act(() => h.authCb!(null));
    first.unmount();

    render(<AuthProvider><Probe /></AuthProvider>);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(text('status')).toBe('loading');
    expect(text('name')).toBe('');
  });

  it('a different person signing in replaces the one shown from the cache', () => {
    localStorage.setItem('aced-last-uid', 'u1');
    localStorage.setItem('aced-me:u1', JSON.stringify({ uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: {} }));
    render(<AuthProvider><Probe /></AuthProvider>);
    act(() => { vi.advanceTimersByTime(3100); });
    expect(text('name')).toBe('Ada Obi');
    signInAs('u2');
    expect(text('status')).toBe('loading');
    expect(text('name')).toBe('');
  });

  it("never shows another person's cached profile", () => {
    localStorage.setItem('aced-me:u2', JSON.stringify({ uid: 'u2', firstName: 'Bo', lastName: 'Ade', roles: {} }));
    setOnLine(false);
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => { vi.advanceTimersByTime(3100); });
    expect(text('status')).toBe('offline');
    expect(text('name')).toBe('');
  });
});

describe('sign-out on a shared phone', () => {
  async function signedIn() {
    render(<AuthProvider><Probe /></AuthProvider>);
    signInAs('u1');
    act(() => h.meCb!(me));
    localStorage.setItem('aced-today:u1', JSON.stringify({ date: '2026-12-21', rec: null }));
    localStorage.setItem('aced-last-sync:u1', '1');
    localStorage.setItem('aced-device-id', 'dev');
  }
  const clickOut = () => act(async () => { screen.getByText('out').click(); await vi.runAllTimersAsync(); });

  it('nothing queued: signs out without asking and clears this person from the device', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    await signedIn();
    await clickOut();
    expect(confirm).not.toHaveBeenCalled();
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('aced-me:u1')).toBeNull();
    expect(localStorage.getItem('aced-today:u1')).toBeNull();
    expect(localStorage.getItem('aced-last-sync:u1')).toBeNull();
    expect(localStorage.getItem('aced-device-id')).toBe('dev');
  });

  it('a queued clock-in asks first; Cancel keeps the person signed in', async () => {
    h.pending = { in: true, out: true };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await signedIn();
    await clickOut();
    expect(confirm).toHaveBeenCalledWith("Your clock-in hasn't been sent yet. It will only be sent when you sign in again on this phone. Sign out anyway?");
    expect(h.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('aced-me:u1')).not.toBeNull();
  });

  it('only a queued clock-out uses the clock-out wording; OK signs out', async () => {
    h.pending = { in: false, out: true };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await signedIn();
    await clickOut();
    expect(confirm).toHaveBeenCalledWith("Your clock-out hasn't been sent yet. It will only be sent when you sign in again on this phone. Sign out anyway?");
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('aced-me:u1')).toBeNull();
  });
});
