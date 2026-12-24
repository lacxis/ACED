import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { memoryStore } from './lib/store.memory';
import { pushTo, tokenId } from './lib/push';
import { push, reminders } from './push';
import { notify } from './notify';

// Monday 21 December 2026. Late line 8:20, work ends 17:00; Wednesdays and Fridays at home.
const at = (iso: string) => new Date(iso);
const AM = at('2026-12-21T07:40:00Z'); // 8:40 am Lagos
const BOLA = { uid: 'bola', roles: { employee: true, manager: true }, name: 'Bola Adeyemi' } as Caller;
const GRACE = { uid: 'grace', roles: { employee: true, hr: true }, name: 'Grace Nwosu' } as Caller;
const ADE = { uid: 'ade', roles: { employee: true }, name: 'Ade Okafor' } as Caller;
const TOK = (n: number) => `token-${n}-${'x'.repeat(30)}`;
const pub = (firstName: string, extra: object = {}) => ({ firstName, lastName: 'X', email: `${firstName.toLowerCase()}@acedconsulting.com`, ...extra });
const seed = (extra: object = {}) => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: { ade: pub('Ade', { reportingManager: 'bola' }), uche: pub('Uche', { reportingManager: 'bola' }), femi: pub('Femi', { reportingManager: 'tunde' }), bola: pub('Bola'), tunde: pub('Tunde'), grace: pub('Grace'), gone: pub('Gone', { reportingManager: 'bola', archived: true }) },
  roles: { ade: { employee: true }, uche: { employee: true }, femi: { employee: true }, bola: { employee: true, manager: true }, tunde: { employee: true, manager: true }, grace: { employee: true, hr: true }, gone: { employee: true } },
  pushTokens: { ade: { [tokenId(TOK(1))]: { token: TOK(1), at: 1, remind: true } } },
  ...extra,
});
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
function fakes() {
  const pushed: { tokens: string[]; title: string; body: string; link: string }[] = []; const mailed: { to: string; subject: string }[] = [];
  return { pushed, mailed, opts: { baseUrl: 'https://x.test', domain: 'acedconsulting.com', push: async (tokens: string[], m: { title: string; body: string; link: string }) => { pushed.push({ tokens, ...m }); return { dead: [] }; }, send: async (m: { to: string; subject: string }) => { mailed.push(m); } } };
}

describe('devices', () => {
  it('registers a device with or without reminders, keeps the newest 10, and forgets one on request', async () => {
    const s = memoryStore(seed(), AM);
    expect(await push(s, ADE, { action: 'register', token: TOK(2), remind: false })).toEqual({ remind: false });
    expect((s.dump() as any).pushTokens.ade[tokenId(TOK(2))]).toEqual({ token: TOK(2), at: AM.getTime(), remind: false });
    for (let i = 3; i < 15; i++) await push(s, ADE, { action: 'register', token: TOK(i), remind: true });
    expect(Object.keys((s.dump() as any).pushTokens.ade)).toHaveLength(10);
    await push(s, ADE, { action: 'unregister', token: TOK(14) });
    expect((s.dump() as any).pushTokens.ade[tokenId(TOK(14))]).toBeUndefined();
    for (const bad of [{ action: 'register', token: 'short', remind: true }, { action: 'register', token: TOK(1) }, { action: 'register', token: `${TOK(1)}/x`, remind: true }, { action: 'other' }]) expect(await code(push(s, ADE, bad as never))).toBe('bad_request');
  });
  it('a push the service says is gone removes that device', async () => {
    const s = memoryStore(seed(), AM);
    expect(await pushTo(s, 'ade', { title: 't', body: 'b', path: '/' }, { baseUrl: 'https://x.test', push: async (t) => ({ dead: t }) })).toBe(false);
    expect((s.dump() as any).pushTokens).toBeUndefined();
  });
});

