import type { AttendanceSettings, LeaveRequest, LeaveStatus } from '@/types';
import { isWorkingDay } from './schedule';

/** An employee may withdraw their own request until it is finally approved. */
export function canWithdrawLeave(status: LeaveStatus): boolean {
  return status === 'pending' || status === 'manager_approved';
}

/** Leave types and their default annual entitlements (configurable in settings). */
export type LeaveApplicability = 'all' | 'female' | 'male';
export interface LeaveType { id: string; name: string; days: number; appliesTo?: LeaveApplicability; }
export const DEFAULT_LEAVE_TYPES: LeaveType[] = [
  { id: 'annual', name: 'Annual', days: 20, appliesTo: 'all' },
  { id: 'sick', name: 'Sick', days: 12, appliesTo: 'all' },
  { id: 'compassionate', name: 'Compassionate', days: 5, appliesTo: 'all' },
  { id: 'maternity', name: 'Maternity', days: 90, appliesTo: 'female' },
  { id: 'paternity', name: 'Paternity', days: 14, appliesTo: 'male' },
];

/** Leave types available to a person of the given gender. Gender-specific types
 *  (maternity/paternity) are hidden from those they don't apply to; if gender is
 *  unknown, all types are shown. */
export function leaveTypesFor(types: LeaveType[], gender?: 'male' | 'female'): LeaveType[] {
  return types.filter((t) => {
    const a = t.appliesTo ?? 'all';
    if (a === 'all') return true;
    if (!gender) return true;
    return a === gender;
  });
}

/**
 * Number of working days covered by a leave request, inclusive of both ends,
 * excluding weekends and public holidays. Pure and unit-tested — the leave
 * balance arithmetic depends on it, so it must not drift.
 */
export function workingDaysBetween(
  startDate: string, endDate: string, settings: AttendanceSettings, holidays: string[] = [],
): number {
  if (endDate < startDate) return 0;
  let count = 0;
  const cur = new Date(`${startDate}T12:00:00Z`);
  const end = new Date(`${endDate}T12:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    if (isWorkingDay(iso, settings, holidays)) count += 1;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

/** Remaining balance for a type = entitlement minus days used by approved leave. */
export function remainingBalance(
  entitlement: number, requests: LeaveRequest[], typeId: string,
): number {
  const used = requests
    .filter((r) => r.type.toLowerCase() === typeId.toLowerCase() && r.status === 'approved')
    .reduce((sum, r) => sum + r.days, 0);
  return Math.max(0, entitlement - used);
}

/** Does a new request overlap any existing non-rejected leave for the same person? */
export function overlaps(a: LeaveRequest, others: LeaveRequest[]): boolean {
  return others.some(
    (b) => b.id !== a.id && b.uid === a.uid && b.status !== 'rejected' && b.status !== 'cancelled'
      && a.startDate <= b.endDate && b.startDate <= a.endDate,
  );
}
