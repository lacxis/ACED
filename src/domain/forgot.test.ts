import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { forgottenOut, type DayRecord } from './run';

const day = (date: string, clockIn: string | null, clockOut: string | null, extra: Partial<AttendanceRecord> = {}): DayRecord =>
  ({ date, rec: { clockIn, clockOut, workLocation: 'office', source: 'self', ...extra } as AttendanceRecord });
const none = new Set<string>();
const T = '2027-01-15'; // Friday
const habit = [day('2027-01-04', '08:00', '17:05'), day('2027-01-05', '08:00', '17:10'), day('2027-01-07', '08:00', '17:40')];

describe('forgottenOut', () => {
  it('suggests the time they usually leave', () => {
    expect(forgottenOut([...habit, day('2027-01-14', '08:10', null)], none, DEFAULT_SETTINGS, T)).toEqual({ date: '2027-01-14', clockIn: '08:10', suggest: '17:10', usual: true });
  });
  it('falls back to the end of the day, and to nothing when both come before the clock-in', () => {
    expect(forgottenOut([day('2027-01-14', '08:10', null)], none, DEFAULT_SETTINGS, T)).toMatchObject({ suggest: '17:00', usual: false });
    expect(forgottenOut([day('2027-01-14', '18:10', null)], none, DEFAULT_SETTINGS, T)).toMatchObject({ suggest: null });
  });
  it('leaves out today, home days, days already asked about and anything over two weeks old', () => {
    expect(forgottenOut([day(T, '08:00', null)], none, DEFAULT_SETTINGS, T)).toBeNull();
    expect(forgottenOut([day('2027-01-13', null, null, { declared: true, workLocation: 'home' })], none, DEFAULT_SETTINGS, T)).toBeNull();
    expect(forgottenOut([day('2027-01-14', '08:00', null)], new Set(['2027-01-14']), DEFAULT_SETTINGS, T)).toBeNull();
    expect(forgottenOut([day('2026-12-31', '08:00', null)], none, DEFAULT_SETTINGS, T)).toBeNull();
  });
  it('asks about the latest one first', () => {
    expect(forgottenOut([day('2027-01-11', '08:00', null), day('2027-01-14', '08:00', null)], none, DEFAULT_SETTINGS, T)?.date).toBe('2027-01-14');
  });
});
