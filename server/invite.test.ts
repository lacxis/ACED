import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import { createInvite, acceptInvite, importInvites, invite } from './invite';

const NOW = new Date('2026-12-21T09:00:00Z');
const ADMIN: Caller = { uid: 'adm', roles: { employee: true, admin: true } as any, name: 'A Dmin' };
const HR: Caller = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H R' };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const opts = { baseUrl: 'https://x.test', domain: 'acedconsulting.com' };
const inp = { email: 'Jane.Doe@AcedConsulting.com', firstName: 'Jane', lastName: 'Doe', roles: { employee: true, manager: true } as any, department: 'Delivery' };

function fakeAuth() {
  const created: string[] = [];
  return { created, createUser: async (email: string, _pw: string, _name: string) => { created.push(email); return `uid${created.length}`; } };
}
const parse = (link?: string) => { const u = new URL(link ?? ''); return { id: u.searchParams.get('i')!, token: u.searchParams.get('t')! }; };

describe('invite', () => {
  it('admin only', async () => {
    expect(await code(createInvite(memoryStore({}, NOW), HR, inp, opts))).toBe('forbidden');
  });
  it('other domain refused', async () => {
    expect(await code(createInvite(memoryStore({}, NOW), ADMIN, { ...inp, email: 'a@gmail.com' }, opts))).toBe('bad_request');
  });
  it('create stores hash only, 7 day expiry, link', async () => {
    const s = memoryStore({}, NOW);
    const { id, link } = await createInvite(s, ADMIN, inp, opts);
    const { token } = parse(link);
    expect(link!.startsWith(`https://x.test/join?i=${id}&t=`)).toBe(true);
    const row = (s.dump() as any).invites[id];
    expect(row.emailLower).toBe('jane.doe@acedconsulting.com');
    expect(row.expiresAt).toBe(NOW.getTime() + 7 * 86_400_000);
    expect(row.tokenHash).not.toBe(token);
    expect(JSON.stringify(s.dump())).not.toContain(token);
  });
  it('accept creates profile and roles', async () => {
    const s = memoryStore({}, NOW);
    const a = fakeAuth();
    const { link } = await createInvite(s, ADMIN, inp, opts);
    const r = await acceptInvite(s, a, { ...parse(link), password: 'longenough' });
    expect(r).toEqual({ email: 'jane.doe@acedconsulting.com' });
    const d = s.dump() as any;
    expect(d.usersPublic.uid1).toMatchObject({ firstName: 'Jane', email: 'jane.doe@acedconsulting.com', status: 'active', department: 'Delivery' });
    expect(d.roles.uid1).toEqual({ employee: true, manager: true });
    expect(Object.values(d.audit).some((x: any) => x.action === 'invite.accepted')).toBe(true);
  });
  it('wrong token gives invite_invalid', async () => {
    const s = memoryStore({}, NOW);
    const { link } = await createInvite(s, ADMIN, inp, opts);
    expect(await code(acceptInvite(s, fakeAuth(), { id: parse(link).id, token: 'nope', password: 'longenough' }))).toBe('invite_invalid');
  });
  it('used twice gives invite_invalid and creates one user', async () => {
    const s = memoryStore({}, NOW);
    const a = fakeAuth();
    const { link } = await createInvite(s, ADMIN, inp, opts);
    await acceptInvite(s, a, { ...parse(link), password: 'longenough' });
    expect(await code(acceptInvite(s, a, { ...parse(link), password: 'longenough' }))).toBe('invite_invalid');
    expect(a.created).toHaveLength(1);
  });
  it('two simultaneous accepts create exactly one user', async () => {
    const s = memoryStore({}, NOW);
    const { link } = await createInvite(s, ADMIN, inp, opts);
    const { id, token } = parse(link);
    // Barrier: both calls must finish the pre-get of the invite before either can claim.
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const gated = {
      ...s,
      get: async <T,>(path: string) => {
        const v = await s.get<T>(path);
        if (path === `invites/${id}`) { arrived += 1; if (arrived === 2) release(); await gate; }
        return v;
      },
      transaction: s.transaction.bind(s),
      update: s.update.bind(s),
      newId: s.newId.bind(s),
      now: s.now.bind(s),
    };
    const a = fakeAuth();
    const results = await Promise.all([
      acceptInvite(gated, a, { id, token, password: 'longenough' }).then(() => 'ok', (e: ApiError) => e.code),
      acceptInvite(gated, a, { id, token, password: 'longenough' }).then(() => 'ok', (e: ApiError) => e.code),
    ]);
    expect(arrived).toBe(2);
    expect(results.sort()).toEqual(['invite_invalid', 'ok']);
    expect(a.created).toHaveLength(1);
  });
  it('after 7 days gives invite_expired', async () => {
    const s = memoryStore({}, NOW);
    const { link } = await createInvite(s, ADMIN, inp, opts);
    const later = memoryStore(s.dump(), new Date(NOW.getTime() + 7 * 86_400_000 + 1000));
    const a = fakeAuth();
    expect(await code(acceptInvite(later, a, { ...parse(link), password: 'longenough' }))).toBe('invite_expired');
    expect(a.created).toHaveLength(0);
  });
  it('short password refused', async () => {
    const s = memoryStore({}, NOW);
    const { link } = await createInvite(s, ADMIN, inp, opts);
    expect(await code(acceptInvite(s, fakeAuth(), { ...parse(link), password: 'short' }))).toBe('bad_request');
  });
  it('createUser failure releases the claim and gives invite_invalid', async () => {
    const s = memoryStore({}, NOW);
    const { link } = await createInvite(s, ADMIN, inp, opts);
    const bad = { createUser: async () => { throw new Error('auth/email-already-exists'); } };
    expect(await code(acceptInvite(s, bad, { ...parse(link), password: 'longenough' }))).toBe('invite_invalid');
    const { id } = parse(link);
    expect((s.dump() as any).invites[id].usedAt).toBeUndefined();
    expect((s.dump() as any).usersPublic).toBeUndefined();
    // claim is free again, so a retry with a working auth succeeds
    expect(await acceptInvite(s, fakeAuth(), { ...parse(link), password: 'longenough' })).toEqual({ email: 'jane.doe@acedconsulting.com' });
  });
  it('refuses hr or executive in an invite: private roles are granted after joining', async () => {
    const s = memoryStore({}, NOW);
    for (const r of [{ hr: true }, { executive: true }, { employee: true, admin: true, hr: true }]) {
      expect(await code(createInvite(s, ADMIN, { ...inp, roles: r as any }, opts))).toBe('bad_request');
    }
    expect((s.dump() as any).invites).toBeUndefined();
    // false values are fine, admin and manager are fine
    const ok = await createInvite(s, ADMIN, { ...inp, roles: { admin: true, manager: true, hr: false } as any }, opts);
    expect((s.dump() as any).invites[ok.id].roles).toEqual({ employee: true, admin: true, manager: true });
  });
  it('audits the roles the invite will give', async () => {
    const s = memoryStore({}, NOW);
    await createInvite(s, ADMIN, inp, opts);
    const a = Object.values((s.dump() as any).audit)[0] as any;
    expect(a.action).toBe('invite.created');
    expect(a.detail.roles).toEqual({ employee: true, manager: true });
  });
  it('returns the link only when the email was not sent', async () => {
    const sent: string[] = [];
    const s = memoryStore({}, NOW);
    const out = await createInvite(s, ADMIN, inp, { ...opts, send: async (m) => { sent.push(m.html); } });
    expect(out).toEqual({ id: out.id, emailed: true });
    expect(sent[0]).toContain(`/join?i=${out.id}&amp;t=`);
    const failed = await createInvite(s, ADMIN, { ...inp, email: 'b@acedconsulting.com' }, { ...opts, send: async () => { throw new Error('down'); } });
    expect(failed.emailed).toBe(false);
    expect(failed.link).toContain(`/join?i=${failed.id}&t=`);
    const r = await importInvites(s, ADMIN, { rows: [{ ...inp, email: 'c@acedconsulting.com' }] }, { ...opts, send: async () => {} });
    expect(r.results[0]).toEqual({ email: 'c@acedconsulting.com', ok: true, emailed: true });
  });
  it('import makes one invite per row and reports per-row results', async () => {
    const s = memoryStore({}, NOW);
    const r = await importInvites(s, ADMIN, { rows: [inp, { ...inp, email: 'x@gmail.com' }] }, opts);
    expect(r.results[0]).toMatchObject({ email: 'jane.doe@acedconsulting.com', ok: true });
    expect(r.results[0].link).toContain('/join?i=');
    expect(r.results[1]).toEqual({ email: 'x@gmail.com', ok: false, error: 'bad_request' });
    expect(await code(importInvites(s, HR, { rows: [inp] }, opts))).toBe('forbidden');
  });

  describe('reporting manager', () => {
    const people = () => ({ usersPublic: { adm: { firstName: 'A' }, mia: { firstName: 'M' }, old: { firstName: 'O', archived: true } } });
    const withMgr = (m: string) => ({ ...inp, reportingManager: m });
    it('inviting with self (the admin) as manager is refused', async () => {
      const s = memoryStore(people(), NOW);
      expect(await code(createInvite(s, ADMIN, withMgr('adm'), opts))).toBe('bad_request');
      expect((s.dump() as any).invites).toBeUndefined();
    });
    it('unknown, archived and malformed managers are refused', async () => {
      const s = memoryStore(people(), NOW);
      for (const m of ['ghost', 'old', '../x']) expect(await code(createInvite(s, ADMIN, withMgr(m), opts))).toBe('bad_request');
    });
    it('a valid manager is stored and recorded in the audit entry', async () => {
      const s = memoryStore(people(), NOW);
      const { id } = await createInvite(s, ADMIN, withMgr('mia'), opts);
      const d = s.dump() as any;
      expect(d.invites[id].reportingManager).toBe('mia');
      expect(Object.values(d.audit as Record<string, any>)[0].detail.reportingManager).toBe('mia');
    });
    it('import refuses a row whose manager is the admin', async () => {
      const s = memoryStore(people(), NOW);
      const r = await importInvites(s, ADMIN, { rows: [withMgr('adm'), withMgr('mia')] as any }, opts);
      expect(r.results.map((x) => x.ok)).toEqual([false, true]);
    });
    it('a manager archived between invite and accept is dropped, accept still works', async () => {
      const s = memoryStore(people(), NOW);
      const { link } = await createInvite(s, ADMIN, withMgr('mia'), opts);
      await s.update({ 'usersPublic/mia/archived': true });
      const { id, token } = parse(link);
      await acceptInvite(s, fakeAuth(), { id, token, password: 'longenough1' });
      const pub = (s.dump() as any).usersPublic.uid1;
      expect(pub).toBeTruthy();
      expect(pub.reportingManager).toBeUndefined();
    });
    it('a manager who is still active is kept at accept', async () => {
      const s = memoryStore(people(), NOW);
      const { link } = await createInvite(s, ADMIN, withMgr('mia'), opts);
      const { id, token } = parse(link);
      await acceptInvite(s, fakeAuth(), { id, token, password: 'longenough1' });
      expect((s.dump() as any).usersPublic.uid1.reportingManager).toBe('mia');
    });
  });
});

