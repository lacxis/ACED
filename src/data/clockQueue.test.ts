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
const nextMs = () => new Promise((r) => setTimeout(r, 2));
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
    await nextMs(); // a later device time, so the order is not left to the id tie-break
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
    const send = vi.fn(async () => { throw new ServerError('not_working_day'); });
    const r = await q.flushClockQueue('uA', send);
    expect(r.sent).toBe(0);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].message).toBe("Today isn't a working day.");
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('server error keeps item and counts a try', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    await nextMs(); // a later device time, so the order is not left to the id tie-break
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
    expect(localStorage.getItem('aced-last-sync:uA')).toBe(String(1_000_000_000_000));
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
    await vi.waitFor(() => expect(localStorage.getItem('aced-last-sync:uA')).not.toBeNull());
    await q.enqueueClock('uA', 'out', {});
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('Your offline clock-out was sent.', 'info'));
    stop();
    await q.enqueueClock('uA', 'in', { location: 'office' });
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 30));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("on start, other people's past-day items lose their position but are kept", async () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2025-03-05T09:00:00Z'));
    const oldB = await q.enqueueClock('uB', 'in', { location: 'office', position: { lat: 6.5, lng: 3.3 } });
    const oldA = await q.enqueueClock('uA', 'in', { location: 'office', position: { lat: 6.6, lng: 3.4 } });
    spy.mockRestore();
    const todayC = await q.enqueueClock('uC', 'in', { location: 'office', position: { lat: 6.7, lng: 3.5 } });
    const send = vi.fn(async () => { throw new ServerError('offline'); });
    const stop = q.startClockQueue('uA', { send, sync: vi.fn(async () => ({})), notify: vi.fn() });
    await vi.waitFor(async () => {
      const items = await q.pendingClocks();
      expect(items.find((i) => i.id === oldB.id)?.body.position).toBeUndefined();
      expect(items.find((i) => i.id === oldA.id)).toBeUndefined();
    });
    stop();
    const left = await q.pendingClocks();
    const b = left.find((i) => i.id === oldB.id)!;
    expect(b.body).toMatchObject({ action: 'in', location: 'office', offline: { deviceTime: oldB.deviceTime } });
    expect(left.find((i) => i.id === todayC.id)?.body.position).toEqual({ lat: 6.7, lng: 3.5 }); // today's: untouched
    expect(left.find((i) => i.id === oldA.id)).toBeUndefined(); // the signed-in person's own past-day item is dropped as before
  });

  it('a queued clock from an earlier day is dropped, not sent as today', async () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2025-03-05T09:00:00Z'));
    await q.enqueueClock('uA', 'in', { location: 'office' });
    spy.mockReturnValue(Date.parse('2025-03-05T17:00:00Z'));
    await q.enqueueClock('uA', 'out', {});
    spy.mockRestore();
    const send = ok();
    const r = await q.flushClockQueue('uA', send);
    expect(send).not.toHaveBeenCalled();
    expect(r.failed.map((f) => f.message)).toEqual([
      "Your offline clock-in from 5 Mar couldn't be sent because the day has ended. Ask your line manager for a time fix.",
      "Your offline clock-out from 5 Mar couldn't be sent because the day has ended. Ask your line manager for a time fix.",
    ]);
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('two tabs flushing at once send once (Web Locks)', async () => {
    let tail: Promise<unknown> = Promise.resolve();
    const locks = { request: (_name: string, fn: () => Promise<unknown>) => { const r = tail.then(fn); tail = r.catch(() => undefined); return r; } };
    vi.stubGlobal('navigator', { locks });
    await q.enqueueClock('uA', 'in', { location: 'office' });
    vi.resetModules();
    const tabA: QueueModule = await import('./clockQueue');
    vi.resetModules();
    const tabB: QueueModule = await import('./clockQueue');
    const send = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); return {}; });
    const [a, b] = await Promise.all([tabA.flushClockQueue('uA', send), tabB.flushClockQueue('uA', send)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(a.sent + b.sent).toBe(1);
  });

  it('already clocked in on a queued clock-in counts as sent', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const send = vi.fn(async () => { throw new ServerError('already_clocked_in'); });
    const r = await q.flushClockQueue('uA', send);
    expect(r).toEqual({ sent: 1, sentActions: ['in'], failed: [] });
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('already clocked out on a queued clock-out counts as sent', async () => {
    await q.enqueueClock('uA', 'out', {});
    const r = await q.flushClockQueue('uA', vi.fn(async () => { throw new ServerError('already_clocked_out'); }));
    expect(q.describeFlush(r)).toEqual({ msg: 'Your offline clock-out was sent.', tone: 'info' });
    expect(await q.pendingClocks()).toEqual([]);
  });

  it('data coming back flushes even when the phone never said it was offline', async () => {
    let connected: (c: boolean) => void = () => {};
    const left = vi.fn();
    const send = ok();
    const stop = q.startClockQueue('uA', {
      send, sync: vi.fn(async () => ({ serverTime: 0 })), notify: vi.fn(),
      subscribeConnected: (cb) => { connected = cb; return left; },
    });
    await q.flushClockQueue('uA', send);
    await q.enqueueClock('uA', 'in', { location: 'office' });
    connected(false);
    await q.flushClockQueue('nobody', send);
    expect(send).not.toHaveBeenCalled();
    connected(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    stop();
    expect(left).toHaveBeenCalledTimes(1);
  });

  it('rate limited keeps item and counts a try', async () => {
    await q.enqueueClock('uA', 'in', { location: 'office' });
    const r = await q.flushClockQueue('uA', vi.fn(async () => { throw new ServerError('rate_limited'); }));
    expect(r.failed).toEqual([]);
    expect((await q.pendingClocks()).map((i) => i.tries)).toEqual([1]);
  });

  it('one combined message per flush, failures first', () => {
    const item = { id: 'x', uid: 'uA', action: 'in' as const, deviceTime: 0, body: {}, tries: 0 };
    expect(q.describeFlush({ sent: 2, sentActions: ['in', 'out'], failed: [] })).toEqual({ msg: 'Your offline clock-in and clock-out were sent.', tone: 'info' });
    expect(q.describeFlush({ sent: 1, sentActions: ['out'], failed: [] })).toEqual({ msg: 'Your offline clock-out was sent.', tone: 'info' });
    expect(q.describeFlush({ sent: 1, sentActions: ['in'], failed: [{ item, message: 'Nope.' }] })).toEqual({ msg: 'Nope.', tone: 'error' });
    expect(q.describeFlush({ sent: 0, sentActions: [], failed: [] })).toBeNull();
  });

  it('a tap while a clock is queued re-sends the queue instead of a fresh clock', async () => {
    expect(await q.hasPendingClock('uA', 'in')).toBe(false);
    expect(await q.queueClock('uA', 'in', { location: 'office' })).toEqual({ msg: "No signal. Your clock-in is saved and will be sent when you're back online.", tone: 'info' });
    expect(await q.hasPendingClock('uA', 'in')).toBe(true);
    expect(await q.hasPendingClock('uB', 'in')).toBe(false);
    const still = await q.retryQueuedClock('uA', 'in', vi.fn(async () => { throw new ServerError('offline'); }));
    expect(still).toEqual({ msg: "No signal. Your clock-in is saved and will be sent when you're back online.", tone: 'info' });
    const send = ok();
    expect(await q.retryQueuedClock('uA', 'in', send)).toEqual({ msg: 'Your offline clock-in was sent.', tone: 'info' });
    expect((send.mock.calls[0] as unknown as [string, any])[1].offline.deviceTime).toBeLessThanOrEqual(Date.now());
    expect(await q.hasPendingClock('uA', 'in')).toBe(false);
  });

  it('queue change listeners hear enqueue and flush', async () => {
    const cb = vi.fn();
    const unsub = q.subscribeClockQueue(cb);
    await q.enqueueClock('uA', 'in', { location: 'office' });
    expect(cb).toHaveBeenCalledTimes(1);
    await q.flushClockQueue('uA', ok());
    expect(cb).toHaveBeenCalledTimes(2);
    unsub();
  });

  it('says so when the browser cannot save the clock', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('no idb'); } });
    vi.resetModules();
    const noIdb: QueueModule = await import('./clockQueue');
    expect(await noIdb.queueClock('uA', 'out', {})).toEqual({ msg: "No signal, and this browser can't save your clock-out. Try again when you're back online.", tone: 'error' });
    expect(await noIdb.hasPendingClock('uA', 'out')).toBe(false);
  });

  it('coming back into view flushes', async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    vi.stubGlobal('document', doc);
    const send = ok();
    const stop = q.startClockQueue('uA', { send, sync: vi.fn(async () => ({ serverTime: 0 })), notify: vi.fn() });
    await vi.waitFor(() => expect(localStorage.getItem('aced-last-sync:uA')).not.toBeNull());
    await q.enqueueClock('uA', 'in', { location: 'office' });
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    stop();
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
