import type { AppraisalFormula } from '@/domain/appraisal-score';
import type { AppraisalCycle } from '@/types';
import {
  ref, onValue, get, set, update, push, child,
  query, orderByChild, orderByKey, startAt, endAt, limitToLast, limitToFirst,
  type Database,
} from 'firebase/database';
import { db } from '@/firebase/config';
import type {
  Employee, RoleGrants, RoleSet, AttendanceRecord, WorkLocation, LeaveRequest,
  AttendanceSettings, CorrectionRequest, Announcement, Appraisal, EarlyOut,
} from '@/types';
import { toEmployee, toLeaveList, toCorrectionList, type PublicRow } from './map';
import type { LeaveType } from '@/domain/leave';
import type { PersonRecords } from '@/domain/register';
import type { Position } from '@/domain/geo';
import type { ExportFile, ExportInput } from '../../server/export';
import type { SettingsInput } from '../../server/settings';
import type { NudgeResult } from '../../server/push';
import type { ImportResultRow, PendingInvite } from '../../server/invite';
import { callServer } from './api';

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
export function subscribeStaff(cb: (staff: Employee[]) => void, onError?: (e: unknown) => void): Unsub {
  let pub: Record<string, PublicRow> = {};
  let roles: Record<string, RoleSet> = {};
  let havePub = false;
  const emit = () => {
    if (!havePub) return;
    const list = Object.keys(pub).map((uid) => toEmployee(uid, pub[uid], roles[uid] ?? {}));
    list.sort((a, b) => a.firstName.localeCompare(b.firstName));
    cb(list);
  };
  const u1 = onValue(ref(database, P.usersPublic()), (s) => { pub = s.val() ?? {}; havePub = true; emit(); }, (e) => onError?.(e));
  const u2 = onValue(ref(database, P.roles()), (s) => { roles = s.val() ?? {}; emit(); }, (e) => onError?.(e));
  return () => { u1(); u2(); };
}

/** The signed-in person's own Employee record (profile + roles), live. */
export function subscribeMe(uid: string, cb: (me: Employee | null) => void, onError?: (e: unknown) => void): Unsub {
  let pub: PublicRow | null = null;
  let roles: RoleSet = {};
  let havePub = false;
  let haveRoles = false;
  // Wait for both: a profile shown before its roles reads as plain staff, and screens that
  // check roles (Overview sends non-HR back to Today) would act on that wrong first answer.
  const emit = () => {
    if (!havePub || !haveRoles) return;
    cb(pub ? toEmployee(uid, pub, roles) : null);
  };
  const u1 = onValue(ref(database, P.userPublic(uid)), (s) => { pub = s.val(); havePub = true; emit(); }, (e) => onError?.(e));
  // A failed roles read counts as no roles, so the app does not wait for ever.
  const u2 = onValue(ref(database, P.roleOf(uid)), (s) => { roles = s.val() ?? {}; haveRoles = true; emit(); }, (e) => { onError?.(e); haveRoles = true; emit(); });
  return () => { u1(); u2(); };
}

// ---------- Attendance records ----------

export function subscribeRecord(uid: string, date: string, cb: (rec: AttendanceRecord | null) => void, onError?: (e: unknown) => void): Unsub {
  return onValue(ref(database, P.record(uid, date)), (s) => cb(s.val()), (e) => onError?.(e));
}

