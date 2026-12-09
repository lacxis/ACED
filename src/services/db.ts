import {
  ref, onValue, get, set, update, push, child, serverTimestamp,
  query, orderByChild, limitToLast,
  type Database,
} from 'firebase/database';
import { db, auth } from '@/firebase/config';
import type {
  Employee, RoleSet, AttendanceRecord, WorkLocation, LeaveRequest, LeaveStatus,
  AttendanceSettings, CorrectionRequest, Announcement, Appraisal, AppraisalStage, EarlyOut,
} from '@/types';
import { toEmployee, toLeaveList, toCorrectionList, cleanRoles, type PublicRow } from './map';
import type { LeaveType } from '@/domain/leave';

/** One place that knows the RTDB tree, so paths never drift across the app. */
export const P = {
  usersPublic: () => 'usersPublic',
  userPublic: (uid: string) => `usersPublic/${uid}`,
  roles: () => 'roles',
  roleOf: (uid: string) => `roles/${uid}`,
  records: (uid: string) => `records/${uid}`,
  record: (uid: string, date: string) => `records/${uid}/${date}`,
  leavesOf: (uid: string) => `leaves/${uid}`,
  leaves: () => 'leaves',
  leave: (uid: string, id: string) => `leaves/${uid}/${id}`,
  settingsAttendance: () => 'settings/attendance',
  audit: () => 'audit',
};

type Unsub = () => void;
const database: Database = db;

// ---------- Staff (usersPublic + roles, merged into Employee) ----------

/** Live list of all staff, assembled from usersPublic + roles. */
export function subscribeStaff(cb: (staff: Employee[]) => void): Unsub {
  let pub: Record<string, PublicRow> = {};
  let roles: Record<string, RoleSet> = {};
  let havePub = false;
  const emit = () => {
    if (!havePub) return;
    const list = Object.keys(pub).map((uid) => toEmployee(uid, pub[uid], roles[uid] ?? {}));
    list.sort((a, b) => a.firstName.localeCompare(b.firstName));
    cb(list);
  };
  const u1 = onValue(ref(database, P.usersPublic()), (s) => { pub = s.val() ?? {}; havePub = true; emit(); });
  const u2 = onValue(ref(database, P.roles()), (s) => { roles = s.val() ?? {}; emit(); });
  return () => { u1(); u2(); };
}

/** The signed-in person's own Employee record (profile + roles), live. */
export function subscribeMe(uid: string, cb: (me: Employee | null) => void): Unsub {
  let pub: PublicRow | null = null;
  let roles: RoleSet = {};
  let havePub = false;
  const emit = () => {
    if (!havePub) return;
    cb(pub ? toEmployee(uid, pub, roles) : null);
  };
  const u1 = onValue(ref(database, P.userPublic(uid)), (s) => { pub = s.val(); havePub = true; emit(); });
  const u2 = onValue(ref(database, P.roleOf(uid)), (s) => { roles = s.val() ?? {}; emit(); });
  return () => { u1(); u2(); };
}

// ---------- Attendance records ----------

export function subscribeRecord(uid: string, date: string, cb: (rec: AttendanceRecord | null) => void): Unsub {
  return onValue(ref(database, P.record(uid, date)), (s) => cb(s.val()));
}

