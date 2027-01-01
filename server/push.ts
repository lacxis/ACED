import type { AttendanceRecord, LeaveRequest, RoleSet, RunningLate } from '../src/types';
import { clocksIn, isHR } from '../src/domain/permissions';
import { isOnsiteDay, isWorkingDay, rulesOn } from '../src/domain/schedule';
import { businessDate, businessTime, hmToMinutes } from '../src/domain/time';
import { stillLate } from '../src/domain/day';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadSettings } from './lib/settings';
import { lineManagerOf } from './lib/manager';
import { sendTemplate, type MailOpts } from './lib/mail';
import { pushTo, tokenId, type PushOpts, type PushToken } from './lib/push';
import { siteUrl } from './lib/env';

export type PushInput =
  | { action: 'register'; token: string; remind: boolean }
  | { action: 'unregister'; token: string }
  | { action: 'nudge'; uids: string[] };
export type NudgeResult = { nudged: string[]; already: string[]; skipped: string[] };
type Opts = MailOpts & PushOpts;

const TOKEN_RE = /^[A-Za-z0-9_:.-]{20,4096}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DEVICES = 10;
const MAX_NUDGES = 100;

interface Pub { firstName?: string; email?: string; archived?: boolean; reportingManager?: string }

export async function push(store: Store, caller: Caller, input: PushInput, opts: Opts = {}): Promise<{ remind: boolean } | { ok: true } | NudgeResult> {
  if (input?.action === 'register' || input?.action === 'unregister') {
    if (typeof input.token !== 'string' || !TOKEN_RE.test(input.token)) throw new ApiError('bad_request');
    const id = tokenId(input.token);
    if (input.action === 'unregister') { await store.update({ [`pushTokens/${caller.uid}/${id}`]: null }); return { ok: true }; }
    if (typeof input.remind !== 'boolean') throw new ApiError('bad_request');
    const rows = (await store.get<Record<string, PushToken>>(`pushTokens/${caller.uid}`)) ?? {};
    // Keep the newest few devices: old phones drop off on their own.
    const old = Object.entries(rows).filter(([k]) => k !== id).sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0)).slice(MAX_DEVICES - 1);
    await store.update({ [`pushTokens/${caller.uid}/${id}`]: { token: input.token, at: store.now().getTime(), remind: input.remind }, ...Object.fromEntries(old.map(([k]) => [`pushTokens/${caller.uid}/${k}`, null])) });
    return { remind: input.remind };
  }
  if (input?.action === 'nudge') return nudge(store, caller, input.uids, opts);
  throw new ApiError('bad_request');
}

/** One reminder to people who aren't in and have no leave: once a person a day, from their line manager or HR, and logged. */
async function nudge(store: Store, caller: Caller, uids: unknown, opts: Opts): Promise<NudgeResult> {
  if (!Array.isArray(uids) || !uids.length || uids.length > MAX_NUDGES || uids.some((u) => typeof u !== 'string' || !ID_RE.test(u))) throw new ApiError('bad_request');
  const hr = isHR(caller.roles);
  const out: NudgeResult = { nudged: [], already: [], skipped: [] };
  const now = store.now(); const date = businessDate(now); const nowMin = hmToMinutes(businessTime(now));
  const settings = await loadSettings(store);
  const open = isWorkingDay(date, settings) && nowMin > hmToMinutes(rulesOn(date, settings).lateThreshold);
  for (const uid of new Set(uids as string[])) {
    const lm = await lineManagerOf(store, uid);
    if (!hr && !(lm.active && lm.manager === caller.uid)) throw new ApiError('forbidden');
    if (!open || (await saidLate(store, uid, date, nowMin)) || !(await due(store, uid, date))) { out.skipped.push(uid); continue; }
    const tx = await store.transaction<{ by: string; at: number }>(`nudges/${date}/${uid}`, (cur) => (cur ? undefined : { by: caller.uid, at: now.getTime() }));
    if (!tx.committed) { out.already.push(uid); continue; }
    const pub = await store.get<Pub>(`usersPublic/${uid}`);
    const msg = { title: 'You’re not clocked in yet', body: `Clock in when you get there. Off today? Ask for leave so ${caller.name.split(' ')[0] || 'your manager'} knows.`, path: '/' };
    const how = (await pushTo(store, uid, msg, opts)) ? 'push' : pub?.email && (await sendTemplate(pub.email, 'nudge', { name: pub.firstName ?? '', body: msg.body, link: `${(opts.baseUrl ?? siteUrl()).replace(/\/+$/, '')}/` }, opts)) ? 'email' : 'none';
    await store.update(auditUpdate(store, caller.uid, 'nudge.sent', { uid, date, how }));
    out.nudged.push(uid);
  }
  return out;
}

