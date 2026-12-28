import type { AttendanceSettings, LeaveRequest, RoleSet } from '@/types';
import { addDays, addMonths } from './dates';
import { clocksIn } from './permissions';
import { attendancePct, DAY_WORDS, dayCell, isWorked, leaveTypeDays, tally, type DayCell, type PersonRecords, type Tally } from './register';
import { workingDates } from './reports';
import { leaveLabel } from './leave';
import { businessDate } from './time';

/** The month report and the day register. The screen and the server's download both use this, so they always agree. */
export interface ReportPerson { uid: string; firstName: string; lastName: string; roles: RoleSet; reportingManager?: string; archived?: boolean; archivedAt?: number }

export const monthEnd = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1);
const lastDay = (p: ReportPerson) => (p.archived && p.archivedAt ? businessDate(new Date(p.archivedAt)) : undefined);

/** Who belongs in a report of these days: everyone who clocks in, and people who left on or after the first day. */
export function reportPeople<T extends ReportPerson>(staff: T[], from: string): T[] {
  return staff.filter((p) => clocksIn(p.roles) && (!p.archived || (lastDay(p) ?? '') >= from))
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
}

/** Working days in the month that have ended. Today never counts until it is over. */
export function finishedDays(month: string, today: string, s: AttendanceSettings): string[] {
  const end = monthEnd(month); const last = end < today ? end : addDays(today, -1);
  return last < `${month}-01` ? [] : workingDates(`${month}-01`, last, s);
}

export interface MonthRow { cells: DayCell[]; t: Tally; /** Days that counted: worked + leave + absent. */ days: number; byType: Record<string, number> }
/** One person's month. `days` is every working day to show; days still to come count for nothing. */
export function monthRow(p: ReportPerson, days: string[], data: PersonRecords | undefined, leaves: LeaveRequest[], s: AttendanceSettings, today: string): MonthRow {
  const leave = days.length ? leaveTypeDays(leaves.filter((l) => l.uid === p.uid), days[0], days[days.length - 1]) : new Map<string, string>();
  const byType: Record<string, number> = {};
  const cells = days.map((d) => {
    const c = dayCell(data?.recs[d], d, s, { today, first: data?.first, last: lastDay(p), leave: leave.get(d) });
    if (d < today && (c.code === 'V' || c.code === 'S')) { const type = leave.get(d) as string; byType[type] = (byType[type] ?? 0) + 1; }
    return c;
  });
  const t = tally(cells.filter((_, i) => days[i] < today));
  return { cells, t, days: t.worked + t.leave + t.sick + t.absent, byType };
}
/** Share of worked days that started on time. */
export const onTimePct = (rows: MonthRow[]) => { const worked = rows.reduce((n, r) => n + r.t.worked, 0); const late = rows.reduce((n, r) => n + r.t.late, 0); return attendancePct({ due: worked, worked: worked - late }); };

const PLACE = { office: 'Office', home: 'Home', client_site: 'Client site' } as const;
export interface DayRow { cell: DayCell; place: string; clockIn: string; clockOut: string; status: string; review: boolean }
export function dayRow(p: ReportPerson, date: string, data: PersonRecords | undefined, leaves: LeaveRequest[], s: AttendanceSettings, today: string): DayRow {
  const rec = data?.recs[date]; const cell = dayCell(rec, date, s, { today, first: data?.first, last: lastDay(p), leave: leaveTypeDays(leaves.filter((l) => l.uid === p.uid), date, date).get(date) });
  const worked = isWorked(cell.code);
  const status = cell.code === 'M' ? (cell.late ? 'Late, no clock-out' : 'No clock-out') : cell.code === 'H' ? 'From home' : cell.code === 'C' ? 'At a client' : DAY_WORDS[cell.code] || 'Not counted';
  return { cell, place: worked && rec ? PLACE[rec.workLocation] : '', clockIn: (worked && rec?.clockIn) || '', clockOut: (worked && rec?.clockOut) || '', status, review: !!rec?.review };
}

/** One CSV cell. Text that starts like a formula gets a quote in front, so Excel shows it and never runs it. */
export function csvCell(v: string | number): string {
  if (typeof v === 'number') return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
/** Starts with a byte order mark so Excel reads accented names correctly. */
export const toCsv = (rows: (string | number)[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const nameOf = (p: ReportPerson) => `${p.firstName} ${p.lastName}`.trim();
export function monthCsv(rows: [ReportPerson, MonthRow][], leaveTypes: string[]): string {
  // A type since renamed or removed still has its column if anyone used it that month.
  const types = [...new Set([...leaveTypes, ...rows.flatMap(([, r]) => Object.keys(r.byType))])];
  return toCsv([
    ['Name', 'Working days', 'Days worked', 'Days late', ...types.map((t) => leaveLabel(t)), 'No record', 'No clock-out'],
    ...rows.map(([p, r]) => [nameOf(p), r.days, r.t.worked, r.t.late, ...types.map((t) => r.byType[t] ?? 0), r.t.absent, r.t.noOut]),
  ]);
}
export const dayCsv = (rows: [ReportPerson, DayRow][]) => toCsv([['Name', 'Place', 'In', 'Out', 'Status'], ...rows.map(([p, r]) => [nameOf(p), r.place, r.clockIn, r.clockOut, r.status])]);
