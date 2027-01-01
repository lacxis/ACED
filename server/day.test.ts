import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { memoryStore } from './lib/store.memory';
import { tokenId } from './lib/push';
import { clock } from './clock';
import { correction } from './correction';
import { calendarFeed } from './calendar';
import { day, tidyDays } from './day';
import { push, reminders } from './push';

// Monday 21 December 2026, an office day. Late line 8:20, work ends 17:00. Lagos is UTC+1.
const at = (hm: string, d = '2026-12-21') => new Date(Date.parse(`${d}T${hm}:00Z`) - 3_600_000);
const who = (uid: string, name: string, roles: object = {}) => ({ uid, name, roles: { employee: true, ...roles } }) as Caller;
const ADE = who('ade', 'Ade Okafor'); const UCHE = who('uche', 'Uche Obi'); const BOLA = who('bola', 'Bola Adeyemi', { manager: true });
const GRACE = who('grace', 'Grace Nwosu', { hr: true }); const SAM = who('sam', 'Sam Ojo', { admin: true }); const EXEC = { uid: 'kemi', name: 'Kemi Alade', roles: { executive: true } } as Caller;
const TOK = (u: string) => `token-${u}-${'x'.repeat(30)}`;
const pub = (firstName: string, extra: object = {}) => ({ firstName, lastName: 'X', email: `${firstName.toLowerCase()}@acedconsulting.com`, ...extra });
const IN = { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' };
const seed = (extra: object = {}) => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: { ade: pub('Ade', { reportingManager: 'bola' }), uche: pub('Uche', { reportingManager: 'bola' }), femi: pub('Femi'), bola: pub('Bola'), grace: pub('Grace'), sam: pub('Sam'), kemi: pub('Kemi'), gone: pub('Gone', { archived: true, reportingManager: 'bola' }) },
  roles: { ade: { employee: true }, bola: { employee: true, manager: true }, grace: { employee: true, hr: true }, sam: { employee: true, admin: true }, kemi: { executive: true } },
  pushTokens: Object.fromEntries(['ade', 'uche', 'bola', 'gone'].map((u) => [u, { [tokenId(TOK(u))]: { token: TOK(u), at: 1, remind: true } }])),
  ...extra,
});
const mk = (hm = '08:05', extra: object = {}) => memoryStore(seed(extra), at(hm));
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const dump = (s: ReturnType<typeof mk>) => s.dump() as any;
function fakes() {
  const pushed: { to: string; title: string; body: string; link: string }[] = []; const mailed: { to: string; subject: string }[] = [];
  return { pushed, mailed, opts: { baseUrl: 'https://x.test', domain: 'acedconsulting.com', push: async (t: string[], m: any) => { t.forEach((x) => pushed.push({ to: x.split('-')[1], ...m })); return { dead: [] }; }, send: async (m: any) => { mailed.push(m); } } };
}
const D = '2026-12-21';

describe('running late', () => {
  it('tells the line manager once, in plain words, and keeps it where only they can read it', async () => {
    const f = fakes(); const s = mk();
    expect(await day(s, ADE, { action: 'late.tell', eta: '09:10', note: ' Traffic at Ojota ' }, f.opts)).toEqual({ told: true });
    expect(f.pushed).toEqual([{ to: 'bola', title: 'Ade is running late', body: 'In by about 9:10 am. “Traffic at Ojota”', link: 'https://x.test/attendance' }]);
    expect(dump(s).runningLate[D].ade).toEqual({ at: at('08:05').getTime(), eta: '09:10', note: 'Traffic at Ojota' });
    expect(dump(s).records).toBeUndefined();
  });
  it('goes to HR when there is no line manager, by email when they have no device', async () => {
    const f = fakes(); const s = mk();
    expect(await day(s, who('femi', 'Femi A'), { action: 'late.tell' }, f.opts)).toEqual({ told: true });
    expect(f.mailed.map((m) => [m.to, m.subject])).toEqual([['grace@acedconsulting.com', 'Femi is running late']]);
  });
  it('says so when nobody could be reached', async () => {
    const f = fakes(); const s = mk();
    expect(await day(s, who('femi', 'Femi A'), { action: 'late.tell' }, { ...f.opts, send: async () => { throw new Error('no'); } })).toEqual({ told: false });
    expect(dump(s).runningLate[D].femi).toBeTruthy();
  });
  it('not once in, not on a home day, not for a time already gone, at most three messages', async () => {
    expect(await code(day(mk('08:05', { records: { ade: { [D]: IN } } }), ADE, { action: 'late.tell' }))).toBe('already_clocked_in');
    expect(await code(day(memoryStore(seed(), at('08:05', '2026-12-23')), ADE, { action: 'late.tell' }))).toBe('not_working_day');
    for (const eta of ['08:00', '17:30', '9:10', 5]) expect(await code(day(mk(), ADE, { action: 'late.tell', eta } as never))).toBe('bad_request');
    expect(await code(day(mk(), EXEC, { action: 'late.tell' }))).toBe('forbidden');
    const f = fakes(); const s = mk();
    for (let i = 0; i < 3; i++) await day(s, ADE, { action: 'late.tell' }, f.opts);
    expect(await code(day(s, ADE, { action: 'late.tell' }, f.opts))).toBe('rate_limited');
    expect(f.pushed).toHaveLength(3);
  });
  it('stops reminders and nudges until the time they gave has passed', async () => {
    const f = fakes(); const late = { runningLate: { [D]: { ade: { at: 1, eta: '09:10' } } } };
    await reminders(mk('08:10', late), f.opts);
    expect(f.pushed.map((p) => p.to)).not.toContain('ade');
    expect(await push(mk('08:40', late), BOLA, { action: 'nudge', uids: ['ade'] }, f.opts)).toMatchObject({ skipped: ['ade'] });
    expect(await push(mk('09:30', late), BOLA, { action: 'nudge', uids: ['ade'] }, f.opts)).toMatchObject({ nudged: ['ade'] });
  });
});

