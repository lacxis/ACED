import { describe, it, expect } from 'vitest';
import { memoryStore } from '../server/lib/store.memory';
import { backfillRoles } from './backfill-roles.mts';

const NOW = new Date('2026-12-21T09:00:00Z');
const seed = () => ({
  usersPublic: { a: { firstName: 'A' }, b: { firstName: 'B' }, c: { firstName: 'C' }, d: { firstName: 'D' } },
  roles: { a: { employee: true, admin: true }, c: {}, orphan: { hr: true } },
});

describe('backfillRoles', () => {
  it('dry run lists profiles with no roles node and writes nothing', async () => {
    const s = memoryStore(seed(), NOW);
    const before = JSON.stringify(s.dump());
    expect(await backfillRoles(s, { apply: false })).toEqual({ missing: ['b', 'c', 'd'], applied: false });
    expect(JSON.stringify(s.dump())).toBe(before);
  });
  it('apply writes employee only where missing, never touches existing roles, and audits', async () => {
    const s = memoryStore(seed(), NOW);
    expect(await backfillRoles(s, { apply: true })).toEqual({ missing: ['b', 'c', 'd'], applied: true });
    const d = s.dump() as any;
    expect(d.roles).toEqual({ a: { employee: true, admin: true }, b: { employee: true }, c: { employee: true }, d: { employee: true }, orphan: { hr: true } });
    const audit = Object.values(d.audit) as any[];
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'roles.backfilled', detail: { uids: ['b', 'c', 'd'] } });
    // second run: nothing left to do
    expect(await backfillRoles(s, { apply: true })).toEqual({ missing: [], applied: false });
    expect(Object.keys((s.dump() as any).audit)).toHaveLength(1);
  });
});
