import { describe, expect, it } from 'vitest';
import { memoryStore } from './lib/store.memory';
import type { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import { loadSettings } from './lib/settings';
import { settings, type SettingsInput } from './settings';
import { dayCell } from '../src/domain/register';
import { isWfhDay } from '../src/domain/schedule';

const NOW = new Date('2026-12-21T09:00:00Z');
const ADMIN = { uid: 'adm', roles: { employee: true, admin: true }, name: 'A' } as Caller;
const HR = { uid: 'hr1', roles: { employee: true, hr: true }, name: 'H' } as Caller;
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const mk = () => memoryStore({ usersPublic: { adm: { firstName: 'A' } } }, NOW);
const WEEK = { workStart: '08:00', workEnd: '17:00', lateThreshold: '08:30', onsiteDays: [1, 2, 3, 4, 5], wfhDays: [] };
const audit = (s: ReturnType<typeof mk>) => Object.values((s.dump() as any).audit ?? {}) as any[];

describe('settings', () => {
  it('only admin, and never for a day that has already started', async () => {
    const s = mk();
    expect(await code(settings(s, HR, { action: 'schedule', from: '2027-01-04', rules: WEEK }))).toBe('forbidden');
    for (const from of ['2026-12-21', '2026-12-01', '2028-06-01', '2027-02-30']) expect(await code(settings(s, ADMIN, { action: 'schedule', from, rules: WEEK }))).toBe('bad_request');
    expect(audit(s)).toHaveLength(0);
  });

  it('a new week starts on its date; days before keep the old rules', async () => {
    const s = mk();
    await settings(s, ADMIN, { action: 'schedule', from: '2027-01-04', rules: WEEK });
    const saved = await loadSettings(s);
    const o = { today: '2027-01-20', first: '2026-01-01' };
    const at = (d: string) => dayCell({ clockIn: '08:25', clockOut: '17:00', workLocation: 'office', source: 'self' }, d, saved, o).code;
    expect([at('2026-12-15'), at('2027-01-05')]).toEqual(['L', 'P']);
    expect([isWfhDay('2026-12-23', saved), isWfhDay('2027-01-06', saved)]).toEqual([true, false]); // no home days stays "none"
    expect(audit(s)[0]).toMatchObject({ action: 'settings.week', actor: 'adm', detail: { from: '2027-01-04', lateThreshold: '08:30' } });
  });

  it('one change waits at a time; cancelling it keeps weeks already in force', async () => {
    const s = memoryStore({ usersPublic: { adm: {} }, settings: { attendance: { versions: [{ from: '2026-11-02', ...WEEK, workingDays: [1, 2, 3, 4, 5] }] } } }, NOW);
    await settings(s, ADMIN, { action: 'schedule', from: '2027-01-04', rules: WEEK });
    await settings(s, ADMIN, { action: 'schedule', from: '2027-02-01', rules: WEEK });
    expect((await loadSettings(s)).versions?.map((v) => v.from)).toEqual(['2026-11-02', '2027-02-01']);
    await settings(s, ADMIN, { action: 'cancelSchedule' });
    expect((await loadSettings(s)).versions?.map((v) => v.from)).toEqual(['2026-11-02']);
  });

  it('refuses weeks that make no sense', async () => {
    const s = mk();
    for (const r of [{ workEnd: '07:00' }, { lateThreshold: '07:59' }, { lateThreshold: '17:00' }, { workStart: '8:00' }, { onsiteDays: [], wfhDays: [] }, { wfhDays: [1] }, { onsiteDays: [7] }]) {
      expect(await code(settings(s, ADMIN, { action: 'schedule', from: '2027-01-04', rules: { ...WEEK, ...r } }))).toBe('bad_request');
    }
  });

  it('holidays: from tomorrow only, so past reports stand', async () => {
    const s = mk();
    await settings(s, ADMIN, { action: 'addHoliday', date: '2027-03-10', name: ' Eid al-Fitr ' });
    expect((await loadSettings(s)).holidays).toContainEqual({ date: '2027-03-10', name: 'Eid al-Fitr' });
    await settings(s, ADMIN, { action: 'removeHoliday', date: '2027-03-10' });
    expect((await loadSettings(s)).holidays?.some((h) => h.date === '2027-03-10')).toBe(false);
    expect((await loadSettings(s)).holidays?.some((h) => h.date === '2026-12-25')).toBe(true); // the built-in ones stay
    expect(await code(settings(s, ADMIN, { action: 'removeHoliday', date: '2026-10-01' }))).toBe('bad_request');
    expect(audit(s).map((a) => a.action).sort()).toEqual(['settings.holidayAdded', 'settings.holidayRemoved']);
  });

  it('clients, leave types, office check and limits', async () => {
    const s = mk();
    for (const name of ['Harbour Energy', 'harbour energy', 'Lagoon Foods']) await settings(s, ADMIN, { action: 'addClient', name });
    await settings(s, ADMIN, { action: 'removeClient', name: 'Lagoon Foods' });
    expect((s.dump() as any).settings.clients).toEqual(['harbour energy']);

    await settings(s, ADMIN, { action: 'saveLeaveType', type: { id: 'annual', name: 'Renamed', days: 25 } });
    await settings(s, ADMIN, { action: 'saveLeaveType', type: { name: 'Study', days: 5 } });
    const types = (s.dump() as any).settings.leaveTypes;
    expect(types.find((t: any) => t.id === 'annual')).toMatchObject({ days: 25 });
    expect(types.some((t: any) => t.name === 'Renamed')).toBe(false); // old requests carry the name
    expect(types.at(-1)).toMatchObject({ id: 'study', name: 'Study' });
    expect(await code(settings(s, ADMIN, { action: 'saveLeaveType', type: { name: 'study', days: 5 } }))).toBe('conflict');

    expect(await code(settings(s, ADMIN, { action: 'geofence', enabled: true, lat: 0, lng: 0, radiusM: 150 }))).toBe('bad_request');
    await settings(s, ADMIN, { action: 'geofence', enabled: true, lat: 6.45, lng: 3.4, radiusM: 150 });
    await settings(s, ADMIN, { action: 'limits', graceDays: 3, minAvailablePct: 60 });
    const w = { lateSyncMin: 45, sameDeviceMin: 5, lateWeekdays: 3, longDayHours: 11, longDays: 3 };
    await settings(s, ADMIN, { action: 'watchlist', ...w });
    expect((s.dump() as any).settings.attendance.watchlist).toEqual(w);
    for (const bad of [{ lateWeekdays: 6 }, { longDayHours: 9.5 }, { sameDeviceMin: '5' }]) expect(await code(settings(s, ADMIN, { action: 'watchlist', ...w, ...bad } as never))).toBe('bad_request');
    expect(await loadSettings(s)).toMatchObject({ graceDays: 3, minAvailablePct: 60, geofence: { enabled: true, radiusM: 150 }, workStart: '08:00' });
  });

  it('refuses unknown actions', async () => {
    expect(await code(settings(mk(), ADMIN, { action: 'nope' } as unknown as SettingsInput))).toBe('bad_request');
  });
});

describe('removing a leave type', () => {
  it('takes it off the list, keeps annual, and is logged', async () => {
    const { memoryStore } = await import('./lib/store.memory');
    const { settings } = await import('./settings');
    const { DEFAULT_LEAVE_TYPES } = await import('../src/domain/leave');
    const A = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A' };
    const s = memoryStore({ usersPublic: { adm: { firstName: 'A' } }, settings: { leaveTypes: [...DEFAULT_LEAVE_TYPES, { id: 'personal', name: 'Personal', days: 5 }] } }, new Date('2026-12-28T09:00:00Z'));
    await settings(s, A, { action: 'removeLeaveType', id: 'personal' });
    const d = s.dump() as any;
    expect(d.settings.leaveTypes.map((t: any) => t.id)).not.toContain('personal');
    expect(Object.values(d.audit).some((e: any) => e.action === 'settings.leaveTypeRemoved' && e.detail.name === 'Personal')).toBe(true);
    await expect(settings(s, A, { action: 'removeLeaveType', id: 'annual' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(settings(s, A, { action: 'removeLeaveType', id: 'nope' })).rejects.toMatchObject({ code: 'not_found' });
  });
});
