import type { AttendanceRecord, AttendanceSettings } from '@/types';
import { isOnsiteDay, rulesOn, isWorkingDay } from './schedule';
import { workingDates } from './reports';
import { hmToMinutes, weekday } from './time';

export const DEFAULT_GRACE_DAYS = 2;

export type DayRecord = { date: string; rec: AttendanceRecord };
export type RunDay = { date: string; kind: 'on' | 'grace' | 'late' | 'missed' | 'today' };
export interface OnTimeRun { run: number; graceLeft: number; days: RunDay[] }

const shift = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The person's on-time run, computed from their records and never stored.
 * On-time and declared days continue it; a late day uses one of the month's grace days; a late day with
 * none left, or a missed office day, ends it. Leave, holidays and rest days are skipped, and so is a home
 * day nobody confirmed. Today only counts once it has a record.
 */
export function onTimeRun(
  history: DayRecord[], leave: Set<string>, settings: AttendanceSettings, today: string,
  grace = settings.graceDays ?? DEFAULT_GRACE_DAYS,
): OnTimeRun {
  const recs = new Map(history.map((h) => [h.date, h.rec]));
  const first = [...recs.keys()].filter((d) => d <= today).sort()[0];
  const yearAgo = shift(today, -365);
  const from = !first ? today : first > yearAgo ? first : yearAgo;
  const used: Record<string, number> = {};
  const days: RunDay[] = [];
  let run = 0;
  for (const date of workingDates(from, today, settings)) {
    const rec = recs.get(date);
    if (!rec || (!rec.clockIn && !rec.declared)) {
      if (date === today) { if (!leave.has(date)) days.push({ date, kind: 'today' }); continue; }
      if (leave.has(date) || !isOnsiteDay(date, settings)) continue;
      run = 0;
      days.push({ date, kind: 'missed' });
      continue;
    }
    if (rec.declared || !rec.clockIn || rec.clockIn <= rulesOn(date, settings).lateThreshold) { run += 1; days.push({ date, kind: 'on' }); continue; }
    const month = date.slice(0, 7);
    if ((used[month] ?? 0) < grace) { used[month] = (used[month] ?? 0) + 1; run += 1; days.push({ date, kind: 'grace' }); continue; }
    run = 0;
    days.push({ date, kind: 'late' });
  }
  return { run, graceLeft: Math.max(0, grace - (used[today.slice(0, 7)] ?? 0)), days };
}

/** Median clock-in (minutes) on this weekday over the last 8 weeks; null with fewer than 3 to go on. */
export function usualArrival(history: DayRecord[], today: string): number | null {
  const from = shift(today, -56);
  const mins = history
    .filter((h) => h.date >= from && h.date < today && h.rec.clockIn && weekday(h.date) === weekday(today))
    .map((h) => hmToMinutes(h.rec.clockIn as string))
    .sort((a, b) => a - b);
  return median(mins);
}

/** The middle of some sorted minutes; null with fewer than 3 to go on. */
function median(mins: number[]): number | null {
  if (mins.length < 3) return null;
  const mid = Math.floor(mins.length / 2);
  return mins.length % 2 ? mins[mid] : Math.round((mins[mid - 1] + mins[mid]) / 2);
}

const LOOK_BACK = 14;
/** `usual`: the time comes from their own habit, not the end of the working day. */
export interface ForgottenOut { date: string; clockIn: string; suggest: string | null; usual: boolean }
/**
 * The latest day in the last two weeks with a clock-in and no clock-out, and a time to suggest: when this person
 * usually leaves (last 8 weeks), else when work ended that day. `asked` are days a time fix already covers.
 * No time is suggested when neither comes after the clock-in.
 */
export function forgottenOut(history: DayRecord[], asked: Set<string>, settings: AttendanceSettings, today: string): ForgottenOut | null {
  const open = history
    .filter((h) => h.date < today && h.date >= shift(today, -LOOK_BACK) && h.rec.clockIn && !h.rec.clockOut && !h.rec.declared && !asked.has(h.date))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!open) return null;
  const clockIn = open.rec.clockIn as string;
  const from = shift(today, -56);
  const usual = median(history.filter((h) => h.date >= from && h.date < today && h.rec.clockIn && h.rec.clockOut && !h.rec.declared)
    .map((h) => hmToMinutes(h.rec.clockOut as string)).sort((a, b) => a - b));
  const end = rulesOn(open.date, settings).workEnd;
  const after = (hm: string) => hm > clockIn;
  const habit = usual === null ? null : `${String(Math.floor(usual / 60)).padStart(2, '0')}:${String(usual % 60).padStart(2, '0')}`;
  if (habit && after(habit)) return { date: open.date, clockIn, suggest: habit, usual: true };
  return { date: open.date, clockIn, suggest: after(end) ? end : null, usual: false };
}

/**
 * The latest working day in the last two weeks with nothing recorded and no leave, that no time fix covers yet.
 * Days before someone's first record are left alone: they may not have started.
 */
export function forgottenDay(history: DayRecord[], covered: Set<string>, settings: AttendanceSettings, today: string): string | null {
  const first = history.reduce((m, h) => (m && m < h.date ? m : h.date), '');
  const has = new Set(history.filter((h) => h.rec.clockIn || h.rec.declared).map((h) => h.date));
  for (let n = 1; n <= LOOK_BACK; n++) {
    const d = shift(today, -n);
    if (first && d > first && isWorkingDay(d, settings) && !has.has(d) && !covered.has(d)) return d;
  }
  return null;
}