describe('notices', () => {
  it('HR or admin post one; everyone active is told except the writer', async () => {
    const f = fakes(); const s = mk();
    const { id } = await day(s, GRACE, { action: 'notice.post', title: ' Office closed Friday ', body: 'Work from home.' }, f.opts);
    expect(dump(s).announcements[id!]).toEqual({ title: 'Office closed Friday', body: 'Work from home.', by: 'Grace Nwosu', createdAt: D, at: at('08:05').getTime() });
    expect(f.pushed.map((p) => p.to).sort()).toEqual(['ade', 'bola', 'uche']);
    expect(f.pushed[0]).toMatchObject({ title: 'Office closed Friday', body: 'Work from home.', link: 'https://x.test/notifications' });
    await day(s, SAM, { action: 'notice.remove', id: id! });
    expect(dump(s).announcements).toBeUndefined();
  });
  it('nobody else can, and it needs words', async () => {
    for (const c of [ADE, BOLA, EXEC]) {
      expect(await code(day(mk(), c, { action: 'notice.post', title: 'a', body: 'b' }))).toBe('forbidden');
      expect(await code(day(mk('08:05', { announcements: { n1: { title: 'x' } } }), c, { action: 'notice.remove', id: 'n1' }))).toBe('forbidden');
    }
    expect(await code(day(mk(), GRACE, { action: 'notice.post', title: ' ', body: 'b' }))).toBe('bad_request');
    expect(await code(day(mk(), GRACE, { action: 'notice.post', title: 'a', body: 'b'.repeat(2001) }))).toBe('bad_request');
  });
});

