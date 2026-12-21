import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { earlyOut } from './earlyOut';
import type { Caller } from './lib/caller';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';

const NOON = new Date('2026-12-21T11:00:00Z'); // 12:00 Lagos
const LATE = new Date('2026-12-21T16:30:00Z'); // 17:30 Lagos
const seed = () => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: { u1: { reportingManager: 'm1' }, m1: { firstName: 'M' }, solo: { firstName: 'S' }, hr1: { firstName: 'H' }, adm: { firstName: 'A' }, x: { reportingManager: 'gone' }, gone: { archived: true } },
});
const mk = (at = NOON) => memoryStore(seed(), at);
const c = (uid: string, roles: object, rm?: string): Caller => ({ uid, roles: { employee: true, ...roles } as any, name: uid, reportingManager: rm });
const U = c('u1', {}, 'm1'), M = c('m1', { manager: true }), HR = c('hr1', { hr: true }), ADMIN = c('adm', { admin: true });
const SOLO = c('solo', {});
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const dec = (ownerUid: string, approve = true) => ({ action: 'decide', ownerUid, approve }) as const;

describe('earlyOut', () => {
  it('request stores pending for server date', async () => {
    const s = mk();
    await earlyOut(s, U, { action: 'request', reason: ' dentist ' });
    expect((s.dump() as any).earlyOut.u1['2026-12-21']).toMatchObject({ status: 'pending', reason: 'dentist' });
  });
  it('early-out request after workEnd fails bad_request', async () => {
    expect(await code(earlyOut(mk(LATE), U, { action: 'request', reason: 'r' }))).toBe('bad_request');
  });
  it('request needs a reason of at most 300 chars', async () => {
    expect(await code(earlyOut(mk(), U, { action: 'request', reason: '  ' }))).toBe('bad_request');
    expect(await code(earlyOut(mk(), U, { action: 'request', reason: 'x'.repeat(301) }))).toBe('bad_request');
  });
  it('cancel removes a pending request, not a decided one', async () => {
    const s = mk();
    await earlyOut(s, U, { action: 'request', reason: 'r' });
    await earlyOut(s, U, { action: 'cancel' });
    expect((s.dump() as any).earlyOut).toBeUndefined();
    await earlyOut(s, U, { action: 'request', reason: 'r' });
    await earlyOut(s, M, dec('u1'));
    expect(await code(earlyOut(s, U, { action: 'cancel' }))).toBe('conflict');
    expect(await code(earlyOut(s, U, { action: 'request', reason: 'again' }))).toBe('conflict');
  });
  it('early-out decided by line manager', async () => {
    const s = mk();
    await earlyOut(s, U, { action: 'request', reason: 'r' });
    expect(await code(earlyOut(s, ADMIN, dec('u1')))).toBe('forbidden');
    expect(await code(earlyOut(s, HR, dec('u1')))).toBe('forbidden');
    await earlyOut(s, M, dec('u1'));
    const d = s.dump() as any;
    expect(d.earlyOut.u1['2026-12-21']).toMatchObject({ status: 'approved', decidedBy: 'm1', decidedByName: 'm1' });
    expect(Object.values(d.audit).map((a: any) => a.action)).toContain('earlyOut.approved');
  });
  it('line manager can reject', async () => {
    const s = mk();
    await earlyOut(s, U, { action: 'request', reason: 'r' });
    await earlyOut(s, M, { ...dec('u1', false), note: 'Client at 3' });
    expect((s.dump() as any).earlyOut.u1['2026-12-21']).toMatchObject({ status: 'rejected', note: 'Client at 3' });
  });
  it('early-out falls to HR when requester has no line manager', async () => {
    const s = mk();
    await earlyOut(s, SOLO, { action: 'request', reason: 'r' });
    expect(await code(earlyOut(s, ADMIN, dec('solo')))).toBe('forbidden');
    expect(await code(earlyOut(s, M, dec('solo')))).toBe('forbidden');
    await earlyOut(s, HR, dec('solo'));
    expect((s.dump() as any).earlyOut.solo['2026-12-21'].status).toBe('approved');
  });
  it('falls to HR when the line manager is archived', async () => {
    const s = mk();
    await earlyOut(s, c('x', {}, 'gone'), { action: 'request', reason: 'r' });
    await earlyOut(s, HR, dec('x'));
    expect((s.dump() as any).earlyOut.x['2026-12-21'].status).toBe('approved');
  });
  it('HR does not decide when a line manager exists; nobody decides their own', async () => {
    const s = mk();
    await earlyOut(s, HR, { action: 'request', reason: 'r' });
    expect(await code(earlyOut(s, HR, dec('hr1')))).toBe('forbidden');
  });
  it('decide with no pending request: not_found / conflict', async () => {
    const s = mk();
    expect(await code(earlyOut(s, M, dec('u1')))).toBe('not_found');
    await earlyOut(s, U, { action: 'request', reason: 'r' });
    await earlyOut(s, M, dec('u1'));
    expect(await code(earlyOut(s, M, dec('u1', false)))).toBe('conflict');
  });
  it('decide and cancel accept a past date; a future or malformed date is bad_request', async () => {
    const past = { earlyOut: { u1: { '2026-12-18': { status: 'pending', reason: 'r', requestedAt: 'x' } } } };
    const s = memoryStore({ ...seed(), ...past }, NOON);
    expect(await code(earlyOut(s, M, { ...dec('u1'), date: '2026-12-22' }))).toBe('bad_request');
    expect(await code(earlyOut(s, M, { ...dec('u1'), date: '2026-13-01' }))).toBe('bad_request');
    expect(await code(earlyOut(s, U, { action: 'cancel', date: '2026-12-22' }))).toBe('bad_request');
    await earlyOut(s, M, { ...dec('u1'), date: '2026-12-18' });
    expect((s.dump() as any).earlyOut.u1['2026-12-18'].status).toBe('approved');
    const s2 = memoryStore({ ...seed(), ...past }, NOON);
    await earlyOut(s2, U, { action: 'cancel', date: '2026-12-18' });
    expect((s2.dump() as any).earlyOut).toBeUndefined();
  });
});
