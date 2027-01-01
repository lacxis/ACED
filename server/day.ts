import type { Announcement, AttendanceRecord, RollCall, RollCallLive, RollCallPerson, RoleSet, RunningLate } from '../src/types';
import { clocksIn, isHR } from '../src/domain/permissions';
import { cleanPhone, rollCount } from '../src/domain/day';
import { isOnsiteDay, isWorkingDay, rulesOn } from '../src/domain/schedule';
import { businessDate, businessTime } from '../src/domain/time';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { siteUrl } from './lib/env';
import { loadSettings } from './lib/settings';
import { sendTemplate, type MailOpts } from './lib/mail';
import { pushTo, type PushMsg, type PushOpts } from './lib/push';
import { placeOf, whereabouts } from './lib/whereabouts';
import { calendarKey, calendarOff } from './calendar';
import { hrUids, managerOf } from './notify';
import { ampm, due } from './push';

/** Things that happen during a day: running late, company notices and roll calls. Every write goes through here. */
export type DayInput =
  | { action: 'late.tell'; eta?: string; note?: string }
  | { action: 'late.cancel' }
  | { action: 'notice.post'; title: string; body: string }
  | { action: 'notice.remove'; id: string }
  | { action: 'calendar.link'; fresh?: boolean }
  | { action: 'calendar.off' }
  | { action: 'phone.save'; phone: string; uid?: string }
  | { action: 'rollcall.start'; drill: boolean }
  | { action: 'rollcall.answer'; id: string; status: 'safe' | 'out' }
  | { action: 'rollcall.mark'; id: string; uid: string; status: 'safe' | 'out' | null }
  | { action: 'rollcall.again'; id: string }
  | { action: 'rollcall.end'; id: string };
/** `told`: whether the message actually reached someone by push or email. They see it in ACED either way. */
export interface DayResult { id?: string; told?: boolean; key?: string }
type Opts = MailOpts & PushOpts;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LATE_MESSAGES = 3;
const NOTICES_PER_DAY = 10;
const AGAIN_MS = 60_000;
const STALE_MS = 12 * 3_600_000;

const id = (v: unknown): string => { if (typeof v !== 'string' || !ID_RE.test(v)) throw new ApiError('bad_request'); return v; };
const text = (v: unknown, max: number, optional = false): string => {
  if (v === undefined && optional) return '';
  if (typeof v !== 'string') throw new ApiError('bad_request');
  const t = v.trim();
  if ((!t && !optional) || t.length > max) throw new ApiError('bad_request');
  return t;
};
const first = (name: string) => name.split(' ')[0] || 'A colleague';
/** HR and admin post notices and run roll calls. */
const runs = (c: Caller) => isHR(c.roles) || c.roles.admin === true;
const onlyRuns = (c: Caller) => { if (!runs(c)) throw new ApiError('forbidden', 403); };

export async function day(store: Store, caller: Caller, input: DayInput, opts: Opts = {}): Promise<DayResult> {
  const a = (input ?? {}) as { action?: string } & Record<string, unknown>;
  switch (a.action) {
    case 'late.tell': return tellLate(store, caller, a, opts);
    case 'late.cancel':
      await store.update({ [`runningLate/${businessDate(store.now())}/${caller.uid}`]: null });
      return {};
    case 'notice.post': return postNotice(store, caller, a, opts);
    case 'notice.remove': {
      onlyRuns(caller);
      const key = id(a.id);
      const cur = await store.get<Announcement>(`announcements/${key}`);
      if (!cur) throw new ApiError('not_found');
      await store.update({ [`announcements/${key}`]: null, ...auditUpdate(store, caller.uid, 'notice.removed', { id: key, title: cur.title }) });
      return {};
    }
    case 'calendar.link': return { key: await calendarKey(store, caller.uid, a.fresh === true) };
    case 'calendar.off': await calendarOff(store, caller.uid); return {};
    case 'phone.save': return savePhone(store, caller, a);
    case 'rollcall.start': return startRollCall(store, caller, a.drill, opts);
    case 'rollcall.answer': case 'rollcall.mark': case 'rollcall.again': case 'rollcall.end': return inRollCall(store, caller, a, opts);
  }
  throw new ApiError('bad_request');
}

