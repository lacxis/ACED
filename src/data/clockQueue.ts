import { callServer, messageFor, ServerError, type ServerFn } from '@/services/api';
import { syncClock } from '@/services/db';
import { businessDate } from '@/domain/time';
import { getDeviceId } from './deviceId';
import { lastSyncKey } from './offlineCache';

/**
 * Offline clock-in queue. A clock tapped with no signal is kept in IndexedDB with its device time
 * and sent later through the normal `clock` server function, which decides whether to trust the time.
 * A queued clock belongs to the person who tapped: it is only ever sent while that person is signed in.
 */
export type QueuedClock = {
  id: string;
  uid: string;
  action: 'in' | 'out';
  deviceTime: number;
  body: Record<string, unknown>;
  tries: number;
};

export type FlushResult = {
  sent: number;
  /** Actions sent, in order, so the toast can say clock-in or clock-out. */
  sentActions: QueuedClock['action'][];
  failed: { item: QueuedClock; message: string }[];
};

type Send = (fn: ServerFn, body: unknown) => Promise<unknown>;

const DB_NAME = 'aced';
const STORE = 'clockQueue';
const MAX_TRIES = 20;
const LOCK_NAME = 'aced-clock-queue';
const SYNC_EVERY_MS = 10 * 60_000;

const SENT: Record<QueuedClock['action'], string> = {
  in: 'Your offline clock-in was sent.',
  out: 'Your offline clock-out was sent.',
};
const SENT_BOTH = 'Your offline clock-in and clock-out were sent.';
const WORD: Record<QueuedClock['action'], string> = { in: 'clock-in', out: 'clock-out' };

/** Shown when a clock is saved for later. */
export const QUEUED: Record<QueuedClock['action'], string> = {
  in: "No signal. Your clock-in is saved and will be sent when you're back online.",
  out: "No signal. Your clock-out is saved and will be sent when you're back online.",
};
/** Shown when there's no signal and the browser can't save (IndexedDB unavailable). */
export const NOT_SAVED: Record<QueuedClock['action'], string> = {
  in: "No signal, and this browser can't save your clock-in. Try again when you're back online.",
  out: "No signal, and this browser can't save your clock-out. Try again when you're back online.",
};
/** Codes that mean "try again later", not "the server refused". */
const TRANSIENT = new Set<string>(['offline', 'server', 'rate_limited']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;
const dayEnded = (item: QueuedClock) =>
  `Your offline ${WORD[item.action]} from ${dayLabel(businessDate(new Date(item.deviceTime)))} couldn't be sent because the day has ended. Ask your line manager for a time fix.`;

export type Outcome = { msg: string; tone: 'info' | 'error' };

const listeners = new Set<() => void>();
/** Called whenever this tab adds to or flushes the queue. Returns the unsubscribe. */
export function subscribeClockQueue(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
const changed = () => { for (const cb of listeners) cb(); };

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((err) => { dbPromise = null; throw err; });
  }
  return dbPromise;
}

/** Run `fn` in one transaction on the queue store; resolves with what `fn` set once the transaction commits. */
async function inStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore, set: (v: T) => void) => void): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let value: T;
    fn(tx.objectStore(STORE), (v) => { value = v; });
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const byOldest = (a: QueuedClock, b: QueuedClock) => a.deviceTime - b.deviceTime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Every queued clock on this device, oldest first (all users). */
export function pendingClocks(): Promise<QueuedClock[]> {
  return inStore<QueuedClock[]>('readonly', (store, set) => {
    const req = store.getAll();
    req.onsuccess = () => set((req.result as QueuedClock[]).sort(byOldest));
  });
}

const removeItem = (id: string) => inStore<void>('readwrite', (store) => { store.delete(id); });
const saveItem = (item: QueuedClock) => inStore<void>('readwrite', (store) => { store.put(item); });

function newItemId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Queue a clock for `uid`, stamped with the device time now. `body` is the rest of the clock input
 * (`{ location: 'office', position? }` for in, `{}` for out). If this person already has a pending
 * clock of this action for the same business date, that item is returned instead (a double tap queues once).
 */
export async function enqueueClock(uid: string, action: QueuedClock['action'], body: Record<string, unknown>): Promise<QueuedClock> {
  const deviceTime = Date.now();
  const day = businessDate(new Date(deviceTime));
  const deviceId = getDeviceId();
  return inStore<QueuedClock>('readwrite', (store, set) => {
    // One readwrite transaction for read + add, so concurrent enqueues are serialised and see each other.
    const req = store.getAll();
    req.onsuccess = () => {
      const dup = (req.result as QueuedClock[]).find(
        (i) => i.uid === uid && i.action === action && businessDate(new Date(i.deviceTime)) === day,
      );
      if (dup) { set(dup); return; }
      const item: QueuedClock = {
        id: newItemId(), uid, action, deviceTime, tries: 0,
        body: { ...body, action, offline: { deviceTime }, deviceId },
      };
      store.add(item);
      set(item);
    };
  }).finally(changed);
}

