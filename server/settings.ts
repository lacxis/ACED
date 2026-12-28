import type { AttendanceSettings, WatchlistSettings } from '../src/types';
import type { LeaveType } from '../src/domain/leave';
import { normalizeSettings } from '../src/domain/schedule';
import { businessDate } from '../src/domain/time';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadLeaveTypes } from './lib/settings';

export interface WeekRules { workStart: string; workEnd: string; lateThreshold: string; onsiteDays: number[]; wfhDays: number[] }
export type SettingsInput =
  | { action: 'schedule'; from: string; rules: WeekRules }
  | { action: 'cancelSchedule' }
  | { action: 'addHoliday'; date: string; name: string }
  | { action: 'removeHoliday'; date: string }
  | { action: 'addClient'; name: string }
  | { action: 'removeClient'; name: string }
  | { action: 'removeLeaveType'; id: string }
  | { action: 'saveLeaveType'; type: { id?: string; name: string; days: number; appliesTo?: string; singleStage?: boolean } }
  | { action: 'geofence'; enabled: boolean; lat: number; lng: number; radiusM: number; label?: string }
  | { action: 'limits'; graceDays: number; minAvailablePct: number }
  | ({ action: 'watchlist' } & Required<WatchlistSettings>)
  | { action: 'accessChecked'; uid: string };

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const bad = () => new ApiError('bad_request');
const realDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const t = Date.parse(`${v}T12:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const text = (v: unknown, max = 60) => { const s = typeof v === 'string' ? v.trim() : ''; if (!s || s.length > max) throw bad(); return s; };
const num = (v: unknown, lo: number, hi: number) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw bad(); return v; };
const slug = (s: string) => s.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 40);

function weekRules(r: unknown): WeekRules & { workingDays: number[] } {
  const g = (r ?? {}) as Record<string, unknown>;
  const time = (v: unknown) => { if (typeof v !== 'string' || !HM.test(v)) throw bad(); return v; };
  const days = (v: unknown) => {
    if (!Array.isArray(v) || v.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || new Set(v).size !== v.length) throw bad();
    return [...(v as number[])].sort((a, b) => a - b);
  };
  const out = { workStart: time(g.workStart), workEnd: time(g.workEnd), lateThreshold: time(g.lateThreshold), onsiteDays: days(g.onsiteDays), wfhDays: days(g.wfhDays) };
  if (out.workEnd <= out.workStart || out.lateThreshold < out.workStart || out.lateThreshold >= out.workEnd) throw bad();
  if (out.onsiteDays.some((d) => out.wfhDays.includes(d))) throw bad();
  const workingDays = [...out.onsiteDays, ...out.wfhDays].sort((a, b) => a - b);
  if (!workingDays.length) throw bad();
  return { ...out, workingDays };
}

/**
 * Company settings, admin only. Every change is checked and written to the activity log here:
 * the browser cannot write settings. Changes to the week start tomorrow or later, never in the past.
 */
export async function settings(store: Store, caller: Caller, input: SettingsInput): Promise<{ ok: true }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const today = businessDate(store.now());
  // Never aborts: the database may first offer an empty copy and then ask again with the real one.
  const change = (fn: (s: AttendanceSettings) => AttendanceSettings) =>
    store.transaction<AttendanceSettings>('settings/attendance', (cur) => fn(normalizeSettings(cur)));
  const done = async (action: string, detail: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    await store.update({ ...more, ...auditUpdate(store, caller.uid, `settings.${action}`, detail) });
    return { ok: true } as const;
  };

  switch (input?.action) {
    case 'schedule': {
      const rules = weekRules(input.rules);
      if (!realDate(input.from) || input.from <= today || Date.parse(input.from) > Date.parse(today) + 366 * 86_400_000) throw bad();
      const from = input.from;
      await change((s) => ({ ...s, versions: [...(s.versions ?? []).filter((v) => v.from <= today), { from, ...rules }] }));
      return done('week', { from, ...rules });
    }
    case 'cancelSchedule':
      await change((s) => ({ ...s, versions: (s.versions ?? []).filter((v) => v.from <= today) }));
      return done('weekCancelled', {});
    case 'addHoliday': {
      const name = text(input.name);
      const date = input.date;
      if (!realDate(date) || date <= today) throw bad();
      await change((s) => ({ ...s, holidays: [...(s.holidays ?? []).filter((h) => h.date !== date), { date, name }].sort((a, b) => a.date.localeCompare(b.date)) }));
      return done('holidayAdded', { date, name });
    }
    case 'removeHoliday': {
      const date = input.date;
      if (!realDate(date) || date <= today) throw bad();
      const name = normalizeSettings(await store.get<AttendanceSettings>('settings/attendance')).holidays?.find((h) => h.date === date)?.name;
      if (!name) return { ok: true };
      await change((s) => ({ ...s, holidays: (s.holidays ?? []).filter((h) => h.date !== date) }));
      return done('holidayRemoved', { date, name });
    }
    case 'addClient':
    case 'removeClient': {
      const name = text(input.name);
      const add = input.action === 'addClient';
      await store.transaction<string[] | Record<string, string>>('settings/clients', (cur) => {
        const rest = Object.values(cur ?? {}).filter((c) => c.toLowerCase() !== name.toLowerCase());
        return add ? [...rest, name] : rest;
      });
      return done(add ? 'clientAdded' : 'clientRemoved', { name });
    }
    case 'removeLeaveType': {
      // Past requests keep the type's name, so they still read correctly. Annual leave stays: balances and planning use it.
      const id = typeof input.id === 'string' ? input.id : '';
      const list = await loadLeaveTypes(store);
      const row = list.find((x) => x.id === id);
      if (!row) throw new ApiError('not_found');
      if (id === 'annual' || list.length < 2) throw bad();
      return done('leaveTypeRemoved', { name: row.name }, { 'settings/leaveTypes': list.filter((x) => x.id !== id) });
    }
    case 'saveLeaveType': {
      const t = (input.type ?? {}) as Record<string, unknown>;
      const name = text(t.name, 40);
      const days = num(t.days, 0, 365);
      const appliesTo = t.appliesTo ?? 'all';
      if (appliesTo !== 'all' && appliesTo !== 'female' && appliesTo !== 'male') throw bad();
      const list = await loadLeaveTypes(store);
      const at = typeof t.id === 'string' ? list.findIndex((x) => x.id === t.id) : -1;
      if (typeof t.id === 'string' && at < 0) throw new ApiError('not_found');
      const id = at >= 0 ? list[at].id : slug(name);
      if (!id || list.some((x, i) => i !== at && (x.id === id || x.name.toLowerCase() === name.toLowerCase()))) throw new ApiError('conflict');
      // Past requests carry the type's name, so an existing type keeps it.
      const row: LeaveType = { id, name: at >= 0 ? list[at].name : name, days, appliesTo, singleStage: t.singleStage === true };
      const next = at >= 0 ? list.map((x, i) => (i === at ? row : x)) : [...list, row];
      return done('leaveType', { name: row.name, days, appliesTo, singleStage: row.singleStage }, { 'settings/leaveTypes': next });
    }
    case 'geofence': {
      const enabled = input.enabled;
      if (typeof enabled !== 'boolean') throw bad();
      const g = { enabled, lat: num(input.lat, -90, 90), lng: num(input.lng, -180, 180), radiusM: Math.round(num(input.radiusM, 50, 500)), label: typeof input.label === 'string' ? input.label.trim().slice(0, 60) : '' };
      if (enabled && !g.lat && !g.lng) throw bad(); // the office has to be set first
      await change((s) => ({ ...s, geofence: g }));
      return done('office', { enabled, radiusM: g.radiusM });
    }
    case 'limits': {
      const graceDays = num(input.graceDays, 0, 10); const minAvailablePct = num(input.minAvailablePct, 0, 100);
      if (!Number.isInteger(graceDays) || !Number.isInteger(minAvailablePct)) throw bad();
      await change((s) => ({ ...s, graceDays, minAvailablePct }));
      return done('limits', { graceDays, minAvailablePct });
    }
    case 'watchlist': {
      const int = (v: unknown, lo: number, hi: number) => { const n = num(v, lo, hi); if (!Number.isInteger(n)) throw bad(); return n; };
      const w: Required<WatchlistSettings> = { lateSyncMin: int(input.lateSyncMin, 5, 720), sameDeviceMin: int(input.sameDeviceMin, 1, 60), lateWeekdays: int(input.lateWeekdays, 2, 5), longDayHours: int(input.longDayHours, 8, 16), longDays: int(input.longDays, 2, 7) };
      await change((s) => ({ ...s, watchlist: w }));
      return done('watchlist', w);
    }
    case 'accessChecked': {
      const uid = input.uid;
      if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(uid)) throw bad();
      if (!(await store.get(`usersPublic/${uid}`))) throw new ApiError('not_found');
      return done('accessChecked', { uid }, { [`settings/accessChecked/${uid}`]: store.now().getTime() });
    }
    default: throw bad();
  }
}
