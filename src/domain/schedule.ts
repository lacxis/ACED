import type { AttendanceSettings, WeekVersion, WorkLocation } from '@/types';
import { weekday } from './time.ts'; // .ts: scripts load this file with plain node

/** Nigeria fixed-date public holidays (movable ones — Eid, Easter — are admin-added). */
export const DEFAULT_HOLIDAYS = [
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-05-01', name: "Workers' Day" },
  { date: '2026-06-12', name: 'Democracy Day' },
  { date: '2026-10-01', name: 'Independence Day' },
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2026-12-26', name: 'Boxing Day' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-05-01', name: "Workers' Day" },
  { date: '2027-06-12', name: 'Democracy Day' },
  { date: '2027-10-01', name: 'Independence Day' },
  { date: '2027-12-25', name: 'Christmas Day' },
  { date: '2027-12-27', name: 'Christmas Day (in lieu)' },
];

export const DEFAULT_SETTINGS: AttendanceSettings = {
  workStart: '08:00', workEnd: '17:00', lateThreshold: '08:20',
  onsiteDays: [1, 2, 4], wfhDays: [3, 5], workingDays: [1, 2, 3, 4, 5],
  timezone: 'Africa/Lagos', holidays: DEFAULT_HOLIDAYS,
};

type Raw = Partial<Omit<AttendanceSettings, 'versions'>> & { versions?: WeekVersion[] | Record<string, WeekVersion> };
/** Settings as stored → complete settings. The database drops empty lists, so a missing day list on a saved week means "none". */
export function normalizeSettings(raw: Raw | null | undefined): AttendanceSettings {
  if (!raw) return DEFAULT_SETTINGS;
  const days = raw.workingDays ? { onsiteDays: raw.onsiteDays ?? [], wfhDays: raw.wfhDays ?? [] } : {};
  const { versions, ...rest } = raw;
  const list = Object.values(versions ?? {}).map((v) => ({ ...v, onsiteDays: v.onsiteDays ?? [], wfhDays: v.wfhDays ?? [], workingDays: v.workingDays ?? [] }))
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  return { ...DEFAULT_SETTINGS, ...rest, ...days, ...(list.length ? { versions: list } : {}) };
}

/** The settings as they stood on a day: past days are always judged by the rules of that day. */
export function rulesOn(dateStr: string, s: AttendanceSettings): AttendanceSettings {
  let v: WeekVersion | undefined;
  for (const x of s.versions ?? []) if (x.from <= dateStr && (!v || x.from >= v.from)) v = x;
  return v ? { ...s, ...v } : s;
}

export function isHoliday(dateStr: string, s: AttendanceSettings): boolean {
  return !!s.holidays?.some((h) => h.date === dateStr);
}
export function holidayName(dateStr: string, s: AttendanceSettings): string | undefined {
  return s.holidays?.find((h) => h.date === dateStr)?.name;
}

export function isWorkingDay(dateStr: string, s: AttendanceSettings, holidays: string[] = []): boolean {
  if (holidays.includes(dateStr) || isHoliday(dateStr, s)) return false;
  return rulesOn(dateStr, s).workingDays.includes(weekday(dateStr));
}
export function isOnsiteDay(dateStr: string, s: AttendanceSettings): boolean {
  return rulesOn(dateStr, s).onsiteDays.includes(weekday(dateStr));
}
export function isWfhDay(dateStr: string, s: AttendanceSettings): boolean {
  return rulesOn(dateStr, s).wfhDays.includes(weekday(dateStr));
}
/** The location the schedule proposes for a day — the employee may override to client_site. */
export function scheduledLocation(dateStr: string, s: AttendanceSettings): WorkLocation {
  return isWfhDay(dateStr, s) ? 'home' : 'office';
}
