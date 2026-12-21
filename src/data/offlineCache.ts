import type { AttendanceRecord, AttendanceSettings, Employee } from '@/types';

/**
 * Small local copies of what an offline cold start needs to reach the clock-in button: the
 * signed-in person's minimal profile, the last good attendance settings and their record for today.
 * Display only: the server and the database rules decide everything that matters.
 */
const meKey = (uid: string) => `aced-me:${uid}`;
const todayKey = (uid: string) => `aced-today:${uid}`;
export const lastSyncKey = (uid: string) => `aced-last-sync:${uid}`;
export const SETTINGS_KEY = 'aced-settings';
const LAST_UID_KEY = 'aced-last-uid';

/** What is kept of a profile: enough to show the shell and pick the right screens. */
export type CachedMe = Pick<Employee, 'uid' | 'firstName' | 'lastName' | 'roles' | 'archived' | 'reportingManager'>;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}
function remove(key: string) {
  try { localStorage.removeItem(key); } catch { /* storage blocked */ }
}
function parse(raw: string | null): unknown {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function saveMe(me: Employee) {
  const kept: CachedMe = { uid: me.uid, firstName: me.firstName, lastName: me.lastName, roles: me.roles ?? {} };
  if (me.archived !== undefined) kept.archived = me.archived;
  if (me.reportingManager !== undefined) kept.reportingManager = me.reportingManager;
  write(meKey(me.uid), kept);
}

/** The cached profile as an Employee (fields that are not kept are empty), or null. */
export function readMe(uid: string): Employee | null {
  const v = parse(read(meKey(uid)));
  if (!isObject(v) || v.uid !== uid || typeof v.firstName !== 'string' || typeof v.lastName !== 'string' || !isObject(v.roles)) return null;
  const me: Employee = {
    uid, firstName: v.firstName, lastName: v.lastName, roles: v.roles as Employee['roles'],
    email: '', department: '', position: '',
  };
  if (typeof v.archived === 'boolean') me.archived = v.archived;
  if (typeof v.reportingManager === 'string') me.reportingManager = v.reportingManager;
  return me;
}

/** Who is signed in on this device, for a start where Firebase is stuck checking; null once signed out. */
export function saveLastUid(uid: string | null) {
  if (uid === null) { remove(LAST_UID_KEY); return; }
  try { localStorage.setItem(LAST_UID_KEY, uid); } catch { /* storage full or blocked */ }
}
export function readLastUid(): string | null { return read(LAST_UID_KEY); }

export function forgetMe(uid: string) { remove(meKey(uid)); }

export function saveToday(uid: string, date: string, rec: AttendanceRecord | null) {
  write(todayKey(uid), { date, rec });
}

/** The cached record for `date` (`{ rec: null }` = known not clocked), or null when nothing is cached for that day. */
export function readToday(uid: string, date: string): { rec: AttendanceRecord | null } | null {
  const v = parse(read(todayKey(uid)));
  if (!isObject(v) || v.date !== date) return null;
  return { rec: isObject(v.rec) ? (v.rec as unknown as AttendanceRecord) : null };
}

export function saveSettings(s: AttendanceSettings) { write(SETTINGS_KEY, s); }

let settingsMemo: { raw: string; value: AttendanceSettings | null } | null = null;
/** The last good attendance settings seen on this device, or null. Same object while the stored copy is unchanged. */
export function readSettings(): AttendanceSettings | null {
  const raw = read(SETTINGS_KEY);
  if (!raw) return null;
  if (settingsMemo?.raw !== raw) {
    const v = parse(raw);
    const ok = isObject(v) && typeof v.workStart === 'string' && typeof v.workEnd === 'string' && Array.isArray(v.workingDays);
    settingsMemo = { raw, value: ok ? (v as unknown as AttendanceSettings) : null };
  }
  return settingsMemo.value;
}

/** Sign-out on a shared phone: forget this person's profile, today's record and clock-sync marker (the device id stays). */
export function clearUserCache(uid: string) {
  remove(meKey(uid));
  remove(todayKey(uid));
  remove(lastSyncKey(uid));
}
