import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import type { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import { roles } from './roles';

const NOW = new Date('2026-12-21T09:00:00Z');
const DAY = 86_400_000;
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const seed = () => memoryStore({
  usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B' }, hr1: { firstName: 'H' } },
  roles: { adm: { employee: true, admin: true }, bob: { employee: true } },
}, NOW);

describe('roles', () => {
  it('HR-only cannot set roles', async () => {
    expect(await code(roles(seed(), HR, { action: 'set', uid: 'bob', roles: { manager: true } }))).toBe('forbidden');
    expect(await code(roles(seed(), HR, { action: 'grantCover', uid: 'bob', until: NOW.getTime() + DAY }))).toBe('forbidden');
  });
  it('set whitelists booleans, keeps employee, audits', async () => {
    const s = seed();
    await roles(s, ADMIN, { action: 'set', uid: 'bob', roles: { manager: true, hr: false, bogus: true } as any });
    const d = s.dump() as any;
    expect(d.roles.bob).toEqual({ employee: true, manager: true });
    expect(Object.values(d.audit).length).toBe(1);
    expect(await code(roles(s, ADMIN, { action: 'set', uid: 'bob', roles: { manager: 'yes' } as any }))).toBe('bad_request');
  });
  it('admin cannot drop own admin', async () => {
    expect(await code(roles(seed(), ADMIN, { action: 'set', uid: 'adm', roles: { employee: true } }))).toBe('bad_request');
  });
  it('admin cannot give self hr, via set or cover', async () => {
    expect(await code(roles(seed(), ADMIN, { action: 'set', uid: 'adm', roles: { admin: true, hr: true } }))).toBe('bad_request');
    expect(await code(roles(seed(), ADMIN, { action: 'grantCover', uid: 'adm', until: NOW.getTime() + DAY }))).toBe('bad_request');
  });
  it('admin cannot give self executive', async () => {
    const s = seed();
    expect(await code(roles(s, ADMIN, { action: 'set', uid: 'adm', roles: { admin: true, executive: true } }))).toBe('bad_request');
    expect((s.dump() as any).roles.adm.executive).toBeUndefined();
  });
  it('admin who already holds hr keeps it on self-set', async () => {
    const s = memoryStore({
      usersPublic: { adm: { firstName: 'A' } },
      roles: { adm: { employee: true, admin: true, hr: true } },
    }, NOW);
    await roles(s, ADMIN, { action: 'set', uid: 'adm', roles: { admin: true, hr: true } });
    expect((s.dump() as any).roles.adm.hr).toBe(true);
  });
  it('admin can give executive to someone else', async () => {
    const s = seed();
    await roles(s, ADMIN, { action: 'set', uid: 'bob', roles: { executive: true } });
    expect((s.dump() as any).roles.bob.executive).toBe(true);
  });
  it('admin can give others hr and cover', async () => {
    const s = seed();
    await roles(s, ADMIN, { action: 'set', uid: 'bob', roles: { hr: true } });
    await roles(s, ADMIN, { action: 'grantCover', uid: 'hr1', until: NOW.getTime() + DAY });
    const d = s.dump() as any;
    expect(d.roles.bob.hr).toBe(true);
    expect(d.roleGrants.hr1.hr.until).toBe(NOW.getTime() + DAY);
  });
  it('cover until in the past refused', async () => {
    expect(await code(roles(seed(), ADMIN, { action: 'grantCover', uid: 'bob', until: NOW.getTime() - 1 }))).toBe('bad_request');
  });
  it('cover beyond 90 days refused', async () => {
    expect(await code(roles(seed(), ADMIN, { action: 'grantCover', uid: 'bob', until: NOW.getTime() + 91 * DAY }))).toBe('bad_request');
    expect(await code(roles(seed(), ADMIN, { action: 'grantCover', uid: 'bob', until: 'x' as any }))).toBe('bad_request');
  });
  it('revoke removes the grant', async () => {
    const s = seed();
    await roles(s, ADMIN, { action: 'grantCover', uid: 'bob', until: NOW.getTime() + DAY });
    await roles(s, ADMIN, { action: 'revokeCover', uid: 'bob' });
    expect((s.dump() as any).roleGrants).toBeUndefined();
  });
  it('unknown user is not_found', async () => {
    expect(await code(roles(seed(), ADMIN, { action: 'revokeCover', uid: 'ghost' }))).toBe('not_found');
  });
  it('grantCover refuses an archived or missing person (bad_request), writes nothing', async () => {
    const s = memoryStore({
      usersPublic: { adm: { firstName: 'A' }, gone: { firstName: 'G', archived: true } },
      roles: { adm: { employee: true, admin: true } },
    }, NOW);
    expect(await code(roles(s, ADMIN, { action: 'grantCover', uid: 'gone', until: NOW.getTime() + DAY }))).toBe('bad_request');
    expect(await code(roles(s, ADMIN, { action: 'grantCover', uid: 'ghost', until: NOW.getTime() + DAY }))).toBe('bad_request');
    expect((s.dump() as any).roleGrants).toBeUndefined();
    expect((s.dump() as any).audit).toBeUndefined();
  });
});
