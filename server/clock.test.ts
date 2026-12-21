import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { clock } from './clock';
import type { Caller } from './lib/caller';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';

const GF = { enabled: true, lat: 6.43, lng: 3.42, radiusM: 150 };
const MON_0758 = new Date('2026-12-21T06:58:00Z');
const H = 3_600_000;
const U: Caller = { uid: 'u1', roles: { employee: true } as any, name: 'U One' };
const seed = (extra: object = {}) => ({ settings: { attendance: { ...DEFAULT_SETTINGS, geofence: GF } }, ...extra });
const mk = (extra: object = {}, now = MON_0758) => memoryStore(seed(extra), now);
const near = { lat: 6.43, lng: 3.42 };
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const inIn = { action: 'in', location: 'office', position: near } as const;

describe('clock', () => {
  it('online in ignores device clock', async () => {
    const s = mk();
    const r = await clock(s, U, { ...inIn, time: '06:00' } as any);
    expect(r).toEqual({ date: '2026-12-21', time: '07:58', flagged: false });
    expect((await s.get<any>('records/u1/2026-12-21')).clockIn).toBe('07:58');
  });
  it('online in uses server date and time', async () => {
    const s = mk();
    await clock(s, U, inIn);
    const rec = (s.dump() as any).records.u1['2026-12-21'];
    expect(rec).toMatchObject({ clockIn: '07:58', stampedBy: 'server', source: 'self', workLocation: 'office' });
    expect(typeof rec.createdAt).toBe('string');
    expect(Object.values((s.dump() as any).audit).some((a: any) => a.action === 'clock.in' && a.actor === 'u1')).toBe(true);
  });
  it('office in outside geofence fails outside_geofence', async () => {
    expect(await code(clock(mk(), U, { ...inIn, position: { lat: 6.6, lng: 3.6 } }))).toBe('outside_geofence');
  });
  it('office in without position fails location_required', async () => {
    expect(await code(clock(mk(), U, { action: 'in', location: 'office' }))).toBe('location_required');
  });
  it('second in is refused', async () => {
    const s = mk();
    await clock(s, U, inIn);
    expect(await code(clock(s, U, inIn))).toBe('already_clocked_in');
    expect((await s.get<any>('records/u1/2026-12-21')).clockIn).toBe('07:58');
  });
  it('declared day refuses in', async () => {
    const s = mk({ records: { u1: { '2026-12-21': { clockIn: null, clockOut: null, workLocation: 'home', declared: true, source: 'self' } } } });
    expect(await code(clock(s, U, inIn))).toBe('already_clocked_in');
    expect((await s.get<any>('records/u1/2026-12-21')).workLocation).toBe('home');
  });
  it('in writes the complete record and the audit entry', async () => {
    const s = mk();
    await clock(s, U, { ...inIn, deviceId: 'd1' });
    const d = s.dump() as any;
    expect(d.records.u1['2026-12-21']).toEqual({
      clockIn: '07:58', workLocation: 'office', source: 'self', stampedBy: 'server',
      createdAt: MON_0758.toISOString(), deviceId: 'd1',
    });
    expect(Object.values(d.audit)).toHaveLength(1);
  });
  it('in on a holiday fails not_working_day', async () => {
    expect(await code(clock(mk({}, new Date('2026-12-25T08:00:00Z')), U, inIn))).toBe('not_working_day');
  });
  it('out before workEnd without approved earlyOut fails early_out_needed', async () => {
    const s = mk();
    await clock(s, U, inIn);
    expect(await code(clock(s, U, { action: 'out' }))).toBe('early_out_needed');
  });
  it('out before workEnd with approved earlyOut succeeds', async () => {
    const s = mk({ earlyOut: { u1: { '2026-12-21': { status: 'approved' } } } });
    await clock(s, U, inIn);
    const r = await clock(s, U, { action: 'out' });
    expect(r.time).toBe('07:58');
    expect((await s.get<any>('records/u1/2026-12-21')).clockOut).toBe('07:58');
  });
  it('out after workEnd needs no approval', async () => {
    const s = mk({ records: { u1: { '2026-12-21': { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self' } } } }, new Date('2026-12-21T16:30:00Z'));
    expect((await clock(s, U, { action: 'out' })).time).toBe('17:30');
  });
  it('out without in fails not_clocked_in', async () => {
    expect(await code(clock(mk(), U, { action: 'out' }))).toBe('not_clocked_in');
  });
  it('second out fails already_clocked_out and keeps the first time', async () => {
    const s = mk({ records: { u1: { '2026-12-21': { clockIn: '08:00', clockOut: '17:05', workLocation: 'office', source: 'self' } } } }, new Date('2026-12-21T16:30:00Z'));
    expect(await code(clock(s, U, { action: 'out' }))).toBe('already_clocked_out');
    expect((await s.get<any>('records/u1/2026-12-21')).clockOut).toBe('17:05');
  });
  it('offline in from 3 h ago keeps device time, stampedBy device', async () => {
    const now = new Date('2026-12-21T10:00:00Z'); // 11:00 Lagos
    const t = now.getTime();
    const s = mk({ clockSync: { u1: { dev1: { lastAt: t - 4 * H, offsetMs: 0 } } } }, now);
    const r = await clock(s, U, { ...inIn, offline: { deviceTime: t - 3 * H }, deviceId: 'dev1' });
    expect(r).toEqual({ date: '2026-12-21', time: '08:00', flagged: false });
    expect((await s.get<any>('records/u1/2026-12-21'))).toMatchObject({ clockIn: '08:00', stampedBy: 'device', deviceId: 'dev1' });
  });
  it('offline in from yesterday evening is stamped on arrival and flagged', async () => {
    const t = MON_0758.getTime();
    const sync = { clockSync: { u1: { dev1: { lastAt: t - 13 * H, offsetMs: 0 } } } };
    const r = await clock(mk(sync), U, { ...inIn, offline: { deviceTime: t - 12 * H }, deviceId: 'dev1' });
    expect(r).toEqual({ date: '2026-12-21', time: '07:58', flagged: true });
    const s = mk(sync);
    await clock(s, U, { ...inIn, offline: { deviceTime: t - 12 * H }, deviceId: 'dev1' });
    const rec = (await s.get<any>('records/u1/2026-12-21'));
    expect(rec).toMatchObject({ clockIn: '07:58', stampedBy: 'server', review: { reason: 'offline_unverified', at: t } });
  });
  it('sync records server time and offset', async () => {
    const s = mk();
    const t = MON_0758.getTime();
    const r = await clock(s, U, { action: 'sync', deviceId: 'dev1', deviceTime: t - 5 * 60_000 });
    expect(r).toEqual({ serverTime: t });
    expect((s.dump() as any).clockSync.u1.dev1).toEqual({ lastAt: t, offsetMs: 5 * 60_000 });
    expect((s.dump() as any).audit).toBeUndefined();
  });
  it('sixth device replaces oldest', async () => {
    const t = MON_0758.getTime();
    const five = { d1: { lastAt: t - 5 * H, offsetMs: 0 }, d2: { lastAt: t - 9 * H, offsetMs: 0 }, d3: { lastAt: t - 2 * H, offsetMs: 0 }, d4: { lastAt: t - H, offsetMs: 0 }, d5: { lastAt: t - 3 * H, offsetMs: 0 } };
    const s = mk({ clockSync: { u1: five, u2: { d9: { lastAt: 1, offsetMs: 0 } } } });
    await clock(s, U, { action: 'sync', deviceId: 'd6', deviceTime: t });
    const after = (s.dump() as any).clockSync;
    expect(Object.keys(after.u1).sort()).toEqual(['d1', 'd3', 'd4', 'd5', 'd6']);
    expect(after.u1.d6).toEqual({ lastAt: t, offsetMs: 0 });
    expect(after.u2).toEqual({ d9: { lastAt: 1, offsetMs: 0 } });
    // a known device re-syncing with five on file removes nothing
    await clock(s, U, { action: 'sync', deviceId: 'd1', deviceTime: t });
    expect(Object.keys((s.dump() as any).clockSync.u1)).toHaveLength(5);
  });
  it('device cap removes malformed entries first', async () => {
    const t = MON_0758.getTime();
    const five = { d1: { lastAt: t - H, offsetMs: 0 }, bad1: { offsetMs: 0 }, d3: { lastAt: t - 2 * H, offsetMs: 0 }, bad2: 'x', d5: { lastAt: t - 3 * H, offsetMs: 0 } };
    const s = mk({ clockSync: { u1: five } });
    await clock(s, U, { action: 'sync', deviceId: 'd6', deviceTime: t });
    expect(Object.keys((s.dump() as any).clockSync.u1).sort()).toEqual(['bad2', 'd1', 'd3', 'd5', 'd6']);
  });
  it('sync rejects bad deviceId and deviceTime', async () => {
    const s = mk();
    expect(await code(clock(s, U, { action: 'sync', deviceId: '', deviceTime: 1 }))).toBe('bad_request');
    expect(await code(clock(s, U, { action: 'sync', deviceId: 'a/b', deviceTime: 1 }))).toBe('bad_request');
    expect(await code(clock(s, U, { action: 'sync', deviceId: 'd', deviceTime: NaN }))).toBe('bad_request');
    expect(await code(clock(s, U, { action: 'sync', deviceId: 'd', deviceTime: 9e15 }))).toBe('bad_request');
  });
  it('offline in uses server-recorded sync, ignores client lastSyncAt', async () => {
    const now = new Date('2026-12-21T07:30:00Z'); // 08:30 Lagos
    const t = now.getTime();
    const s = mk({ clockSync: { u1: { dev1: { lastAt: t, offsetMs: 0 } } } }, now); // synced just now (07:30Z = 08:30)
    const claim = Date.parse('2026-12-21T06:55:00Z'); // claims 07:55 Lagos
    const r = await clock(s, U, { ...inIn, deviceId: 'dev1', offline: { deviceTime: claim, offsetMs: 0, lastSyncAt: Date.parse('2026-12-21T06:00:00Z') } } as any);
    expect(r).toEqual({ date: '2026-12-21', time: '08:30', flagged: true });
    expect((await s.get<any>('records/u1/2026-12-21'))).toMatchObject({ stampedBy: 'server', review: { reason: 'offline_unverified' } });
  });
  it('offline in with no sync record is flagged', async () => {
    const t = MON_0758.getTime();
    const r = await clock(mk(), U, { ...inIn, deviceId: 'dev1', offline: { deviceTime: t - H, offsetMs: 0, lastSyncAt: t - 2 * H } } as any);
    expect(r).toEqual({ date: '2026-12-21', time: '07:58', flagged: true });
  });
  it('offline in after a real sync is accepted with the device-derived time', async () => {
    const now = new Date('2026-12-21T07:30:00Z'); // 08:30 Lagos
    const sync = Date.parse('2026-12-21T06:00:00Z'); // 07:00 Lagos
    const s = mk({ clockSync: { u1: { dev1: { lastAt: sync, offsetMs: 0 } } } }, now);
    const r = await clock(s, U, { ...inIn, deviceId: 'dev1', offline: { deviceTime: Date.parse('2026-12-21T06:55:00Z') } });
    expect(r).toEqual({ date: '2026-12-21', time: '07:55', flagged: false });
    expect((await s.get<any>('records/u1/2026-12-21'))).toMatchObject({ clockIn: '07:55', stampedBy: 'device' });
  });
  it('offline out uses server-recorded sync', async () => {
    const now = new Date('2026-12-21T17:30:00Z'); // 18:30 Lagos
    const t = now.getTime();
    const s = mk({ records: { u1: { '2026-12-21': { clockIn: '08:00', clockOut: null } } } }, now);
    expect((await clock(s, U, { action: 'out', offline: { deviceTime: t - H } })).flagged).toBe(true);
    const s2 = mk({ records: { u1: { '2026-12-21': { clockIn: '08:00', clockOut: null } } }, clockSync: { u1: { d: { lastAt: t - 2 * H, offsetMs: 0 } } } }, now);
    expect(await clock(s2, U, { action: 'out', deviceId: 'd', offline: { deviceTime: t - H } })).toMatchObject({ time: '17:30', flagged: false });
  });
  it('client declares only working days between today and today+30', async () => {
    const s = mk();
    const r = await clock(s, U, { action: 'client', dates: ['2026-12-22', '2026-12-23'], clientId: 'Acme' });
    expect(r.date).toBe('2026-12-21');
    expect((await s.get<any>('records/u1/2026-12-22'))).toMatchObject({ declared: true, workLocation: 'client_site', clientRef: { clientId: 'Acme' }, source: 'self' });
    for (const bad of [['2026-12-20'], ['2026-12-26'], ['2026-12-25'], ['2027-02-01'], ['2026-12-22', '2026-12-22'], [], ['nope']]) {
      expect(await code(clock(mk(), U, { action: 'client', dates: bad, clientId: 'Acme' }))).toBe('bad_request');
    }
    expect(await code(clock(mk(), U, { action: 'client', dates: ['2026-12-22'], clientId: '' }))).toBe('bad_request');
  });
  it('wfh writes a declared record', async () => {
    const s = mk({}, new Date('2026-12-23T08:00:00Z'));
    await clock(s, U, { action: 'wfh' });
    expect(await s.get('records/u1/2026-12-23')).toMatchObject({ declared: true, workLocation: 'home', source: 'self' });
  });
  it('executive cannot clock', async () => {
    expect(await code(clock(mk(), { ...U, roles: { executive: true } as any }, inIn))).toBe('forbidden');
  });
  it('unknown action is bad_request', async () => {
    expect(await code(clock(mk(), U, { action: 'zap' } as any))).toBe('bad_request');
  });

  describe('offline evidence for HR', () => {
    const now = new Date('2026-12-21T10:00:00Z'); const t = now.getTime(); // 11:00 Lagos
    const sync = () => ({ clockSync: { u1: { dev1: { lastAt: t - 4 * H, offsetMs: 0 } } } });
    it('a trusted clock that arrives within 30 min keeps its time and needs no look', async () => {
      const s = mk(sync(), now);
      await clock(s, U, { ...inIn, offline: { deviceTime: t - 20 * 60_000 }, deviceId: 'dev1' });
      const rec = await s.get<any>('records/u1/2026-12-21');
      expect(rec.review).toBeUndefined();
      expect(rec.offlineIn).toEqual({ tapAt: t - 20 * 60_000, arrivedAt: t, lastSyncAt: t - 4 * H, trusted: true });
    });
    it('a trusted clock that arrives later than the setting goes to HR, time kept', async () => {
      const s = mk(sync(), now);
      const r = await clock(s, U, { ...inIn, offline: { deviceTime: t - 3 * H }, deviceId: 'dev1' });
      expect(r.flagged).toBe(false);
      expect(await s.get<any>('records/u1/2026-12-21')).toMatchObject({ clockIn: '08:00', review: { reason: 'offline_late', at: t } });
      const s2 = mk({ ...sync(), settings: { attendance: { ...DEFAULT_SETTINGS, geofence: GF, watchlist: { lateSyncMin: 240 } } } }, now);
      await clock(s2, U, { ...inIn, offline: { deviceTime: t - 3 * H }, deviceId: 'dev1' });
      expect((await s2.get<any>('records/u1/2026-12-21')).review).toBeUndefined();
    });
    it('an untrusted clock keeps what the phone claimed, for HR to see', async () => {
      const s = mk({}, now);
      await clock(s, U, { ...inIn, offline: { deviceTime: t - 2 * H }, deviceId: 'dev1' });
      expect((await s.get<any>('records/u1/2026-12-21')).offlineIn).toEqual({ tapAt: t - 2 * H, arrivedAt: t, trusted: false });
    });
    it('a late clock-out never hides an untrusted clock-in', async () => {
      const out = new Date('2026-12-21T20:00:00Z'); const o = out.getTime(); // 21:00 Lagos, tapped at 19:00
      const s = mk({ clockSync: { u1: { dev1: { lastAt: o - 3 * H, offsetMs: 0 } } }, records: { u1: { '2026-12-21': { clockIn: '08:00', clockOut: null, workLocation: 'office', source: 'self', review: { reason: 'offline_unverified', at: 1 } } } } }, out);
      await clock(s, U, { action: 'out', offline: { deviceTime: o - 2 * H }, deviceId: 'dev1' });
      const rec = await s.get<any>('records/u1/2026-12-21');
      expect(rec.review).toEqual({ reason: 'offline_unverified', at: 1 });
      expect(rec.offlineOut).toMatchObject({ trusted: true, tapAt: o - 2 * H });
    });
  });
});
