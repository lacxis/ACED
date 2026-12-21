import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { onTimeRun, usualArrival, type DayRecord } from './run';

const at = (date: string, clockIn: string): DayRecord => ({ date, rec: { clockIn, clockOut: '17:00', workLocation: 'office', source: 'self' } });
const home = (date: string): DayRecord => ({ date, rec: { clockIn: null, clockOut: null, declared: true, workLocation: 'home', source: 'self' } as AttendanceRecord });
const none = new Set<string>();
const run = (h: DayRecord[], today: string, leave = none, grace?: number) => onTimeRun(h, leave, DEFAULT_SETTINGS, today, grace);

// Mon 14 Dec 2026 is an office day; Wed and Fri are home days.
describe('onTimeRun', () => {
  it('no records: nothing to count, all grace days left', () => {
    expect(run([], '2026-12-21')).toEqual({ run: 0, graceLeft: 2, days: [{ date: '2026-12-21', kind: 'today' }] });
  });
  it('counts on-time and confirmed home days, skipping the weekend', () => {
    expect(run([at('2026-12-17', '08:00'), home('2026-12-18'), at('2026-12-21', '08:20')], '2026-12-21').run).toBe(3);
  });
  it('a late day uses a grace day and the run continues', () => {
    const r = run([at('2026-12-14', '08:00'), at('2026-12-15', '08:21')], '2026-12-15');
    expect(r).toMatchObject({ run: 2, graceLeft: 1 });
    expect(r.days.map((d) => d.kind)).toEqual(['on', 'grace']);
  });
  it('a late day with no grace left ends the run', () => {
    const h = [at('2026-12-07', '09:00'), at('2026-12-08', '09:00'), at('2026-12-10', '09:00'), at('2026-12-14', '08:00')];
    expect(run(h, '2026-12-14')).toMatchObject({ run: 1, graceLeft: 0 });
  });
  it('grace days come back each month', () => {
    const h = [at('2026-11-26', '09:00'), at('2026-11-30', '09:00'), at('2026-12-01', '09:00')];
    expect(run(h, '2026-12-01')).toMatchObject({ run: 3, graceLeft: 1 });
  });
  it('a missed office day ends the run; leave, holidays and unconfirmed home days do not', () => {
    expect(run([at('2026-12-14', '08:00'), at('2026-12-17', '08:00')], '2026-12-17').run).toBe(1); // Tue 15 missed
    expect(run([at('2026-12-14', '08:00'), at('2026-12-17', '08:00')], '2026-12-17', new Set(['2026-12-15'])).run).toBe(2);
    expect(run([at('2026-12-15', '08:00'), at('2026-12-17', '08:00')], '2026-12-17').run).toBe(2); // Wed 16 not confirmed
    expect(run([at('2026-12-24', '08:00'), at('2026-12-28', '08:00')], '2026-12-28').run).toBe(2); // Fri 25 holiday
  });
  it('today without a record does not end the run yet', () => {
    expect(run([at('2026-12-17', '08:00')], '2026-12-21').run).toBe(1);
  });
  it('reads the number of grace days from settings', () => {
    const r = onTimeRun([at('2026-12-14', '09:00')], none, { ...DEFAULT_SETTINGS, graceDays: 0 }, '2026-12-14');
    expect(r).toMatchObject({ run: 0, graceLeft: 0 });
  });
});

describe('usualArrival', () => {
  const mondays = ['2026-11-30', '2026-12-07', '2026-12-14'];
  it('is the median for the same weekday', () => {
    const h = [at(mondays[0], '07:50'), at(mondays[1], '08:30'), at(mondays[2], '07:56'), at('2026-12-15', '06:00')];
    expect(usualArrival(h, '2026-12-21')).toBe(476);
  });
  it('needs three days, inside eight weeks, not counting today', () => {
    expect(usualArrival([at(mondays[1], '08:00'), at(mondays[2], '08:00'), at('2026-12-21', '08:00'), at('2026-10-19', '08:00')], '2026-12-21')).toBeNull();
  });
});
