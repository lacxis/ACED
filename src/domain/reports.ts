import type { AttendanceRecord, AttendanceSettings, LeaveRequest } from '@/types';
import { isWorkingDay } from './schedule';
import { deriveStatus } from './attendance';

export interface MonthStats {
  present: number; late: number; office: number; wfh: number; client: number;
  absent: number; leaveDays: number; workingDays: number;
}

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

/**
 * Attendance stats for one person over a set of working days. Pure.
 * A day on approved leave is neither present nor absent — it is leave.
 */
export function monthStats(
  recs: Record<string, AttendanceRecord>,
  days: string[],
  settings: AttendanceSettings,
  leaveSet: Set<string>,
): MonthStats {
  const st: MonthStats = { present: 0, late: 0, office: 0, wfh: 0, client: 0, absent: 0, leaveDays: 0, workingDays: days.length };
  for (const d of days) {
    if (leaveSet.has(d)) { st.leaveDays += 1; continue; }
    const rec = recs[d] ?? null;
    const status = deriveStatus(rec, d, settings, { dayEnded: true });
    if (status === 'present' || status === 'late') {
      st.present += 1;
      if (status === 'late') st.late += 1;
      const loc = rec?.workLocation;
      if (loc === 'home') st.wfh += 1;
      else if (loc === 'client_site') st.client += 1;
      else st.office += 1;
    } else if (status === 'absent') {
      st.absent += 1;
    }
  }
  return st;
}
