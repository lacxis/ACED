import { describe, expect, it, vi } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { people } from './people';
import type { Caller } from './lib/caller';

const MON = new Date('2027-01-04T09:00:00Z'); // Monday 4 Jan, 10:00 Lagos
const mk = () => memoryStore({ usersPublic: { u1: { firstName: 'Ada' }, u2: { firstName: 'Bola' }, gone: { archived: true }, hr1: { firstName: 'H' } } }, MON);
const c = (uid: string, roles: object = {}): Caller => ({ uid, roles: { employee: true, ...roles } as any, name: `${uid} X` });
const U = c('u1'), HR = c('hr1', { hr: true });
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const dump = (s: ReturnType<typeof mk>) => s.dump() as any;

describe('people: certificates and wins', () => {
  it('saves, edits and removes your own certificate', async () => {
    const s = mk();
    const { id } = await people(s, U, { action: 'cert.save', name: ' SAP S/4HANA PM ', expires: '2028-05-01' });
    expect(dump(s).certs.u1[id!]).toMatchObject({ name: 'SAP S/4HANA PM', expires: '2028-05-01' });
    await people(s, U, { action: 'cert.save', id: id!, name: 'SAP PM', issuer: 'SAP' });
    expect(dump(s).certs.u1[id!]).toMatchObject({ name: 'SAP PM', issuer: 'SAP' });
    expect(dump(s).certs.u1[id!].expires).toBeUndefined();
    await people(s, U, { action: 'cert.remove', id: id! });
    expect(dump(s).certs).toBeUndefined();
  });
  it('refuses a nameless certificate or a bad date', async () => {
    expect(await code(people(mk(), U, { action: 'cert.save', name: ' ' }))).toBe('bad_request');
    expect(await code(people(mk(), U, { action: 'cert.save', name: 'x', expires: '2027-13-01' }))).toBe('bad_request');
  });
  it('keeps a win with today\'s date', async () => {
    const s = mk();
    const { id } = await people(s, U, { action: 'win.save', text: 'Went live at MTN' });
    expect(dump(s).wins.u1[id!]).toMatchObject({ text: 'Went live at MTN', date: '2027-01-04' });
    expect(await code(people(s, U, { action: 'win.save', text: 'x'.repeat(301) }))).toBe('bad_request');
  });
});

describe('people: office days ahead', () => {
  it('takes weekdays of a near week, and clears with none', async () => {
    const s = mk();
    await people(s, U, { action: 'plan.set', week: '2027-01-11', days: ['2027-01-11', '2027-01-14'] });
    expect(dump(s).officePlan['2027-01-11'].u1).toEqual({ '2027-01-11': true, '2027-01-14': true });
    await people(s, U, { action: 'plan.set', week: '2027-01-11', days: [] });
    expect(dump(s).officePlan).toBeUndefined();
  });
  it('refuses a weekend, a past week, a far week, or a non-Monday', async () => {
    expect(await code(people(mk(), U, { action: 'plan.set', week: '2027-01-11', days: ['2027-01-16'] }))).toBe('bad_request');
    expect(await code(people(mk(), U, { action: 'plan.set', week: '2026-12-28', days: [] }))).toBe('bad_request');
    expect(await code(people(mk(), U, { action: 'plan.set', week: '2027-02-15', days: [] }))).toBe('bad_request');
    expect(await code(people(mk(), U, { action: 'plan.set', week: '2027-01-12', days: [] }))).toBe('bad_request');
  });
});