/** All of a person's records, newest first (for their history view). */
export async function getHistory(uid: string): Promise<{ date: string; rec: AttendanceRecord }[]> {
  const s = await get(ref(database, P.records(uid)));
  const val: Record<string, AttendanceRecord> = s.val() ?? {};
  return Object.entries(val)
    .map(([date, rec]) => ({ date, rec }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Today's record for a set of people (register view). One read each — fine for a small company. */
export async function getTodayFor(uids: string[], date: string): Promise<Record<string, AttendanceRecord | null>> {
  const out: Record<string, AttendanceRecord | null> = {};
  await Promise.all(uids.map(async (uid) => {
    const s = await get(ref(database, P.record(uid, date)));
    out[uid] = s.val();
  }));
  return out;
}

/** All records for a set of people in a given month ('YYYY-MM'). */
export async function getRecordsForMonth(
  uids: string[], month: string,
): Promise<Record<string, Record<string, AttendanceRecord>>> {
  const out: Record<string, Record<string, AttendanceRecord>> = {};
  await Promise.all(uids.map(async (uid) => {
    const all: Record<string, AttendanceRecord> = (await get(ref(database, P.records(uid)))).val() ?? {};
    const month_: Record<string, AttendanceRecord> = {};
    for (const [date, rec] of Object.entries(all)) if (date.startsWith(month)) month_[date] = rec;
    out[uid] = month_;
  }));
  return out;
}

export async function clockIn(
  uid: string, date: string, time: string,
  location: WorkLocation, clientId?: string,
): Promise<void> {
  const rec: AttendanceRecord = {
    clockIn: time, clockOut: null, workLocation: location,
    source: 'self',
    ...(location === 'client_site' && clientId ? { clientRef: { clientId } } : {}),
    createdAt: new Date().toISOString(),
  };
  await set(ref(database, P.record(uid, date)), rec);
}

export async function clockOut(uid: string, date: string, time: string): Promise<void> {
  await update(ref(database, P.record(uid, date)), { clockOut: time });
}

/** One-tap "I'm working from home" — present for the day, no timed clock. */
export async function confirmWfh(uid: string, date: string): Promise<void> {
  const rec: AttendanceRecord = {
    clockIn: null, clockOut: null, workLocation: 'home',
    declared: true, source: 'self', createdAt: new Date().toISOString(),
  };
  await set(ref(database, P.record(uid, date)), rec);
}

/** Declare client-site work across one or more working days — present, no timed clock. */
export async function declareClient(uid: string, dates: string[], clientName: string): Promise<void> {
  const updates: Record<string, AttendanceRecord> = {};
  for (const d of dates) {
    updates[P.record(uid, d)] = {
      clockIn: null, clockOut: null, workLocation: 'client_site',
      declared: true, clientRef: { clientId: clientName },
      source: 'self', createdAt: new Date().toISOString(),
    };
  }
  await update(ref(database), updates);
}

// ---------- Leave ----------

export function subscribeMyLeaves(uid: string, cb: (reqs: LeaveRequest[]) => void): Unsub {
  return onValue(ref(database, P.leavesOf(uid)), (s) => cb(toLeaveList(uid, s.val())));
}

/** Company-wide leave (admin / executive). Flattens leaves/{uid}/{id}. */
export function subscribeAllLeaves(cb: (reqs: LeaveRequest[]) => void): Unsub {
  return onValue(ref(database, P.leaves()), (s) => {
    const byUser: Record<string, Record<string, Omit<LeaveRequest, 'id' | 'uid'>>> = s.val() ?? {};
    const all: LeaveRequest[] = [];
    for (const uid of Object.keys(byUser)) all.push(...toLeaveList(uid, byUser[uid]));
    all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    cb(all);
  });
}

/** Leave for a specific set of people (a line manager's reports). */
export function subscribeLeavesFor(uids: string[], cb: (reqs: LeaveRequest[]) => void): Unsub {
  const buckets: Record<string, LeaveRequest[]> = {};
  const emit = () => {
    const all = Object.values(buckets).flat();
    all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    cb(all);
  };
  const unsubs = uids.map((uid) =>
    onValue(ref(database, P.leavesOf(uid)), (s) => { buckets[uid] = toLeaveList(uid, s.val()); emit(); }),
  );
  return () => unsubs.forEach((u) => u());
}

export async function applyLeave(uid: string, draft: Omit<LeaveRequest, 'id' | 'uid'>): Promise<string> {
  const node = push(child(ref(database), P.leavesOf(uid)));
  await set(node, draft);
  return node.key!;
}

/** Employee withdraws their own request — allowed until it is finally approved. */
export async function cancelLeave(uid: string, id: string): Promise<void> {
  await update(ref(database, P.leave(uid, id)), { status: 'cancelled' as LeaveStatus });
  await logAudit('leave.withdrawn', { uid, leaveId: id });
}

async function logAudit(action: string, detail: Record<string, unknown>): Promise<void> {
  const node = push(child(ref(database), P.audit()));
  const actor = auth.currentUser?.uid;
  if (!actor) return;
  await set(node, { actor, action, at: serverTimestamp(), detail });
}

/** Stage 1: line manager (or admin acting as manager) approves. */
export async function managerApproveLeave(ownerUid: string, id: string, byName: string): Promise<void> {
  const at = new Date().toISOString();
  await update(ref(database, P.leave(ownerUid, id)), { status: 'manager_approved' as LeaveStatus, managerApprovedBy: byName, managerApprovedAt: at });
  await logAudit('leave.manager_approved', { uid: ownerUid, leaveId: id, by: byName });
}

/** Stage 2: admin (HR) gives final approval. */
export async function adminApproveLeave(ownerUid: string, id: string, byName: string): Promise<void> {
  const at = new Date().toISOString();
  await update(ref(database, P.leave(ownerUid, id)), { status: 'approved' as LeaveStatus, approvedBy: byName, approvedAt: at });
  await logAudit('leave.approved', { uid: ownerUid, leaveId: id, by: byName });
}

export async function rejectLeave(ownerUid: string, id: string, byName: string): Promise<void> {
  const at = new Date().toISOString();
  await update(ref(database, P.leave(ownerUid, id)), { status: 'rejected' as LeaveStatus, rejectedBy: byName, rejectedAt: at });
  await logAudit('leave.rejected', { uid: ownerUid, leaveId: id, by: byName });
}

// ---------- Attendance corrections ----------

export function subscribeMyCorrections(uid: string, cb: (c: CorrectionRequest[]) => void): Unsub {
  return onValue(ref(database, `corrections/${uid}`), (s) => cb(toCorrectionList(uid, s.val())));
}

/** Company-wide corrections (admin / executive). */
export function subscribeAllCorrections(cb: (c: CorrectionRequest[]) => void): Unsub {
  return onValue(ref(database, 'corrections'), (s) => {
    const byUser: Record<string, Record<string, Omit<CorrectionRequest, 'id' | 'uid'>>> = s.val() ?? {};
    const all: CorrectionRequest[] = [];
    for (const uid of Object.keys(byUser)) all.push(...toCorrectionList(uid, byUser[uid]));
    all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    cb(all);
  });
}

export async function requestCorrection(uid: string, draft: Omit<CorrectionRequest, 'id' | 'uid'>): Promise<string> {
  const node = push(child(ref(database), `corrections/${uid}`));
  await set(node, draft);
  return node.key!;
}

export async function cancelCorrection(uid: string, id: string): Promise<void> {
  await update(ref(database, `corrections/${uid}/${id}`), { status: 'cancelled' as LeaveStatus });
}

/** Approve (and apply to the record) or reject a correction. Admin only. */
export async function decideCorrection(
  ownerUid: string, id: string, status: 'approved' | 'rejected', decidedBy: string,
): Promise<void> {
  if (status === 'rejected') {
    await update(ref(database, `corrections/${ownerUid}/${id}`), { status, decidedBy });
    await logAudit('correction.rejected', { uid: ownerUid, correctionId: id, by: decidedBy });
    return;
  }
  const corr = (await get(ref(database, `corrections/${ownerUid}/${id}`))).val() as CorrectionRequest | null;
  if (!corr) return;
  const existing = (await get(ref(database, P.record(ownerUid, corr.date)))).val() as AttendanceRecord | null;
  const recPatch: AttendanceRecord = {
    ...(existing ?? {}),
    clockIn: corr.clockIn ?? existing?.clockIn ?? null,
    clockOut: corr.clockOut ?? existing?.clockOut ?? null,
    workLocation: existing?.workLocation ?? corr.workLocation ?? 'office',
    declared: false,
    source: 'correction',
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  };
  const auditNode = push(child(ref(database), P.audit()));
  await update(ref(database), {
    [`corrections/${ownerUid}/${id}/status`]: status,
    [`corrections/${ownerUid}/${id}/decidedBy`]: decidedBy,
    [P.record(ownerUid, corr.date)]: recPatch,
    [`audit/${auditNode.key}`]: {
      actor: auth.currentUser?.uid ?? ownerUid,
      action: 'correction.approved',
      at: serverTimestamp(),
      detail: { uid: ownerUid, date: corr.date },
    },
  });
}

// ---------- Early clock-out requests (earlyOut/{uid}/{date}) ----------

const earlyPath = (uid: string, date: string) => `earlyOut/${uid}/${date}`;

function toEarlyList(uid: string, val: Record<string, Omit<EarlyOut, 'uid' | 'date'>> | null): EarlyOut[] {
  if (!val) return [];
  return Object.entries(val).map(([date, r]) => ({ ...r, uid, date }));
}

/** This person's early-out request for a given day (for the clock card). */
export function subscribeMyEarlyOut(uid: string, date: string, cb: (r: EarlyOut | null) => void): Unsub {
  return onValue(ref(database, earlyPath(uid, date)), (s) => {
    const v = s.val(); cb(v ? { ...v, uid, date } : null);
  });
}

/** All early-out requests (admin / executive). */
export function subscribeAllEarlyOut(cb: (r: EarlyOut[]) => void, onError?: (e: Error) => void): Unsub {
  return onValue(ref(database, 'earlyOut'), (s) => {
    const byUser: Record<string, Record<string, Omit<EarlyOut, 'uid' | 'date'>>> = s.val() ?? {};
    const all: EarlyOut[] = [];
    for (const uid of Object.keys(byUser)) all.push(...toEarlyList(uid, byUser[uid]));
    all.sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1));
    cb(all);
  }, (e) => onError?.(e));
}

/** A line manager's reports' early-out requests. */
export function subscribeEarlyOutFor(reportUids: string[], cb: (r: EarlyOut[]) => void): Unsub {
  const buckets: Record<string, EarlyOut[]> = {};
  const emit = () => cb(Object.values(buckets).flat().sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1)));
  const unsubs = reportUids.map((uid) => onValue(ref(database, `earlyOut/${uid}`), (s) => { buckets[uid] = toEarlyList(uid, s.val()); emit(); }));
  return () => unsubs.forEach((u) => u());
}

