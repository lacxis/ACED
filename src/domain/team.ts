import type { AttendanceRecord, AttendanceSettings, LeaveRequest } from '@/types';
import { isWorkingDay, scheduledLocation, rulesOn } from './schedule';
import { hmToMinutes } from './time';
import { addDays } from './dates';
import { isLive } from './planner';

export type Presence = 'in' | 'late' | 'home' | 'client' | 'done' | 'leave' | 'due' | 'missing' | 'unconfirmed' | 'off';
export const WORKING: Presence[] = ['in', 'late', 'home', 'client', 'done'];
export const PRESENCE_LABEL: Record<Presence, string> = {
  in: 'In', late: 'Late', home: 'Home', client: 'Client', done: 'Gone home', leave: 'On leave',
  due: 'Due', missing: 'Not in yet', unconfirmed: 'Not confirmed', off: 'Day off',
};

/** What someone is doing right now. "Missing" is an office day past the late line with nothing recorded and no leave. */
export function presence(rec: AttendanceRecord | null | undefined, date: string, s: AttendanceSettings, nowMin: number, onLeave: boolean): Presence {
  if (rec?.declared) return rec.workLocation === 'client_site' ? 'client' : 'home';
  if (rec?.clockIn) {
    if (rec.clockOut) return 'done';
    if (rec.workLocation === 'home') return 'home';
    if (rec.workLocation === 'client_site') return 'client';
    return rec.clockIn > rulesOn(date, s).lateThreshold ? 'late' : 'in';
  }
  if (!isWorkingDay(date, s)) return 'off';
  if (onLeave) return 'leave';
  if (nowMin <= hmToMinutes(rulesOn(date, s).lateThreshold)) return 'due';
  return scheduledLocation(date, s) === 'home' ? 'unconfirmed' : 'missing';
}

const covers = (r: LeaveRequest, d: string) => r.startDate <= d && r.endDate >= d;
/** Who in the team is on leave, or has asked to be, on a day. */
export const awayOn = (team: string[], leaves: LeaveRequest[], d: string) =>
  team.filter((u) => leaves.some((r) => r.uid === u && isLive(r) && covers(r, d)));

export interface DayCover { date: string; available: number; of: number; low: boolean }
export const DEFAULT_MIN_AVAILABLE = 75;
const cover = (team: string[], leaves: LeaveRequest[], date: string, s: AttendanceSettings): DayCover => {
  const available = team.length - awayOn(team, leaves, date).length;
  return { date, available, of: team.length, low: available * 100 < team.length * (s.minAvailablePct ?? DEFAULT_MIN_AVAILABLE) };
};
/** How many of the team are free on each of the next `n` working days, counting requests still waiting. */
export function availability(team: string[], leaves: LeaveRequest[], s: AttendanceSettings, from: string, n = 8): DayCover[] {
  const out: DayCover[] = [];
  for (let d = from, i = 0; out.length < n && i < 60; d = addDays(d, 1), i++) if (isWorkingDay(d, s)) out.push(cover(team, leaves, d, s));
  return out;
}

/** What a request would do to the team: who else is away then, and the thinnest day. The person asking counts as away. */
export function leaveImpact(r: LeaveRequest, team: string[], leaves: LeaveRequest[], s: AttendanceSettings): { others: string[]; fewest: DayCover | null } {
  const others = new Set<string>();
  let fewest: DayCover | null = null;
  const all = leaves.some((l) => l.uid === r.uid && l.id === r.id) ? leaves : [...leaves, r];
  for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1)) {
    if (!isWorkingDay(d, s)) continue;
    awayOn(team, all, d).forEach((u) => { if (u !== r.uid) others.add(u); });
    const c = cover(team, all, d, s);
    if (!fewest || c.available < fewest.available) fewest = c;
  }
  return { others: [...others], fewest };
}
