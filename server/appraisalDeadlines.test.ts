import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { tokenId } from './lib/push';
import { appraisalDeadlines } from './appraisalDeadlines';
import { notify } from './notify';

const AT = (d: string) => new Date(`${d}T06:00:00Z`); // 7 am Lagos
const tok = (u: string) => `tok-${u}-0123456789abcdefghij`;
const devices = (...uids: string[]) => Object.fromEntries(uids.map((u) => [u, { [tokenId(tok(u))]: { token: tok(u), at: 1, remind: false } }]));
const a = (over: object) => ({ cycleName: 'Q4 2026', period: '', pmUid: 'pm', lineManagerUid: 'mgr', hrUid: 'hr1', createdAt: '2026-10-01', kpis: [], qualitative: [], ...over });
const world = (appraisals: object) => ({
  usersPublic: { emp: { firstName: 'Ada' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' }, hr1: { firstName: 'H' } },
  roles: { emp: { employee: true }, mgr: { employee: true }, pm: { employee: true }, hr1: { employee: true, hr: true } },
  appraisalCycles: { q4: { name: 'Q4 2026', due: { employee: '2027-01-08', pm: '2027-01-22', manager: '2027-02-05', hr: '2027-02-19' } } },
  pushTokens: devices('emp', 'pm', 'mgr', 'hr1'),
  appraisals: { emp: { q4: a(appraisals) } },
});
const rig = (appraisals: object, day: string) => {
  const pushed: { to: string; title: string; body: string }[] = [];
  const s = memoryStore(world(appraisals), AT(day));
  const opts = { baseUrl: 'https://app.test', push: async (t: string[], m: { title: string; body: string }) => { pushed.push({ to: t[0].split('-')[1], ...m }); return { dead: [] }; } };
  return { s, pushed, run: () => appraisalDeadlines(s, opts) };
};
const doc = (s: any) => s.dump().appraisals.emp.q4;
const acts = (s: any) => Object.values(s.dump().audit ?? {}).map((x: any) => x.action);

describe('appraisal deadlines (daily)', () => {
  it('no answer by the deadline: "No reply", to HR, logged', async () => {
    const r = rig({ stage: 'acknowledge', dueBy: '2026-12-29' }, '2026-12-30');
    expect(await r.run()).toMatchObject({ moved: 1 });
    expect(doc(r.s)).toMatchObject({ stage: 'hr', stageAt: '2026-12-30', response: { answer: 'none', auto: true, at: '2026-12-30' } });
    expect(doc(r.s).history[0]).toMatchObject({ kind: 'auto', from: 'acknowledge', to: 'hr', by: 'system' });
    expect(acts(r.s)).toContain('appraisal.no_reply');
    expect(r.pushed.map((p) => p.to)).toContain('hr1');
  });
  it('on the deadline day itself nothing moves', async () => {
    const r = rig({ stage: 'acknowledge', dueBy: '2026-12-29' }, '2026-12-29');
    expect((await r.run()).moved).toBe(0);
    expect(doc(r.s).stage).toBe('acknowledge');
  });
  it('the talk not recorded in time: "Talk didn\'t happen", to HR', async () => {
    const r = rig({ stage: 'talk', dueBy: '2026-12-29', response: { answer: 'discuss', at: '2026-12-21' } }, '2026-12-30');
    await r.run();
    expect(doc(r.s)).toMatchObject({ stage: 'hr', talk: { missed: true, at: '2026-12-30' } });
    expect(acts(r.s)).toContain('appraisal.talk_missed');
  });
  it('no second answer after the talk: "No reply", to HR', async () => {
    const r = rig({ stage: 'reply', dueBy: '2026-12-29', talk: { outcome: 'kept', reason: 'x', at: '2026-12-24' } }, '2026-12-31');
    await r.run();
    expect(doc(r.s)).toMatchObject({ stage: 'hr', reply: { answer: 'none', auto: true } });
  });
  it('reminds the person who has it 3 days before the due date and on the day; once a day', async () => {
    for (const [day, n] of [['2027-02-02', 1], ['2027-02-05', 1], ['2027-02-04', 0]] as const) {
      const r = rig({ stage: 'manager' }, day);
      await r.run(); await r.run();
      expect(r.pushed.filter((p) => p.to === 'mgr')).toHaveLength(n);
    }
    const r = rig({ stage: 'acknowledge', dueBy: '2026-12-29' }, '2026-12-26');
    await r.run();
    expect(r.pushed).toEqual([expect.objectContaining({ to: 'emp', title: 'Your appraisal result is waiting' })]);
  });
  it('a finished appraisal or a quarter with no record is left alone', async () => {
    const r = rig({ stage: 'complete', dueBy: '2026-12-01' }, '2027-02-05');
    expect(await r.run()).toEqual({ moved: 0, reminded: 0 });
  });
});

describe('notices for the new steps', () => {
  const tell = async (stage: string, who = 'mgr') => {
    const sent: { to: string; subject: string; text: string }[] = [];
    const s = memoryStore({ ...world({ stage }), pushTokens: {}, usersPublic: { emp: { firstName: 'Ada', email: 'ada@acedconsulting.com' }, mgr: { firstName: 'M', email: 'm@acedconsulting.com' }, hr1: { firstName: 'H', email: 'h@acedconsulting.com' } } }, AT('2026-12-21'));
    await notify(s, { uid: who, roles: { employee: true } as any, name: who }, { kind: 'appraisal', refUid: 'emp', refId: 'q4' },
      { send: async (m: any) => { sent.push(m); }, domain: 'acedconsulting.com', baseUrl: 'https://app.test', push: async () => ({ dead: [] }) });
    return sent;
  };
  it('the result goes to the employee; a talk to the line manager; the reply to the employee', async () => {
    expect((await tell('acknowledge')).map((m) => m.to)).toEqual(['ada@acedconsulting.com']);
    expect((await tell('talk', 'emp')).map((m) => m.to)).toEqual(['m@acedconsulting.com']);
    expect((await tell('reply')).map((m) => m.to)).toEqual(['ada@acedconsulting.com']);
  });
});

import { appraisal } from './appraisal';
describe('HR nudges a stage column', () => {
  const HRC = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H' };
  it('reminds whoever holds each appraisal, once a person a day, logged; HR only', async () => {
    const r = rig({ stage: 'manager' }, '2026-12-21');
    const opts = { baseUrl: 'https://app.test', push: async (t: string[], m: any) => { r.pushed.push({ to: t[0].split('-')[1], ...m }); return { dead: [] }; } };
    expect(await code(appraisal(r.s, { ...HRC, uid: 'mgr', roles: { employee: true } as any }, { action: 'nudge', items: [{ uid: 'emp', id: 'q4' }] } as any, opts))).toBe('forbidden');
    expect(await appraisal(r.s, HRC, { action: 'nudge', items: [{ uid: 'emp', id: 'q4' }] } as any, opts)).toEqual({ ok: true, nudged: 1, already: 0 });
    expect(await appraisal(r.s, HRC, { action: 'nudge', items: [{ uid: 'emp', id: 'q4' }] } as any, opts)).toEqual({ ok: true, nudged: 0, already: 1 });
    expect(r.pushed.map((p) => p.to)).toEqual(['mgr']);
    expect(acts(r.s)).toContain('appraisal.nudged');
  });
});
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as { code: string }).code; } return 'none'; };