export async function requestEarlyOut(uid: string, date: string, reason: string): Promise<void> {
  await set(ref(database, earlyPath(uid, date)), {
    status: 'pending', reason, requestedAt: new Date().toISOString(),
  });
  await logAudit('earlyOut.requested', { uid, date });
}

export async function cancelEarlyOut(uid: string, date: string): Promise<void> {
  await set(ref(database, earlyPath(uid, date)), null);
}

/** Approve or reject an early clock-out. Line manager or admin. */
export async function decideEarlyOut(
  ownerUid: string, date: string, approve: boolean, byUid: string, byName: string,
): Promise<void> {
  await update(ref(database, earlyPath(ownerUid, date)), {
    status: approve ? 'approved' : 'rejected',
    decidedBy: byUid, decidedByName: byName, decidedAt: new Date().toISOString(),
  });
  await logAudit(approve ? 'earlyOut.approved' : 'earlyOut.rejected', { uid: ownerUid, date, by: byUid });
}

// ---------- Admin: profile + roles ----------

export async function saveProfile(
  uid: string,
  pub: Partial<Record<keyof PublicRow, string | null | undefined>>,
): Promise<void> {
  // RTDB's update() rejects any `undefined` value, so strip those keys.
  // `null` is kept deliberately — it clears a field (e.g. removing a line manager).
  const clean: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(pub)) if (v !== undefined) clean[k] = v;
  await update(ref(database, P.userPublic(uid)), clean);
}