/* ---------- Running late ---------- */

/** Tells the line manager (HR when there is none). It explains; it does not change the late rule. */
async function tellLate(store: Store, caller: Caller, a: Record<string, unknown>, opts: Opts): Promise<DayResult> {
  if (!clocksIn(caller.roles)) throw new ApiError('forbidden', 403);
  const now = store.now(); const date = businessDate(now); const time = businessTime(now);
  const note = text(a.note, 140, true);
  const settings = await loadSettings(store);
  const end = rulesOn(date, settings).workEnd;
  if (!isWorkingDay(date, settings) || !isOnsiteDay(date, settings) || time >= end) throw new ApiError('not_working_day');
  const eta = a.eta === undefined || a.eta === '' ? '' : a.eta;
  if (typeof eta !== 'string' || (eta && (!TIME_RE.test(eta) || eta <= time || eta > end))) throw new ApiError('bad_request');
  const rec = await store.get<AttendanceRecord>(`records/${caller.uid}/${date}`);
  if (rec?.clockIn || rec?.declared) throw new ApiError('already_clocked_in');

  // Changing the time a few times is fine; it can't be used to fill a manager's phone.
  const tx = await store.transaction<number>(`rateLimits/late-${caller.uid}-${date}`, (n) => ((n ?? 0) >= LATE_MESSAGES ? undefined : (n ?? 0) + 1));
  if (!tx.committed) throw new ApiError('rate_limited');
  const row: RunningLate = { at: now.getTime(), ...(eta ? { eta } : {}), ...(note ? { note } : {}) };
  await store.update({ [`runningLate/${date}/${caller.uid}`]: row, ...auditUpdate(store, caller.uid, 'late.told', { date, ...(eta ? { eta } : {}) }) });

  const mgr = await managerOf(store, caller.uid);
  const to = (mgr ? [mgr] : await hrUids(store)).filter((u) => u !== caller.uid);
  const msg: PushMsg = { title: `${first(caller.name)} is running late`, body: `${eta ? `In by about ${ampm(eta)}.` : 'No time given yet.'}${note ? ` “${note}”` : ''}`, path: mgr ? '/attendance' : '/overview' };
  const told = await Promise.all(to.map((u) => reach(store, u, msg, opts)));
  return { told: told.some(Boolean) };
}

/** A push where they have the app, otherwise an email. True if one of them went. */
async function reach(store: Store, uid: string, msg: PushMsg, opts: Opts): Promise<boolean> {
  const p = await store.get<{ email?: string; archived?: boolean }>(`usersPublic/${uid}`);
  if (!p || p.archived === true) return false;
  if (await pushTo(store, uid, msg, opts)) return true;
  const link = (opts.baseUrl ?? siteUrl()).replace(/\/+$/, '') + msg.path;
  return !!p.email && sendTemplate(p.email, 'decision', { title: msg.title, detail: msg.body, link }, opts);
}

/* ---------- Phone numbers ---------- */

/** Your own number, or anyone's for HR and admin. Kept apart from the staff list, which every colleague can read. */
async function savePhone(store: Store, caller: Caller, a: Record<string, unknown>): Promise<DayResult> {
  const uid = a.uid === undefined ? caller.uid : id(a.uid);
  if (uid !== caller.uid) {
    onlyRuns(caller);
    const p = await store.get<{ archived?: boolean }>(`usersPublic/${uid}`);
    if (!p || p.archived === true) throw new ApiError('not_found');
  }
  const phone = typeof a.phone === 'string' ? cleanPhone(a.phone) : null;
  if (phone === null) throw new ApiError('bad_request');
  // An older number in the staff list goes, so the private one is the only copy. The log never holds the number.
  await store.update({ [`phones/${uid}`]: phone || null, [`usersPublic/${uid}/phone`]: null, ...auditUpdate(store, caller.uid, phone ? 'phone.saved' : 'phone.removed', { uid }) });
  return {};
}

