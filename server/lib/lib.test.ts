import { describe, it, expect } from 'vitest';
import { memoryStore } from './store.memory';
import { loadCaller } from './caller';
import { auditUpdate } from './audit';
import { ApiError } from './errors';
import { loadSettings, loadLeaveTypes } from './settings';
import { DEFAULT_SETTINGS } from '../../src/domain/schedule';
import { DEFAULT_LEAVE_TYPES } from '../../src/domain/leave';
import { validDate } from './dates';
import { siteUrl, assertSafeProject } from './env';
import { handle } from './handler';
import { getAdminApp } from './store';

const NOW = new Date('2026-12-20T10:00:00Z');

describe('memoryStore', () => {
  it('multi-path update and delete', async () => {
    const s = memoryStore({ a: { b: 1, c: 2 } }, NOW);
    await s.update({ 'a/b': null, 'a/d': 4, 'x/y/z': 'q' });
    expect(s.dump()).toEqual({ a: { c: 2, d: 4 }, x: { y: { z: 'q' } } });
    expect(await s.get('a/c')).toBe(2);
    expect(await s.get('nope')).toBeNull();
  });
  it('transaction aborts on undefined', async () => {
    const s = memoryStore({ r: { clockIn: '09:00' } }, NOW);
    const res = await s.transaction<string>('r/clockIn', (cur) => (cur ? undefined : '10:00'));
    expect(res.committed).toBe(false);
    expect(res.value).toBe('09:00');
    const ok = await s.transaction<string>('r/clockOut', () => '17:00');
    expect(ok).toEqual({ committed: true, value: '17:00' });
    expect(await s.get('r/clockOut')).toBe('17:00');
  });
});

describe('memoryStore transaction mirrors RTDB first call', () => {
  it('an fn that aborts on null aborts even when data exists', async () => {
    const s = memoryStore({ r: { status: 'pending' } }, NOW);
    const res = await s.transaction<{ status: string }>('r', (cur) => (cur === null ? undefined : { status: 'done' }));
    expect(res.committed).toBe(false);
    expect(await s.get('r/status')).toBe('pending');
  });
  it('an fn that returns null on null then acts on the real value commits', async () => {
    const s = memoryStore({ r: { status: 'pending' } }, NOW);
    const res = await s.transaction<{ status: string }>('r', (cur) => (cur === null ? null : { status: 'done' }));
    expect(res).toEqual({ committed: true, value: { status: 'done' } });
  });
  it('is called once with null when nothing is stored', async () => {
    const s = memoryStore({}, NOW);
    let calls = 0;
    await s.transaction('r', () => { calls += 1; return null; });
    expect(calls).toBe(1);
  });
});

describe('memoryStore mirrors RTDB write rules', () => {
  it('rejects undefined values, top-level and nested', async () => {
    const s = memoryStore({}, NOW);
    await expect(s.update({ 'a/b': undefined })).rejects.toThrow(/undefined/);
    await expect(s.update({ a: { b: { c: undefined } } })).rejects.toThrow(/undefined/);
    expect(s.dump()).toEqual({});
  });
  it('rejects ancestor/descendant paths in one update', async () => {
    const s = memoryStore({}, NOW);
    await expect(s.update({ 'r/x': { a: 1 }, 'r/x/clockIn': '09:00' })).rejects.toThrow(/ancestor/);
    expect(s.dump()).toEqual({});
  });
  it('strips nested nulls from written objects', async () => {
    const s = memoryStore({}, NOW);
    await s.update({ r: { a: 1, b: null, c: { d: null } } });
    expect(s.dump()).toEqual({ r: { a: 1 } });
  });
});