/** All of a person's records, newest first (for their history view). */
export async function getHistory(uid: string): Promise<{ date: string; rec: AttendanceRecord }[]> {
  const s = await get(ref(database, P.records(uid)));
  const val: Record<string, AttendanceRecord> = s.val() ?? {};
  return Object.entries(val)
    .map(([date, rec]) => ({ date, rec }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** One day's record for a set of people, live. Someone whose record can't be read counts as no record. */
export function subscribeTodayFor(uids: string[], date: string, cb: (map: Record<string, AttendanceRecord | null>) => void): Unsub {
  const out: Record<string, AttendanceRecord | null> = {};
  const set = (uid: string, rec: AttendanceRecord | null) => { out[uid] = rec; if (Object.keys(out).length === uids.length) cb({ ...out }); };
  const unsubs = uids.map((uid) => onValue(ref(database, P.record(uid, date)), (s) => set(uid, s.val()), () => set(uid, null)));
  return () => unsubs.forEach((u) => u());
}

/** Records between two dates, and each person's first ever day, read as ranges so no whole history is downloaded. */
export async function getRecordsBetween(uids: string[], from: string, to: string): Promise<Record<string, PersonRecords>> {
  const rows = await Promise.all(uids.map(async (uid) => {
    const all = ref(database, P.records(uid));
    const [some, start] = await Promise.all([get(query(all, orderByKey(), startAt(from), endAt(to))), get(query(all, orderByKey(), limitToFirst(1)))]);
    return [uid, { recs: (some.val() as PersonRecords['recs'] | null) ?? {}, first: Object.keys((start.val() as object | null) ?? {})[0] }] as const;
  }));
  return Object.fromEntries(rows);
}

/** A month or a day as a CSV, made on the server for the people the caller can see. */
export const exportReport = (input: ExportInput) => callServer<ExportFile>('export', input);

/** `date` and `time` are deprecated and ignored: the server stamps both. */
export async function clockIn(
  uid: string, date: string, time: string,
  location: WorkLocation, clientId?: string, position?: Position,
): Promise<void> {
  void uid; void date; void time; void clientId; void location;
  await callServer('clock', { action: 'in', location: 'office', ...(position ? { position } : {}) });
}

/** `date` and `time` are deprecated and ignored: the server stamps both. */
export async function clockOut(uid: string, date: string, time: string): Promise<void> {
  void uid; void date; void time;
  await callServer('clock', { action: 'out' });
}

/** Tell the server this device is online now; the server records the sync itself (judges later offline clock-ins). */
export async function syncClock(deviceId: string): Promise<{ serverTime: number }> {
  return callServer<{ serverTime: number }>('clock', { action: 'sync', deviceId, deviceTime: Date.now() });
}

/** One-tap "I'm working from home" — present for the day, no timed clock. */
export async function confirmWfh(uid: string, date: string): Promise<void> {
  void uid; void date;
  await callServer('clock', { action: 'wfh' });
}

/** Declare client-site work across one or more working days — present, no timed clock. */
export async function declareClient(uid: string, dates: string[], clientName: string): Promise<void> {
  void uid;
  await callServer('clock', { action: 'client', dates, clientId: clientName });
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

export type AwayDays = Record<string, Record<string, true>>;
/** Who in a line manager's team is on leave or has asked for it, by day. Names and days only: never the type or reason. */
export function subscribeTeamAway(manager: string, from: string, to: string, cb: (away: AwayDays) => void): Unsub {
  return onValue(query(ref(database, `teamAway/${manager}`), orderByKey(), startAt(from), endAt(to)), (s) => cb((s.val() as AwayDays) ?? {}), () => cb({}));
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

/** Apply for leave. The server computes days/stages and keeps the reason private (leaveReasons). */
export async function applyLeave(uid: string, draft: Omit<LeaveRequest, 'id' | 'uid'>, hand?: { cover: string; handover: string }): Promise<string> {
  void uid;
  const r = await callServer<{ id: string }>('leave', {
    action: 'apply', typeId: draft.type, startDate: draft.startDate, endDate: draft.endDate,
    ...(draft.reason ? { reason: draft.reason } : {}),
    ...(hand?.cover ? { cover: hand.cover, handover: hand.handover.trim() } : {}),
  });
  return r.id;
}

/** Employee withdraws their own request — allowed until it is finally approved. */
export async function cancelLeave(uid: string, id: string): Promise<void> {
  void uid;
  await callServer('leave', { action: 'withdraw', id });
}

/** Say yes or no to a leave request. The server works out the stage; a note with a no is shown to the person. */
export async function decideLeave(ownerUid: string, id: string, approve: boolean, note = ''): Promise<void> {
  await callServer('leave', { action: approve ? 'approve' : 'reject', ownerUid, id, ...(note ? { note } : {}) });
}

/** Leave reason, kept private in leaveReasons/{uid}/{id} (owner, line manager and HR can read). */
export function subscribeLeaveReason(uid: string, id: string, cb: (r: { reason: string; declined: string }) => void): Unsub {
  return onValue(ref(database, `leaveReasons/${uid}/${id}`), (s) => {
    const v = s.val() as { reason?: string; declined?: string } | null;
    cb({ reason: v?.reason ?? '', declined: v?.declined ?? '' });
  }, () => cb({ reason: '', declined: '' }));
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
  void uid;
  const r = await callServer<{ id: string }>('correction', {
    action: 'request', date: draft.date, reason: draft.reason,
    ...(draft.clockIn ? { clockIn: draft.clockIn } : {}),
    ...(draft.clockOut ? { clockOut: draft.clockOut } : {}),
    ...(draft.workLocation ? { workLocation: draft.workLocation } : {}),
  });
  return r.id;
}

export async function cancelCorrection(uid: string, id: string): Promise<void> {
  void uid;
  await callServer('correction', { action: 'cancel', id });
}

/** Approve (the server applies it to the record) or reject a correction. HR only. */
export async function decideCorrection(
  ownerUid: string, id: string, approve: boolean, note = '',
): Promise<void> {
  await callServer('correction', { action: 'decide', ownerUid, id, approve, ...(note ? { note } : {}) });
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
  void uid; void date; // the server uses its own business date
  await callServer('early-out', { action: 'request', reason });
}

export async function cancelEarlyOut(uid: string, date: string): Promise<void> {
  void uid;
  await callServer('early-out', { action: 'cancel', date });
}

/** Approve or reject an early clock-out. The server checks who may decide. */
export async function decideEarlyOut(
  ownerUid: string, date: string, approve: boolean, note = '',
): Promise<void> {
  await callServer('early-out', { action: 'decide', ownerUid, approve, date, ...(note ? { note } : {}) });
}

// ---------- Admin: profile + roles ----------

export async function saveProfile(
  uid: string,
  pub: Partial<Record<keyof PublicRow, string | null | undefined>>,
): Promise<void> {
  // RTDB's update() rejects any `undefined` value, so strip those keys.
  // `null` is kept deliberately — it clears a field (e.g. removing a line manager).
  // The reporting line is not a browser write: the server checks it and audits it.
  const clean: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(pub)) if (v !== undefined && k !== 'reportingManager') clean[k] = v;
  // Manager first: if the server refuses it, nothing else has been saved.
  if (pub.reportingManager !== undefined) {
    await callServer('admin', { action: 'setManager', uid, managerUid: pub.reportingManager });
  }
  await update(ref(database, P.userPublic(uid)), clean);
}

export async function setRoles(uid: string, roles: RoleSet): Promise<void> {
  await callServer('roles', { action: 'set', uid, roles });
}

/** Give someone temporary HR cover until `until` (ms epoch, at most 90 days ahead). Admin only. */
export async function grantHrCover(uid: string, until: number): Promise<void> {
  await callServer('roles', { action: 'grantCover', uid, until });
}

export async function revokeHrCover(uid: string): Promise<void> {
  await callServer('roles', { action: 'revokeCover', uid });
}

/** Archive (reversible) or restore someone. Their records stay. `newManagerUid` says who takes their team (null: nobody). */
export async function setArchived(uid: string, archived: boolean, newManagerUid?: string | null): Promise<void> {
  await callServer('admin', { action: 'archive', uid, archived, ...(newManagerUid === undefined ? {} : { newManagerUid }) });
}

export function subscribeRoleGrants(cb: (g: Record<string, RoleGrants>) => void): Unsub {
  return onValue(ref(database, 'roleGrants'), (s) => cb(s.val() ?? {}), () => cb({}));
}

// ---------- Invitations (server only: the browser can't read them) ----------
export type { PendingInvite, ImportResultRow as ImportResult } from '../../server/invite';
export interface NewInvite { firstName: string; lastName: string; email: string; reportingManager?: string }
export const createInvite = (i: NewInvite) => callServer<{ link?: string }>('invite', { ...i, roles: { employee: true } });
export const listInvites = async () => (await callServer<{ invites: PendingInvite[] }>('invite', { action: 'list' })).invites;
export const cancelInvite = (id: string) => callServer<unknown>('invite', { action: 'cancel', id });
export const resendInvite = (id: string) => callServer<{ link?: string }>('invite', { action: 'resend', id });
export const importPeople = async (rows: object[]) => (await callServer<{ results: ImportResultRow[] }>('admin-import', { rows })).results;

// ---------- Settings ----------

export function subscribeSettings(cb: (s: AttendanceSettings | null) => void, onError?: (e: unknown) => void): Unsub {
  return onValue(ref(database, P.settingsAttendance()), (snap) => cb(snap.val()), (e) => onError?.(e));
}

/** Every settings change goes through the server, which checks it and writes it to the activity log. */
export const saveSettings = (input: SettingsInput) => callServer<unknown>('settings', input);

/** HR's dismissed watchlist flags (server-written, HR-only read). */
export function subscribeWatchDismissed(cb: (d: Record<string, unknown>) => void, onError?: (e: Error) => void): Unsub {
  return onValue(ref(database, 'watchDismissed'), (s) => cb(s.val() ?? {}), (e) => onError?.(e));
}
export const nudgePeople = (uids: string[]) => callServer<NudgeResult>('push', { action: 'nudge', uids });
export const dismissWatch = (key: string) => callServer<{ key: string }>('watch', { action: 'dismiss', key });

export function subscribeLeaveTypes(cb: (t: LeaveType[] | null) => void, onError?: (e: unknown) => void): Unsub {
  return onValue(ref(database, 'settings/leaveTypes'), (snap) => cb(snap.val()), (e) => onError?.(e));
}
/** Per-employee leave day allowances, by leave-type id. Overrides the global default. */
export function subscribeLeaveEntitlements(uid: string, cb: (m: Record<string, number>) => void): Unsub {
  return onValue(ref(database, `leaveEntitlements/${uid}`), (s) => cb(s.val() ?? {}));
}
export async function saveLeaveEntitlements(uid: string, map: Record<string, number>): Promise<void> {
  await callServer('admin', { action: 'setEntitlements', uid, entitlements: map });
}

export interface AuditEntry {
  id: string; actor: string; action: string; at: number; detail?: Record<string, unknown>;
  /** From the old ACED app: the action is already a sentence, and the name of who did it is kept with it. */
  legacy?: { name?: string };
}

/** One stored log row in today's shape. Rows from the old app keep their time in `timestamp` (text) and their
 *  person in `adminId`/`adminName`; a row with no usable time gets NaN, which the screen shows as an unknown date. */
export function toAuditEntry(id: string, raw: unknown): AuditEntry {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const at = typeof e.at === 'number' ? e.at : typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : typeof e.timestamp === 'number' ? e.timestamp : NaN;
  const old = typeof e.at !== 'number' && ('adminId' in e || 'timestamp' in e);
  return {
    id,
    actor: typeof e.actor === 'string' ? e.actor : typeof e.adminId === 'string' ? e.adminId : '',
    action: typeof e.action === 'string' ? e.action : 'unknown',
    at,
    ...(e.detail && typeof e.detail === 'object' ? { detail: e.detail as Record<string, unknown> } : {}),
    ...(old ? { legacy: { ...(typeof e.adminName === 'string' ? { name: e.adminName } : {}) } } : {}),
  };
}

/** The most recent audit entries, newest first. Admins only. */
export function subscribeAudit(limit: number, cb: (e: AuditEntry[]) => void, onError?: (e: Error) => void): Unsub {
  const q = query(ref(database, P.audit()), orderByChild('at'), limitToLast(limit));
  return onValue(q, (s) => {
    const val: Record<string, unknown> = s.val() ?? {};
    const list = Object.entries(val).map(([id, e]) => toAuditEntry(id, e));
    list.sort((a, b) => (Number.isFinite(b.at) ? b.at : 0) - (Number.isFinite(a.at) ? a.at : 0));
    cb(list);
  }, (e) => onError?.(e));
}

export function subscribeAccessChecked(cb: (c: Record<string, number>) => void): Unsub {
  return onValue(ref(database, 'settings/accessChecked'), (s) => cb(s.val() ?? {}), () => cb({}));
}

export function subscribeClients(cb: (c: string[] | null) => void): Unsub {
  return onValue(ref(database, 'settings/clients'), (snap) => cb(snap.val()));
}

// ---------- Announcements ----------

export function subscribeAnnouncements(cb: (a: Announcement[]) => void, onError?: (e: unknown) => void): Unsub {
  return onValue(ref(database, 'announcements'), (s) => {
    const val: Record<string, Omit<Announcement, 'id'>> = s.val() ?? {};
    const list = Object.entries(val).map(([id, a]) => ({ ...a, id }));
    list.sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
    cb(list);
  }, (e) => onError?.(e));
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
  await callServer('appraisal', { action: 'create', appraisal: a });
}

export async function saveAppraisal(uid: string, id: string, patch: Partial<Appraisal>): Promise<void> {
  await callServer('appraisal', { action: 'save', uid, id, patch });
}

/** HR's scoring formula, or null when none is set (results are provisional). */
export function subscribeAppraisalFormula(cb: (f: (AppraisalFormula & { setAt?: string; setBy?: string }) | null) => void, onError?: (e: Error) => void): Unsub {
  return onValue(ref(database, 'appraisalFormula'), (s) => cb(s.val() ?? null), (e) => onError?.(e));
}
export const saveAppraisalFormula = (formula: AppraisalFormula | null) => callServer<{ ok: true }>('appraisal', { action: 'formula', formula });

/** Every quarter's record: due dates and the formula fixed when it started. */
export function subscribeAppraisalCycles(cb: (c: Record<string, AppraisalCycle>) => void, onError?: (e: Error) => void): Unsub {
  return onValue(ref(database, 'appraisalCycles'), (s) => cb(s.val() ?? {}), (e) => onError?.(e));
}
export const startAppraisalCycle = (cycle: { id: string; name: string; period?: string; due: AppraisalCycle['due'] }) =>
  callServer<{ ok: true }>('appraisal', { action: 'startCycle', cycle });
export const applyFormulaToCycle = (cycleId: string) => callServer<{ ok: true; unfinished: number; reasked?: number }>('appraisal', { action: 'applyFormula', cycleId });

// Phase 5 steps after the line manager. The server checks who may act and moves the stage.
type Ref = { uid: string; id: string };
export const respondToAppraisal = (r: Ref, answer: 'agree' | 'discuss' | 'disagree', more: { items?: string[]; note?: string } = {}) =>
  callServer('appraisal', { action: 'respond', ...r, answer, ...more });
export const recordAppraisalTalk = (r: Ref, outcome: 'changed' | 'kept', reason: string, scores: { kpis?: unknown; qualitative?: unknown } = {}) =>
  callServer('appraisal', { action: 'talk', ...r, outcome, reason, ...scores });
export const replyToAppraisal = (r: Ref, answer: 'agree' | 'disagree', note?: string) => callServer('appraisal', { action: 'reply', ...r, answer, ...(note ? { note } : {}) });
export const sendAppraisalBack = (r: Ref, note: string, to?: 'manager' | 'talk') => callServer('appraisal', { action: 'sendBack', ...r, note, ...(to ? { to } : {}) });
export const extendAppraisal = (r: Ref) => callServer('appraisal', { action: 'extend', ...r });
export const nudgeAppraisalHolders = (items: Ref[]) => callServer<{ ok: true; nudged: number; already: number }>('appraisal', { action: 'nudge', items });

/** Submit to the next stage. The server picks the stage and stamps the time. */
export async function advanceAppraisal(uid: string, id: string, patch: Partial<Appraisal>): Promise<void> {
  await callServer('appraisal', { action: 'advance', uid, id, patch });
}

