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
  it('offline in from 3 h ago keeps device time, stampedBy device', async () => {
    const now = new Date('2026-12-21T10:00:00Z'); // 11:00 Lagos
    const s = mk({}, now);
    const t = now.getTime();
    const r = await clock(s, U, { ...inIn, offline: { deviceTime: t - 3 * H, offsetMs: 0, lastSyncAt: t - 4 * H }, deviceId: 'dev1' });
    expect(r).toEqual({ date: '2026-12-21', time: '08:00', flagged: false });
    expect((await s.get<any>('records/u1/2026-12-21'))).toMatchObject({ clockIn: '08:00', stampedBy: 'device', deviceId: 'dev1' });
  });
  it('offline in from yesterday evening is stamped on arrival and flagged', async () => {
    const t = MON_0758.getTime();
    const r = await clock(mk(), U, { ...inIn, offline: { deviceTime: t - 12 * H, offsetMs: 0, lastSyncAt: t - 13 * H } });
    expect(r).toEqual({ date: '2026-12-21', time: '07:58', flagged: true });
    const s = mk();
    await clock(s, U, { ...inIn, offline: { deviceTime: t - 12 * H, offsetMs: 0, lastSyncAt: t - 13 * H } });
    const rec = (await s.get<any>('records/u1/2026-12-21'));
    expect(rec).toMatchObject({ clockIn: '07:58', stampedBy: 'server', review: { reason: 'offline_unverified', at: t } });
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
});