export async function setRoles(uid: string, roles: RoleSet): Promise<void> {
  // Store only the true flags; RTDB treats an empty object as deletion.
  await set(ref(database, P.roleOf(uid)), cleanRoles(roles));
}

/** Archive (reversible) or restore an employee. Preserves ALL of their data. */
export async function setArchived(uid: string, archived: boolean): Promise<void> {
  await update(ref(database, P.userPublic(uid)), { archived: archived ? true : null });
  await logAudit(archived ? 'employee.archived' : 'employee.restored', { uid });
}

/**
 * Permanently remove an employee's profile + roles. Attendance history, leave,
 * corrections and appraisals are intentionally left in place (data preservation);
 * the login account itself must be removed from the Firebase console separately.
 */
export async function deleteEmployee(uid: string): Promise<void> {
  await update(ref(database), { [P.userPublic(uid)]: null, [P.roleOf(uid)]: null });
  await logAudit('employee.deleted', { uid });
}

// ---------- Settings ----------

export function subscribeSettings(cb: (s: AttendanceSettings | null) => void): Unsub {
  return onValue(ref(database, P.settingsAttendance()), (snap) => cb(snap.val()));
}

export async function saveAttendanceSettings(s: AttendanceSettings): Promise<void> {
  await set(ref(database, P.settingsAttendance()), s);
}