/* ---------- Notices ---------- */

async function postNotice(store: Store, caller: Caller, a: Record<string, unknown>, opts: Opts): Promise<DayResult> {
  onlyRuns(caller);
  const title = text(a.title, 80); const body = text(a.body, 2000);
  const now = store.now(); const date = businessDate(now);
  const tx = await store.transaction<number>(`rateLimits/notice-${caller.uid}-${date}`, (n) => ((n ?? 0) >= NOTICES_PER_DAY ? undefined : (n ?? 0) + 1));
  if (!tx.committed) throw new ApiError('rate_limited');
  const key = store.newId();
  const row: Omit<Announcement, 'id'> = { title, body, by: caller.name, createdAt: date, at: now.getTime() };
  await store.update({ [`announcements/${key}`]: row, ...auditUpdate(store, caller.uid, 'notice.posted', { id: key, title }) });
  const staff = (await store.get<Record<string, { archived?: boolean }>>('usersPublic')) ?? {};
  const msg: PushMsg = { title, body: body.length > 140 ? `${body.slice(0, 139).trimEnd()}…` : body, path: '/notifications' };
  await Promise.all(Object.entries(staff).filter(([u, p]) => u !== caller.uid && p?.archived !== true).map(([u]) => pushTo(store, u, msg, opts)));
  return { id: key };
}

/* ---------- Roll call ---------- */

const rollMsg = (drill: boolean): PushMsg => ({
  title: drill ? 'Roll call: practice' : 'Roll call: are you safe?',
  body: drill ? 'This is a practice. Open ACED and tap “I’m safe”.' : 'Get to safety first. Then open ACED and tap “I’m safe”.', path: '/',
});

/** Everyone clocked in at the office is asked. People due in who haven't clocked in are asked too, and listed apart. */
async function startRollCall(store: Store, caller: Caller, drill: unknown, opts: Opts): Promise<DayResult> {
  onlyRuns(caller);
  if (typeof drill !== 'boolean') throw new ApiError('bad_request');
  const now = store.now(); const at = now.getTime(); const date = businessDate(now);
  const key = store.newId();
  const live: RollCallLive = { id: key, startedAt: at, byName: caller.name, ...(drill ? { drill: true } : {}) };
  const tx = await store.transaction<RollCallLive>('rollCallLive', (cur) => (cur ? undefined : live));
  if (!tx.committed) throw new ApiError('conflict');

  const [staff, roles, settings] = await Promise.all([
    store.get<Record<string, { archived?: boolean }>>('usersPublic'), store.get<Record<string, RoleSet>>('roles'), loadSettings(store),
  ]);
  const officeDay = isWorkingDay(date, settings) && isOnsiteDay(date, settings);
  const people: Record<string, RollCallPerson> = {};
  await Promise.all(Object.entries(staff ?? {}).filter(([u, p]) => p?.archived !== true && clocksIn(roles?.[u] ?? {})).map(async ([u]) => {
    const r = await store.get<AttendanceRecord>(`records/${u}/${date}`);
    if (r?.clockIn && !r.clockOut && !r.declared && r.workLocation === 'office') people[u] = { in: true };
    else if (officeDay && !r && (await due(store, u, date))) people[u] = { in: false };
  }));
  const row: RollCall = { startedAt: at, byName: caller.name, ...(drill ? { drill: true } : {}) };
  const expected = Object.values(people).filter((p) => p.in).length;
  await store.update({
    ...Object.fromEntries(Object.entries(row).map(([k, v]) => [`rollCalls/${key}/${k}`, v])),
    // One path a person, so an answer that arrives while this is being written is never overwritten.
    ...Object.fromEntries(Object.entries(people).map(([u, p]) => [`rollCalls/${key}/people/${u}/in`, p.in])),
    ...auditUpdate(store, caller.uid, 'rollcall.started', { id: key, drill, expected }),
  });
  await Promise.all(Object.keys(people).filter((u) => u !== caller.uid).map((u) => pushTo(store, u, rollMsg(drill), opts)));
  return { id: key };
}

