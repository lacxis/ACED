import { describe, it, expect } from 'vitest';
import { workingDates, approvedLeaveDates, monthStats } from './reports';
import { DEFAULT_SETTINGS } from './schedule';
import type { AttendanceRecord, LeaveRequest } from '@/types';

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

describe('monthStats', () => {
  it('counts present/late/absent/leave and location split', () => {
    const days = workingDates('2026-11-23', '2026-11-27', S); // Mon..Fri (5)
    const recs: Record<string, AttendanceRecord> = {
      '2026-11-23': { clockIn: '07:55', clockOut: '17:00', workLocation: 'office', source: 'self' },
      '2026-11-24': { clockIn: '08:45', clockOut: '17:00', workLocation: 'office', source: 'self' }, // late
      '2026-11-25': { clockIn: null, clockOut: null, workLocation: 'home', declared: true, source: 'self' }, // wfh declared
      // 26th: on leave; 27th: no record -> absent
    };
    const leaveSet = new Set(['2026-11-26']);
    const st = monthStats(recs, days, S, leaveSet);
    expect(st.present).toBe(3);
    expect(st.late).toBe(1);
    expect(st.office).toBe(2);
    expect(st.wfh).toBe(1);
    expect(st.leaveDays).toBe(1);
    expect(st.absent).toBe(1);
  });
});
