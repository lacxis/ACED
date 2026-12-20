import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { correction } from './correction';
import type { Caller } from './lib/caller';

const NOW = new Date('2026-12-21T09:00:00Z'); // Mon 21 Dec 10:00 Lagos
const seed = (extra: object = {}) => ({
  usersPublic: { u1: { reportingManager: 'm1' }, m1: { firstName: 'M' }, hr1: { firstName: 'H' }, adm: { firstName: 'A' } },
  ...extra,
});
const mk = (extra: object = {}) => memoryStore(seed(extra), NOW);
const U: Caller = { uid: 'u1', roles: { employee: true } as any, name: 'U One', reportingManager: 'm1' };
const M: Caller = { uid: 'm1', roles: { employee: true, manager: true } as any, name: 'M' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H R' };
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const req = { action: 'request', date: '2026-12-18', clockIn: '08:05', reason: 'forgot' } as const;

describe('correction', () => {
  it('request stores a pending correction', async () => {
    const s = mk();
    const r = await correction(s, U, req);
    expect((s.dump() as any).corrections.u1[r.id]).toMatchObject({ date: '2026-12-18', clockIn: '08:05', status: 'pending', reason: 'forgot' });
  });
  it('correction request for a future date fails bad_request', async () => {
    expect(await code(correction(mk(), U, { ...req, date: '2026-12-22' }))).toBe('bad_request');
  });
  it('reason longer than 300 chars fails bad_request', async () => {
    expect(await code(correction(mk(), U, { ...req, reason: 'x'.repeat(301) }))).toBe('bad_request');
  });
  it('request needs a time and a valid time', async () => {
    expect(await code(correction(mk(), U, { action: 'request', date: '2026-12-18', reason: 'r' }))).toBe('bad_request');
    expect(await code(correction(mk(), U, { ...req, clockIn: '25:00' }))).toBe('bad_request');
  });
  it('cancel only own pending', async () => {
    const s = mk();
    const r = await correction(s, U, req);
    expect(await code(correction(s, HR, { action: 'cancel', id: r.id }))).toBe('not_found');
    await correction(s, U, { action: 'cancel', id: r.id });
    expect((s.dump() as any).corrections.u1[r.id].status).toBe('cancelled');
    expect(await code(correction(s, U, { action: 'cancel', id: r.id }))).toBe('conflict');
  });
  it('correction decide is HR only', async () => {
    const s = mk();
    const r = await correction(s, U, req);
    const d = { action: 'decide', ownerUid: 'u1', id: r.id, approve: true } as const;
    expect(await code(correction(s, ADMIN, d))).toBe('forbidden');
    expect(await code(correction(s, M, d))).toBe('forbidden');
    expect((s.dump() as any).corrections.u1[r.id].status).toBe('pending');
  });
  it('nobody decides their own correction', async () => {
    const s = mk();
    const r = await correction(s, HR, req);
    expect(await code(correction(s, HR, { action: 'decide', ownerUid: 'hr1', id: r.id, approve: true }))).toBe('forbidden');
  });
  it('approved correction writes record with source correction and audit in one update', async () => {
    const s = mk({ records: { u1: { '2026-12-18': { clockIn: '09:30', clockOut: '17:00', workLocation: 'office', source: 'self', createdAt: 'c', stampedBy: 'server' } } } });
    const r = await correction(s, U, req);
    await correction(s, HR, { action: 'decide', ownerUid: 'u1', id: r.id, approve: true });
    const d = s.dump() as any;
    expect(d.corrections.u1[r.id]).toMatchObject({ status: 'approved', decidedBy: 'H R' });
    expect(d.records.u1['2026-12-18']).toMatchObject({ clockIn: '08:05', clockOut: '17:00', source: 'correction', declared: false, createdAt: 'c' });
    expect(Object.values(d.audit).map((a: any) => a.action)).toContain('correction.approved');
  });
  it('approved correction creates a record when none exists', async () => {
    const s = mk();
    const r = await correction(s, U, { ...req, workLocation: 'home' });
    await correction(s, HR, { action: 'decide', ownerUid: 'u1', id: r.id, approve: true });
    expect((s.dump() as any).records.u1['2026-12-18']).toMatchObject({ clockIn: '08:05', workLocation: 'home', source: 'correction' });
  });
  it('reject changes status only; second decide conflicts', async () => {
    const s = mk();
    const r = await correction(s, U, req);
    await correction(s, HR, { action: 'decide', ownerUid: 'u1', id: r.id, approve: false });
    const d = s.dump() as any;
    expect(d.corrections.u1[r.id].status).toBe('rejected');
    expect(d.records).toBeUndefined();
    expect(await code(correction(s, HR, { action: 'decide', ownerUid: 'u1', id: r.id, approve: true }))).toBe('conflict');
  });
  it('decide on unknown id is not_found', async () => {
    expect(await code(correction(mk(), HR, { action: 'decide', ownerUid: 'u1', id: 'nope', approve: true }))).toBe('not_found');
  });
});
