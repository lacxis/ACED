import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';
import type { Caller } from './lib/caller';
import { memoryStore } from './lib/store.memory';
import { exportReport, type ExportInput } from './export';

const NOW = new Date('2026-12-09T10:00:00Z'); // a Wednesday; Tue 1 to Tue 8 have ended: 6 working days
const rec = (p: object = {}) => ({ clockIn: '08:00', clockOut: '17:00', workLocation: 'office', source: 'self', ...p });
const seed = () => ({
  settings: { attendance: { ...DEFAULT_SETTINGS, holidays: [] } },
  usersPublic: {
    bola: { firstName: 'Bola', lastName: 'A', reportingManager: 'dayo' }, dayo: { firstName: 'Dayo', lastName: 'M' }, grace: { firstName: 'Grace', lastName: 'N' },
    ade: { firstName: 'Ade', lastName: 'O', reportingManager: 'bola' }, eve: { firstName: '=HYPERLINK("x")', lastName: 'E', reportingManager: 'bola' },
    gone: { firstName: 'Gone', lastName: 'G', reportingManager: 'bola', archived: true, archivedAt: Date.parse('2026-12-03T12:00:00Z') }, old: { firstName: 'Old', lastName: 'L', reportingManager: 'bola', archived: true, archivedAt: Date.parse('2026-10-03T12:00:00Z') },
  },
  roles: { dayo: { executive: true }, grace: { employee: true, hr: true }, bola: { employee: true, manager: true } },
  records: {
    ade: { '2026-01-05': rec(), '2026-12-01': rec(), '2026-12-02': rec({ clockIn: null, clockOut: null, declared: true, workLocation: 'home' }), '2026-12-03': rec({ clockIn: '09:10', clockOut: null }), '2026-12-09': rec({ clockIn: '08:05', clockOut: null }) },
    gone: { '2026-01-05': rec(), '2026-12-01': rec() }, eve: { '2026-12-08': rec() },
  },
  leaves: { ade: { l1: { type: 'Annual', startDate: '2026-12-04', endDate: '2026-12-07', status: 'approved' }, l2: { type: 'Annual', startDate: '2026-12-08', endDate: '2026-12-08', status: 'pending' } } },
});
const caller = (uid: string, roles: Caller['roles']): Caller => ({ uid, roles, name: uid });
const HR = caller('grace', { employee: true, hr: true }); const BOLA = caller('bola', { employee: true, manager: true });
const run = async (c: Caller, input: unknown) => { const f = await exportReport(memoryStore(seed(), NOW), c, input as ExportInput); return { name: f.name, lines: f.csv.replace('\uFEFF', '').trimEnd().split('\r\n') }; };

describe('export', () => {
  it('a month: finished days only, a missing clock-out counts as worked, leave by type', async () => {
    const { name, lines } = await run(HR, { kind: 'month', month: '2026-12' });
    expect(name).toBe('aced-attendance-2026-12.csv');
    expect(lines[0]).toBe('Name,Working days,Days worked,Days late,Annual leave,Sick leave,Compassionate leave,Maternity leave,Paternity leave,Examination leave,Unpaid leave,No record,No clock-out');
    // 1st office, 2nd home, 3rd late with no clock-out, 4th and 7th on leave, 8th absent (that leave was only asked for)
    expect(lines).toContain('Ade O,6,3,1,2,0,0,0,0,0,0,1,1');
  });
  it('people who left count up to their last day; people gone before the month are out; executives never', async () => {
    const { lines } = await run(HR, { kind: 'month', month: '2026-12' });
    expect(lines).toContain('Gone G,3,1,0,0,0,0,0,0,0,0,2,0');
    expect(lines.join()).not.toMatch(/Old L|Dayo/);
  });
  it('a day: today is live, and never says absent', async () => {
    const { name, lines } = await run(HR, { kind: 'day', date: '2026-12-09' });
    expect(name).toBe('aced-register-2026-12-09.csv');
    expect(lines).toContain('Ade O,Office,08:05,,On time'); expect(lines).toContain('Bola A,,,,Not in yet');
    expect((await run(HR, { kind: 'day', date: '2026-12-03' })).lines).toContain('Ade O,Office,09:10,,"Late, no clock-out"');
  });
  it('names that look like formulas can’t run in Excel', async () => {
    expect((await run(HR, { kind: 'day', date: '2026-12-08' })).lines).toContain('"\'=HYPERLINK(""x"") E",Office,08:00,17:00,On time');
  });
  it('a line manager gets their own team whatever they ask for', async () => {
    const { lines } = await run(BOLA, { kind: 'day', date: '2026-12-08', team: 'dayo' });
    expect(lines.slice(1).map((l) => l.split(',')[0])).toEqual(['"\'=HYPERLINK(""x"") E"', 'Ade O']);
  });
  it('one team, or the people without a manager', async () => {
    expect((await run(HR, { kind: 'day', date: '2026-12-08', team: 'dayo' })).lines.slice(1)).toEqual([expect.stringMatching(/^Bola A/)]);
    expect((await run(HR, { kind: 'day', date: '2026-12-08', team: 'none' })).lines.slice(1)).toEqual([expect.stringMatching(/^Grace N/)]);
  });
  it('refuses staff with no team, the future and nonsense', async () => {
    await expect(run(caller('ade', { employee: true }), { kind: 'day', date: '2026-12-08' })).rejects.toMatchObject({ code: 'forbidden' });
    for (const bad of [{ kind: 'day', date: '2026-12-10' }, { kind: 'month', month: '2027-01' }, { kind: 'month', month: '2026-13' }, { kind: 'day' }, { kind: 'all', date: '2026-12-08' }, { kind: 'day', date: '2026-12-08', team: 5 }, null]) await expect(run(HR, bad)).rejects.toMatchObject({ code: 'bad_request' });
  });
});
