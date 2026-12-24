import { describe, it, expect } from 'vitest';
import { memoryStore } from '../server/lib/store.memory';
import { backfillPrivacy } from './backfill-privacy.mts';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';

const seed = () => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: { u1: { reportingManager: 'm1' }, u2: {} },
  leaves: {
    u1: {
      a: { type: 'Annual', startDate: '2026-12-21', endDate: '2026-12-22', days: 2, status: 'pending', reason: 'trip', createdAt: '2026-12-01' },
      b: { type: 'Annual', startDate: '2026-12-23', endDate: '2026-12-23', days: 1, status: 'rejected', reason: 'old', createdAt: '2026-12-01' },
    },
    u2: { c: { type: 'Sick', startDate: '2026-12-21', endDate: '2026-12-21', days: 1, status: 'approved', createdAt: '2026-12-01' } },
  },
});

describe('backfillPrivacy', () => {
  it('dry run counts and writes nothing', async () => {
    const s = memoryStore(seed());
    const before = JSON.stringify(s.dump());
    const r = await backfillPrivacy(s, { apply: false });
    expect(r).toMatchObject({ reasons: 2, teamAway: 2, cleared: 0, applied: false });
    expect(JSON.stringify(s.dump())).toBe(before);
  });
  it('apply copies reasons, writes teamAway, then clears reasons', async () => {
    const s = memoryStore(seed());
    const r = await backfillPrivacy(s, { apply: true });
    expect(r).toMatchObject({ reasons: 2, teamAway: 2, cleared: 2, applied: true });
    const d = s.dump() as any;
    expect(d.leaveReasons.u1.a).toEqual({ reason: 'trip' });
    expect(d.leaveReasons.u1.b).toEqual({ reason: 'old' });
    expect(d.leaves.u1.a).not.toHaveProperty('reason');
    expect(d.teamAway.m1['2026-12-21']).toEqual({ u1: true });
    expect(d.teamAway.m1['2026-12-22']).toEqual({ u1: true });
    expect(d.teamAway.m1).not.toHaveProperty('2026-12-23');
  });
  it('is idempotent', async () => {
    const s = memoryStore(seed());
    await backfillPrivacy(s, { apply: true });
    const r = await backfillPrivacy(s, { apply: true });
    expect(r).toMatchObject({ reasons: 0, cleared: 0 });
  });
  it('does not clear a reason whose copy is missing', async () => {
    const s = memoryStore(seed());
    const r = await backfillPrivacy(s, { apply: true, verify: async () => false });
    expect(r.cleared).toBe(0);
    expect((s.dump() as any).leaves.u1.a.reason).toBe('trip');
  });
});