async function inRollCall(store: Store, caller: Caller, a: { action?: string } & Record<string, unknown>, opts: Opts): Promise<DayResult> {
  const key = id(a.id);
  if (a.action !== 'rollcall.answer') onlyRuns(caller);
  const live = await store.get<RollCallLive>('rollCallLive');
  if (live?.id !== key) throw new ApiError('not_found');
  const at = store.now().getTime();

  if (a.action === 'rollcall.answer' || a.action === 'rollcall.mark') {
    const other = a.action === 'rollcall.mark';
    const uid = other ? id(a.uid) : caller.uid;
    if (a.status !== 'safe' && a.status !== 'out' && !(other && a.status === null)) throw new ApiError('bad_request');
    if (other) { const p = await store.get<{ archived?: boolean }>(`usersPublic/${uid}`); if (!p || p.archived === true) throw new ApiError('not_found'); }
    const base = `rollCalls/${key}/people/${uid}`;
    await store.update({
      [`${base}/status`]: a.status, [`${base}/at`]: a.status === null ? null : at, [`${base}/by`]: other && a.status !== null ? caller.name : null,
      ...(other ? auditUpdate(store, caller.uid, 'rollcall.marked', { id: key, uid, status: a.status ?? 'waiting' }) : {}),
    });
    return {};
  }

  const call = await store.get<RollCall>(`rollCalls/${key}`);
  if (a.action === 'rollcall.again') {
    const tx = await store.transaction<number>(`rollCalls/${key}/askedAt`, (cur) => (cur !== null && at - cur < AGAIN_MS ? undefined : at));
    if (!tx.committed) throw new ApiError('rate_limited');
    const { waiting, maybe } = rollCount(call?.people);
    await Promise.all([...waiting, ...maybe].filter((u) => u !== caller.uid).map((u) => pushTo(store, u, rollMsg(!!live.drill), opts)));
    return {};
  }
  await closeRollCall(store, key, call, caller.uid, caller.name);
  return {};
}

async function closeRollCall(store: Store, key: string, call: RollCall | null, actor: string, by: string) {
  const c = rollCount(call?.people);
  await store.update({
    rollCallLive: null, [`rollCalls/${key}/endedAt`]: store.now().getTime(), [`rollCalls/${key}/endedBy`]: by,
    ...auditUpdate(store, actor, 'rollcall.ended', { id: key, drill: !!call?.drill, of: c.of, safe: c.safe, out: c.out, unanswered: c.waiting.length }),
  });
}

/**
 * Just after midnight: yesterday's places and running-late notes go, so nobody can look back at them; days already
 * declared ahead (a week at a client) get today's place; and a forgotten roll call closes.
 */
export async function tidyDays(store: Store): Promise<{ removed: number; placed: number }> {
  const today = businessDate(store.now());
  const gone: Record<string, null> = {};
  for (const node of ['whereabouts', 'runningLate']) {
    for (const d of Object.keys((await store.get<Record<string, unknown>>(node)) ?? {})) if (d < today) gone[`${node}/${d}`] = null;
  }
  if (Object.keys(gone).length) await store.update(gone);
  const live = await store.get<RollCallLive>('rollCallLive');
  if (live && store.now().getTime() - live.startedAt > STALE_MS) await closeRollCall(store, live.id, await store.get<RollCall>(`rollCalls/${live.id}`), 'system', 'ACED');
  const uids = Object.keys((await store.get<Record<string, unknown>>('usersPublic')) ?? {});
  const placed: Record<string, string> = {};
  await Promise.all(uids.map(async (u) => {
    const place = placeOf(await store.get<AttendanceRecord>(`records/${u}/${today}`));
    if (place) placed[whereabouts(today, u)] = place;
  }));
  if (Object.keys(placed).length) await store.update(placed);
  return { removed: Object.keys(gone).length, placed: Object.keys(placed).length };
}
