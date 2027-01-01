import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtl, screen, cleanup, act, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AttendanceRecord, AttendanceSettings, Employee } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({
  record: { rec: null as AttendanceRecord | null, loading: false },
  settings: null as unknown as { settings: AttendanceSettings; known: boolean },
  conn: 'online' as 'online' | 'offline',
  getIdToken: null as unknown as () => Promise<string>,
  pending: { in: false, out: false },
  queueListeners: new Set<() => void>(),
  fixes: [] as unknown[], history: [] as unknown[],
  getPosition: null as unknown as () => Promise<{ lat: number; lng: number; accuracy?: number }>,
}));

vi.mock('@/firebase/config', () => ({ auth: { get currentUser() { return { uid: 'u1', getIdToken: () => h.getIdToken() }; } }, db: {} }));
vi.mock('firebase/database', () => ({
  ref: vi.fn(), onValue: vi.fn(() => () => {}), get: vi.fn(), set: vi.fn(), update: vi.fn(), push: vi.fn(), child: vi.fn(),
  query: vi.fn(), orderByChild: vi.fn(), limitToLast: vi.fn(),
}));
vi.mock('@/services/hooks', () => ({
  useRecord: () => h.record,
  useSettingsState: () => h.settings,
  useSettings: () => h.settings.settings,
  useClients: () => [],
  useMyEarlyOut: () => null,
  useMyCorrections: () => ({ corrections: h.fixes, loading: false }), useHistory: () => ({ history: h.history, loading: false, reload: () => {} }),
  useMyLeaves: () => ({ leaves: [], loading: false }),
}));
vi.mock('@/data/connection', () => ({ useConnection: () => h.conn }));
vi.mock('@/services/notify', () => ({ notifyApprovers: vi.fn() }));
vi.mock('@/domain/geo', async (orig) => ({ ...(await orig<typeof import('@/domain/geo')>()), getPosition: () => h.getPosition() }));
vi.mock('@/data/clockQueue', async (orig) => {
  const actual = await orig<typeof import('@/data/clockQueue')>();
  const changed = () => h.queueListeners.forEach((cb) => cb());
  return {
    ...actual,
    pendingTimes: async () => ({ ...(h.pending.in ? { in: Date.now() } : {}), ...(h.pending.out ? { out: Date.now() } : {}) }),
    hasPendingClock: async (_uid: string, a: 'in' | 'out') => h.pending[a],
    subscribeClockQueue: (cb: () => void) => { h.queueListeners.add(cb); return () => { h.queueListeners.delete(cb); }; },
    queueClock: vi.fn(async (_uid: string, a: 'in' | 'out') => { h.pending[a] = true; changed(); return { msg: actual.QUEUED[a], tone: 'info' as const }; }),
    retryQueuedClock: vi.fn(async (_uid: string, a: 'in' | 'out') => ({ msg: actual.QUEUED[a], tone: 'info' as const })),
  };
});

import { TodayPage } from './TodayPage';
import { queueClock } from '@/data/clockQueue';

const render = () => rtl(<MemoryRouter><TodayPage me={me} staff={[]} /></MemoryRouter>);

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

const me: Employee = { uid: 'u1', firstName: 'Ada', lastName: 'Obi', email: '', department: '', position: '', roles: { employee: true } };
const TODAY = '2026-12-21'; // a Monday: an office working day in the default settings
const OFFICE = { enabled: true, lat: 6.5244, lng: 3.3792, radiusM: 500, label: 'the office' };
const fetchMock = vi.fn();
const netFail = () => Promise.reject(Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' }));

beforeEach(() => {
  h.fixes = []; h.history = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T07:30:00Z`)); // 08:30 in Lagos
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.mocked(queueClock).mockClear();
  h.record = { rec: null, loading: false };
  h.settings = { settings: DEFAULT_SETTINGS, known: true };
  h.conn = 'online';
  h.getIdToken = async () => 'tok';
  h.pending = { in: false, out: false };
  h.queueListeners.clear();
  h.getPosition = async () => ({ lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 });
  setOnLine(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setOnLine(true);
});

const ring = (name = /Hold to clock in/) => screen.getByRole('button', { name });
/** Press the ring for its full 0.8 s. */
async function hold(name?: RegExp) {
  fireEvent.pointerDown(ring(name));
  await act(() => new Promise((r) => { setTimeout(r, 850); }));
}
const SAVED = 'Your 8:30 clock-in isn’t sent yet';

describe('Today: offline clock-in', () => {
  it('an expired token that cannot refresh offline (auth/network-request-failed) queues the tap', async () => {
    h.getIdToken = netFail;
    h.conn = 'offline';
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(screen.queryByText('Could not clock in. Try again.')).toBeNull();
  });

  it('with the browser offline the tap is queued at once, without trying the server', async () => {
    const getIdToken = vi.fn(async () => 'tok');
    h.getIdToken = getIdToken;
    setOnLine(false);
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledTimes(1));
    expect(getIdToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('geofence on (cached settings) and no position: shows the location message, queues nothing', async () => {
    h.settings = { settings: { ...DEFAULT_SETTINGS, geofence: OFFICE }, known: true };
    h.getPosition = () => Promise.reject(new Error('denied'));
    setOnLine(false);
    render();
    await hold();
    expect(await screen.findByText(/Office clock-in needs your location/)).toBeTruthy();
    expect(queueClock).not.toHaveBeenCalled();
  });

  it('geofence on and on site: the queued tap carries the position', async () => {
    h.settings = { settings: { ...DEFAULT_SETTINGS, geofence: OFFICE }, known: true };
    setOnLine(false);
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office', position: { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 } }));
  });

  it('settings unknown: still tries for a position and includes it', async () => {
    h.settings = { settings: DEFAULT_SETTINGS, known: false };
    setOnLine(false);
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office', position: { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 } }));
  });

  it('settings unknown and no position: queued without one (the server decides)', async () => {
    h.settings = { settings: DEFAULT_SETTINGS, known: false };
    h.getPosition = () => Promise.reject(new Error('timeout'));
    setOnLine(false);
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
  });

  it('geofence known off: no position is asked for', async () => {
    const getPosition = vi.fn(h.getPosition);
    h.getPosition = getPosition;
    setOnLine(false);
    render();
    await hold();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
    expect(getPosition).not.toHaveBeenCalled();
  });
});

describe("Today: today's record offline", () => {
  const clockedIn: AttendanceRecord = { clockIn: '08:05', clockOut: null, workLocation: 'office', source: 'self' };

  it('the live record is cached for today', () => {
    h.record = { rec: clockedIn, loading: false };
    render();
    expect(JSON.parse(localStorage.getItem('aced-today:u1')!)).toEqual({ date: TODAY, rec: clockedIn });
  });

  it('online and still loading: says so', () => {
    h.record = { rec: null, loading: true };
    render();
    expect(screen.getByText('Loading your day…')).toBeTruthy();
  });

  it('a silent connection that still counts as online: Clock In shows after 3 s', () => {
    vi.useRealTimers(); // the file fakes only Date; this test needs the timers too
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T07:30:00Z`));
    h.record = { rec: null, loading: true };
    render();
    act(() => { vi.advanceTimersByTime(2900); });
    expect(screen.queryByRole('button', { name: /Hold to clock in/ })).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(ring()).toBeTruthy();
  });

  it('offline and still loading: uses the cached record', () => {
    localStorage.setItem('aced-today:u1', JSON.stringify({ date: TODAY, rec: clockedIn }));
    h.record = { rec: null, loading: true };
    h.conn = 'offline';
    render();
    expect(screen.queryByText('Loading your day…')).toBeNull();
    expect(screen.getByText('In at 8:05, on time')).toBeTruthy();
  });

  it("offline, still loading, nothing cached (or yesterday's): shows Clock In", () => {
    localStorage.setItem('aced-today:u1', JSON.stringify({ date: '2026-12-18', rec: clockedIn }));
    h.record = { rec: null, loading: true };
    h.conn = 'offline';
    render();
    expect(ring()).toBeTruthy();
  });
});

