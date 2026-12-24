import type { AttendanceSettings, LeaveRequest } from '@/types';
import { isWorkingDay } from './schedule';

/** Working-day date strings in [from, to] inclusive. */
export function workingDates(from: string, to: string, s: AttendanceSettings, holidays: string[] = []): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  let guard = 0;
  while (cur <= end && guard++ < 400) {
    const d = cur.toISOString().slice(0, 10);
    if (isWorkingDay(d, s, holidays)) out.push(d);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** The set of working days covered by a person's approved leave, within a date window. */
export function approvedLeaveDates(leaves: LeaveRequest[], from: string, to: string, s: AttendanceSettings): Set<string> {
  const set = new Set<string>();
  for (const lv of leaves) {
    if (lv.status !== 'approved') continue;
    const start = lv.startDate > from ? lv.startDate : from;
    const end = lv.endDate < to ? lv.endDate : to;
    if (end < start) continue;
    for (const d of workingDates(start, end, s)) set.add(d);
  }
  return set;
}
