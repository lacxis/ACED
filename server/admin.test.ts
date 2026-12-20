import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import type { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import { admin } from './admin';

const NOW = new Date('2026-12-21T09:00:00Z');
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const seed = () => memoryStore({
  usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B' } },
  roles: { adm: { employee: true, admin: true }, bob: { employee: true } },
  roleGrants: { bob: { hr: { until: NOW.getTime() + 1000 } } },
  leaveEntitlements: { bob: { annual: 20 } },
  leaves: { bob: { l1: { status: 'pending' } } },
}, NOW);
const audits = (s: ReturnType<typeof seed>) => Object.values((s.dump() as any).audit ?? {}) as any[];

describe('admin', () => {
  it('only admin may call any action', async () => {
    for (const input of [
      { action: 'archive', uid: 'bob', archived: true },
      { action: 'deleteEmployee', uid: 'bob' },
      { action: 'setEntitlements', uid: 'bob', entitlements: { annual: 5 } },
    ] as const) {
      const s = seed();
      expect(await code(admin(s, HR, input))).toBe('forbidden');
      expect(audits(s).length).toBe(0);
    }
  });
  it('archive sets archived true, restore clears it, both audited', async () => {
    const s = seed();
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: true });
    expect((s.dump() as any).usersPublic.bob.archived).toBe(true);
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: false });
    expect((s.dump() as any).usersPublic.bob.archived).toBeUndefined();
    expect(audits(s).map((x) => x.action).sort()).toEqual(['employee.archived', 'employee.restored']);
  });
  it('admin cannot archive or delete self', async () => {
    const s = seed();
    expect(await code(admin(s, ADMIN, { action: 'archive', uid: 'adm', archived: true }))).toBe('bad_request');
    expect(await code(admin(s, ADMIN, { action: 'deleteEmployee', uid: 'adm' }))).toBe('bad_request');
    expect((s.dump() as any).usersPublic.adm).toBeTruthy();
  });
  it('deleteEmployee removes profile, roles and cover; keeps history; audits', async () => {
    const s = seed();
    await admin(s, ADMIN, { action: 'deleteEmployee', uid: 'bob' });
    const d = s.dump() as any;
    expect(d.usersPublic.bob).toBeUndefined();
    expect(d.roles.bob).toBeUndefined();
    expect(d.roleGrants?.bob).toBeUndefined();
    expect(d.leaves.bob.l1).toBeTruthy();
    expect(audits(s)[0].action).toBe('employee.deleted');
  });
  it('unknown employee is not_found', async () => {
    expect(await code(admin(seed(), ADMIN, { action: 'archive', uid: 'ghost', archived: true }))).toBe('not_found');
    expect(await code(admin(seed(), ADMIN, { action: 'deleteEmployee', uid: 'ghost' }))).toBe('not_found');
  });
  it('setEntitlements validates and replaces the map', async () => {
    const s = seed();
    await admin(s, ADMIN, { action: 'setEntitlements', uid: 'bob', entitlements: { annual: 25, sick: 0, x_1: 366 } });
    expect((s.dump() as any).leaveEntitlements.bob).toEqual({ annual: 25, sick: 0, x_1: 366 });
    expect(audits(s)[0].action).toBe('leave.entitlements_set');
    const bad = (e: unknown) => code(admin(s, ADMIN, { action: 'setEntitlements', uid: 'bob', entitlements: e as any }));
    expect(await bad({ annual: -1 })).toBe('bad_request');
    expect(await bad({ annual: 367 })).toBe('bad_request');
    expect(await bad({ annual: NaN })).toBe('bad_request');
    expect(await bad({ annual: Infinity })).toBe('bad_request');
    expect(await bad({ annual: '5' })).toBe('bad_request');
    expect(await bad({ 'bad key/..': 5 })).toBe('bad_request');
    expect(await bad(Array.from({ length: 51 }, (_, i) => i))).toBe('bad_request');
    expect(await bad(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 1])))).toBe('bad_request');
    expect(await bad(null)).toBe('bad_request');
    expect((s.dump() as any).leaveEntitlements.bob.annual).toBe(25);
  });
  it('rejects bad uid and unknown action', async () => {
    expect(await code(admin(seed(), ADMIN, { action: 'archive', uid: '../x', archived: true }))).toBe('bad_request');
    expect(await code(admin(seed(), ADMIN, { action: 'nope', uid: 'bob' } as any))).toBe('bad_request');
  });
});
