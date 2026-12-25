import type { LeaveRequest, LeaveStatus } from '../src/types';
import { businessDate } from '../src/domain/time';
import { isHR } from '../src/domain/permissions';
import {
  canWithdrawLeave, leaveApprovalAction, leaveTypesFor, overlaps, workingDaysBetween,
} from '../src/domain/leave';
import { isWorkingDay } from '../src/domain/schedule';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadSettings, loadLeaveTypes } from './lib/settings';
import { lineManagerOf } from './lib/manager';
import { validDate } from './lib/dates';
import { declineNote } from './lib/note';

export type LeaveInput =
  | { action: 'apply'; typeId: string; startDate: string; endDate: string; reason?: string; cover?: string; handover?: string }
  | { action: 'withdraw'; id: string }
  | { action: 'approve' | 'reject'; ownerUid: string; id: string; note?: string };

export type LeaveResult = { id: string; status: LeaveStatus };

const MAX_SPAN_DAYS = 366;
const MAX_REASON = 1000;
const MAX_HANDOVER = 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const str = (v: unknown): v is string => typeof v === 'string';

function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export async function leave(store: Store, caller: Caller, input: LeaveInput): Promise<LeaveResult> {
  const a = input as { action?: string };
  if (a.action === 'apply') return apply(store, caller, input as Extract<LeaveInput, { action: 'apply' }>);
  if (a.action === 'withdraw') return withdraw(store, caller, input as Extract<LeaveInput, { action: 'withdraw' }>);
  if (a.action === 'approve' || a.action === 'reject') {
    return decide(store, caller, input as Extract<LeaveInput, { action: 'approve' | 'reject' }>);
  }
  throw new ApiError('bad_request');
}

async function apply(store: Store, caller: Caller, inp: Extract<LeaveInput, { action: 'apply' }>): Promise<LeaveResult> {
  if (!str(inp.typeId) || !validDate(inp.startDate) || !validDate(inp.endDate) || inp.endDate < inp.startDate) {
    throw new ApiError('bad_request');
  }
  if (inp.reason !== undefined && !str(inp.reason)) throw new ApiError('bad_request');
  if (inp.handover !== undefined && (!str(inp.handover) || inp.handover.length > MAX_HANDOVER)) throw new ApiError('bad_request');
  // Who covers: an active colleague, never themselves. Their handover note is theirs to read, not the reason.
  if (inp.cover !== undefined) {
    if (!str(inp.cover) || !ID_RE.test(inp.cover) || inp.cover === caller.uid) throw new ApiError('bad_request');
    const mate = await store.get<{ archived?: boolean }>(`usersPublic/${inp.cover}`);
    if (!mate || mate.archived === true) throw new ApiError('bad_request');
  }
  if (Date.parse(inp.endDate) - Date.parse(inp.startDate) > MAX_SPAN_DAYS * 86_400_000) throw new ApiError('bad_request');

  const [settings, allTypes] = await Promise.all([loadSettings(store), loadLeaveTypes(store)]);
  const want = inp.typeId.toLowerCase();
  const type = leaveTypesFor(allTypes, caller.gender).find((t) => t.id.toLowerCase() === want || t.name.toLowerCase() === want);
  if (!type) throw new ApiError('bad_request');

  const days = workingDaysBetween(inp.startDate, inp.endDate, settings);
  if (days < 1) throw new ApiError('bad_request');

  const now = store.now();
  const existing = await store.get<Record<string, Omit<LeaveRequest, 'id' | 'uid'>>>(`leaves/${caller.uid}`);
  const mine: LeaveRequest[] = Object.entries(existing ?? {}).map(([id, r]) => ({ ...r, id, uid: caller.uid }));
  const draft: LeaveRequest = {
    id: 'new', uid: caller.uid, type: type.name, startDate: inp.startDate, endDate: inp.endDate, days,
    status: 'pending', createdAt: businessDate(now),
  };
  if (overlaps(draft, mine)) throw new ApiError('conflict');

  const id = store.newId();
  const { id: _drop, uid: _uid, ...stored } = draft;
  void _drop; void _uid;
  const updates: Record<string, unknown> = {
    [`leaves/${caller.uid}/${id}`]: { ...stored, singleStage: !!type.singleStage, ...(inp.cover ? { cover: inp.cover } : {}) },
  };
  if (inp.cover) {
    updates[`handovers/${inp.cover}/${id}`] = {
      from: caller.uid, fromName: caller.name, startDate: inp.startDate, endDate: inp.endDate,
      note: str(inp.handover) ? inp.handover.trim() : '', at: now.getTime(),
    };
  }
  const reason = typeof inp.reason === 'string' ? inp.reason.trim().slice(0, MAX_REASON) : '';
  if (reason) updates[`leaveReasons/${caller.uid}/${id}`] = { reason };
  if (caller.reportingManager) {
    for (const d of eachDate(inp.startDate, inp.endDate)) {
      if (isWorkingDay(d, settings)) updates[`teamAway/${caller.reportingManager}/${d}/${caller.uid}`] = true;
    }
  }
  Object.assign(updates, auditUpdate(store, caller.uid, 'leave.applied', {
    leaveId: id, type: type.name, startDate: inp.startDate, endDate: inp.endDate, days,
  }));
  await store.update(updates);
  return { id, status: 'pending' };
}