describe('Nudge reaches people without the app', () => {
  it('falls back to email, and counts only what was delivered', async () => {
    const HRC = { uid: 'hr1', roles: { employee: true, hr: true } as any, name: 'H' };
    const sent: any[] = [];
    const s = memoryStore({ ...world({ stage: 'manager' }), pushTokens: {}, usersPublic: { emp: { firstName: 'Ada' }, mgr: { firstName: 'M', email: 'm@acedconsulting.com' }, hr1: { firstName: 'H' } } }, AT('2026-12-21'));
    const opts = { baseUrl: 'https://app.test', domain: 'acedconsulting.com', send: async (m: any) => { sent.push(m); }, push: async () => ({ dead: [] }) };
    expect(await appraisal(s, HRC, { action: 'nudge', items: [{ uid: 'emp', id: 'q4' }] } as any, opts as any)).toEqual({ ok: true, nudged: 1, already: 0 });
    expect(sent.map((m) => m.to)).toEqual(['m@acedconsulting.com']);
    const s2 = memoryStore({ ...world({ stage: 'manager' }), pushTokens: {}, usersPublic: { emp: { firstName: 'Ada' }, mgr: { firstName: 'M' } } }, AT('2026-12-21'));
    expect(await appraisal(s2, HRC, { action: 'nudge', items: [{ uid: 'emp', id: 'q4' }] } as any, opts as any)).toEqual({ ok: true, nudged: 0, already: 0, unreachable: 1 });
  });
});
