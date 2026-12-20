import type { AttendanceRecord, CorrectionRequest, WorkLocation } from '../src/types';
import { businessDate } from '../src/domain/time';
import { canDecideCorrections } from '../src/domain/permissions';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';

export type CorrectionInput =
  | { action: 'request'; date: string; clockIn?: string | null; clockOut?: string | null; workLocation?: WorkLocation; reason: string }
  | { action: 'cancel'; id: string }
  | { action: 'decide'; ownerUid: string; id: string; approve: boolean };

export type CorrectionResult = { id: string; status: CorrectionRequest['status'] };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_REASON = 300;
const LOCATIONS: WorkLocation[] = ['office', 'home', 'client_site'];
const str = (v: unknown): v is string => typeof v === 'string';
const validDate = (d: unknown): d is string =>
  str(d) && DATE_RE.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

export async function correction(store: Store, caller: Caller, input: CorrectionInput): Promise<CorrectionResult> {
  const a = input as { action?: string };
  if (a.action === 'request') return request(store, caller, input as Extract<CorrectionInput, { action: 'request' }>);
  if (a.action === 'cancel') return cancel(store, caller, input as Extract<CorrectionInput, { action: 'cancel' }>);
  if (a.action === 'decide') return decide(store, caller, input as Extract<CorrectionInput, { action: 'decide' }>);
  throw new ApiError('bad_request');
}

async function request(store: Store, caller: Caller, inp: Extract<CorrectionInput, { action: 'request' }>): Promise<CorrectionResult> {
  const now = store.now();
  if (!validDate(inp.date) || inp.date > businessDate(now)) throw new ApiError('bad_request');
  const times: Record<string, string> = {};
  for (const k of ['clockIn', 'clockOut'] as const) {
    const v = inp[k];
    if (v === undefined || v === null || v === '') continue;
    if (!str(v) || !TIME_RE.test(v)) throw new ApiError('bad_request');
    times[k] = v;
  }
  if (!times.clockIn && !times.clockOut) throw new ApiError('bad_request');
  if (inp.workLocation !== undefined && !LOCATIONS.includes(inp.workLocation)) throw new ApiError('bad_request');
  const reason = str(inp.reason) ? inp.reason.trim() : '';
  if (!reason || reason.length > MAX_REASON) throw new ApiError('bad_request');

  const id = store.newId();
  const draft: Omit<CorrectionRequest, 'id' | 'uid'> = {
    date: inp.date, ...times, ...(inp.workLocation ? { workLocation: inp.workLocation } : {}),
    reason, status: 'pending', createdAt: businessDate(now),
  };
  await store.update({
    [`corrections/${caller.uid}/${id}`]: draft,
    ...auditUpdate(store, caller.uid, 'correction.requested', { uid: caller.uid, correctionId: id, date: inp.date }),
  });
  return { id, status: 'pending' };
}

async function cancel(store: Store, caller: Caller, inp: Extract<CorrectionInput, { action: 'cancel' }>): Promise<CorrectionResult> {
  if (!str(inp.id) || !ID_RE.test(inp.id)) throw new ApiError('bad_request');
  const path = `corrections/${caller.uid}/${inp.id}`;
  const cur0 = await store.get<CorrectionRequest>(path);
  if (!cur0) throw new ApiError('not_found');
  const tx = await store.transaction<CorrectionRequest>(path, (cur) =>
    cur === null ? null : cur.status === 'pending' ? { ...cur, status: 'cancelled' } : undefined);
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || tx.value?.status !== 'cancelled') throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, 'correction.cancelled', { uid: caller.uid, correctionId: inp.id }));
  return { id: inp.id, status: 'cancelled' };
}

async function decide(store: Store, caller: Caller, inp: Extract<CorrectionInput, { action: 'decide' }>): Promise<CorrectionResult> {
  if (!str(inp.ownerUid) || !ID_RE.test(inp.ownerUid) || !str(inp.id) || !ID_RE.test(inp.id) || typeof inp.approve !== 'boolean') {
    throw new ApiError('bad_request');
  }
  if (!canDecideCorrections(caller.roles) || inp.ownerUid === caller.uid) throw new ApiError('forbidden');
  const path = `corrections/${inp.ownerUid}/${inp.id}`;
  const corr = await store.get<CorrectionRequest>(path);
  if (!corr) throw new ApiError('not_found');

  const status = inp.approve ? 'approved' : 'rejected';
  // Claim the decision first so two deciders cannot both apply it.
  const tx = await store.transaction<CorrectionRequest>(path, (cur) =>
    cur === null ? null : cur.status === 'pending' ? { ...cur, status, decidedBy: caller.name } : undefined);
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || tx.value?.status !== status) throw new ApiError('conflict');

  const updates: Record<string, unknown> = {};
  if (inp.approve) {
    const rpath = `records/${inp.ownerUid}/${corr.date}`;
    const existing = await store.get<AttendanceRecord>(rpath);
    const patch: AttendanceRecord = {
      ...(existing ?? {}),
      clockIn: corr.clockIn ?? existing?.clockIn ?? null,
      clockOut: corr.clockOut ?? existing?.clockOut ?? null,
      workLocation: existing?.workLocation ?? corr.workLocation ?? 'office',
      declared: false,
      source: 'correction',
      createdAt: existing?.createdAt ?? store.now().toISOString(),
    };
    updates[rpath] = patch;
  }
  Object.assign(updates, auditUpdate(store, caller.uid, inp.approve ? 'correction.approved' : 'correction.rejected', {
    uid: inp.ownerUid, correctionId: inp.id, date: corr.date, by: caller.name,
  }));
  await store.update(updates);
  return { id: inp.id, status };
}
