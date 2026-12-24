import { describe, expect, it } from 'vitest';
import type { AttendanceRecord, LeaveRequest } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { availability, leaveImpact, presence } from './team';

const s = { ...DEFAULT_SETTINGS, workingDays: [1, 2, 3, 4, 5], onsiteDays: [1, 2, 4], wfhDays: [3, 5], lateThreshold: '08:20', holidays: [{ date: '2026-12-25', name: 'Christmas Day' }] };
const rec = (p: Partial<AttendanceRecord>) => ({ clockIn: null, clockOut: null, workLocation: 'office', source: 'self', ...p }) as AttendanceRecord;
const MON = '2026-12-21'; const WED = '2026-12-23';
const lv = (uid: string, startDate: string, endDate: string, status: LeaveRequest['status'] = 'approved'): LeaveRequest =>
  ({ id: uid, uid, type: 'Annual', startDate, endDate, days: 1, status, createdAt: '2026-12-01' });

describe('presence', () => {
  it('reads the record first', () => {
    expect(presence(rec({ clockIn: '08:20' }), MON, s, 600, false)).toBe('in');
    expect(presence(rec({ clockIn: '08:21' }), MON, s, 600, false)).toBe('late');
    expect(presence(rec({ clockIn: '08:00', clockOut: '17:00' }), MON, s, 1100, false)).toBe('done');
    expect(presence(rec({ declared: true, workLocation: 'client_site' }), MON, s, 600, true)).toBe('client');
  });
  it('is only "not in" after the late line, on an office day, without leave', () => {
    expect(presence(null, MON, s, 500, false)).toBe('due');
    expect(presence(null, MON, s, 501, false)).toBe('missing');
    expect(presence(null, MON, s, 501, true)).toBe('leave');
    expect(presence(null, WED, s, 501, false)).toBe('unconfirmed');
    expect(presence(null, '2026-12-25', s, 600, false)).toBe('off');
  });
});

describe('availability', () => {
  const team = ['a', 'b', 'c', 'd'];
  it('counts waiting requests, skips holidays and flags under 75%', () => {
    const got = availability(team, [lv('a', MON, '2026-12-24'), lv('b', '2026-12-24', '2026-12-24', 'pending'), lv('c', '2026-12-24', '2026-12-24', 'rejected')], s, MON, 5);
    expect(got.map((d) => `${d.date.slice(8)}:${d.available}${d.low ? '!' : ''}`)).toEqual(['21:3', '22:3', '23:3', '24:2!', '28:4']);
  });
  it('says who else is away and the thinnest day, counting the person asking', () => {
    const r = lv('d', '2026-12-23', '2026-12-28', 'pending');
    expect(leaveImpact(r, team, [r, lv('a', '2026-12-24', '2026-12-24')], s)).toEqual({ others: ['a'], fewest: { date: '2026-12-24', available: 2, of: 4, low: true } });
  });
});