describe('nudge', () => {
  it('the line manager nudges their own people who are not in, once a day, by push or else email, and it is logged', async () => {
    const f = fakes(); const s = memoryStore(seed(), AM);
    expect(await push(s, BOLA, { action: 'nudge', uids: ['ade', 'uche'] }, f.opts)).toEqual({ nudged: ['ade', 'uche'], already: [], skipped: [] });
    expect(f.pushed).toEqual([expect.objectContaining({ tokens: [TOK(1)], title: 'You’re not clocked in yet', link: 'https://x.test/' })]);
    expect(f.mailed.map((m) => m.to)).toEqual(['uche@acedconsulting.com']);
    expect(await push(s, BOLA, { action: 'nudge', uids: ['ade'] }, f.opts)).toEqual({ nudged: [], already: ['ade'], skipped: [] });
    expect(f.pushed).toHaveLength(1);
    const log = Object.values((s.dump() as any).audit) as any[];
    expect(log.map((a) => [a.action, a.detail.uid, a.detail.how])).toEqual([['nudge.sent', 'ade', 'push'], ['nudge.sent', 'uche', 'email']]);
  });
  it('only their line manager or HR; never someone in, on leave, archived, before the late line or on a day off', async () => {
    const f = fakes();
    const s = memoryStore(seed({ records: { ade: { '2026-12-21': { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } } }, leaves: { uche: { l1: { status: 'approved', startDate: '2026-12-21', endDate: '2026-12-21' } } } }), AM);
    expect(await code(push(s, BOLA, { action: 'nudge', uids: ['femi'] }, f.opts))).toBe('forbidden');
    expect(await code(push(s, ADE, { action: 'nudge', uids: ['uche'] }, f.opts))).toBe('forbidden');
    expect(await push(s, GRACE, { action: 'nudge', uids: ['ade', 'uche', 'gone', 'femi'] }, f.opts)).toEqual({ nudged: ['femi'], already: [], skipped: ['ade', 'uche', 'gone'] });
    expect(await push(memoryStore(seed(), at('2026-12-21T07:10:00Z')), BOLA, { action: 'nudge', uids: ['ade'] }, f.opts)).toMatchObject({ skipped: ['ade'] });
    expect(await push(memoryStore(seed(), at('2026-12-25T09:00:00Z')), GRACE, { action: 'nudge', uids: ['ade'] }, f.opts)).toMatchObject({ skipped: ['ade'] });
    for (const uids of [[], ['../x'], 'ade', Array(101).fill('ade')]) expect(await code(push(s, GRACE, { action: 'nudge', uids } as never, f.opts))).toBe('bad_request');
  });
});

describe('reminders', () => {
  it('before the late line, people due at the office with reminders on, once', async () => {
    const f = fakes(); const s = memoryStore(seed({ pushTokens: { ade: { a: { token: TOK(1), at: 1, remind: true } }, uche: { u: { token: TOK(2), at: 1, remind: false } } } }), at('2026-12-21T07:10:00Z')); // 8:10 am
    expect(await reminders(s, f.opts)).toEqual({ sent: 1 });
    expect(f.pushed).toEqual([expect.objectContaining({ tokens: [TOK(1)], title: 'Not clocked in yet', body: 'You’re on time until 8:20 am.' })]);
    expect(await reminders(s, f.opts)).toEqual({ sent: 0 });
  });
  it('not too early, not on a home day or a holiday, not once someone is in', async () => {
    const f = fakes();
    expect(await reminders(memoryStore(seed(), at('2026-12-21T06:50:00Z')), f.opts)).toEqual({ sent: 0 }); // 7:50
    expect(await reminders(memoryStore(seed(), at('2026-12-23T07:10:00Z')), f.opts)).toEqual({ sent: 0 }); // Wednesday, home
    expect(await reminders(memoryStore(seed(), at('2026-12-25T07:10:00Z')), f.opts)).toEqual({ sent: 0 }); // Christmas
    expect(await reminders(memoryStore(seed({ records: { ade: { '2026-12-21': { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } } } }), at('2026-12-21T07:10:00Z')), f.opts)).toEqual({ sent: 0 });
    expect(f.pushed).toEqual([]);
  });
  it('an hour after the working day, anyone still clocked in', async () => {
    const f = fakes();
    const s = memoryStore(seed({ records: { ade: { '2026-12-21': { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } } } }), at('2026-12-21T17:05:00Z')); // 6:05 pm
    expect(await reminders(s, f.opts)).toEqual({ sent: 1 });
    expect(f.pushed[0].title).toBe('Still clocked in?');
  });
});

describe('decisions reach the person who asked', () => {
  it('by push, or by email when they have no device', async () => {
    const f = fakes();
    const leave = { type: 'Annual', startDate: '2026-12-28', endDate: '2026-12-30', days: 3, status: 'approved' };
    const s = memoryStore(seed({ leaves: { ade: { l1: leave }, uche: { l2: { ...leave, status: 'rejected' } } } }), AM);
    await notify(s, GRACE, { kind: 'leave', refUid: 'ade', refId: 'l1' }, f.opts);
    expect(f.pushed).toEqual([expect.objectContaining({ title: 'Your leave is approved', body: 'Annual, Mon 28 Dec to Wed 30 Dec', link: 'https://x.test/leave' })]);
    await notify(s, GRACE, { kind: 'leave', refUid: 'uche', refId: 'l2' }, f.opts);
    expect(f.mailed).toEqual([expect.objectContaining({ to: 'uche@acedconsulting.com', subject: 'Your leave wasn’t approved' })]);
  });
  it('a new request goes to the approver by push when they have a device', async () => {
    const f = fakes();
    const s = memoryStore(seed({ pushTokens: { bola: { b: { token: TOK(9), at: 1, remind: false } } }, leaves: { ade: { l1: { type: 'Annual', startDate: '2026-12-28', endDate: '2026-12-28', days: 1, status: 'pending' } } } }), AM);
    await notify(s, ADE, { kind: 'leave', refUid: 'ade', refId: 'l1' }, f.opts);
    expect(f.pushed).toEqual([expect.objectContaining({ tokens: [TOK(9)], title: 'Leave request from Ade X' })]);
    expect(f.mailed).toEqual([]);
  });
});
