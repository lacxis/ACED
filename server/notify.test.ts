import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import type { ApiError } from './lib/errors';
import type { Caller } from './lib/caller';
import type { MailMessage } from './lib/mail';
import { notify } from './notify';
import { createInvite } from './invite';

const NOW = new Date('2026-12-21T09:00:00Z');
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const caller = (uid: string, roles: object = { employee: true }): Caller => ({ uid, roles: roles as any, name: uid });
const user = (f: string, extra: object = {}) => ({ firstName: f, lastName: 'T', email: `${f.toLowerCase()}@acedconsulting.com`, ...extra });
const world = () => ({
  usersPublic: {
    emp: user('Emp', { reportingManager: 'mgr' }), mgr: user('Mgr'), hr1: user('Hr'),
    nomgr: user('Nomgr'), stranger: user('Stranger'), exec: user('Exec'), hrp: user('Hrp', { reportingManager: 'mgr' }),
  },
  roles: {
    emp: { employee: true }, mgr: { employee: true, manager: true }, hr1: { employee: true, hr: true },
    nomgr: { employee: true }, stranger: { employee: true }, exec: { employee: true, executive: true }, hrp: { employee: true, hr: true },
  },
  leaves: {
    emp: { l1: { type: 'Annual <b>', startDate: '2026-12-22', endDate: '2026-12-23', days: 2, status: 'pending' }, l2: { type: 'Annual', startDate: '2026-12-22', endDate: '2026-12-23', days: 2, status: 'manager_approved' } },
    nomgr: { l3: { type: 'Annual', startDate: '2026-12-22', endDate: '2026-12-22', days: 1, status: 'pending' } },
  },
  corrections: { emp: { c1: { date: '2026-12-20', clockIn: '08:00', reason: 'SECRET REASON', status: 'pending' } } },
  earlyOut: { emp: { '2026-12-21': { status: 'pending', reason: 'private', date: '2026-12-21' } } },
  appraisals: {
    emp: { ap1: { id: 'ap1', uid: 'emp', cycleName: 'Q4', stage: 'hr', lineManagerUid: 'mgr', hrUid: 'hr1', kpis: [], qualitative: [] } },
    hrp: { ap2: { id: 'ap2', uid: 'hrp', cycleName: 'Q4', stage: 'hr', lineManagerUid: 'mgr', hrUid: 'hr1', kpis: [], qualitative: [] } },
  },
});
function rig(seed: object = world()) {
  const sent: MailMessage[] = [];
  return { sent, store: memoryStore(seed, NOW), opts: { send: async (m: MailMessage) => { sent.push(m); }, domain: 'acedconsulting.com', baseUrl: 'https://app.test' } };
}

