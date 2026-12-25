import type { AttendanceRecord, AttendanceSettings, LeaveRequest } from '@/types';
import { isWorkingDay, rulesOn } from './schedule';
import { addDays } from './dates';

/**
 * What one working day was for one person. The single rule behind the overviews, the reports and the export.
 * P on time, L late, H home, C client, M worked with no clock-out, V leave, S sick leave, A absent,
 * N not in yet (today only), '-' doesn't count (day off, or before their first ever day).
 */
export type DayCode = 'P' | 'L' | 'H' | 'C' | 'M' | 'V' | 'S' | 'A' | 'N' | '-';
export interface DayCell { code: DayCode; /** Arrived after the late line, whatever the code. */ late: boolean }
export const DAY_WORDS: Record<DayCode, string> = {
  P: 'On time', L: 'Late', H: 'Home', C: 'Client', M: 'No clock-out', V: 'On leave', S: 'Sick leave', A: 'No record', N: 'Not in yet', '-': '',
};
const WORKED: DayCode[] = ['P', 'L', 'H', 'C', 'M'];
export const isWorked = (c: DayCode) => WORKED.includes(c);

/** Approved leave by day for one person: date → leave type. */
export function leaveTypeDays(leaves: LeaveRequest[], from: string, to: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of leaves) {
    if (l.status !== 'approved') continue;
    for (let d = l.startDate > from ? l.startDate : from; d <= l.endDate && d <= to; d = addDays(d, 1)) m.set(d, l.type);
  }
  return m;
}

/** `first` is the person's first ever recorded day and `last` the day they left: nobody is absent outside them. */
export function dayCell(rec: AttendanceRecord | null | undefined, date: string, s: AttendanceSettings, o: { today: string; first?: string; last?: string; leave?: string }): DayCell {
  const cell = (code: DayCode, late = false): DayCell => ({ code, late });
  if (rec?.declared) return cell(rec.workLocation === 'client_site' ? 'C' : 'H');
  if (rec?.clockIn) {
    // Work done on a leave day still counts as work.
    const late = rec.workLocation === 'office' && rec.clockIn > rulesOn(date, s).lateThreshold;
    if (!rec.clockOut && date < o.today) return cell('M', late);
    if (rec.workLocation === 'home') return cell('H');
    if (rec.workLocation === 'client_site') return cell('C');
    return cell(late ? 'L' : 'P', late);
  }
  if (!isWorkingDay(date, s) || date > o.today || (o.last && date > o.last)) return cell('-');
  if (o.leave) return cell(/sick/i.test(o.leave) ? 'S' : 'V');
  if (date === o.today) return cell('N');
  return cell(!o.first || date < o.first ? '-' : 'A');
}

export interface Tally { due: number; worked: number; late: number; leave: number; sick: number; absent: number; noOut: number }
/** `due` is the days someone should have worked: everything counted except leave. */
export function tally(cells: DayCell[]): Tally {
  const n = (...c: DayCode[]) => cells.filter((x) => c.includes(x.code)).length;
  const worked = cells.filter((x) => isWorked(x.code)).length;
  return { due: worked + n('A'), worked, late: cells.filter((x) => x.late).length, leave: n('V'), sick: n('S'), absent: n('A'), noOut: n('M') };
}
export const attendancePct = (t: { due: number; worked: number }) => (t.due ? Math.round((t.worked / t.due) * 100) : null);

export const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));

export interface PersonRecords { recs: Record<string, AttendanceRecord>; first?: string }
/** Add up a set of people over a range of days (finished days only, so today never drags a week down). */
export function groupTally(uids: string[], data: Record<string, PersonRecords>, leaves: LeaveRequest[], s: AttendanceSettings, from: string, to: string, today: string): Tally {
  const cells: DayCell[] = [];
  const last = to < today ? to : addDays(today, -1);
  for (const uid of uids) {
    const days = leaveTypeDays(leaves.filter((l) => l.uid === uid), from, last);
    for (let d = from; d <= last; d = addDays(d, 1)) cells.push(dayCell(data[uid]?.recs[d], d, s, { today, first: data[uid]?.first, leave: days.get(d) }));
  }
  return tally(cells);
}
