import { describe, expect, it } from 'vitest';
import type { AttendanceRecord, LeaveRequest } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { attendancePct, dayCell, groupTally, leaveTypeDays, mondayOf, tally } from './register';

const s = { ...DEFAULT_SETTINGS, workingDays: [1, 2, 3, 4, 5], lateThreshold: '08:20', holidays: [{ date: '2026-12-25', name: 'Christmas Day' }] };
const rec = (p: Partial<AttendanceRecord>) => ({ clockIn: '08:00', clockOut: '17:00', workLocation: 'office', source: 'self', ...p }) as AttendanceRecord;
const today = '2026-12-21'; const D = '2026-12-15'; const o = { today, first: '2026-01-05' };
const code = (r: AttendanceRecord | null, date = D, x: object = {}) => dayCell(r, date, s, { ...o, ...x }).code;

describe('dayCell', () => {
  it('a day with no clock-out counts as worked, flagged, and keeps its lateness', () => {
    expect(dayCell(rec({ clockIn: '08:41', clockOut: null }), D, s, o)).toEqual({ code: 'M', late: true });
    expect(code(rec({ clockOut: null }), today)).toBe('P'); // still at work
  });
  it('reads work, home and client', () => {
    expect([code(rec({})), code(rec({ clockIn: '08:21' })), code(rec({ clockIn: null, clockOut: null, declared: true, workLocation: 'home' })), code(rec({ declared: true, workLocation: 'client_site' }))]).toEqual(['P', 'L', 'H', 'C']);
  });
  it('today with nothing yet is "not in yet", never absent', () => {
    expect(code(null, today)).toBe('N');
    expect(code(null)).toBe('A');
  });
  it('holidays, weekends, future days and days before someone started do not count', () => {
    expect([code(null, '2026-12-25', { today: '2026-12-28' }), code(null, '2026-12-19'), code(null, '2026-12-22'), code(null, '2025-12-30'), code(null, D, { first: undefined })]).toEqual(['-', '-', '-', '-', '-']);
  });
  it('leave, unless they worked that day', () => {
    expect([code(null, D, { leave: 'Annual' }), code(null, D, { leave: 'Sick' }), code(rec({}), D, { leave: 'Annual' })]).toEqual(['V', 'S', 'P']);
  });
});

describe('adding up', () => {
  const lv = { id: 'l', uid: 'a', type: 'Annual', startDate: '2026-12-16', endDate: '2026-12-17', days: 2, status: 'approved', createdAt: '' } as LeaveRequest;
  it('attendance is days worked out of days due, leave aside', () => {
    const data = { a: { first: '2026-01-05', recs: { '2026-12-14': rec({}), '2026-12-15': rec({ clockIn: '09:00', clockOut: null }) } } };
    const t = groupTally(['a'], data, [lv], s, '2026-12-14', '2026-12-18', today);
    expect(t).toEqual({ due: 3, worked: 2, late: 1, leave: 2, sick: 0, absent: 1, noOut: 1 });
    expect(attendancePct(t)).toBe(67);
    expect(attendancePct(tally([]))).toBeNull();
  });
  it('never counts today or later', () => {
    const data = { a: { first: '2026-01-05', recs: {} } };
    expect(groupTally(['a'], data, [], s, today, '2026-12-24', today).due).toBe(0);
  });
  it('only approved leave, clipped to the range; weeks start on Monday', () => {
    expect([...leaveTypeDays([lv, { ...lv, status: 'pending', startDate: '2026-12-18' }], '2026-12-17', '2026-12-31').keys()]).toEqual(['2026-12-17']);
    expect([mondayOf('2026-12-21'), mondayOf('2026-12-20')]).toEqual(['2026-12-21', '2026-12-14']);
  });
});
