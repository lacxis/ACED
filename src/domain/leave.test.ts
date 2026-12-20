import { describe, it, expect } from 'vitest';
import { workingDaysBetween, remainingBalance, overlaps, canWithdrawLeave, leaveTypesFor, leaveApprovalAction } from './leave';
import { DEFAULT_SETTINGS } from './schedule';
import type { LeaveRequest } from '@/types';

const S = DEFAULT_SETTINGS;
const req = (p: Partial<LeaveRequest>): LeaveRequest => ({
  id: 'x', uid: 'u1', type: 'Annual', startDate: '2026-12-01', endDate: '2026-12-01',
  days: 1, status: 'pending', createdAt: '2026-11-26', ...p,
});

describe('workingDaysBetween', () => {
  it('a single working day counts as 1', () => {
    expect(workingDaysBetween('2026-12-01', '2026-12-01', S)).toBe(1); // Tue
  });
  it('Mon–Fri is 5 working days', () => {
    expect(workingDaysBetween('2026-11-23', '2026-11-27', S)).toBe(5);
  });
  it('a span over a weekend excludes Sat and Sun', () => {
    expect(workingDaysBetween('2026-11-27', '2026-11-30', S)).toBe(2); // Fri + Mon
  });
  it('excludes a public holiday inside the span', () => {
    expect(workingDaysBetween('2026-12-23', '2026-12-28', S, ['2026-12-25'])).toBe(3); // Wed,Thu,(Fri hol),Mon — 23,24,28
  });
  it('end before start is 0', () => {
    expect(workingDaysBetween('2026-12-05', '2026-12-01', S)).toBe(0);
  });
});

describe('remainingBalance', () => {
  it('subtracts only approved leave of the matching type', () => {
    const rs = [req({ type: 'Annual', days: 3, status: 'approved' }), req({ type: 'Annual', days: 2, status: 'pending' }), req({ type: 'Sick', days: 4, status: 'approved' })];
    expect(remainingBalance(20, rs, 'annual')).toBe(17);
  });
  it('never goes below zero', () => {
    const rs = [req({ type: 'Annual', days: 30, status: 'approved' })];
    expect(remainingBalance(20, rs, 'annual')).toBe(0);
  });
});

describe('overlaps', () => {
  it('flags an overlapping active request', () => {
    const a = req({ id: 'a', startDate: '2026-12-02', endDate: '2026-12-04' });
    const b = req({ id: 'b', startDate: '2026-12-03', endDate: '2026-12-06', status: 'approved' });
    expect(overlaps(a, [b])).toBe(true);
  });
  it('ignores rejected leave', () => {
    const a = req({ id: 'a', startDate: '2026-12-02', endDate: '2026-12-04' });
    const b = req({ id: 'b', startDate: '2026-12-03', endDate: '2026-12-06', status: 'rejected' });
    expect(overlaps(a, [b])).toBe(false);
  });
});

describe('canWithdrawLeave', () => {
  it('allows withdrawal until finally approved', () => {
    expect(canWithdrawLeave('pending')).toBe(true);
    expect(canWithdrawLeave('manager_approved')).toBe(true);
  });
  it('blocks withdrawal once approved, rejected or already withdrawn', () => {
    expect(canWithdrawLeave('approved')).toBe(false);
    expect(canWithdrawLeave('rejected')).toBe(false);
    expect(canWithdrawLeave('cancelled')).toBe(false);
  });
});

describe('public holidays', () => {
  it('a holiday in settings is not a working day and does not consume leave', async () => {
    const { isWorkingDay } = await import('./schedule');
    const s = { ...DEFAULT_SETTINGS, holidays: [{ date: '2026-12-25', name: 'Christmas Day' }] };
    expect(isWorkingDay('2026-12-25', s)).toBe(false); // Fri, but a holiday
    expect(isWorkingDay('2026-12-24', s)).toBe(true);  // Thu, normal
    // a Mon–Fri range spanning Christmas drops the holiday from the leave count
    const withHol = workingDaysBetween('2026-12-21', '2026-12-25', s);
    const noHol = workingDaysBetween('2026-12-21', '2026-12-25', { ...DEFAULT_SETTINGS, holidays: [] });
    expect(noHol - withHol).toBe(1);
  });
});

describe('leaveTypesFor (gender eligibility)', () => {
  const types = [
    { id: 'annual', name: 'Annual', days: 20, appliesTo: 'all' as const },
    { id: 'maternity', name: 'Maternity', days: 90, appliesTo: 'female' as const },
    { id: 'paternity', name: 'Paternity', days: 14, appliesTo: 'male' as const },
  ];
  it('hides maternity from men and paternity from women', () => {
    expect(leaveTypesFor(types, 'male').map((t) => t.id)).toEqual(['annual', 'paternity']);
    expect(leaveTypesFor(types, 'female').map((t) => t.id)).toEqual(['annual', 'maternity']);
  });
  it('shows everything when gender is unknown', () => {
    expect(leaveTypesFor(types, undefined).map((t) => t.id)).toEqual(['annual', 'maternity', 'paternity']);
  });
});

describe('leaveApprovalAction (HR final, sick single-stage)', () => {
  const mgr = { isHR: false, isLineManager: true, hasLineManager: true, isOwner: false };
  const hr = { isHR: true, isLineManager: false, hasLineManager: true, isOwner: false };
  const none = { isHR: false, isLineManager: false, hasLineManager: true, isOwner: false };
  it('single-stage (sick): a line manager or HR approves in one step', () => {
    expect(leaveApprovalAction({ status: 'pending', singleStage: true }, mgr)).toBe('final');
  });
  it('HR approves one-step leave', () => {
    expect(leaveApprovalAction({ status: 'pending', singleStage: true }, hr)).toBe('final');
  });
  it('two-stage final needs HR', () => {
    expect(leaveApprovalAction({ status: 'pending' }, mgr)).toBe('manager');
    expect(leaveApprovalAction({ status: 'manager_approved' }, hr)).toBe('final');
    expect(leaveApprovalAction({ status: 'manager_approved' }, mgr)).toBe(null);
  });
  it('admin alone cannot give final approval', () => {
    expect(leaveApprovalAction({ status: 'manager_approved' }, none)).toBe(null);
    expect(leaveApprovalAction({ status: 'pending', singleStage: true }, none)).toBe(null);
  });
  it('two-stage with no line manager: HR finalizes in one step', () => {
    expect(leaveApprovalAction({ status: 'pending' }, { ...hr, hasLineManager: false })).toBe('final');
    expect(leaveApprovalAction({ status: 'pending' }, { ...none, hasLineManager: false })).toBe(null);
  });
  it('an unrelated person can do nothing', () => {
    expect(leaveApprovalAction({ status: 'pending' }, none)).toBe(null);
  });
  it('nobody approves their own request', () => {
    const own = { isHR: true, isLineManager: true, hasLineManager: true, isOwner: true };
    expect(leaveApprovalAction({ status: 'pending' }, own)).toBe(null);
    expect(leaveApprovalAction({ status: 'pending', singleStage: true }, own)).toBe(null);
    expect(leaveApprovalAction({ status: 'manager_approved' }, own)).toBe(null);
  });
});
