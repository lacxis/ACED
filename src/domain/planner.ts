import type { AttendanceSettings, LeaveRequest, LeaveStatus } from '@/types';
import { isWorkingDay } from './schedule';
import { workingDaysBetween } from './leave';
import { addDays, dayDiff } from './dates';

const LIVE: LeaveStatus[] = ['pending', 'manager_approved', 'approved'];
export const isLive = (r: { status: LeaveStatus }) => LIVE.includes(r.status);

/** Days of one leave type a person used (or asked for) in a calendar year. Leave over New Year counts in both. */
export function leaveDaysIn(year: string, leaves: LeaveRequest[], type: string, statuses: LeaveStatus[], s: AttendanceSettings): number {
  const from = `${year}-01-01`; const to = `${year}-12-31`;
  return leaves
    .filter((r) => r.type.toLowerCase() === type.toLowerCase() && statuses.includes(r.status) && r.startDate <= to && r.endDate >= from)
    .reduce((n, r) => n + (r.startDate >= from && r.endDate <= to
      ? r.days
      : workingDaysBetween(r.startDate < from ? from : r.startDate, r.endDate > to ? to : r.endDate, s)), 0);
}

export interface Balance { total: number; used: number; waiting: number; left: number }
/** Allowance for a year: `left` is what remains after approved leave; `waiting` is asked for but not approved. */
export function balanceIn(year: string, total: number, leaves: LeaveRequest[], type: string, s: AttendanceSettings): Balance {
  const used = leaveDaysIn(year, leaves, type, ['approved'], s);
  return { total, used, waiting: leaveDaysIn(year, leaves, type, ['pending', 'manager_approved'], s), left: Math.max(0, total - used) };
}

export interface Break { start: string; end: string; days: string[]; from: string; to: string; total: number }
/** The working days a range takes, and the full run of days off around it. Null when the range has no working day. */
export function breakFor(start: string, end: string, s: AttendanceSettings): Break | null {
  const days: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (isWorkingDay(d, s)) days.push(d);
  if (!days.length) return null;
  let from = start; let to = end;
  for (let i = 0; i < 31 && !isWorkingDay(addDays(from, -1), s); i++) from = addDays(from, -1);
  for (let i = 0; i < 31 && !isWorkingDay(addDays(to, 1), s); i++) to = addDays(to, 1);
  return { start: days[0], end: days[days.length - 1], days, from, to, total: dayDiff(from, to) + 1 };
}

/** `around`: the public holidays it is built on. Empty for a plain long weekend. */
export interface SmartPick extends Break { label: 'Longest break' | 'Best value' | 'Long weekend'; around: string[] }
const WINDOW = 365;
const NOTICE = 3;
const MAX_DAYS = 5;
/**
 * Up to three ways to turn few leave days into many days off over the next year, none overlapping another.
 * The longest break and the best value are built on a public holiday, so neither is ever just a weekend.
 * `fits` says whether the days are within the balance; `taken` are days already on leave or asked for.
 */
export function smartPicks(today: string, s: AttendanceSettings, taken: Set<string>, fits: (days: string[]) => boolean): SmartPick[] {
  const work: string[] = [];
  for (let i = NOTICE; i <= WINDOW; i++) { const d = addDays(today, i); if (isWorkingDay(d, s)) work.push(d); }
  // Only holidays that take away a working day; one on a Saturday gives nobody a longer break.
  const holidays = (s.holidays ?? []).filter((h) => h.date > today && isWorkingDay(h.date, { ...s, holidays: [] }));
  const all: (Break & { around: string[] })[] = [];
  for (let i = 0; i < work.length; i++) {
    for (let j = i; j < Math.min(work.length, i + MAX_DAYS) && !taken.has(work[j]); j++) {
      const b = breakFor(work[i], work[j], s);
      if (b && fits(b.days)) all.push({ ...b, around: holidays.filter((h) => h.date >= b.from && h.date <= b.to).sort((x, y) => (x.date < y.date ? -1 : 1)).map((h) => h.name) });
    }
  }
  const n = (b: Break) => b.days.length;
  const ratio = (b: Break) => b.total / n(b);
  // Each leave day has to bring more than itself: a fifth day that adds one day off isn't a better break.
  const worth = (b: Break) => b.total - 1.5 * n(b);
  const sooner = (a: Break, b: Break) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const out: SmartPick[] = [];
  const add = (label: SmartPick['label'], ok: (b: Break & { around: string[] }) => boolean, order: (a: Break, b: Break) => number) => {
    const free = all.filter((b) => ok(b) && !out.some((p) => p.from <= b.to && p.to >= b.from));
    const best = free.sort((a, b) => order(a, b) || sooner(a, b))[0];
    if (best) out.push({ label, ...best });
  };
  add('Longest break', (b) => b.around.length > 0 && ratio(b) >= 2 && b.total >= 5, (a, b) => worth(b) - worth(a) || n(a) - n(b));
  add('Best value', (b) => b.around.length > 0 && n(b) >= 2 && ratio(b) >= 2, (a, b) => ratio(b) - ratio(a) || b.total - a.total);
  add('Long weekend', (b) => n(b) === 1 && b.total >= 3, (a, b) => b.total - a.total);
  return out;
}

/** Teammates away (or asking to be) on any of these days: uid → the days that clash. */
export function clashes(away: Record<string, Record<string, unknown>>, days: string[], me: string): { uid: string; days: string[] }[] {
  const by = new Map<string, string[]>();
  for (const d of days) for (const uid of Object.keys(away[d] ?? {})) if (uid !== me) by.set(uid, [...(by.get(uid) ?? []), d]);
  return [...by].map(([uid, ds]) => ({ uid, days: ds }));
}

type Tracked = Pick<LeaveRequest, 'status' | 'singleStage' | 'managerApprovedBy'>;
export interface Step { label: string; state: 'done' | 'now' | 'todo' | 'no' }
/** Where a request is: Sent, the line manager, HR, Done. Sick leave needs one yes; with no line manager HR decides alone. */
export function trackSteps(r: Tracked, manager: string | null): Step[] {
  const people = r.singleStage ? [manager ?? 'HR'] : manager ? [manager, 'HR'] : ['HR'];
  const labels = ['Sent', ...people, 'Done'];
  const at = r.status === 'approved' ? labels.length : r.status === 'manager_approved' || (r.status === 'rejected' && r.managerApprovedBy) ? labels.indexOf('HR') : 1;
  return labels.map((label, i) => ({ label, state: i < at ? 'done' : i > at ? 'todo' : r.status === 'rejected' ? 'no' : 'now' }));
}