/** Due in today and not there: an active person who clocks in, nothing recorded, no approved leave. */
export async function due(store: Store, uid: string, date: string): Promise<boolean> {
  const [pub, roles, rec, leaves] = await Promise.all([
    store.get<Pub>(`usersPublic/${uid}`), store.get<RoleSet>(`roles/${uid}`),
    store.get<AttendanceRecord>(`records/${uid}/${date}`), store.get<Record<string, LeaveRequest>>(`leaves/${uid}`),
  ]);
  if (!pub || pub.archived === true || !clocksIn(roles ?? {})) return false;
  if (rec?.clockIn || rec?.declared) return false;
  return !Object.values(leaves ?? {}).some((l) => l?.status === 'approved' && l.startDate <= date && l.endDate >= date);
}

/** They have said they're running late, and the time they gave (if any) hasn't passed. */
async function saidLate(store: Store, uid: string, date: string, nowMin: number): Promise<boolean> {
  return stillLate(await store.get<RunningLate>(`runningLate/${date}/${uid}`), nowMin);
}

const WINDOW = 15;
/**
 * Runs every 15 minutes (scheduled). In the quarter hour before the late line it reminds people due at the
 * office who haven't clocked in; an hour after the working day it reminds anyone still clocked in. Only
 * devices with reminders on; once a person a day each; never on leave, holidays, days off or home days.
 */
export async function reminders(store: Store, opts: PushOpts = {}): Promise<{ sent: number }> {
  const now = store.now(); const date = businessDate(now); const m = hmToMinutes(businessTime(now));
  const settings = await loadSettings(store);
  if (!isWorkingDay(date, settings)) return { sent: 0 };
  const r = rulesOn(date, settings);
  const late = hmToMinutes(r.lateThreshold); const after = hmToMinutes(r.workEnd) + 60;
  const kind = m >= late - WINDOW && m < late ? 'in' : m >= after && m < after + WINDOW ? 'out' : null;
  if (!kind || (kind === 'in' && !isOnsiteDay(date, settings))) return { sent: 0 };
  const devices = (await store.get<Record<string, Record<string, PushToken>>>('pushTokens')) ?? {};
  let sent = 0;
  for (const [uid, rows] of Object.entries(devices)) {
    if (!Object.values(rows ?? {}).some((t) => t?.remind === true)) continue;
    if (kind === 'in' ? (await saidLate(store, uid, date, m)) || !(await due(store, uid, date)) : !(await stillIn(store, uid, date))) continue;
    const tx = await store.transaction<number>(`jobs/remind-${kind}/${date}/${uid}`, (cur) => (cur ? undefined : now.getTime()));
    if (!tx.committed) continue;
    const msg = kind === 'in'
      ? { title: 'Not clocked in yet', body: `You’re on time until ${ampm(r.lateThreshold)}.`, path: '/' }
      : { title: 'Still clocked in?', body: 'Clock out on ACED if you’ve left.', path: '/' };
    if (await pushTo(store, uid, msg, opts, true)) sent++;
  }
  return { sent };
}
export const ampm = (hm: string) => { const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
async function stillIn(store: Store, uid: string, date: string): Promise<boolean> {
  const rec = await store.get<AttendanceRecord>(`records/${uid}/${date}`);
  return !!rec?.clockIn && !rec.clockOut && !rec.declared;
}