export function subscribeLeaveTypes(cb: (t: LeaveType[] | null) => void): Unsub {
  return onValue(ref(database, 'settings/leaveTypes'), (snap) => cb(snap.val()));
}
export async function saveLeaveTypes(list: LeaveType[]): Promise<void> {
  await set(ref(database, 'settings/leaveTypes'), list);
}

/** Per-employee leave day allowances, by leave-type id. Overrides the global default. */
export function subscribeLeaveEntitlements(uid: string, cb: (m: Record<string, number>) => void): Unsub {
  return onValue(ref(database, `leaveEntitlements/${uid}`), (s) => cb(s.val() ?? {}));
}
export async function saveLeaveEntitlements(uid: string, map: Record<string, number>): Promise<void> {
  await set(ref(database, `leaveEntitlements/${uid}`), map);
  await logAudit('leave.entitlements_set', { uid });
}

export interface AuditEntry { id: string; actor: string; action: string; at: number; detail?: Record<string, unknown>; }

/** The most recent audit entries, newest first — admins only. */
export function subscribeAudit(cb: (e: AuditEntry[]) => void, onError?: (e: Error) => void): Unsub {
  const q = query(ref(database, P.audit()), orderByChild('at'), limitToLast(300));
  return onValue(q, (s) => {
    const val: Record<string, Omit<AuditEntry, 'id'>> = s.val() ?? {};
    const list = Object.entries(val).map(([id, e]) => ({ ...e, id }));
    list.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    cb(list);
  }, (e) => onError?.(e));
}

export function subscribeClients(cb: (c: string[] | null) => void): Unsub {
  return onValue(ref(database, 'settings/clients'), (snap) => cb(snap.val()));
}
export async function saveClients(list: string[]): Promise<void> {
  await set(ref(database, 'settings/clients'), list);
}

// ---------- Announcements ----------

export function subscribeAnnouncements(cb: (a: Announcement[]) => void): Unsub {
  return onValue(ref(database, 'announcements'), (s) => {
    const val: Record<string, Omit<Announcement, 'id'>> = s.val() ?? {};
    const list = Object.entries(val).map(([id, a]) => ({ ...a, id }));
    list.sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
    cb(list);
  });
}
export async function postAnnouncement(draft: Omit<Announcement, 'id'>): Promise<void> {
  const node = push(child(ref(database), 'announcements'));
  await set(node, draft);
}
export async function deleteAnnouncement(id: string): Promise<void> {
  await set(ref(database, `announcements/${id}`), null);
}

// ---------- Appraisals ----------

