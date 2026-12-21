import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/firebase/config', () => ({ auth: { currentUser: null }, db: {} }));

type QueueModule = typeof import('./clockQueue');
type ApiModule = typeof import('@/services/api');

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

let q: QueueModule;
let ServerError: ApiModule['ServerError'];
const ok = () => vi.fn(async () => ({ date: '2026-12-21', time: '07:58', flagged: false }));

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('window', new EventTarget());
  vi.resetModules();
  q = await import('./clockQueue');
  ({ ServerError } = await import('@/services/api')); // same module instance the queue sees
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('clock queue', () => {
  it('queued clock-in survives reload and is sent on start', async () => {
    const item = await q.enqueueClock('uA', 'in', { location: 'office', position: { lat: 6.43, lng: 3.42 } });
    vi.resetModules(); // app closed and reopened: fresh module state, same IndexedDB
    const fresh: QueueModule = await import('./clockQueue');
    const send = ok();
    const notify = vi.fn();
    const stop = fresh.startClockQueue('uA', { send, sync: vi.fn(async () => ({ serverTime: 0 })), notify });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('Your offline clock-in was sent.', 'info'));
    stop();
    expect(send).toHaveBeenCalledTimes(1);
    const [fn, body] = send.mock.calls[0] as unknown as [string, any];
    expect(fn).toBe('clock');
    expect(body).toMatchObject({ action: 'in', location: 'office', position: { lat: 6.43, lng: 3.42 }, offline: { deviceTime: item.deviceTime } });
    expect(body.deviceId).toBe((await import('./deviceId')).getDeviceId());
    expect(await fresh.pendingClocks()).toEqual([]);
  });

  it('double enqueue sends once', async () => {
    const [a, b] = await Promise.all([q.enqueueClock('uA', 'in', { location: 'office' }), q.enqueueClock('uA', 'in', { location: 'office' })]);
    const c = await q.enqueueClock('uA', 'in', { location: 'office' });
    expect(b.id).toBe(a.id);
    expect(c.id).toBe(a.id);
    const send = ok();
    const r = await q.flushClockQueue('uA', send);
    expect(r.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('concurrent flush sends once', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const send = ok();
    const [r1, r2] = await Promise.all([q.flushClockQueue('uA', send), q.flushClockQueue('uA', send)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(r1.sent + r2.sent).toBe(1);
  });

  it('offline error keeps item', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    await q.enqueueClock('uA', 'out', {});
    const send = vi.fn(async () => { throw new ServerError('offline'); });
    const r = await q.flushClockQueue('uA', send);
    expect(r).toMatchObject({ sent: 0, failed: [] });
    expect(send).toHaveBeenCalledTimes(1); // stopped at the clock-in; the clock-out was not tried before it
    const left = await q.pendingClocks();
    expect(left.map((i) => i.action)).toEqual(['in', 'out']);
    expect(left[0].tries).toBe(1);
  });

  it('server refusal drops item and reports message', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const send = vi.fn(async () => { throw new ServerError('already_clocked_in'); });
    const r = await q.flushClockQueue('uA', send);
    expect(r.sent).toBe(0);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].message).toBe("You're already clocked in.");
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('server error keeps item and counts a try', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    await q.enqueueClock('uA', 'out', {});
    const send = vi.fn(async () => { throw new ServerError('server'); });
    const r = await q.flushClockQueue('uA', send);
    expect(r).toMatchObject({ sent: 0, failed: [] });
    expect(send).toHaveBeenCalledTimes(1); // stopped: no hammering, the clock-out waits
    const left = await q.pendingClocks();
    expect(left.map((i) => [i.action, i.tries])).toEqual([['in', 1], ['out', 0]]);
    for (let i = 0; i < 18; i++) await q.flushClockQueue('uA', send);
    const last = await q.flushClockQueue('uA', send);
    expect(last.failed).toHaveLength(1);
    expect(last.failed[0].item.tries).toBe(20);
    expect(last.failed[0].message).toBe('Something went wrong. Try again.');
  });

  it('drops an item after 20 tries and reports it', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const send = vi.fn(async () => { throw new ServerError('offline'); });
    for (let i = 0; i < 19; i++) expect((await q.flushClockQueue('uA', send)).failed).toEqual([]);
    const r = await q.flushClockQueue('uA', send);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].item.tries).toBe(20);
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('item queued by one user is never sent while another is signed in', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const b = await q.enqueueClock('uB', 'in', { location: 'office' });
    expect(b.uid).toBe('uB');
    const send = ok();
    const r = await q.flushClockQueue('uB', send);
    expect(r.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    const left = await q.pendingClocks();
    expect(left.map((i) => [i.uid, i.tries])).toEqual([['uA', 0]]);
    await q.flushClockQueue('uA', send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('sync throttled to once per 10 minutes', async () => {
    let t = 1_000_000_000_000;
    const sync = vi.fn(async () => ({ serverTime: t }));
    const opts = { send: ok(), sync, notify: vi.fn(), now: () => t };
    await q.syncAndFlush('uA', opts);
    await q.syncAndFlush('uA', opts);
    t += 9 * 60_000;
    await q.syncAndFlush('uA', opts);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('aced-last-sync')).toBe(String(1_000_000_000_000));
    t += 60_000;
    await q.syncAndFlush('uA', opts);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('queued items are sent before the clock is re-synced', async () => {
    // A sync after reconnecting would postdate the queued device time and make the server distrust it.
    const order: string[] = [];
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const send = vi.fn(async () => { order.push('send'); return {}; });
    const sync = vi.fn(async () => { order.push('sync'); return { serverTime: 0 }; });
    await q.syncAndFlush('uA', { send, sync, notify: vi.fn() });
    expect(order).toEqual(['send', 'sync']);
  });

  it('online event syncs and flushes; teardown stops listening', async () => {
    const send = ok();
    const notify = vi.fn();
    const stop = q.startClockQueue('uA', { send, sync: vi.fn(async () => ({ serverTime: 0 })), notify });
    await vi.waitFor(() => expect(localStorage.getItem('aced-last-sync')).not.toBeNull());
    await q.enqueueClock('uA', 'out', {});
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('Your offline clock-out was sent.', 'info'));
    stop();
    await q.enqueueClock('uA', 'in', { location: 'office' });
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 30));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('device id is stable and valid', async () => {
    const { getDeviceId } = await import('./deviceId');
    const id = getDeviceId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(getDeviceId()).toBe(id);
    expect(localStorage.getItem('aced-device-id')).toBe(id);
    vi.resetModules();
    expect((await import('./deviceId')).getDeviceId()).toBe(id);
  });
});
