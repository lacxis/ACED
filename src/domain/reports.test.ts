import { describe, it, expect } from 'vitest';
import { workingDates, approvedLeaveDates } from './reports';
import { DEFAULT_SETTINGS } from './schedule';
import type { LeaveRequest } from '@/types';

const S = DEFAULT_SETTINGS; // Mon–Fri working

describe('workingDates', () => {
  it('lists only working days in the window', () => {
    // 2026-11-23 Mon .. 2026-11-29 Sun -> Mon,Tue,Wed,Thu,Fri = 5
    expect(workingDates('2026-11-23', '2026-11-29', S)).toHaveLength(5);
  });
});

describe('approvedLeaveDates', () => {
  it('expands approved leave to working days, clipped to the window', () => {
    const leaves: LeaveRequest[] = [
      { id: 'a', uid: 'u', type: 'Annual', startDate: '2026-11-25', endDate: '2026-11-27', days: 3, status: 'approved', createdAt: '2026-11-01' },
      { id: 'b', uid: 'u', type: 'Sick', startDate: '2026-11-26', endDate: '2026-11-26', days: 1, status: 'pending', createdAt: '2026-11-01' },
    ];
    const set = approvedLeaveDates(leaves, '2026-11-23', '2026-11-29', S);
    expect(set.has('2026-11-25')).toBe(true);
    expect(set.has('2026-11-27')).toBe(true);
    expect(set.size).toBe(3); // pending one excluded
  });
});