const apprPath = (uid: string, id: string) => `appraisals/${uid}/${id}`;
const apprOf = (uid: string) => `appraisals/${uid}`;
const apprIndex = (pmUid: string) => `appraisalIndex/${pmUid}`;

function toApprList(uid: string, val: Record<string, Omit<Appraisal, 'id' | 'uid'>> | null): Appraisal[] {
  if (!val) return [];
  return Object.entries(val).map(([id, a]) => ({ ...a, id, uid } as Appraisal));
}

export function subscribeMyAppraisals(uid: string, cb: (a: Appraisal[]) => void): Unsub {
  return onValue(ref(database, apprOf(uid)), (s) => cb(toApprList(uid, s.val())));
}

/** All appraisals, flattened — admins and executives only. */
export function subscribeAllAppraisals(cb: (a: Appraisal[]) => void, onError?: (e: Error) => void): Unsub {
  return onValue(ref(database, 'appraisals'), (s) => {
    const byUser: Record<string, Record<string, Omit<Appraisal, 'id' | 'uid'>>> = s.val() ?? {};
    const all: Appraisal[] = [];
    for (const uid of Object.keys(byUser)) all.push(...toApprList(uid, byUser[uid]));
    cb(all);
  }, (e) => onError?.(e));
}

/** A line manager's reports' appraisals. */
export function subscribeManagerAppraisals(reportUids: string[], cb: (a: Appraisal[]) => void): Unsub {
  const buckets: Record<string, Appraisal[]> = {};
  const emit = () => cb(Object.values(buckets).flat());
  const unsubs = reportUids.map((uid) => onValue(ref(database, apprOf(uid)), (s) => { buckets[uid] = toApprList(uid, s.val()); emit(); }));
  return () => unsubs.forEach((u) => u());
}

/** A project manager's assigned appraisals (via the index), live per appraisal. */
export function subscribePmAppraisals(pmUid: string, cb: (a: Appraisal[]) => void): Unsub {
  const subs: Record<string, Unsub> = {};
  const data: Record<string, Appraisal> = {};
  const emit = () => cb(Object.values(data));
  const indexUnsub = onValue(ref(database, apprIndex(pmUid)), (s) => {
    const idx: Record<string, string> = s.val() ?? {};
    for (const emp of Object.keys(subs)) if (!(emp in idx)) { subs[emp](); delete subs[emp]; delete data[emp]; }
    for (const [emp, cid] of Object.entries(idx)) {
      if (subs[emp]) continue;
      subs[emp] = onValue(ref(database, apprPath(emp, cid)), (snap) => {
        const v = snap.val();
        if (v) data[emp] = { ...v, id: cid, uid: emp }; else delete data[emp];
        emit();
      });
    }
    emit();
  });
  return () => { indexUnsub(); Object.values(subs).forEach((u) => u()); };
}

export async function createAppraisal(a: Appraisal): Promise<void> {
  const { id, uid } = a;
  const updates: Record<string, unknown> = { [apprPath(uid, id)]: a };
  if (a.pmUid) updates[`appraisalIndex/${a.pmUid}/${uid}`] = id;
  await update(ref(database), updates);
  await logAudit('appraisal.created', { uid, cycle: id });
}

export async function saveAppraisal(uid: string, id: string, patch: Partial<Appraisal>): Promise<void> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) clean[k] = v;
  await update(ref(database, apprPath(uid, id)), clean);
}

/** Move to the next stage, stamp it, and log the audit entry. */
export async function advanceAppraisal(
  uid: string, id: string, patch: Partial<Appraisal>, toStage: AppraisalStage, action: string,
): Promise<void> {
  await saveAppraisal(uid, id, { ...patch, stage: toStage });
  await logAudit(action, { uid, cycle: id, stage: toStage });
}

// ---------- Audit (append-only) ----------

export async function audit(actor: string, action: string, detail?: Record<string, unknown>): Promise<void> {
  const node = push(child(ref(database), P.audit()));
  await set(node, { actor, action, at: serverTimestamp(), ...(detail ? { detail } : {}) });
}