describe('notify', () => {
  it('notify picks line manager for pending leave', async () => {
    const r = rig();
    const out = await notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r.opts);
    expect(out.sent).toBe(1);
    expect(r.sent.map((m) => m.to)).toEqual(['mgr@acedconsulting.com']);
  });
  it('manager_approved goes to HR; none without manager falls to HR', async () => {
    const r = rig();
    await notify(r.store, caller('mgr', { manager: true }), { kind: 'leave', refUid: 'emp', refId: 'l2' }, r.opts);
    expect(r.sent.map((m) => m.to).sort()).toEqual(['hr@acedconsulting.com', 'hrp@acedconsulting.com']);
    const r2 = rig();
    await notify(r2.store, caller('nomgr'), { kind: 'leave', refUid: 'nomgr', refId: 'l3' }, r2.opts);
    expect(r2.sent.length).toBe(2);
  });
  it('notify ignores caller-supplied text', async () => {
    const r = rig();
    await notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1', to: 'evil@x.com', detail: 'PHISH', requesterName: 'PHISH' } as any, r.opts);
    const m = r.sent[0];
    expect(m.html).not.toContain('PHISH');
    expect(m.to).toBe('mgr@acedconsulting.com');
    expect(m.html).toContain('Annual &lt;b&gt;');
    expect(m.html).toContain('Emp T');
  });
  it('correction goes to HR and never includes the reason', async () => {
    const r = rig();
    await notify(r.store, caller('emp'), { kind: 'correction', refUid: 'emp', refId: 'c1' }, r.opts);
    expect(r.sent.map((m) => m.to).sort()).toEqual(['hr@acedconsulting.com', 'hrp@acedconsulting.com']);
    expect(r.sent[0].html).not.toContain('SECRET');
  });
  it('earlyout goes to line manager, reason not included', async () => {
    const r = rig();
    await notify(r.store, caller('emp'), { kind: 'earlyout', refUid: 'emp', refId: '2026-12-21' }, r.opts);
    expect(r.sent.map((m) => m.to)).toEqual(['mgr@acedconsulting.com']);
    expect(r.sent[0].html).not.toContain('private');
  });
  it('appraisal hr stage goes to HR, but to executives when appraisee is HR', async () => {
    const r = rig();
    await notify(r.store, caller('mgr'), { kind: 'appraisal', refUid: 'emp', refId: 'ap1' }, r.opts);
    expect(r.sent.map((m) => m.to).sort()).toEqual(['hr@acedconsulting.com', 'hrp@acedconsulting.com']);
    const r2 = rig();
    await notify(r2.store, caller('mgr'), { kind: 'appraisal', refUid: 'hrp', refId: 'ap2' }, r2.opts);
    expect(r2.sent.map((m) => m.to)).toEqual(['exec@acedconsulting.com']);
  });
  it('caller with no link to the item gets forbidden', async () => {
    const r = rig();
    for (const [kind, refId] of [['leave', 'l1'], ['correction', 'c1'], ['earlyout', '2026-12-21'], ['appraisal', 'ap1']] as const) {
      expect(await code(notify(r.store, caller('stranger'), { kind, refUid: 'emp', refId }, r.opts))).toBe('forbidden');
    }
    expect(r.sent.length).toBe(0);
  });
  it('21st call in an hour gives rate_limited and sends nothing', async () => {
    const r = rig();
    for (let i = 0; i < 20; i++) await notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r.opts);
    expect(r.sent.length).toBe(20);
    expect(await code(notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r.opts))).toBe('rate_limited');
    expect(r.sent.length).toBe(20);
  });
  it('rate limit window resets after an hour', async () => {
    const seed = { ...world(), rateLimits: { emp: { windowStart: NOW.getTime() - 3_600_001, count: 20 } } };
    const r = rig(seed);
    expect((await notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r.opts)).sent).toBe(1);
  });
  it('recipients never include the caller; no email means no send', async () => {
    const r = rig();
    await notify(r.store, caller('mgr'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r.opts);
    expect(r.sent.length).toBe(0);
    const w: any = world(); delete w.usersPublic.mgr.email;
    const r2 = rig(w);
    expect((await notify(r2.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'l1' }, r2.opts)).sent).toBe(0);
  });
  it('invalid input and missing items', async () => {
    const r = rig();
    expect(await code(notify(r.store, caller('emp'), { kind: 'x', refUid: 'emp', refId: 'l1' } as any, r.opts))).toBe('bad_request');
    expect(await code(notify(r.store, caller('emp'), { kind: 'leave', refUid: 'emp', refId: 'nope' }, r.opts))).toBe('not_found');
  });
});

describe('invite email', () => {
  const ADMIN = caller('adm', { admin: true });
  const inp = { email: 'jane@acedconsulting.com', firstName: 'Jane', lastName: 'Doe', roles: { employee: true } as any };
  it('sends the invite and reports emailed', async () => {
    const r = rig({});
    const out = await createInvite(r.store, ADMIN, inp, r.opts);
    expect(out.emailed).toBe(true);
    expect(r.sent[0].to).toBe('jane@acedconsulting.com');
    expect(r.sent[0].html).toContain(`/join?i=${out.id}&amp;t=`);
    // Emailed: the bearer link is not handed back to the admin.
    expect(out.link).toBeUndefined();
  });
  it('send failure still creates the invite', async () => {
    const r = rig({});
    const out = await createInvite(r.store, ADMIN, inp, { ...r.opts, send: async () => { throw new Error('boom'); } });
    expect(out.emailed).toBe(false);
    expect((r.store.dump() as any).invites[out.id]).toBeTruthy();
    // Not emailed: the link comes back as the admin's fallback.
    expect(out.link).toContain(`/join?i=${out.id}&t=`);
  });
});