describe('loadCaller', () => {
  const seed = (extra: object = {}) => ({
    roles: { u1: { employee: true } },
    usersPublic: { u1: { firstName: 'Ada', lastName: 'Obi', reportingManager: 'm1', gender: 'female' } },
    ...extra,
  });
  it('applies active cover', async () => {
    const s = memoryStore(seed({ roleGrants: { u1: { hr: { until: NOW.getTime() + 1000 } } } }), NOW);
    const c = await loadCaller(s, 'u1');
    expect(c.roles.hr).toBe(true);
    expect(c).toMatchObject({ uid: 'u1', name: 'Ada Obi', reportingManager: 'm1', gender: 'female' });
    const s2 = memoryStore(seed({ roleGrants: { u1: { hr: { until: NOW.getTime() - 1 } } } }), NOW);
    expect((await loadCaller(s2, 'u1')).roles.hr).toBeFalsy();
  });
  it('a profile with no roles node is plain staff, not locked out', async () => {
    const s = memoryStore({ usersPublic: { u1: { firstName: 'Ada', lastName: 'Obi' } } }, NOW);
    const c = await loadCaller(s, 'u1');
    expect(c.roles).toEqual({});
    expect(c.name).toBe('Ada Obi');
    // a cover grant still applies on top of a missing roles node
    const s2 = memoryStore({ usersPublic: { u1: { firstName: 'A' } }, roleGrants: { u1: { hr: { until: NOW.getTime() + 1000 } } } }, NOW);
    expect((await loadCaller(s2, 'u1')).roles).toEqual({ hr: true });
  });
  it('refuses archived user with forbidden', async () => {
    const s = memoryStore({ roles: { u1: { employee: true } }, usersPublic: { u1: { firstName: 'A', lastName: 'B', archived: true } } }, NOW);
    await expect(loadCaller(s, 'u1')).rejects.toMatchObject({ code: 'forbidden', status: 403 });
    await expect(loadCaller(s, 'ghost')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('auditUpdate', () => {
  it('uses store clock', () => {
    const s = memoryStore({}, NOW);
    const u = auditUpdate(s, 'u1', 'x.did', { k: 1 });
    const [[key, val]] = Object.entries(u);
    expect(key).toMatch(/^audit\/.+/);
    expect(val).toEqual({ actor: 'u1', action: 'x.did', at: NOW.getTime(), detail: { k: 1 } });
  });
});

describe('settings', () => {
  it('falls back to defaults and reads overrides', async () => {
    const s = memoryStore({}, NOW);
    expect(await loadSettings(s)).toEqual(DEFAULT_SETTINGS);
    expect(await loadLeaveTypes(s)).toEqual(DEFAULT_LEAVE_TYPES);
    const s2 = memoryStore({ settings: { attendance: { ...DEFAULT_SETTINGS, lateThreshold: '08:00' }, leaveTypes: [{ id: 'a', name: 'A', days: 1 }] } }, NOW);
    expect((await loadSettings(s2)).lateThreshold).toBe('08:00');
    expect(await loadLeaveTypes(s2)).toEqual([{ id: 'a', name: 'A', days: 1 }]);
  });
});

describe('validDate', () => {
  it('accepts real dates only and never throws', () => {
    expect(validDate('2026-12-21')).toBe(true);
    expect(validDate('2028-02-29')).toBe(true);
    for (const d of ['2026-02-30', '2026-13-01', '9999-99-99', '0000-00-00', '2026-1-01', '2026-12-21T00:00', '', null, undefined, 20261221, {}]) {
      expect(validDate(d)).toBe(false);
    }
  });
});

describe('siteUrl', () => {
  it('preview links to itself, production to the main URL, local to localhost', () => {
    expect(siteUrl({ CONTEXT: 'deploy-preview', URL: 'https://app.example', DEPLOY_PRIME_URL: 'https://deploy-preview-3--app.netlify.app/' }))
      .toBe('https://deploy-preview-3--app.netlify.app');
    expect(siteUrl({ CONTEXT: 'branch-deploy', URL: 'https://app.example', DEPLOY_PRIME_URL: 'https://redesign--app.netlify.app' }))
      .toBe('https://redesign--app.netlify.app');
    expect(siteUrl({ CONTEXT: 'production', URL: 'https://app.example/', DEPLOY_PRIME_URL: 'https://main--app.netlify.app' }))
      .toBe('https://app.example');
    expect(siteUrl({ URL: 'https://app.example' })).toBe('https://app.example');
    expect(siteUrl({})).toBe('http://localhost:8888');
  });
});

describe('production guard', () => {
  it('refuses the production project outside the production context', () => {
    for (const CONTEXT of ['deploy-preview', 'branch-deploy', 'dev']) {
      expect(() => assertSafeProject('aced-attendance', { CONTEXT })).toThrow(/must not use the production Firebase project/);
      expect(() => assertSafeProject('aced-attendance-test', { CONTEXT })).not.toThrow();
    }
    expect(() => assertSafeProject('aced-attendance', { CONTEXT: 'production' })).not.toThrow();
    expect(() => assertSafeProject('aced-attendance', {})).not.toThrow(); // scripts and tests set no CONTEXT
  });
  it('getAdminApp throws before initialising, and a handler answers 500 server', async () => {
    const saved = { sa: process.env.FIREBASE_SERVICE_ACCOUNT, ctx: process.env.CONTEXT };
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'aced-attendance' });
    process.env.CONTEXT = 'deploy-preview';
    const err = console.error;
    const logged: unknown[] = [];
    console.error = (...a: unknown[]) => { logged.push(a); };
    try {
      expect(() => getAdminApp()).toThrow(/deploy-preview context must not use/);
      const h = handle(async () => 'never');
      const res = await h(new Request('http://x/fn', { method: 'POST', body: '{}', headers: { authorization: 'Bearer t' } }));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ ok: false, error: 'server' });
      expect(String((logged[0] as unknown[])[1])).toContain('production Firebase project');
    } finally {
      console.error = err;
      if (saved.sa === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT; else process.env.FIREBASE_SERVICE_ACCOUNT = saved.sa;
      if (saved.ctx === undefined) delete process.env.CONTEXT; else process.env.CONTEXT = saved.ctx;
    }
  });
});
