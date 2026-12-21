import type { AttendanceRecord, AttendanceSettings } from '@/types';
import { holidayName, isHoliday, isWorkingDay, scheduledLocation, rulesOn } from './schedule';
import { hmToMinutes } from './time';
import { addDays, addMonths } from './dates';
import type { DayRecord } from './run';

export type DayKind = 'on' | 'late' | 'open' | 'home' | 'client' | 'leave' | 'holiday' | 'missed' | 'unconfirmed' | 'today';
export interface MonthDay { date: string; kind: DayKind; rec: AttendanceRecord | null; holiday?: string }

const came = (r?: AttendanceRecord | null): r is AttendanceRecord => !!r && !!(r.clockIn || r.declared);

/**
 * Every day of a month that says something about the person, newest first: days worked, leave, holidays and
 * working days with nothing recorded. Nothing before their first ever record, and nothing after today.
 */
export function monthDays(month: string, records: DayRecord[], leave: Set<string>, s: AttendanceSettings, today: string): MonthDay[] {
  const recs = new Map(records.map((r) => [r.date, r.rec]));
  const first = [...recs.keys()].sort()[0] ?? today;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const out: MonthDay[] = [];
  for (let date = last < today ? last : today; date >= `${month}-01` && date >= first; date = addDays(date, -1)) {
    const rec = recs.get(date) ?? null;
    const kind = ((): DayKind | null => {
      if (came(rec)) {
        if (rec.declared || !rec.clockIn) return rec.workLocation === 'client_site' ? 'client' : 'home';
        if (!rec.clockOut) return date === today ? 'today' : 'open';
        return rec.clockIn > rulesOn(date, s).lateThreshold ? 'late' : 'on';
      }
      if (isHoliday(date, s)) return 'holiday';
      if (!isWorkingDay(date, s)) return null;
      if (leave.has(date)) return 'leave';
      if (date === today) return 'today';
      return scheduledLocation(date, s) === 'home' ? 'unconfirmed' : 'missed';
    })();
    if (kind) out.push({ date, kind, rec, ...(kind === 'holiday' ? { holiday: holidayName(date, s) ?? 'Public holiday' } : {}) });
  }
  return out;
}

export interface MonthFacts {
  worked: number; office: number; home: number; client: number;
  /** Share of timed arrivals at or before the late line; null with none. */
  onTime: number | null;
  late: string[];
  earliest: { date: string; at: number } | null;
  usual: number | null;
}
export function monthFacts(days: MonthDay[], s: AttendanceSettings): MonthFacts {
  const worked = days.filter((d) => came(d.rec));
  const at = (loc: string) => worked.filter((d) => d.rec!.workLocation === loc).length;
  const timed = worked.filter((d) => d.rec!.clockIn && !d.rec!.declared).map((d) => ({ date: d.date, hm: d.rec!.clockIn as string, at: hmToMinutes(d.rec!.clockIn as string) }));
  const late = timed.filter((t) => t.hm > rulesOn(t.date, s).lateThreshold).map((t) => t.date).reverse();
  const sorted = [...timed].sort((a, b) => a.at - b.at);
  return {
    worked: worked.length, office: at('office'), home: at('home'), client: at('client_site'),
    onTime: timed.length ? Math.round(((timed.length - late.length) / timed.length) * 100) : null,
    late, earliest: sorted[0] ? { date: sorted[0].date, at: sorted[0].at } : null,
    usual: sorted.length >= 3 ? sorted[Math.floor(sorted.length / 2)].at : null,
  };
}
