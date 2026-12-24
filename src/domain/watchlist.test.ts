import { describe, expect, it } from 'vitest';
import type { AttendanceRecord, LeaveRequest } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { watchlist, type WatchInput } from './watchlist';

const office = (clockIn: string, clockOut: string | null = null, deviceId?: string): AttendanceRecord => ({ clockIn, clockOut, workLocation: 'office', source: 'self', ...(deviceId ? { deviceId } : {}) });
const people = [{ uid: 'ade', name: 'Ade' }, { uid: 'uche', name: 'Uche' }];
// Monday 21 December 2026, 9:00 am. Default rules: late after 8:20, Wednesdays and Fridays at home.
const run = (p: Partial<WatchInput> = {}) => watchlist({ people, recs: {}, leaves: [], settings: DEFAULT_SETTINGS, today: '2026-12-21', nowMin: 540, fmt: { time: (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, day: (d) => d }, ...p });
const leave = (uid: string, startDate: string, endDate: string): LeaveRequest => ({ id: 'l', uid, type: 'Annual', startDate, endDate, days: 1, status: 'approved' } as LeaveRequest);

describe('watchlist', () => {
  it('nothing at all before the late line, or for people on leave', () => {
    expect(run({ nowMin: 495 })).toEqual([]);
    expect(run({ leaves: [leave('ade', '2026-12-21', '2026-12-22'), leave('uche', '2026-12-18', '2026-12-21')] })).toEqual([]);
  });
  it('not in after the late line, counting earlier days this month', () => {
    const recs = { uche: { '2026-12-01': office('08:00') } };
    const f = run({ recs: { ...recs, ade: { '2026-12-21': office('08:30') } } }).filter((x) => x.kind === 'out');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ key: 'out-uche-2026-12-21', title: 'Uche isn’t in and has no leave', detail: '14th working day this month with nothing recorded' });
    const allIn: Record<string, Record<string, AttendanceRecord>> = { uche: {}, ade: { '2026-12-21': office('08:00') } };
    for (let d = 1; d < 21; d++) allIn.uche[`2026-12-${String(d).padStart(2, '0')}`] = office('08:00');
    expect(run({ recs: allIn })[0].detail).toBe('Past the late line, 8:20');
  });
  it('two people on one phone within 10 minutes, not 11', () => {
    const recs = { ade: { '2026-12-14': office('08:01', null, 'p1'), '2026-12-15': office('08:00', null, 'p1') }, uche: { '2026-12-14': office('08:03', null, 'p1'), '2026-12-15': office('08:11', null, 'p1') } };
    const f = run({ recs, nowMin: 400 });
    expect(f).toEqual([expect.objectContaining({ key: 'dev-2026-12-14-ade-uche', detail: 'Ade and Uche clocked in from the same phone on 2026-12-14, 2 min apart' })]);
  });
  it('late on 4 of the last 5 Mondays, with the usual time', () => {
    const ade = { '2026-11-23': office('08:25'), '2026-11-30': office('08:35'), '2026-12-07': office('08:30'), '2026-12-14': office('08:10'), '2026-12-21': office('08:40') };
    expect(run({ recs: { ade }, nowMin: 400 }).map((x) => [x.key, x.title, x.detail])).toEqual([['late-ade-1-2026-12-21', 'Ade: late on 4 of the last 5 Mondays', 'Usually in at 8:30']]);
    expect(run({ recs: { ade: { ...ade, '2026-12-21': office('08:00') } }, nowMin: 400 })).toEqual([]);
  });
  it('long days: over 10 hours on 4 days in a week', () => {
    const ade = { '2026-12-14': office('07:00', '17:30'), '2026-12-15': office('07:00', '17:01'), '2026-12-16': office('07:00', '17:30'), '2026-12-17': office('07:00', '18:00'), '2026-12-18': office('07:00', '17:00') };
    expect(run({ recs: { ade }, nowMin: 400 }).map((x) => x.title)).toEqual(['Ade: long days last week']);
    expect(run({ recs: { ade }, nowMin: 400, settings: { ...DEFAULT_SETTINGS, watchlist: { longDays: 5 } } })).toEqual([]);
  });
  it('offline clocks to check from the last 14 days, and dismissed flags stay away', () => {
    const r = { ...office('08:00'), review: { reason: 'offline_late' as const, at: 1 } };
    const f = run({ recs: { ade: { '2026-12-07': r, '2026-12-08': r } }, nowMin: 400 });
    expect(f.map((x) => [x.key, x.title])).toEqual([['off-ade-2026-12-08', 'Ade’s clock reached us late']]);
    expect(run({ recs: { ade: { '2026-12-08': r } }, nowMin: 400, dismissed: { 'off-ade-2026-12-08': { at: 1 } } })).toEqual([]);
  });
});
