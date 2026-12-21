import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AttendanceRecord, AttendanceSettings, Employee } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({
  record: { rec: null as AttendanceRecord | null, loading: false },
  settings: null as unknown as { settings: AttendanceSettings; known: boolean },
  conn: 'online' as 'online' | 'offline',
  getIdToken: null as unknown as () => Promise<string>,
  pending: { in: false, out: false },
  queueListeners: new Set<() => void>(),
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
    hasPendingClock: async (_uid: string, a: 'in' | 'out') => h.pending[a],
    subscribeClockQueue: (cb: () => void) => { h.queueListeners.add(cb); return () => { h.queueListeners.delete(cb); }; },
    queueClock: vi.fn(async (_uid: string, a: 'in' | 'out') => { h.pending[a] = true; changed(); return { msg: actual.QUEUED[a], tone: 'info' as const }; }),
    retryQueuedClock: vi.fn(async (_uid: string, a: 'in' | 'out') => ({ msg: actual.QUEUED[a], tone: 'info' as const })),
  };
});

import { ClockCard } from './ClockCard';
import { QUEUED, queueClock } from '@/data/clockQueue';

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

const tapClockIn = () => userEvent.click(screen.getByRole('button', { name: 'Clock In' }));

describe('ClockCard offline clock-in', () => {
  it('an expired token that cannot refresh offline (auth/network-request-failed) queues the tap', async () => {
    h.getIdToken = netFail;
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await screen.findByText(QUEUED.in)).toBeTruthy();
    expect(screen.queryByText('Could not clock in. Try again.')).toBeNull();
  });

  it('with the browser offline the tap is queued at once, without trying the server', async () => {
    const getIdToken = vi.fn(async () => 'tok');
    h.getIdToken = getIdToken;
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledTimes(1));
    expect(getIdToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('geofence on (cached settings) and no position: shows the location message, queues nothing', async () => {
    h.settings = { settings: { ...DEFAULT_SETTINGS, geofence: OFFICE }, known: true };
    h.getPosition = () => Promise.reject(new Error('denied'));
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    expect(await screen.findByText(/Location is required to clock in at the office/)).toBeTruthy();
    expect(queueClock).not.toHaveBeenCalled();
  });

  it('geofence on and on site: the queued tap carries the position', async () => {
    h.settings = { settings: { ...DEFAULT_SETTINGS, geofence: OFFICE }, known: true };
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office', position: { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 } }));
  });

  it('settings unknown: still tries for a position and includes it', async () => {
    h.settings = { settings: DEFAULT_SETTINGS, known: false };
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office', position: { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 } }));
  });

  it('settings unknown and no position: queued without one (the server decides)', async () => {
    h.settings = { settings: DEFAULT_SETTINGS, known: false };
    h.getPosition = () => Promise.reject(new Error('timeout'));
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
  });

  it('geofence known off: no position is asked for', async () => {
    const getPosition = vi.fn(h.getPosition);
    h.getPosition = getPosition;
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    await waitFor(() => expect(queueClock).toHaveBeenCalledWith('u1', 'in', { location: 'office' }));
    expect(getPosition).not.toHaveBeenCalled();
  });
});

describe("ClockCard today's record offline", () => {
  const clockedIn: AttendanceRecord = { clockIn: '08:05', clockOut: null, workLocation: 'office', source: 'self' };

  it('the live record is cached for today', () => {
    h.record = { rec: clockedIn, loading: false };
    render(<ClockCard me={me} staff={[]} />);
    expect(JSON.parse(localStorage.getItem('aced-today:u1')!)).toEqual({ date: TODAY, rec: clockedIn });
  });

  it('online and still loading: says so', () => {
    h.record = { rec: null, loading: true };
    render(<ClockCard me={me} staff={[]} />);
    expect(screen.getByText('Loading your day…')).toBeTruthy();
  });

  it('a silent connection that still counts as online: Clock In shows after 3 s', () => {
    vi.useRealTimers(); // the file fakes only Date; this test needs the timers too
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T07:30:00Z`));
    h.record = { rec: null, loading: true };
    render(<ClockCard me={me} staff={[]} />);
    act(() => { vi.advanceTimersByTime(2900); });
    expect(screen.queryByRole('button', { name: 'Clock In' })).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeTruthy();
  });

  it('offline and still loading: uses the cached record', () => {
    localStorage.setItem('aced-today:u1', JSON.stringify({ date: TODAY, rec: clockedIn }));
    h.record = { rec: null, loading: true };
    h.conn = 'offline';
    render(<ClockCard me={me} staff={[]} />);
    expect(screen.queryByText('Loading your day…')).toBeNull();
    expect(screen.getByText(/Clocked in at/)).toBeTruthy();
  });

  it("offline, still loading, nothing cached (or yesterday's): shows Clock In", () => {
    localStorage.setItem('aced-today:u1', JSON.stringify({ date: '2026-12-18', rec: clockedIn }));
    h.record = { rec: null, loading: true };
    h.conn = 'offline';
    render(<ClockCard me={me} staff={[]} />);
    expect(screen.getByRole('button', { name: 'Clock In' })).toBeTruthy();
  });
});

describe('ClockCard queued message', () => {
  it('the "No signal" message goes once the queue is sent', async () => {
    setOnLine(false);
    render(<ClockCard me={me} staff={[]} />);
    await tapClockIn();
    expect(await screen.findByText(QUEUED.in)).toBeTruthy();
    // Back online, the queue sends it in the background.
    h.pending = { in: false, out: false };
    act(() => h.queueListeners.forEach((cb) => cb()));
    await waitFor(() => expect(screen.queryByText(QUEUED.in)).toBeNull());
  });
});