describe('managing invitations', () => {
  it('lists the ones still open, without the secret, admin only', async () => {
    const s = memoryStore({}, NOW);
    const { id, link } = await createInvite(s, ADMIN, inp, opts);
    const out = await invite(s, ADMIN, { action: 'list' }, opts);
    expect(out).toEqual({ invites: [{ id, email: 'jane.doe@acedconsulting.com', firstName: 'Jane', lastName: 'Doe', expiresAt: NOW.getTime() + 7 * 86_400_000 }] });
    expect(await code(invite(s, HR, { action: 'list' }, opts))).toBe('forbidden');
    await acceptInvite(s, fakeAuth(), { ...parse(link), password: 'longenough' });
    expect(await invite(s, ADMIN, { action: 'list' }, opts)).toEqual({ invites: [] });
    expect(await code(invite(s, ADMIN, { action: 'resend', id }, opts))).toBe('not_found');
  });
  it('sending again makes a new link and stops the old one', async () => {
    const s = memoryStore({}, NOW);
    const first = await createInvite(s, ADMIN, inp, opts);
    const again = (await invite(s, ADMIN, { action: 'resend', id: first.id }, opts)) as { link?: string };
    expect(await code(acceptInvite(s, fakeAuth(), { ...parse(first.link), password: 'longenough' }))).toBe('invite_invalid');
    expect(await acceptInvite(s, fakeAuth(), { ...parse(again.link), password: 'longenough' })).toEqual({ email: 'jane.doe@acedconsulting.com' });
  });
  it('a cancelled link no longer works', async () => {
    const s = memoryStore({}, NOW);
    const { id, link } = await createInvite(s, ADMIN, inp, opts);
    await invite(s, ADMIN, { action: 'cancel', id }, opts);
    expect(await code(acceptInvite(s, fakeAuth(), { ...parse(link), password: 'longenough' }))).toBe('invite_invalid');
    expect(Object.values((s.dump() as any).audit).map((a: any) => a.action)).toContain('invite.cancelled');
  });
  it('one invitation per address, and none for people who already joined', async () => {
    const s = memoryStore({ usersPublic: { x: { email: 'Ada@acedconsulting.com' } } }, NOW);
    await createInvite(s, ADMIN, inp, opts);
    expect(await code(createInvite(s, ADMIN, inp, opts))).toBe('already_invited');
    expect(await code(createInvite(s, ADMIN, { ...inp, email: 'ada@acedconsulting.com' }, opts))).toBe('already_member');
    const bob = { ...inp, email: 'bob@acedconsulting.com' };
    const { results } = await importInvites(s, ADMIN, { rows: [bob, bob] }, opts);
    expect(results.map((r) => r.error ?? 'ok')).toEqual(['ok', 'already_invited']);
  });
});
