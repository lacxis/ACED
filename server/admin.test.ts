import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import type { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import { admin, type AdminAuth } from './admin';

const NOW = new Date('2026-12-21T09:00:00Z');
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const seed = () => memoryStore({
  usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B' }, mia: { firstName: 'M' }, old: { firstName: 'O', archived: true } },
  roles: { adm: { employee: true, admin: true }, bob: { employee: true } },
  roleGrants: { bob: { hr: { until: NOW.getTime() + 1000 } } },
  leaveEntitlements: { bob: { annual: 20 } },
  leaves: { bob: { l1: { status: 'pending' } } },
}, NOW);
const audits = (s: ReturnType<typeof seed>) => Object.values((s.dump() as any).audit ?? {}) as any[];
function fakeAuth(fail = false) {
  const calls: string[] = [];
  const auth: AdminAuth = {
    async setDisabled(uid, disabled) { if (fail) throw new Error('auth down'); calls.push(`${disabled ? 'disable' : 'enable'}:${uid}`); },
    async revokeTokens(uid) { calls.push(`revoke:${uid}`); },
  };
  return { auth, calls };
}

describe('admin', () => {
  it('only admin may call any action', async () => {
    for (const input of [
      { action: 'archive', uid: 'bob', archived: true },
      { action: 'setEntitlements', uid: 'bob', entitlements: { annual: 5 } },
    ] as const) {
      const s = seed();
      expect(await code(admin(s, HR, input))).toBe('forbidden');
      expect(audits(s).length).toBe(0);
    }
  });
  it('archive sets archived true, restore clears it, both audited', async () => {
    const s = seed();
    const { auth } = fakeAuth();
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: true }, auth);
    expect((s.dump() as any).usersPublic.bob.archived).toBe(true);
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: false }, auth);
    expect((s.dump() as any).usersPublic.bob.archived).toBeUndefined();
    expect(audits(s).map((x) => x.action).sort()).toEqual(['employee.archived', 'employee.restored']);
  });
  it('archive disables the login and revokes sessions; restore re-enables it', async () => {
    const s = seed();
    const { auth, calls } = fakeAuth();
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: true }, auth);
    expect(calls).toEqual(['disable:bob', 'revoke:bob']);
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: false }, auth);
    expect(calls).toEqual(['disable:bob', 'revoke:bob', 'enable:bob']);
  });
  it('archive writes nothing when Auth fails (safe to retry)', async () => {
    const s = seed();
    const before = JSON.stringify(s.dump());
    await expect(admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: true }, fakeAuth(true).auth)).rejects.toThrow('auth down');
    expect(JSON.stringify(s.dump())).toBe(before);
  });
  it('refused archive calls never touch Auth', async () => {
    const { auth, calls } = fakeAuth();
    await code(admin(seed(), HR, { action: 'archive', uid: 'bob', archived: true }, auth));
    await code(admin(seed(), ADMIN, { action: 'archive', uid: 'adm', archived: true }, auth));
    await code(admin(seed(), ADMIN, { action: 'archive', uid: 'ghost', archived: true }, auth));
    expect(calls).toEqual([]);
  });
  it('admin cannot archive self', async () => {
    const s = seed();
    expect(await code(admin(s, ADMIN, { action: 'archive', uid: 'adm', archived: true }))).toBe('bad_request');
    expect((s.dump() as any).usersPublic.adm).toBeTruthy();
  });
  it('there is no way to delete a person', async () => {
    const s = seed();
    expect(await code(admin(s, ADMIN, { action: 'deleteEmployee', uid: 'bob' } as any))).toBe('bad_request');
    expect((s.dump() as any).usersPublic.bob).toBeTruthy();
  });
  it('archiving ends HR cover and keeps the date', async () => {
    const s = seed();
    await admin(s, ADMIN, { action: 'archive', uid: 'bob', archived: true }, fakeAuth().auth);
    expect((s.dump() as any).roleGrants?.bob).toBeUndefined();
    expect((s.dump() as any).usersPublic.bob.archivedAt).toBe(NOW.getTime());
  });
  describe('archiving a line manager', () => {
    const team = () => memoryStore({
      usersPublic: { adm: { firstName: 'A' }, boss: { firstName: 'S' }, mia: { firstName: 'M', reportingManager: 'boss' }, bob: { firstName: 'B', reportingManager: 'mia' }, tom: { firstName: 'T', reportingManager: 'mia' }, gone: { reportingManager: 'mia', archived: true }, sub: { reportingManager: 'bob' } },
      appraisals: { bob: { q4: { stage: 'manager', lineManagerUid: 'mia' }, q3: { stage: 'complete', lineManagerUid: 'mia' } } },
      leaves: { tom: { l1: { status: 'approved', startDate: '2026-12-28', endDate: '2026-12-28' } } },
      teamAway: { mia: { '2026-12-28': { tom: true } } },
    }, NOW);
    const go = (s: ReturnType<typeof team>, x: object, f = fakeAuth()) => admin(s, ADMIN, { action: 'archive', uid: 'mia', archived: true, ...x } as any, f.auth);
    it('needs an answer about the team before anything happens', async () => {
      const s = team(); const f = fakeAuth();
      expect(await code(go(s, {}, f))).toBe('team_needs_manager');
      for (const m of ['mia', 'adm', 'bob', 'sub', 'gone', 'ghost']) expect(await code(go(s, { newManagerUid: m }, f))).toBe('bad_request');
      expect(f.calls).toEqual([]);
      expect((s.dump() as any).usersPublic.mia.archived).toBeUndefined();
    });
    it('moves the whole team in the same step, with their open appraisals and leave', async () => {
      const s = team();
      await go(s, { newManagerUid: 'boss' });
      const d = s.dump() as any;
      expect([d.usersPublic.bob.reportingManager, d.usersPublic.tom.reportingManager, d.usersPublic.gone.reportingManager, d.usersPublic.mia.archived]).toEqual(['boss', 'boss', 'mia', true]);
      expect([d.appraisals.bob.q4.lineManagerUid, d.appraisals.bob.q3.lineManagerUid]).toEqual(['boss', 'mia']);
      expect(d.teamAway).toEqual({ boss: { '2026-12-28': { tom: true } } });
      expect(audits(s as any)[0].detail).toEqual({ uid: 'mia', team: ['bob', 'tom'], managerUid: 'boss' });
    });
    it('the team can also be left with nobody', async () => {
      const s = team();
      await go(s, { newManagerUid: null });
      expect((s.dump() as any).usersPublic.bob.reportingManager).toBeUndefined();
    });
    it('nobody can report to someone below them', async () => {
      expect(await code(admin(team(), ADMIN, { action: 'setManager', uid: 'mia', managerUid: 'sub' }))).toBe('bad_request');
    });
  });
  it('unknown employee is not_found', async () => {
    expect(await code(admin(seed(), ADMIN, { action: 'archive', uid: 'ghost', archived: true }))).toBe('not_found');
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
  it('setManager: admin only, audited, sets and clears', async () => {
    const s = seed();
    expect(await code(admin(s, HR, { action: 'setManager', uid: 'bob', managerUid: 'mia' }))).toBe('forbidden');
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: 'mia' });
    expect((s.dump() as any).usersPublic.bob.reportingManager).toBe('mia');
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: null });
    expect((s.dump() as any).usersPublic.bob.reportingManager).toBeUndefined();
    expect(audits(s).map((x) => x.action)).toEqual(['employee.managerSet', 'employee.managerSet']);
  });
  it('setManager refuses self-management, the admin as manager, unknown and archived managers', async () => {
    const s = seed();
    const set = (uid: string, m: unknown) => code(admin(s, ADMIN, { action: 'setManager', uid, managerUid: m as any }));
    expect(await set('bob', 'bob')).toBe('bad_request');
    expect(await set('bob', 'adm')).toBe('bad_request');
    expect(await set('bob', 'ghost')).toBe('bad_request');
    expect(await set('bob', 'old')).toBe('bad_request');
    expect(await set('bob', '../x')).toBe('bad_request');
    expect(await set('bob', 5)).toBe('bad_request');
    expect(await set('ghost', 'mia')).toBe('not_found');
    expect((s.dump() as any).usersPublic.bob.reportingManager).toBeUndefined();
    expect(audits(s).length).toBe(0);
  });
  it('setManager moves open appraisals to the new line manager; complete and HR-stage keep theirs', async () => {
    const s = memoryStore({
      usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B', reportingManager: 'mia' }, mia: { firstName: 'M' }, ned: { firstName: 'N' } },
      appraisals: { bob: {
        a1: { stage: 'employee', lineManagerUid: 'mia' }, a2: { stage: 'pm', lineManagerUid: 'mia', pmUid: 'adm' },
        a3: { stage: 'manager', lineManagerUid: 'mia' }, a4: { stage: 'hr', lineManagerUid: 'mia' },
        a5: { stage: 'complete', lineManagerUid: 'mia' }, a6: { stage: 'employee' },
      } },
    }, NOW);
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: 'ned' });
    const ap = (s.dump() as any).appraisals.bob;
    expect([ap.a1, ap.a2, ap.a3, ap.a6].map((a: any) => a.lineManagerUid)).toEqual(['ned', 'ned', 'ned', 'ned']);
    expect(ap.a2.pmUid).toBe('adm');
    expect(ap.a4.lineManagerUid).toBe('mia');
    expect(ap.a5.lineManagerUid).toBe('mia');
    expect(audits(s as any)[0].detail.appraisalsMoved.sort()).toEqual(['a1', 'a2', 'a3', 'a6']);
    // Clearing the manager clears it on open appraisals too (HR then covers the manager stage).
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: null });
    expect((s.dump() as any).appraisals.bob.a3.lineManagerUid).toBeUndefined();
    expect((s.dump() as any).appraisals.bob.a5.lineManagerUid).toBe('mia');
  });
  it('setManager moves live leave in teamAway from the old manager to the new one', async () => {
    // 2027-01-07 Thu, 08 Fri, 09 Sat (not a working day by default)
    const s = memoryStore({
      usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B', reportingManager: 'mia' }, mia: { firstName: 'M' }, ned: { firstName: 'N' } },
      leaves: { bob: {
        l1: { status: 'approved', startDate: '2027-01-07', endDate: '2027-01-09' },
        l2: { status: 'cancelled', startDate: '2027-01-11', endDate: '2027-01-11' },
      } },
      teamAway: { mia: { '2027-01-07': { bob: true, sue: true }, '2027-01-08': { bob: true } } },
    }, NOW);
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: 'ned' });
    const away = (s.dump() as any).teamAway;
    expect(away.mia).toEqual({ '2027-01-07': { sue: true } });
    expect(away.ned).toEqual({ '2027-01-07': { bob: true }, '2027-01-08': { bob: true } });
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: null });
    expect((s.dump() as any).teamAway.ned).toBeUndefined();
  });
  it('setManager with an unchanged manager is a quiet no-op (Directory re-sends it)', async () => {
    const s = memoryStore({ usersPublic: { adm: { firstName: 'A' }, bob: { firstName: 'B', reportingManager: 'adm' } } }, NOW);
    await admin(s, ADMIN, { action: 'setManager', uid: 'bob', managerUid: 'adm' });
    expect(audits(s as any).length).toBe(0);
  });
});
