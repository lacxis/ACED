import type { AttendanceRecord, AttendanceSettings } from '@/types';
import { isOnsiteDay, rulesOn } from './schedule';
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
  if (mins.length < 3) return null;
  const mid = Math.floor(mins.length / 2);
  return mins.length % 2 ? mins[mid] : Math.round((mins[mid - 1] + mins[mid]) / 2);
}
