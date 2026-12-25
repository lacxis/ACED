import type { AttendanceRecord, AttendanceSettings, AttendanceStatus } from '@/types';
import { isWorkingDay, rulesOn } from './schedule';

/**
 * Attendance status is DERIVED, never stored — a pure function of the record,
 * the settings and whether the day has ended. This is why it is unit-tested.
 */
export function deriveStatus(
  rec: AttendanceRecord | null,
  dateStr: string,
  settings: AttendanceSettings,
  opts: { dayEnded: boolean; onApprovedLeave?: boolean; holidays?: string[] } = { dayEnded: false },
): AttendanceStatus {
  const holidays = opts.holidays ?? [];
  if (holidays.includes(dateStr)) return 'holiday';
  if (!isWorkingDay(dateStr, settings, holidays)) return 'non_working';
  if (opts.onApprovedLeave) return 'on_leave';
  // WFH confirmation and client-site declarations are present without a timed
  // clock — they count as present immediately, with no clock-out expected.
  if (rec && rec.declared) return 'present';
  if (!rec || !rec.clockIn) return opts.dayEnded ? 'absent' : 'not_started';
  // Lateness is decided at arrival, so it shows immediately — a manager sees
  // a late arrival on the live register without waiting for the clock-out.
  const late = rec.clockIn > rulesOn(dateStr, settings).lateThreshold;
  if (!rec.clockOut) {
    if (opts.dayEnded) return 'incomplete';
    return late ? 'late' : 'clocked_in';
  }
  return late ? 'late' : 'present';
}

export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  not_started: 'Not started', clocked_in: 'Clocked in', present: 'Present',
  late: 'Late', incomplete: 'Incomplete', absent: 'No record',
  on_leave: 'On leave', holiday: 'Holiday', non_working: 'Non-working day',
};