/** Null-writes for every teamAway cell a request may have set. */
function clearAway(manager: string | undefined, uid: string, r: { startDate: string; endDate: string }): Record<string, null> {
  const out: Record<string, null> = {};
  if (!manager) return out;
  for (const d of eachDate(r.startDate, r.endDate)) out[`teamAway/${manager}/${d}/${uid}`] = null;
  return out;
}

async function withdraw(store: Store, caller: Caller, inp: Extract<LeaveInput, { action: 'withdraw' }>): Promise<LeaveResult> {
  if (!str(inp.id) || !ID_RE.test(inp.id)) throw new ApiError('bad_request');
  const path = `leaves/${caller.uid}/${inp.id}`;
  const req = await store.get<LeaveRequest>(path);
  if (!req) throw new ApiError('not_found');
  if (!canWithdrawLeave(req.status)) throw new ApiError('conflict');
  // RTDB may call this first with null (nothing cached): return null so it retries with the server value.
  const tx = await store.transaction<LeaveRequest>(path, (cur) =>
    cur === null ? null : canWithdrawLeave(cur.status) ? { ...cur, status: 'cancelled' } : undefined);
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || tx.value?.status !== 'cancelled') throw new ApiError('conflict');
  const manager = (await store.get<string>(`usersPublic/${caller.uid}/reportingManager`)) ?? caller.reportingManager;
  await store.update({
    ...clearAway(manager ?? undefined, caller.uid, req),
    ...(req.cover ? { [`handovers/${req.cover}/${inp.id}`]: null } : {}),
    ...auditUpdate(store, caller.uid, 'leave.withdrawn', { uid: caller.uid, leaveId: inp.id }),
  });
  return { id: inp.id, status: 'cancelled' };
}

async function decide(store: Store, caller: Caller, inp: Extract<LeaveInput, { action: 'approve' | 'reject' }>): Promise<LeaveResult> {
  if (!str(inp.ownerUid) || !ID_RE.test(inp.ownerUid) || !str(inp.id) || !ID_RE.test(inp.id)) throw new ApiError('bad_request');
  const note = declineNote(inp.note);
  const path = `leaves/${inp.ownerUid}/${inp.id}`;
  const req = await store.get<LeaveRequest>(path);
  if (!req) throw new ApiError('not_found');
  if (req.status !== 'pending' && req.status !== 'manager_approved') {
    throw new ApiError(inp.ownerUid === caller.uid ? 'forbidden' : 'conflict');
  }
  const { manager, active } = await lineManagerOf(store, inp.ownerUid);
  const act = leaveApprovalAction(req, {
    isHR: isHR(caller.roles),
    isLineManager: !!manager && manager === caller.uid,
    hasLineManager: active,
    isOwner: inp.ownerUid === caller.uid,
  });
  if (!act) throw new ApiError('forbidden');

  const at = store.now().toISOString();
  const from = req.status;
  let status: LeaveStatus;
  let fields: Record<string, string>;
  if (inp.action === 'reject') {
    status = 'rejected'; fields = { rejectedBy: caller.name, rejectedAt: at };
  } else if (act === 'final') {
    status = 'approved'; fields = { approvedBy: caller.name, approvedAt: at };
  } else {
    status = 'manager_approved'; fields = { managerApprovedBy: caller.name, managerApprovedAt: at };
  }
  const tx = await store.transaction<LeaveRequest>(path, (cur) =>
    cur === null ? null : cur.status === from ? { ...cur, status, ...fields } : undefined);
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || tx.value?.status !== status) throw new ApiError('conflict');

  const action = status === 'rejected' ? 'leave.rejected' : status === 'approved' ? 'leave.approved' : 'leave.manager_approved';
  await store.update({
    ...(status === 'rejected' ? clearAway(manager, inp.ownerUid, req) : {}),
    ...(status === 'rejected' && req.cover ? { [`handovers/${req.cover}/${inp.id}`]: null } : {}),
    // Kept with the private reason: only the person, their line manager and HR can read it.
    ...(status === 'rejected' && note ? { [`leaveReasons/${inp.ownerUid}/${inp.id}/declined`]: note } : {}),
    ...auditUpdate(store, caller.uid, action, { uid: inp.ownerUid, leaveId: inp.id, by: caller.name }),
  });
  return { id: inp.id, status };
}

