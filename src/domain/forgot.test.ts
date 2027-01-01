import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { forgottenDay, forgottenOut, type DayRecord } from './run';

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

describe('forgottenDay', () => {
  const rec = (date: string) => ({ date, rec: { clockIn: '08:00', clockOut: '17:00', workLocation: 'office', source: 'self' } }) as never;
  const days = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-18'].map(rec); // Thursday 17 is missing
  it('finds the latest working day with nothing on it', () => { expect(forgottenDay(days, new Set(), DEFAULT_SETTINGS, '2026-12-21')).toBe('2026-12-17'); });
  it('skips days on leave or already asked about, weekends, and days before they started', () => {
    expect(forgottenDay(days, new Set(['2026-12-17']), DEFAULT_SETTINGS, '2026-12-21')).toBeNull();
    expect(forgottenDay([], new Set(), DEFAULT_SETTINGS, '2026-12-21')).toBeNull();
  });
});