/** The real sender: refuses unless `uid` is the signed-in user at the moment of sending. */
const sendAs = (uid: string): Send => (fn, body) => callServer(fn, body, { uid });

let flushChain: Promise<unknown> = Promise.resolve();

/** Hold the cross-tab lock where the browser has one, so two open tabs never send the same item. */
function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  return locks?.request ? (locks.request(LOCK_NAME, fn) as Promise<T>) : fn();
}

/**
 * Send `uid`'s queued clocks, oldest first (so a clock-out never goes before its clock-in).
 * Single flight: a flush that starts while another runs (in this tab, or in another tab where the
 * browser has Web Locks) waits for it, then sees what is left. Other users' items are never touched.
 */
export function flushClockQueue(uid: string, send: Send = sendAs(uid)): Promise<FlushResult> {
  const run = flushChain.then(() => withQueueLock(() => flushNow(uid, send))).finally(changed);
  flushChain = run.catch(() => undefined);
  return run;
}

async function flushNow(uid: string, send: Send): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, sentActions: [], failed: [] };
  const today = businessDate(new Date());
  const mine = (await pendingClocks()).filter((i) => i.uid === uid);
  for (const item of mine) {
    if (businessDate(new Date(item.deviceTime)) !== today) {
      // The server would stamp it as today's clock: never send a past day's tap.
      await removeItem(item.id);
      saveMissed(item);
      result.failed.push({ item, message: dayEnded(item) });
      continue;
    }
    try {
      await send('clock', item.body);
      await delivered(item, result);
    } catch (err) {
      const code = err instanceof ServerError ? err.code : null;
      if (code === 'unauthenticated') break; // not this person's session right now: keep everything, untried
      if (code === (item.action === 'in' ? 'already_clocked_in' : 'already_clocked_out')) {
        // An earlier, interrupted send of this item already landed (or the person is clocked in/out): done.
        await delivered(item, result);
        continue;
      }
      if (code && !TRANSIENT.has(code)) {
        // The server answered and refused: retrying will not help.
        await removeItem(item.id);
        result.failed.push({ item, message: messageFor(code) });
        continue;
      }
      const tried = { ...item, tries: item.tries + 1 };
      if (tried.tries >= MAX_TRIES) {
        await removeItem(item.id);
        result.failed.push({ item: tried, message: messageFor(code ?? 'server') });
      } else {
        await saveItem(tried);
      }
      break; // no connection, server fault or rate limit: stop, later items wait behind this one
    }
  }
  return result;
}

async function delivered(item: QueuedClock, result: FlushResult) {
  await removeItem(item.id);
  result.sent += 1;
  result.sentActions.push(item.action);
}

/** One message for a flush: failures first, else what was sent; null when nothing happened. */
export function describeFlush(r: FlushResult): Outcome | null {
  if (r.failed.length) return { msg: [...new Set(r.failed.map((f) => f.message))].join(' '), tone: 'error' };
  const acts = new Set(r.sentActions);
  if (acts.has('in') && acts.has('out')) return { msg: SENT_BOTH, tone: 'info' };
  if (acts.has('in')) return { msg: SENT.in, tone: 'info' };
  if (acts.has('out')) return { msg: SENT.out, tone: 'info' };
  return null;
}

/** `uid`'s queued clocks on this device, by action, as device times (empty if storage is unavailable). */
export async function pendingTimes(uid: string): Promise<{ in?: number; out?: number }> {
  const out: { in?: number; out?: number } = {};
  try { for (const i of await pendingClocks()) if (i.uid === uid) out[i.action] ??= i.deviceTime; } catch { /* no storage */ }
  return out;
}

/** A clock that was dropped because its day ended before it could be sent. Kept until the person deals with it. */
export type MissedClock = { action: QueuedClock['action']; deviceTime: number };
const missedKey = (uid: string) => `aced-missed:${uid}`;
export function missedClock(uid: string): MissedClock | null {
  try {
    const v = JSON.parse(localStorage.getItem(missedKey(uid)) ?? 'null') as MissedClock | null;
    return v && (v.action === 'in' || v.action === 'out') && Number.isFinite(v.deviceTime) ? v : null;
  } catch { return null; }
}
export function clearMissedClock(uid: string) {
  try { localStorage.removeItem(missedKey(uid)); } catch { /* storage blocked */ }
  changed();
}
function saveMissed(item: QueuedClock) {
  try { localStorage.setItem(missedKey(item.uid), JSON.stringify({ action: item.action, deviceTime: item.deviceTime })); } catch { /* storage blocked */ }
}

