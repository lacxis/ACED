import { auth } from '@/firebase/config';
import { callServer, messageFor, ServerError, type ServerFn } from '@/services/api';
import { syncClock } from '@/services/db';
import { businessDate } from '@/domain/time';
import { getDeviceId } from './deviceId';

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
const LAST_SYNC_KEY = 'aced-last-sync';
const SYNC_EVERY_MS = 10 * 60_000;

const SENT: Record<QueuedClock['action'], string> = {
  in: 'Your offline clock-in was sent.',
  out: 'Your offline clock-out was sent.',
};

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
  });
}

/** The real sender: refuses unless `uid` is the signed-in user at the moment of sending. */
const sendAs = (uid: string): Send => (fn, body) =>
  auth.currentUser?.uid === uid ? callServer(fn, body) : Promise.reject(new ServerError('unauthenticated'));

let flushChain: Promise<unknown> = Promise.resolve();

/**
 * Send `uid`'s queued clocks, oldest first (so a clock-out never goes before its clock-in).
 * Single flight: a flush that starts while another runs waits for it, then sees what is left.
 * Other users' items are never touched.
 */
export function flushClockQueue(uid: string, send: Send = sendAs(uid)): Promise<FlushResult> {
  const run = flushChain.then(() => flushNow(uid, send));
  flushChain = run.catch(() => undefined);
  return run;
}

async function flushNow(uid: string, send: Send): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, sentActions: [], failed: [] };
  const mine = (await pendingClocks()).filter((i) => i.uid === uid);
  for (const item of mine) {
    try {
      await send('clock', item.body);
      await removeItem(item.id);
      result.sent += 1;
      result.sentActions.push(item.action);
    } catch (err) {
      const code = err instanceof ServerError ? err.code : null;
      if (code === 'unauthenticated') break; // not this person's session right now: keep everything, untried
      if (code && code !== 'offline' && code !== 'server') {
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
      break; // no connection or a server fault (5xx): stop, later items wait behind this one
    }
  }
  return result;
}

export type ClockQueueOptions = {
  notify: (msg: string, tone?: 'info' | 'error') => void;
  send?: Send;
  sync?: (deviceId: string) => Promise<unknown>;
  now?: () => number;
};

function lastSync(): number {
  try { return Number(localStorage.getItem(LAST_SYNC_KEY)) || 0; } catch { return 0; }
}

/**
 * Flush `uid`'s queue and report the outcome, then record a clock sync (at most once per 10 minutes).
 * The sync comes after the flush, and only once nothing of this person's is still queued: the server
 * trusts an offline time only if it is at or after the last sync, so syncing first would distrust
 * every clock-in that waited in the queue.
 */
export async function syncAndFlush(uid: string, opts: ClockQueueOptions): Promise<void> {
  const { notify, send = sendAs(uid), sync = syncClock, now = Date.now } = opts;
  const r = await flushClockQueue(uid, send);
  for (const a of r.sentActions) notify(SENT[a], 'info');
  for (const f of r.failed) notify(f.message, 'error');

  if ((await pendingClocks()).some((i) => i.uid === uid)) return;
  if (now() - lastSync() < SYNC_EVERY_MS) return;
  try {
    await sync(getDeviceId());
    try { localStorage.setItem(LAST_SYNC_KEY, String(now())); } catch { /* storage blocked */ }
  } catch { /* offline or refused: try again next time */ }
}

/** Run the queue for the signed-in `uid`: now and on every `online` event. Returns the teardown. */
export function startClockQueue(uid: string, opts: ClockQueueOptions): () => void {
  let active = true;
  const notify: ClockQueueOptions['notify'] = (msg, tone) => { if (active) opts.notify(msg, tone); };
  const run = () => { void syncAndFlush(uid, { ...opts, notify }).catch(() => undefined); };
  run();
  window.addEventListener('online', run);
  return () => { active = false; window.removeEventListener('online', run); };
}