describe('roll call', () => {
  const recs = { records: { ade: { [D]: IN }, grace: { [D]: IN }, bola: { [D]: { ...IN, clockOut: '17:00' } }, sam: { [D]: { clockIn: null, clockOut: null, workLocation: 'home', declared: true, source: 'self' } } } };
  const start = async (drill = false) => { const f = fakes(); const s = mk('10:00', recs); const { id } = await day(s, GRACE, { action: 'rollcall.start', drill }, f.opts); return { f, s, id: id! }; };
  it('asks everyone in the office, and lists those due in but not clocked in apart', async () => {
    const { f, s, id } = await start();
    expect(dump(s).rollCalls[id].people).toEqual({ ade: { in: true }, grace: { in: true }, uche: { in: false }, femi: { in: false } });
    expect(f.pushed.map((p) => p.to).sort()).toEqual(['ade', 'uche']);
    expect(f.pushed[0].title).toBe('Roll call: are you safe?');
    expect(dump(s).rollCallLive).toEqual({ id, startedAt: at('10:00').getTime(), byName: 'Grace Nwosu' });
    expect(await code(day(s, SAM, { action: 'rollcall.start', drill: false }))).toBe('conflict');
  });
  it('a practice says it is one', async () => { const { f } = await start(true); expect(f.pushed[0].title).toBe('Roll call: practice'); });
  it('people answer for themselves; HR marks others; only HR and admin run it', async () => {
    const { s, id } = await start();
    await day(s, ADE, { action: 'rollcall.answer', id, status: 'safe' });
    await day(s, who('femi', 'Femi A'), { action: 'rollcall.answer', id, status: 'out' });
    await day(s, SAM, { action: 'rollcall.mark', id, uid: 'grace', status: 'safe' });
    const p = dump(s).rollCalls[id].people;
    expect(p.ade).toMatchObject({ in: true, status: 'safe' }); expect(p.ade.by).toBeUndefined();
    expect(p.femi).toMatchObject({ in: false, status: 'out' }); expect(p.grace).toMatchObject({ status: 'safe', by: 'Sam Ojo' });
    await day(s, SAM, { action: 'rollcall.mark', id, uid: 'grace', status: null });
    expect(dump(s).rollCalls[id].people.grace).toEqual({ in: true });
    for (const a of [{ action: 'rollcall.mark', id, uid: 'uche', status: 'safe' }, { action: 'rollcall.again', id }, { action: 'rollcall.end', id }, { action: 'rollcall.start', drill: true }]) {
      expect(await code(day(s, ADE, a as never))).toBe('forbidden'); expect(await code(day(s, EXEC, a as never))).toBe('forbidden');
    }
    expect(await code(day(s, ADE, { action: 'rollcall.answer', id, status: null } as never))).toBe('bad_request');
  });
  it('asking again reaches only those with no answer, once a minute', async () => {
    const { s, id } = await start(); const f = fakes();
    await day(s, ADE, { action: 'rollcall.answer', id, status: 'safe' });
    await day(s, GRACE, { action: 'rollcall.again', id }, f.opts);
    expect(f.pushed.map((p) => p.to)).toEqual(['uche']);
    expect(await code(day(s, GRACE, { action: 'rollcall.again', id }, f.opts))).toBe('rate_limited');
  });
  it('ending closes it, keeps the list and logs the count', async () => {
    const { s, id } = await start();
    await day(s, ADE, { action: 'rollcall.answer', id, status: 'safe' });
    await day(s, GRACE, { action: 'rollcall.end', id });
    expect(dump(s).rollCallLive).toBeUndefined();
    expect(dump(s).rollCalls[id]).toMatchObject({ endedBy: 'Grace Nwosu', people: { ade: { status: 'safe' } } });
    expect((Object.values(dump(s).audit) as any[]).find((x) => x.action === 'rollcall.ended').detail).toMatchObject({ of: 2, safe: 1, unanswered: 1 });
    expect(await code(day(s, ADE, { action: 'rollcall.answer', id, status: 'safe' }))).toBe('not_found');
  });
});

describe('where people are', () => {
  it('holds the place only, and goes when they clock out', async () => {
    const s = mk('08:05'); await clock(s, ADE, { action: 'in', location: 'office' });
    expect(dump(s).whereabouts).toEqual({ [D]: { ade: 'office' } });
    await clock(s, UCHE, { action: 'wfh' });
    await clock(s, who('femi', 'F'), { action: 'client', dates: [D, '2026-12-22'], clientId: 'Zenith' });
    expect(dump(s).whereabouts).toEqual({ [D]: { ade: 'office', uche: 'home', femi: 'client' } });
    const t = memoryStore(dump(s), at('17:10')); await clock(t, ADE, { action: 'out' });
    expect(dump(t).whereabouts[D].ade).toBeUndefined();
  });
  it('follows a time fix for today, and ignores one for another day', async () => {
    const fix = (date: string, clockOut?: string) => ({ corrections: { ade: { c1: { date, clockIn: '08:00', ...(clockOut ? { clockOut } : {}), reason: 'x', status: 'pending', createdAt: D } } } });
    const ok = async (x: object) => { const s = mk('09:00', x); await correction(s, GRACE, { action: 'decide', ownerUid: 'ade', id: 'c1', approve: true }); return dump(s).whereabouts; };
    expect(await ok(fix(D))).toEqual({ [D]: { ade: 'office' } });
    expect(await ok(fix(D, '08:30'))).toBeUndefined();
    expect(await ok(fix('2026-12-17'))).toBeUndefined();
  });
  it('after midnight yesterday is removed, days declared ahead appear, and a forgotten roll call ends', async () => {
    const s = memoryStore(seed({
      whereabouts: { '2026-12-20': { ade: 'office' }, [D]: { ade: 'office' } }, runningLate: { '2026-12-20': { ade: { at: 1 } } },
      records: { uche: { [D]: { clockIn: null, clockOut: null, workLocation: 'client_site', declared: true, source: 'self' } } },
      rollCallLive: { id: 'r1', startedAt: at('08:00', '2026-12-20').getTime(), byName: 'G' }, rollCalls: { r1: { startedAt: 1, byName: 'G' } },
    }), at('00:15'));
    expect(await tidyDays(s)).toEqual({ removed: 2, placed: 1 });
    expect(dump(s).whereabouts).toEqual({ [D]: { ade: 'office', uche: 'client' } });
    expect(dump(s).runningLate).toBeUndefined(); expect(dump(s).rollCallLive).toBeUndefined(); expect(dump(s).rollCalls.r1.endedBy).toBe('ACED');
  });
});