/** Whether `uid` has a queued clock of this action on this device (false if storage is unavailable). */
export async function hasPendingClock(uid: string, action: QueuedClock['action']): Promise<boolean> {
  try { return (await pendingClocks()).some((i) => i.uid === uid && i.action === action); }
  catch { return false; }
}

/** A tap while a clock of this action is queued: send the queue instead of a fresh clock (keeps the saved time). */
export async function retryQueuedClock(uid: string, action: QueuedClock['action'], send?: Send): Promise<Outcome> {
  const r = await flushClockQueue(uid, send);
  const failed = r.failed.find((f) => f.item.action === action);
  if (failed) return { msg: failed.message, tone: 'error' };
  if (r.sentActions.includes(action)) return describeFlush({ ...r, failed: [] }) as Outcome;
  return { msg: QUEUED[action], tone: 'info' };
}

/** No signal on a tap: save the clock for later and say so (or say it couldn't be saved). */
export async function queueClock(uid: string, action: QueuedClock['action'], body: Record<string, unknown>): Promise<Outcome> {
  try {
    await enqueueClock(uid, action, body);
    return { msg: QUEUED[action], tone: 'info' };
  } catch {
    return { msg: NOT_SAVED[action], tone: 'error' };
  }
}

export type ClockQueueOptions = {
  notify: (msg: string, tone?: 'info' | 'error') => void;
  send?: Send;
  sync?: (deviceId: string) => Promise<unknown>;
  now?: () => number;
  /** Reports the database connection coming and going; the queue is sent each time it comes back. */
  subscribeConnected?: (cb: (connected: boolean) => void) => () => void;
};

function lastSync(uid: string): number {
  try { return Number(localStorage.getItem(lastSyncKey(uid))) || 0; } catch { return 0; }
}

/**
 * Flush `uid`'s queue and report the outcome, then record a clock sync (at most once per 10 minutes).
 * The sync comes after the flush, and only once nothing of this person's is still queued: the server
 * trusts an offline time only if it is at or after the last sync, so syncing first would distrust
 * every clock-in that waited in the queue.
 */
export async function syncAndFlush(uid: string, opts: ClockQueueOptions): Promise<void> {
  const { notify, send = sendAs(uid), sync = syncClock, now = Date.now } = opts;
  const outcome = describeFlush(await flushClockQueue(uid, send));
  if (outcome) notify(outcome.msg, outcome.tone);

  if ((await pendingClocks()).some((i) => i.uid === uid)) return;
  if (now() - lastSync(uid) < SYNC_EVERY_MS) return;
  try {
    await sync(getDeviceId());
    try { localStorage.setItem(lastSyncKey(uid), String(now())); } catch { /* storage blocked */ }
  } catch { /* offline or refused: try again next time */ }
}

/**
 * Shared phone: another person's item from an earlier day can never be sent (it is dropped with a
 * "day has ended" message when they next sign in), so it need not keep where they were. Strip the position, keep the item.
 */
export function stripOthersPastPositions(uid: string): Promise<void> {
  const today = businessDate(new Date());
  return inStore<void>('readwrite', (store) => {
    const req = store.getAll();
    req.onsuccess = () => {
      for (const item of req.result as QueuedClock[]) {
        if (item.uid === uid || businessDate(new Date(item.deviceTime)) === today || !('position' in item.body)) continue;
        const { position: _drop, ...body } = item.body;
        store.put({ ...item, body });
      }
    };
  });
}

/** Run the queue for the signed-in `uid`: now, on every `online` event, when
 * the database reconnects (a weak signal may never fire `online`) and when the app comes back into view. Returns the teardown. */
export function startClockQueue(uid: string, opts: ClockQueueOptions): () => void {
  let active = true;
  const notify: ClockQueueOptions['notify'] = (msg, tone) => { if (active) opts.notify(msg, tone); };
  const run = () => { void syncAndFlush(uid, { ...opts, notify }).catch(() => undefined); };
  const onVisible = () => { if (document.visibilityState === 'visible') run(); };
  const hasDoc = typeof document !== 'undefined';
  void stripOthersPastPositions(uid).catch(() => undefined);
  run();
  window.addEventListener('online', run);
  const stopConnected = opts.subscribeConnected?.((connected) => { if (connected) run(); });
  if (hasDoc) document.addEventListener('visibilitychange', onVisible);
  return () => {
    active = false;
    stopConnected?.();
    window.removeEventListener('online', run);
    if (hasDoc) document.removeEventListener('visibilitychange', onVisible);
  };
}