describe('people: thanks', () => {
  it('sends to an active colleague, tells them, and lets them show it', async () => {
    const s = mk(); const push = vi.fn().mockResolvedValue({ dead: [] });
    await s.update({ 'pushTokens/u2/t': { token: 'tok', at: 1, remind: false } });
    const { id } = await people(s, U, { action: 'thanks.send', to: 'u2', text: 'Thanks for covering MTN' }, { push, baseUrl: 'https://x' });
    expect(dump(s).thanks.u2[id!]).toMatchObject({ from: 'u1', fromName: 'u1 X', text: 'Thanks for covering MTN' });
    expect(push).toHaveBeenCalled();
    await people(s, c('u2'), { action: 'thanks.show', id: id!, shown: true });
    expect(dump(s).thanksShown.u2[id!]).toMatchObject({ text: 'Thanks for covering MTN' });
    await people(s, c('u2'), { action: 'thanks.show', id: id!, shown: false });
    expect(dump(s).thanksShown).toBeUndefined();
  });
  it('not to yourself, someone archived, or more than 20 a day', async () => {
    expect(await code(people(mk(), U, { action: 'thanks.send', to: 'u1', text: 'me' }))).toBe('bad_request');
    expect(await code(people(mk(), U, { action: 'thanks.send', to: 'gone', text: 'hi' }))).toBe('bad_request');
    const s = mk();
    for (let i = 0; i < 20; i++) await people(s, U, { action: 'thanks.send', to: 'u2', text: 'ty' }, { push: async () => ({ dead: [] }) });
    expect(await code(people(s, U, { action: 'thanks.send', to: 'u2', text: 'ty' }))).toBe('rate_limited');
  });
});

describe('people: celebrations, policies, new starters', () => {
  it('keeps a birthday without a year, and forgets it when cleared', async () => {
    const s = mk();
    await people(s, U, { action: 'celebrate.set', birthday: '05-17', joined: '2022-03-01' });
    expect(dump(s).celebrate.u1).toEqual({ birthday: '05-17', joined: '2022-03-01' });
    expect(await code(people(s, U, { action: 'celebrate.set', birthday: '1990-05-17' }))).toBe('bad_request');
    await people(s, U, { action: 'celebrate.set', birthday: '', joined: '' });
    expect(dump(s).celebrate).toBeUndefined();
  });
  it('HR posts a policy and everyone can accept it; staff cannot post', async () => {
    const s = mk();
    expect(await code(people(s, U, { action: 'policy.post', title: 'Leave policy', body: 'Text' }))).toBe('forbidden');
    const { id } = await people(s, HR, { action: 'policy.post', title: 'Leave policy', body: 'Text' });
    await people(s, U, { action: 'policy.ack', id: id! });
    expect(dump(s).policyAcks[id!].u1).toBe(MON.getTime());
    expect(await code(people(s, U, { action: 'policy.ack', id: 'nope' }))).toBe('not_found');
  });
  it('HR starts and ticks a checklist from the fixed list only', async () => {
    const s = mk();
    expect(await code(people(s, U, { action: 'onboarding.start', uid: 'u2' }))).toBe('forbidden');
    await people(s, HR, { action: 'onboarding.start', uid: 'u2' });
    await people(s, HR, { action: 'onboarding.tick', uid: 'u2', item: 'sap', done: true });
    expect(dump(s).onboarding.u2.done.sap).toBe(MON.getTime());
    expect(await code(people(s, HR, { action: 'onboarding.tick', uid: 'u2', item: 'coffee', done: true }))).toBe('bad_request');
    await people(s, HR, { action: 'onboarding.close', uid: 'u2' });
    expect(dump(s).onboarding).toBeUndefined();
  });
});

describe('certificate reminders', () => {
  it('reminds at 90 and 30 days, once each', async () => {
    const { certReminders } = await import('./people');
    const s = memoryStore({
      certs: { u1: { a: { name: 'SAP PM', expires: '2027-04-04', addedAt: 1 }, b: { name: 'SAP MM', expires: '2027-02-03', addedAt: 1 }, c: { name: 'Old', addedAt: 1 } } },
      pushTokens: { u1: { t: { token: 'tok', at: 1, remind: false } } },
    }, MON);
    const push = vi.fn().mockResolvedValue({ dead: [] });
    expect((await certReminders(s, { push, baseUrl: 'https://x' })).sent).toBe(2);
    expect(push.mock.calls.map((c) => c[1].title)).toEqual(['SAP PM runs out in three months', 'SAP MM runs out in a month']);
    expect((await certReminders(s, { push, baseUrl: 'https://x' })).sent).toBe(0);
  });
});