describe('leave in Outlook', () => {
  const leave = (status: string, startDate: string, endDate: string) => ({ type: 'Sick', status, startDate, endDate, days: 1, createdAt: D });
  const leaves = { leaves: { bola: { l1: leave('approved', '2027-01-04', '2027-01-05') }, ade: { l2: leave('approved', '2027-01-11', '2027-01-11'), l3: leave('pending', '2027-02-01', '2027-02-02') }, femi: { l4: leave('approved', '2027-01-12', '2027-01-12') }, gone: { l5: leave('approved', '2027-01-13', '2027-01-13') } } };
  it('a line manager gets their own and their team\'s approved leave, never the kind of leave', async () => {
    const s = mk('08:05', leaves); const { key } = await day(s, BOLA, { action: 'calendar.link' });
    expect((await day(s, BOLA, { action: 'calendar.link' })).key).toBe(key);
    const ics = (await calendarFeed(s, key))!;
    expect(ics.match(/SUMMARY:.*/g)?.map((x) => x.trim())).toEqual(['SUMMARY:On leave', 'SUMMARY:Ade X on leave']);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270104\r\nDTEND;VALUE=DATE:20270106');
    expect(ics).not.toMatch(/sick/i);
  });
  it('anyone else gets only their own', async () => {
    const s = mk('08:05', leaves); const { key } = await day(s, ADE, { action: 'calendar.link' });
    expect((await calendarFeed(s, key))!.match(/SUMMARY/g)).toHaveLength(1);
  });
  it('a new link stops the old one; switching off and leaving the company stop it too', async () => {
    const s = mk('08:05', leaves); const a = (await day(s, ADE, { action: 'calendar.link' })).key; const b = (await day(s, ADE, { action: 'calendar.link', fresh: true })).key;
    expect(a).not.toBe(b); expect(await calendarFeed(s, a)).toBeNull(); expect(await calendarFeed(s, b)).toBeTruthy();
    await s.update({ 'usersPublic/ade/archived': true }); expect(await calendarFeed(s, b)).toBeNull();
    await s.update({ 'usersPublic/ade/archived': null }); await day(s, ADE, { action: 'calendar.off' }); expect(await calendarFeed(s, b)).toBeNull();
    for (const bad of [null, '', 'x', '../usersPublic', 'a'.repeat(33), 'a/b'.padEnd(32, 'c')]) expect(await calendarFeed(s, bad)).toBeNull();
  });
});

describe('phone numbers', () => {
  it('people save their own, kept out of the staff list and out of the log', async () => {
    const s = mk('08:05', { }); await s.update({ 'usersPublic/ade/phone': '0700' });
    await day(s, ADE, { action: 'phone.save', phone: ' 0801  234 5678 ' });
    expect(dump(s).phones).toEqual({ ade: '0801 234 5678' }); expect(dump(s).usersPublic.ade.phone).toBeUndefined();
    expect(JSON.stringify(dump(s).audit ?? dump(s).auditLog ?? {})).not.toContain('234');
    await day(s, ADE, { action: 'phone.save', phone: '' }); expect(dump(s).phones?.ade).toBeUndefined();
  });
  it('only HR and admin change someone else’s', async () => {
    const s = mk(); const other = { action: 'phone.save', uid: 'uche', phone: '+234 801 234 5678' } as const;
    for (const c of [ADE, BOLA, EXEC]) expect(await code(day(s, c, other))).toBe('forbidden');
    for (const c of [GRACE, SAM]) expect(await code(day(s, c, other))).toBe('none');
    expect(await code(day(s, SAM, { ...other, uid: 'gone' }))).toBe('not_found');
  });
  it('refuses what can’t be a number', async () => {
    for (const phone of ['123', 'call me', '0801 234 5678 90 12 34', '<b>08012345678', 5 as never]) expect(await code(day(mk(), ADE, { action: 'phone.save', phone }))).toBe('bad_request');
  });
});
