import type { AttendanceSettings, LeaveRequest, LeaveStatus } from '@/types';
import { isWorkingDay } from './schedule';

/** An employee may withdraw their own request until it is finally approved. */
export function canWithdrawLeave(status: LeaveStatus): boolean {
  return status === 'pending' || status === 'manager_approved';
}

/** Leave types and their default annual entitlements (configurable in settings). */
export type LeaveApplicability = 'all' | 'female' | 'male';
export interface LeaveType { id: string; name: string; days: number; appliesTo?: LeaveApplicability; singleStage?: boolean; }
export const DEFAULT_LEAVE_TYPES: LeaveType[] = [
  // From the ACED Employee Manual (section 4). Days are working days a year.
  { id: 'annual', name: 'Annual', days: 20, appliesTo: 'all' },           // by grade: 10, 15, 15, 20; set per person
  { id: 'sick', name: 'Sick', days: 12, appliesTo: 'all', singleStage: true },
  { id: 'compassionate', name: 'Compassionate', days: 5, appliesTo: 'all' },
  { id: 'maternity', name: 'Maternity', days: 60, appliesTo: 'female' },  // 12 weeks
  { id: 'paternity', name: 'Paternity', days: 7, appliesTo: 'male' },     // within 30 days of the birth
  { id: 'examination', name: 'Examination', days: 7, appliesTo: 'all' },
  { id: 'unpaid', name: 'Unpaid', days: 20, appliesTo: 'all' },          // leave of absence, after 3 years' service
];

/** "Sick leave", but never "Maternity Leave leave" for a type whose name already says it. */
export const leaveLabel = (name: string, lower = false) => {
  const n = lower ? name.toLowerCase() : name;
  return /\bleave\b/i.test(name) ? n : `${n} leave`;
};

/** Annual leave by grade, from the Employee Manual (4.0). */
export const ANNUAL_BY_GRADE: [string, number][] = [['Grade 1, junior', 10], ['Grade 2, officer', 15], ['Grade 3, supervisor', 15], ['Grade 4, management', 20]];

/**
 * Who can act on a leave request now, and to what status.
 * - Nobody acts on their own request (isOwner → null).
 * - Single-stage types (sick): the line manager OR HR approves in one step → 'final'.
 * - Two-stage types: line manager → 'manager' (manager_approved); the FINAL approval needs
 *   HR. With no line manager, HR finalizes in one step. Admin alone has no approval power.
 */
export function leaveApprovalAction(
  r: { status: LeaveStatus; singleStage?: boolean },
  a: { isHR: boolean; isLineManager: boolean; hasLineManager: boolean; isOwner: boolean },
): 'final' | 'manager' | null {
  if (a.isOwner) return null;
  if (r.status === 'pending') {
    if (r.singleStage && (a.isLineManager || a.isHR)) return 'final';
    if (a.isLineManager) return 'manager';
    if (a.isHR && !a.hasLineManager) return 'final';
    return null;
  }
  if (r.status === 'manager_approved' && a.isHR) return 'final';
  return null;
}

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

/** Does a new request overlap any existing non-rejected leave for the same person? */
export function overlaps(a: LeaveRequest, others: LeaveRequest[]): boolean {
  return others.some(
    (b) => b.id !== a.id && b.uid === a.uid && b.status !== 'rejected' && b.status !== 'cancelled'
      && a.startDate <= b.endDate && b.startDate <= a.endDate,
  );
}
