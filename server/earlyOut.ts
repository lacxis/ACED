import type { EarlyOut } from '../src/types';
import { businessDate, businessTime, hmToMinutes } from '../src/domain/time';
import { isHR } from '../src/domain/permissions';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadSettings } from './lib/settings';

export type EarlyOutInput =
  | { action: 'request'; reason: string }
  | { action: 'cancel'; date?: string }
  | { action: 'decide'; ownerUid: string; approve: boolean; date?: string };

export type EarlyOutResult = { date: string; status: EarlyOut['status'] | 'cancelled' };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_REASON = 300;
const str = (v: unknown): v is string => typeof v === 'string';
type Stored = Omit<EarlyOut, 'uid' | 'date'>;

/** Day a cancel/decide targets: the row's date (valid, not in the future), default the server's today. */
function targetDate(store: Store, d: unknown): string {
  const today = businessDate(store.now());
  if (d === undefined) return today;
  if (!str(d) || !/^\d{4}-\d{2}-\d{2}$/.test(d) || !(Date.parse(`${d}T12:00:00Z`) >= 0) || new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) !== d || d > today) {
    throw new ApiError('bad_request');
  }
  return d;
}

export async function earlyOut(store: Store, caller: Caller, input: EarlyOutInput): Promise<EarlyOutResult> {
  const a = input as { action?: string };
  if (a.action === 'request') return request(store, caller, input as Extract<EarlyOutInput, { action: 'request' }>);
  if (a.action === 'cancel') return cancel(store, caller, input as Extract<EarlyOutInput, { action: 'cancel' }>);
  if (a.action === 'decide') return decide(store, caller, input as Extract<EarlyOutInput, { action: 'decide' }>);
  throw new ApiError('bad_request');
}

async function request(store: Store, caller: Caller, inp: Extract<EarlyOutInput, { action: 'request' }>): Promise<EarlyOutResult> {
  const reason = str(inp.reason) ? inp.reason.trim() : '';
  if (!reason || reason.length > MAX_REASON) throw new ApiError('bad_request');
  const now = store.now();
  const settings = await loadSettings(store);
  if (hmToMinutes(businessTime(now)) >= hmToMinutes(settings.workEnd)) throw new ApiError('bad_request');
  const date = businessDate(now);
  const path = `earlyOut/${caller.uid}/${date}`;
  const fresh: Stored = { status: 'pending', reason, requestedAt: now.toISOString() };
  // Only a missing or still-pending request can be (re)written; a decided one stays.
  const tx = await store.transaction<Stored>(path, (cur) =>
    cur === null || cur.status === 'pending' ? fresh : undefined);
  if (!tx.committed) throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, 'earlyOut.requested', { uid: caller.uid, date }));
  return { date, status: 'pending' };
}

async function cancel(store: Store, caller: Caller, inp: Extract<EarlyOutInput, { action: 'cancel' }>): Promise<EarlyOutResult> {
  const date = targetDate(store, inp.date);
  const path = `earlyOut/${caller.uid}/${date}`;
  const cur0 = await store.get<Stored>(path);
  if (!cur0) throw new ApiError('not_found');
  // Returning null removes it; RTDB's null first call just retries with the server value.
  const tx = await store.transaction<Stored>(path, (cur) =>
    cur === null || cur.status === 'pending' ? null : undefined);
  if (!tx.committed) throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, 'earlyOut.cancelled', { uid: caller.uid, date }));
  return { date, status: 'cancelled' };
}

async function decide(store: Store, caller: Caller, inp: Extract<EarlyOutInput, { action: 'decide' }>): Promise<EarlyOutResult> {
  if (!str(inp.ownerUid) || !ID_RE.test(inp.ownerUid) || typeof inp.approve !== 'boolean') throw new ApiError('bad_request');
  if (inp.ownerUid === caller.uid) throw new ApiError('forbidden');
  const date = targetDate(store, inp.date);
  const path = `earlyOut/${inp.ownerUid}/${date}`;
  const req = await store.get<Stored>(path);
  if (!req) throw new ApiError('not_found');

  const manager = (await store.get<string>(`usersPublic/${inp.ownerUid}/reportingManager`)) ?? undefined;
  const managerRow = manager ? await store.get<{ archived?: boolean }>(`usersPublic/${manager}`) : null;
  const hasLineManager = !!managerRow && managerRow.archived !== true;
  const allowed = hasLineManager ? manager === caller.uid : isHR(caller.roles);
  if (!allowed) throw new ApiError('forbidden');

  const status = inp.approve ? 'approved' : 'rejected';
  const fields = { status, decidedBy: caller.uid, decidedByName: caller.name, decidedAt: store.now().toISOString() } as const;
  const tx = await store.transaction<Stored>(path, (cur) =>
    cur === null ? null : cur.status === 'pending' ? { ...cur, ...fields } : undefined);
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || tx.value?.status !== status) throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, inp.approve ? 'earlyOut.approved' : 'earlyOut.rejected', {
    uid: inp.ownerUid, date, by: caller.uid,
  }));
  return { date, status };
}