describe('Today: queued message', () => {
  it('the "No signal" message goes once the queue is sent', async () => {
    setOnLine(false);
    render();
    await hold();
    expect(await screen.findByText(SAVED)).toBeTruthy();
    // Back online, the queue sends it in the background.
    h.pending = { in: false, out: false };
    act(() => h.queueListeners.forEach((cb) => cb()));
    await waitFor(() => expect(screen.queryByText(SAVED)).toBeNull());
  });
});

describe('Today: the ring', () => {
  it('a short press does nothing but offers a plain button that clocks in', async () => {
    setOnLine(false);
    render();
    fireEvent.pointerDown(ring());
    fireEvent.pointerUp(ring());
    expect(queueClock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Clock in' }));
    await waitFor(() => expect(queueClock).toHaveBeenCalledTimes(1));
  });

  it('Space held for 0.8 s works like a finger; key repeat does not restart it', async () => {
    setOnLine(false);
    render();
    fireEvent.keyDown(ring(), { key: ' ' });
    fireEvent.keyDown(ring(), { key: ' ', repeat: true });
    await act(() => new Promise((r) => { setTimeout(r, 850); }));
    expect(queueClock).toHaveBeenCalledTimes(1);
  });

  it('a screen reader click, which cannot be held, offers the plain button', () => {
    render();
    fireEvent.click(ring(), { detail: 0 });
    expect(screen.getByRole('button', { name: 'Clock in' })).toBeTruthy();
  });

  it('shows why the server refused', async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ ok: false, error: 'not_working_day' }) });
    render();
    await hold();
    expect(await screen.findByText("Today isn't a working day.")).toBeTruthy();
  });

  it('before closing time, holding opens the early leave sheet instead of clocking out', async () => {
    h.record = { rec: { clockIn: '08:05', clockOut: null, workLocation: 'office', source: 'self' }, loading: false };
    render();
    await hold(/Hold to leave early/);
    expect(screen.getByRole('dialog', { name: 'Leave before 5:00 pm?' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('offline all day: a clock-out is saved behind the saved clock-in', async () => {
    h.pending = { in: true, out: false };
    h.conn = 'offline';
    setOnLine(false);
    vi.setSystemTime(new Date(`${TODAY}T16:04:00Z`));
    render();
    await screen.findByRole('button', { name: /Hold to clock out/ });
    await hold(/Hold to clock out/);
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'out', {}));
  });

  it("a clock whose day ended stays on screen until it is dismissed", async () => {
    localStorage.setItem('aced-missed:u1', JSON.stringify({ action: 'out', deviceTime: Date.parse('2026-12-18T16:04:00Z') }));
    render();
    expect(screen.getByText('Friday’s clock-out wasn’t sent')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask for a time fix, 5:04 pm' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(localStorage.getItem('aced-missed:u1')).toBeNull();
  });
});

describe('forgot to clock in', () => {
  it('offers to tell HR the real time, and a recent day left empty', async () => {
    h.history = ['2026-12-16', '2026-12-18'].map((date) => ({ date, rec: { clockIn: '08:00', clockOut: '17:00', workLocation: 'office', source: 'self' } })); // nothing on Thursday 17
    render();
    expect(await screen.findByRole('button', { name: 'Forgot to clock in?' })).toBeTruthy();
    expect(screen.getByText(/Nothing recorded on Thursday/)).toBeTruthy();
  });
});
