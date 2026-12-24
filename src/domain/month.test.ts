import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@/types';
import { DEFAULT_SETTINGS } from './schedule';
import { monthDays, monthFacts } from './month';

const s = { ...DEFAULT_SETTINGS, workingDays: [1, 2, 3, 4, 5], onsiteDays: [1, 2, 4], wfhDays: [3, 5], lateThreshold: '08:20', holidays: [{ date: '2026-12-25', name: 'Christmas Day' }] };
const office = (clockIn: string, clockOut: string | null = '17:05') => ({ clockIn, clockOut, workLocation: 'office', source: 'self' }) as AttendanceRecord;
const declared = (workLocation: 'home' | 'client_site') => ({ clockIn: null, clockOut: null, declared: true, workLocation, source: 'self' }) as AttendanceRecord;
const recs = [
  { date: '2026-11-30', rec: office('07:50') },
  { date: '2026-12-01', rec: office('07:41') },
  { date: '2026-12-02', rec: declared('home') },
  { date: '2026-12-03', rec: office('08:31') },
  { date: '2026-12-07', rec: declared('client_site') },
  { date: '2026-12-08', rec: office('07:55', null) },
  { date: '2026-12-10', rec: office('08:05', null) },
];

describe('monthDays', () => {
  it('says what every day was, newest first', () => {
    const got = monthDays('2026-12', recs, new Set(['2026-12-04']), s, '2026-12-10').map((d) => `${d.date.slice(8)}:${d.kind}`);
    expect(got).toEqual(['10:today', '09:unconfirmed', '08:open', '07:client', '04:leave', '03:late', '02:home', '01:on']);
  });
  it('names holidays and a missed office day', () => {
    const got = monthDays('2026-12', recs, new Set(), s, '2026-12-28');
    expect(got.find((d) => d.date === '2026-12-25')).toMatchObject({ kind: 'holiday', holiday: 'Christmas Day' });
    expect(got.find((d) => d.date === '2026-12-24')?.kind).toBe('missed');
  });
  it('starts at the first ever record, so a new starter has no missed days before joining', () => {
    expect(monthDays('2026-11', recs, new Set(), s, '2026-12-10').map((d) => d.date)).toEqual(['2026-11-30']);
    expect(monthDays('2026-12', [], new Set(), s, '2026-12-10').map((d) => d.kind)).toEqual(['today']);
  });
});

describe('monthFacts', () => {
  it('counts a day with no clock-out as worked', () => {
    expect(monthFacts(monthDays('2026-12', recs, new Set(), s, '2026-12-10'), s)).toEqual({
      worked: 6, office: 4, home: 1, client: 1, onTime: 75, late: ['2026-12-03'], earliest: { date: '2026-12-01', at: 461 }, usual: 485,
    });
  });
  it('has nothing to say about an empty month', () => expect(monthFacts([], s)).toMatchObject({ worked: 0, onTime: null, earliest: null, usual: null }));
});
