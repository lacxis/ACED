import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { leave } from './leave';
import type { Caller } from './lib/caller';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';

const MON = new Date('2026-12-21T09:00:00Z');
const seed = (extra: object = {}) => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: {
    u1: { firstName: 'U', lastName: 'One', reportingManager: 'm1' },
    m1: { firstName: 'M', lastName: 'Mgr', reportingManager: 'hr1' },
    hr1: { firstName: 'H', lastName: 'R' },
    adm: { firstName: 'A', lastName: 'Dmin' },
    solo: { firstName: 'S', lastName: 'Olo' },
  },
  ...extra,
});
const mk = (extra: object = {}) => memoryStore(seed(extra), MON);
const U: Caller = { uid: 'u1', roles: { employee: true } as any, name: 'U One', reportingManager: 'm1', gender: 'male' };
const M: Caller = { uid: 'm1', roles: { employee: true, manager: true } as any, name: 'M Mgr', reportingManager: 'hr1' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H R' };
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A Dmin' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
// Mon 21 Dec .. Tue 22 Dec 2026 = 2 working days
const ap = { action: 'apply', typeId: 'annual', startDate: '2026-12-21', endDate: '2026-12-22', reason: 'family' } as const;

describe('leave', () => {
  it('apply computes days and singleStage from settings', async () => {
    const s = mk();
    const r = await leave(s, U, { ...ap, singleStage: true, days: 99 } as any);
    expect(r.status).toBe('pending');
    const rec = (s.dump() as any).leaves.u1[r.id];
    expect(rec).toMatchObject({ type: 'Annual', days: 2, status: 'pending', singleStage: false });
    const sick = await leave(s, U, { ...ap, typeId: 'sick', startDate: '2026-12-28', endDate: '2026-12-28' });
    expect((s.dump() as any).leaves.u1[sick.id]).toMatchObject({ type: 'Sick', days: 1, singleStage: true });
  });
  it('apply refuses overlap with own live leave', async () => {
    const s = mk();
    await leave(s, U, ap);
    expect(await code(leave(s, U, { ...ap, startDate: '2026-12-22', endDate: '2026-12-23' }))).toBe('conflict');
  });
  it('apply refuses a type not available to caller\'s gender', async () => {
    expect(await code(leave(mk(), U, { ...ap, typeId: 'maternity' }))).toBe('bad_request');
  });
  it('apply stores reason only in leaveReasons', async () => {
    const s = mk();
    const r = await leave(s, U, ap);
    const d = s.dump() as any;
    expect(d.leaves.u1[r.id]).not.toHaveProperty('reason');
    expect(d.leaveReasons.u1[r.id]).toEqual({ reason: 'family' });
  });
  it('apply writes teamAway for each working day', async () => {
    const s = mk();
    await leave(s, U, { ...ap, endDate: '2026-12-27' }); // Mon..Sun; 25 Dec is a holiday, so 4 working days
    const away = (s.dump() as any).teamAway.m1;
    expect(Object.keys(away).sort()).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(away['2026-12-21']).toEqual({ u1: true });
  });
  it('line manager approve moves to manager_approved', async () => {
    const s = mk();
    const { id } = await leave(s, U, ap);
    const r = await leave(s, M, { action: 'approve', ownerUid: 'u1', id });
    expect(r.status).toBe('manager_approved');
    expect((s.dump() as any).leaves.u1[id]).toMatchObject({ status: 'manager_approved', managerApprovedBy: 'M Mgr' });
  });
  it('HR approve of manager_approved gives approved', async () => {
    const s = mk();
    const { id } = await leave(s, U, ap);
    await leave(s, M, { action: 'approve', ownerUid: 'u1', id });
    const r = await leave(s, HR, { action: 'approve', ownerUid: 'u1', id });
    expect(r.status).toBe('approved');
    expect((s.dump() as any).leaves.u1[id]).toMatchObject({ approvedBy: 'H R' });
    expect((s.dump() as any).teamAway.m1['2026-12-21']).toEqual({ u1: true });
  });
  it('admin-only cannot approve', async () => {
    const s = mk();
    const { id } = await leave(s, U, ap);
    expect(await code(leave(s, ADMIN, { action: 'approve', ownerUid: 'u1', id }))).toBe('forbidden');
    expect(await code(leave(s, ADMIN, { action: 'reject', ownerUid: 'u1', id }))).toBe('forbidden');
  });
  it('nobody approves their own request', async () => {
    const s = mk();
    const own: Caller = { ...M, reportingManager: 'm1' }; // manager whose reportingManager is themselves
    const a = await leave(s, own, { ...ap, typeId: 'sick' });
    expect(await code(leave(s, own, { action: 'approve', ownerUid: 'm1', id: a.id }))).toBe('forbidden');
    const h = await leave(s, HR, ap);
    expect(await code(leave(s, HR, { action: 'approve', ownerUid: 'hr1', id: h.id }))).toBe('forbidden');
    expect(await code(leave(s, HR, { action: 'reject', ownerUid: 'hr1', id: h.id }))).toBe('forbidden');
  });
  it('reject removes teamAway', async () => {
    const s = mk();
    const { id } = await leave(s, U, ap);
    const r = await leave(s, M, { action: 'reject', ownerUid: 'u1', id });
    expect(r.status).toBe('rejected');
    const d = s.dump() as any;
    expect(d.teamAway?.m1 ?? {}).toEqual({});
    expect(d.leaves.u1[id]).toMatchObject({ status: 'rejected', rejectedBy: 'M Mgr' });
  });
  it('a decline reason goes to the private node, never onto the leave record admin can read', async () => {
    const s = mk();
    const { id } = await leave(s, U, { ...ap, reason: 'Trip' });
    expect(await code(leave(s, M, { action: 'reject', ownerUid: 'u1', id, note: 'x'.repeat(301) }))).toBe('bad_request');
    expect((s.dump() as any).leaves.u1[id].status).toBe('pending');
    await leave(s, M, { action: 'reject', ownerUid: 'u1', id, note: ' Year end cover ' });
    const d = s.dump() as any;
    expect(d.leaveReasons.u1[id]).toEqual({ reason: 'Trip', declined: 'Year end cover' });
    expect(JSON.stringify(d.leaves)).not.toContain('Year end');
    expect(JSON.stringify(d.audit)).not.toContain('Year end');
  });
  it('withdraw only while pending or manager_approved', async () => {
    const s = mk();
    const a = await leave(s, U, ap);
    await leave(s, M, { action: 'approve', ownerUid: 'u1', id: a.id });
    expect((await leave(s, U, { action: 'withdraw', id: a.id })).status).toBe('cancelled');
    expect((s.dump() as any).teamAway?.m1 ?? {}).toEqual({});
    const b = await leave(s, U, { ...ap, startDate: '2026-12-29', endDate: '2026-12-29' });
    await leave(s, M, { action: 'approve', ownerUid: 'u1', id: b.id });
    await leave(s, HR, { action: 'approve', ownerUid: 'u1', id: b.id });
    expect(await code(leave(s, U, { action: 'withdraw', id: b.id }))).toBe('conflict');
    expect(await code(leave(s, M, { action: 'withdraw', id: b.id }))).toBe('not_found');
  });
  it('HR finalizes when there is no line manager', async () => {
    const s = mk();
    const solo: Caller = { uid: 'solo', roles: { employee: true } as any, name: 'S Olo' };
    const { id } = await leave(s, solo, ap);
    expect((await leave(s, HR, { action: 'approve', ownerUid: 'solo', id })).status).toBe('approved');
  });
  it('rejects bad dates and unknown actions', async () => {
    expect(await code(leave(mk(), U, { ...ap, endDate: '2026-12-20' }))).toBe('bad_request');
    expect(await code(leave(mk(), U, { ...ap, startDate: 'x' }))).toBe('bad_request');
    expect(await code(leave(mk(), U, { action: 'nope' } as any))).toBe('bad_request');
  });
  it('a malformed calendar date is bad_request, never a server error', async () => {
    for (const d of ['9999-99-99', '2026-02-30', '2026-00-10']) {
      expect(await code(leave(mk(), U, { ...ap, startDate: d }))).toBe('bad_request');
      expect(await code(leave(mk(), U, { ...ap, endDate: d }))).toBe('bad_request');
    }
  });
  it('an archived line manager no longer decides; HR finalizes in one step', async () => {
    const s = mk();
    const { id } = await leave(s, U, ap);
    await s.update({ 'usersPublic/m1/archived': true });
    expect((await leave(s, HR, { action: 'approve', ownerUid: 'u1', id })).status).toBe('approved');
  });
});

describe('leave handover', () => {
  it('the person covering gets the note; withdrawing or declining takes it back', async () => {
    const s = mk();
    const { id } = await leave(s, U, { ...ap, cover: 'solo', handover: ' MTN go-live: call Tunde ' });
    const d = () => s.dump() as any;
    expect(d().leaves.u1[id].cover).toBe('solo');
    expect(d().handovers.solo[id]).toMatchObject({ from: 'u1', fromName: 'U One', note: 'MTN go-live: call Tunde', startDate: '2026-12-21' });
    await leave(s, U, { action: 'withdraw', id });
    expect(d().handovers).toBeUndefined();
    const { id: id2 } = await leave(s, U, { ...ap, cover: 'solo' });
    await leave(s, M, { action: 'reject', ownerUid: 'u1', id: id2 });
    expect(d().handovers).toBeUndefined();
  });
  it('cannot hand over to yourself, someone unknown, or with a very long note', async () => {
    expect(await code(leave(mk(), U, { ...ap, cover: 'u1' }))).toBe('bad_request');
    expect(await code(leave(mk(), U, { ...ap, cover: 'nobody' }))).toBe('bad_request');
    expect(await code(leave(mk(), U, { ...ap, cover: 'solo', handover: 'x'.repeat(1001) }))).toBe('bad_request');
  });
});
