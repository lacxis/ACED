import { describe, expect, it } from 'vitest';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { memoryStore } from './lib/store.memory';
import { createInvite, invite } from './invite';
import { join, type JoinInput } from './join';

const NOW = new Date('2026-12-21T09:00:00Z');
const ADMIN = { uid: 'ife', roles: { employee: true, admin: true }, name: 'Ife Cole' } as Caller;
const people = () => ({
  usersPublic: { ife: { firstName: 'Ife', lastName: 'Cole', email: 'ife@acedconsulting.com' }, two: { firstName: 'Two', lastName: 'A', email: 'two@acedconsulting.com' }, bola: { firstName: 'Bola', lastName: 'Adeyemi', email: 'bola@acedconsulting.com' } } as Record<string, object>,
  roles: { ife: { admin: true }, two: { admin: true }, bola: { employee: true } } as Record<string, object>,
});
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const auth = { createUser: async () => 'ada1' };
const opts = { baseUrl: 'https://x.test', domain: 'acedconsulting.com' };

async function setup() {
  const s = memoryStore(people(), NOW);
  const { id, link } = await createInvite(s, ADMIN, { email: 'ada@acedconsulting.com', firstName: 'Ada', lastName: 'Udeh', position: 'SAP consultant', reportingManager: 'bola', roles: { employee: true } }, opts);
  return { s, held: { id, token: new URL(link!).searchParams.get('t')! } };
}
const later = (s: { dump(): object }, days: number) => memoryStore(s.dump(), new Date(NOW.getTime() + days * 86_400_000 + 1000));
const mails = () => { const sent: { to: string; subject: string; html: string }[] = []; return { sent, o: { ...opts, send: async (m: { to: string; subject: string; html: string }) => { sent.push(m); } } }; };

describe('join: look', () => {
  it('shows the person their own details, and never the secret or their access', async () => {
    const { s, held } = await setup();
    expect(await join(s, auth, { ...held, action: 'look' })).toEqual({ state: 'ready', firstName: 'Ada', lastName: 'Udeh', position: 'SAP consultant', email: 'ada@acedconsulting.com', manager: 'Bola Adeyemi', inviter: 'Ife' });
  });
  it('says nothing at all without the right link', async () => {
    const { s, held } = await setup();
    for (const bad of [{ ...held, token: 'x' }, { ...held, id: 'nope' }, { ...held, id: '../roles' }, { id: held.id }, { ...held, token: 5 }]) {
      for (const action of ['look', 'ask']) expect(await code(join(later(s, 8), auth, { ...bad, action } as unknown as JoinInput))).toBe('invite_invalid');
    }
  });
  it('knows a used link and an expired one, and gives no details for either', async () => {
    const { s, held } = await setup();
    expect(await join(later(s, 7), auth, { ...held, action: 'look' })).toEqual({ state: 'expired', inviter: 'Ife', asked: false });
    await join(s, auth, { ...held, password: 'river lamp tuesday' });
    expect(await join(s, auth, { ...held, action: 'look' })).toEqual({ state: 'used' });
  });
});

describe('join: ask for a new link', () => {
  it('tells the admin who invited them, once a day, and never sends a link to the person asking', async () => {
    const { s, held } = await setup(); const m = mails(); const late = later(s, 8);
    expect(await join(late, auth, { ...held, action: 'ask' }, m.o)).toEqual({ told: 'Ife' });
    expect(await join(late, auth, { ...held, action: 'ask' }, m.o)).toEqual({ told: 'Ife' });
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]).toMatchObject({ to: 'ife@acedconsulting.com', subject: 'Ada Udeh asked for a new link' });
    expect(m.sent[0].html).toContain('https://x.test/directory?show=invited'); expect(m.sent[0].html).not.toContain(held.token);
    expect(await join(late, auth, { ...held, action: 'look' })).toMatchObject({ state: 'expired', asked: true });
  });
  it('tells every admin when the inviter is no longer one', async () => {
    const { s, held } = await setup(); const m = mails();
    await s.update({ 'roles/ife': { employee: true } });
    await join(later(s, 8), auth, { ...held, action: 'ask' }, m.o);
    expect(m.sent.map((x) => x.to)).toEqual(['two@acedconsulting.com']);
  });
  it('is only for expired links', async () => {
    const { s, held } = await setup();
    expect(await code(join(s, auth, { ...held, action: 'ask' }))).toBe('bad_request');
  });
  it('shows on the People screen until the admin sends a new link, which goes to the invited address', async () => {
    const { s, held } = await setup(); const late = later(s, 8); const m = mails();
    await join(late, auth, { ...held, action: 'ask' }, { ...opts, send: async () => { throw new Error('down'); } });
    const list = async () => (await invite(late, ADMIN, { action: 'list' }) as { invites: { askedAt?: number }[] }).invites[0];
    expect((await list()).askedAt).toBe(late.now().getTime());
    await invite(late, ADMIN, { action: 'resend', id: held.id }, m.o);
    expect(m.sent.map((x) => x.to)).toEqual(['ada@acedconsulting.com']);
    expect((await list()).askedAt).toBeUndefined();
    expect(await code(join(late, auth, { ...held, action: 'look' }))).toBe('invite_invalid'); // the old link is dead
  });
});
