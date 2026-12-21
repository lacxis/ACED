import { describe, expect, it } from 'vitest';
import type { AttendanceSettings, LeaveRequest } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { balanceIn, breakFor, clashes, smartPicks, trackSteps } from './planner';
import { addMonths, fmtRange } from './dates';

const s: AttendanceSettings = {
  ...DEFAULT_SETTINGS, workingDays: [1, 2, 3, 4, 5],
  holidays: [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-12-28', name: 'Boxing Day (in lieu)' }, { date: '2027-01-01', name: "New Year's Day" }],
};
const req = (startDate: string, endDate: string, days: number, status: LeaveRequest['status'] = 'approved', type = 'Annual'): LeaveRequest =>
  ({ id: startDate, uid: 'u', type, startDate, endDate, days, status, createdAt: '2026-01-01' });

describe('balanceIn', () => {
  it('counts only the year asked for, so last year never eats this year', () => {
    const leaves = [req('2025-08-04', '2025-08-15', 10), req('2026-03-02', '2026-03-04', 3), req('2026-05-04', '2026-05-05', 2, 'pending'), req('2026-06-01', '2026-06-01', 1, 'rejected')];
    expect(balanceIn('2026', 20, leaves, 'annual', s)).toEqual({ total: 20, used: 3, waiting: 2, left: 17 });
    expect(balanceIn('2025', 20, leaves, 'Annual', s).left).toBe(10);
  });
  it('ignores other kinds of leave and never goes below zero', () => {
    expect(balanceIn('2026', 20, [req('2026-02-02', '2026-02-05', 4, 'approved', 'Sick')], 'Annual', s).left).toBe(20);
    expect(balanceIn('2026', 20, [req('2026-02-02', '2026-03-13', 30)], 'Annual', s).left).toBe(0);
  });
  it('splits leave over New Year between the two years', () => {
    const leaves = [req('2026-12-29', '2027-01-05', 5)]; // Tue to Thu, then Mon and Tue; Fri 1 Jan is a holiday
    expect(balanceIn('2026', 20, leaves, 'Annual', s).used).toBe(3);
    expect(balanceIn('2027', 20, leaves, 'Annual', s).used).toBe(2);
  });
});

describe('breakFor', () => {
  it('joins weekends and holidays on both sides', () => {
    expect(breakFor('2026-12-29', '2026-12-31', s)).toMatchObject({ from: '2026-12-25', to: '2027-01-03', total: 10, days: ['2026-12-29', '2026-12-30', '2026-12-31'] });
  });
  it('is null when the range has no working day', () => expect(breakFor('2026-12-25', '2026-12-28', s)).toBeNull());
});

describe('smartPicks', () => {
  const all = () => true;
  it('finds the Christmas bridge first', () => {
    const p = smartPicks('2026-12-21', s, new Set(), all);
    expect(p.map((x) => x.label)).toEqual(['Longest break', 'Best value', 'Long weekend']);
    expect(p[0]).toMatchObject({ total: 11, start: '2026-12-24' });
    expect(p[0].total / p[0].days.length).toBeGreaterThanOrEqual(2.5);
    expect(p[2].days).toHaveLength(1);
  });
  it('stays inside the balance and off days already taken', () => {
    const p = smartPicks('2026-12-21', s, new Set(['2026-12-24']), (d) => d.length <= 1);
    expect(p.every((x) => x.days.length === 1 && !x.days.includes('2026-12-24'))).toBe(true);
  });
  it('offers nothing with no balance', () => expect(smartPicks('2026-12-21', s, new Set(), () => false)).toEqual([]));
});

describe('clashes and tracker', () => {
  it('groups days by teammate and leaves the person out', () => {
    const away = { '2026-12-29': { tobi: true, me: true }, '2026-12-30': { tobi: true, femi: true } };
    expect(clashes(away, ['2026-12-29', '2026-12-30'], 'me')).toEqual([{ uid: 'tobi', days: ['2026-12-29', '2026-12-30'] }, { uid: 'femi', days: ['2026-12-30'] }]);
  });
  const states = (r: Parameters<typeof trackSteps>[0], m: string | null) => trackSteps(r, m).map((x) => `${x.label}:${x.state}`).join(' ');
  it('shows each stage', () => {
    expect(states({ status: 'pending' }, 'Bola')).toBe('Sent:done Bola:now HR:todo Done:todo');
    expect(states({ status: 'manager_approved', managerApprovedBy: 'Bola A' }, 'Bola')).toBe('Sent:done Bola:done HR:now Done:todo');
    expect(states({ status: 'approved' }, 'Bola')).toBe('Sent:done Bola:done HR:done Done:done');
    expect(states({ status: 'rejected', managerApprovedBy: 'Bola A' }, 'Bola')).toBe('Sent:done Bola:done HR:no Done:todo');
    expect(states({ status: 'pending', singleStage: true }, 'Bola')).toBe('Sent:done Bola:now Done:todo');
    expect(states({ status: 'pending' }, null)).toBe('Sent:done HR:now Done:todo');
  });
});

describe('dates', () => {
  it('writes ranges in plain words', () => {
    expect(fmtRange('2026-12-29', '2026-12-29')).toBe('29 Dec');
    expect(fmtRange('2026-12-21', '2026-12-23')).toBe('21 to 23 Dec');
    expect(fmtRange('2026-12-29', '2027-01-02')).toBe('29 Dec to 2 Jan');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });
});
