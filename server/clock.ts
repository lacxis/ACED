import type { AttendanceRecord, OfflineEvidence } from '../src/types';
import { watchSettings } from '../src/domain/watchlist';
import type { Position } from '../src/domain/geo';
import { evaluateGeofence } from '../src/domain/geo';
import { acceptOffline, type OfflineStamp } from '../src/domain/offline';
import { isWorkingDay, rulesOn } from '../src/domain/schedule';
import { businessDate, businessTime, hmToMinutes } from '../src/domain/time';
import { clocksIn } from '../src/domain/permissions';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadSettings } from './lib/settings';
import { whereabouts } from './lib/whereabouts';

export type ClockInput =
  | { action: 'in'; location: 'office'; position?: Position; offline?: OfflineClaim; deviceId?: string }
  | { action: 'out'; offline?: OfflineClaim; deviceId?: string }
  | { action: 'sync'; deviceId: string; deviceTime: number }
  | { action: 'wfh' }
  | { action: 'client'; dates: string[]; clientId: string };

/** What the phone claims offline. Only deviceTime is used; offsetMs/lastSyncAt are ignored (server records the sync). */
export type OfflineClaim = { deviceTime: number; offsetMs?: number; lastSyncAt?: number };

export type ClockResult = { date: string; time: string; flagged: boolean };
export type SyncResult = { serverTime: number };

const MAX_TIME = 8.64e15;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_DEVICES = 5;
const lastAtOf = (r: { lastAt?: unknown } | null | undefined) =>
  typeof r?.lastAt === 'number' && Number.isFinite(r.lastAt) ? r.lastAt : -Infinity;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Resolve the stamp: trusted device time if the offline rule accepts it against the server-recorded sync, else server time (flagged). */
type Stamp = { time: string; by: 'server' | 'device'; flagged: boolean; evidence?: OfflineEvidence };
async function stamp(store: Store, uid: string, input: { offline?: OfflineClaim; deviceId?: string }, now: Date): Promise<Stamp> {
  const nowMs = now.getTime();
  const o = input.offline;
  if (o === undefined || o === null) {
    return { time: businessTime(now), by: 'server' as const, flagged: false };
  }
  const claimed = typeof o === 'object' && typeof o.deviceTime === 'number' && Number.isFinite(o.deviceTime) && Math.abs(o.deviceTime) < MAX_TIME ? o.deviceTime : nowMs;
  let lastSyncAt: number | undefined;
  const id = typeof input.deviceId === 'string' ? input.deviceId.slice(0, 100) : '';
  if (typeof o === 'object' && typeof o.deviceTime === 'number' && Number.isFinite(o.deviceTime) && DEVICE_ID_RE.test(id)) {
    const rec = await store.get<{ lastAt?: number; offsetMs?: number }>(`clockSync/${uid}/${id}`);
    if (rec && typeof rec.lastAt === 'number' && typeof rec.offsetMs === 'number') {
      lastSyncAt = rec.lastAt;
      const stampIn: OfflineStamp = { deviceTime: o.deviceTime, offsetMs: rec.offsetMs, lastSyncAt: rec.lastAt };
      const r = acceptOffline(stampIn, nowMs);
      if (r.accept) return { time: businessTime(new Date(r.at)), by: 'device' as const, flagged: false, evidence: { tapAt: r.at, arrivedAt: nowMs, lastSyncAt, trusted: true } };
    }
  }
  return { time: businessTime(now), by: 'server' as const, flagged: true, evidence: { tapAt: claimed, arrivedAt: nowMs, ...(lastSyncAt !== undefined ? { lastSyncAt } : {}), trusted: false } };
}

/** HR looks at an offline clock the server couldn't trust, and at a trusted one that took too long to arrive. */
function reviewOf(st: Stamp, lateSyncMin: number, nowMs: number): AttendanceRecord['review'] | undefined {
  if (st.flagged) return { reason: 'offline_unverified', at: nowMs };
  if (st.evidence && st.evidence.arrivedAt - st.evidence.tapAt > lateSyncMin * 60_000) return { reason: 'offline_late', at: nowMs };
  return undefined;
}

export async function clock(store: Store, caller: Caller, input: Extract<ClockInput, { action: 'sync' }>): Promise<SyncResult>;
export async function clock(store: Store, caller: Caller, input: Exclude<ClockInput, { action: 'sync' }>): Promise<ClockResult>;
export async function clock(store: Store, caller: Caller, input: ClockInput): Promise<ClockResult | SyncResult>;
export async function clock(store: Store, caller: Caller, input: ClockInput): Promise<ClockResult | SyncResult> {
  if (!clocksIn(caller.roles)) throw new ApiError('forbidden');
  const now = store.now();
  const nowMs = now.getTime();
  const date = businessDate(now);
  const uid = caller.uid;
  const a = input as { action?: string };

  if (a.action === 'sync') {
    const inp = input as Extract<ClockInput, { action: 'sync' }>;
    if (typeof inp.deviceId !== 'string' || !DEVICE_ID_RE.test(inp.deviceId)) throw new ApiError('bad_request');
    if (typeof inp.deviceTime !== 'number' || !Number.isFinite(inp.deviceTime) || Math.abs(inp.deviceTime) > MAX_TIME) {
      throw new ApiError('bad_request');
    }
    // Keep at most MAX_DEVICES per user: a new device beyond that replaces the least recently synced ones.
    const known = (await store.get<Record<string, { lastAt?: unknown }>>(`clockSync/${uid}`)) ?? {};
    const others = Object.entries(known)
      .filter(([id]) => id !== inp.deviceId)
      .sort(([ia, a], [ib, b]) => {
        const x = lastAtOf(a), y = lastAtOf(b); // malformed entries sort first (oldest); ties by id
        return x < y ? -1 : x > y ? 1 : ia < ib ? -1 : ia > ib ? 1 : 0;
      });
    const updates: Record<string, unknown> = {
      [`clockSync/${uid}/${inp.deviceId}`]: { lastAt: nowMs, offsetMs: nowMs - inp.deviceTime },
    };
    for (const [id] of others.slice(0, Math.max(0, others.length - (MAX_DEVICES - 1)))) updates[`clockSync/${uid}/${id}`] = null;
    await store.update(updates);
    return { serverTime: nowMs };
  }

  const settings = await loadSettings(store);
  const base = `records/${uid}/${date}`;

  if (a.action === 'in') {
    const inp = input as Extract<ClockInput, { action: 'in' }>;
    if (inp.location !== 'office') throw new ApiError('bad_request');
    if (!isWorkingDay(date, settings)) throw new ApiError('not_working_day');
    const gf = settings.geofence;
    if (gf?.enabled) {
      const p = inp.position;
      if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number') throw new ApiError('location_required');
      if (!evaluateGeofence(p, gf).within) throw new ApiError('outside_geofence');
    }
    const st = await stamp(store, uid, inp, now);
    const review = reviewOf(st, watchSettings(settings.watchlist).lateSyncMin, nowMs);
    const deviceId = typeof inp.deviceId === 'string' && inp.deviceId ? inp.deviceId.slice(0, 100) : undefined;
    const full: AttendanceRecord = {
      clockIn: st.time, clockOut: null, workLocation: 'office', source: 'self',
      createdAt: now.toISOString(), stampedBy: st.by,
      ...(review ? { review } : {}),
      ...(st.evidence ? { offlineIn: st.evidence } : {}),
      ...(deviceId ? { deviceId } : {}),
    };
    const tx = await store.transaction<AttendanceRecord>(base, (cur) => (cur?.clockIn || cur?.declared ? undefined : full));
    if (!tx.committed) throw new ApiError('already_clocked_in');
    await store.update({ [whereabouts(date, uid)]: 'office', ...auditUpdate(store, uid, 'clock.in', { date, time: st.time, stampedBy: st.by, flagged: st.flagged }) });
    return { date, time: st.time, flagged: st.flagged };
  }

  if (a.action === 'out') {
    const inp = input as Extract<ClockInput, { action: 'out' }>;
    const rec = await store.get<AttendanceRecord>(base);
    if (!rec?.clockIn) throw new ApiError('not_clocked_in');
    if (rec.clockOut) throw new ApiError('already_clocked_out');
    const st = await stamp(store, uid, inp, now);
    const review = reviewOf(st, watchSettings(settings.watchlist).lateSyncMin, nowMs);
    if (hmToMinutes(st.time) < hmToMinutes(rulesOn(date, settings).workEnd)) {
      const eo = await store.get<{ status?: string }>(`earlyOut/${uid}/${date}`);
      if (eo?.status !== 'approved') throw new ApiError('early_out_needed');
    }
    await store.update({
      [`${base}/clockOut`]: st.time,
      [whereabouts(date, uid)]: null,
      // A clock-in that already needs a look keeps its reason unless this one is worse.
      ...(review && (st.flagged || !rec.review) ? { [`${base}/review`]: review } : {}),
      ...(st.evidence ? { [`${base}/offlineOut`]: st.evidence } : {}),
      ...auditUpdate(store, uid, 'clock.out', { date, time: st.time, stampedBy: st.by, flagged: st.flagged }),
    });
    return { date, time: st.time, flagged: st.flagged };
  }

  const time = businessTime(now);
  const createdAt = now.toISOString();

  if (a.action === 'wfh') {
    if (!isWorkingDay(date, settings)) throw new ApiError('not_working_day');
    if ((await store.get<AttendanceRecord>(base))?.clockIn) throw new ApiError('already_clocked_in');
    const rec: AttendanceRecord = {
      clockIn: null, clockOut: null, workLocation: 'home', declared: true, source: 'self', createdAt,
    };
    await store.update({ [base]: rec, [whereabouts(date, uid)]: 'home', ...auditUpdate(store, uid, 'clock.wfh', { date }) });
    return { date, time, flagged: false };
  }

  if (a.action === 'client') {
    const inp = input as Extract<ClockInput, { action: 'client' }>;
    const clientId = typeof inp.clientId === 'string' ? inp.clientId.trim() : '';
    if (!clientId || clientId.length > 100 || !Array.isArray(inp.dates) || !inp.dates.length || inp.dates.length > 31) {
      throw new ApiError('bad_request');
    }
    const last = addDays(date, 30);
    const seen = new Set<string>();
    for (const d of inp.dates) {
      if (typeof d !== 'string' || !DATE_RE.test(d) || d < date || d > last || seen.has(d) || !isWorkingDay(d, settings)) {
        throw new ApiError('bad_request');
      }
      seen.add(d);
    }
    const updates: Record<string, unknown> = {};
    for (const d of seen) {
      if ((await store.get<AttendanceRecord>(`records/${uid}/${d}`))?.clockIn) throw new ApiError('already_clocked_in');
      const rec: AttendanceRecord = {
        clockIn: null, clockOut: null, workLocation: 'client_site', declared: true,
        clientRef: { clientId }, source: 'self', createdAt,
      };
      updates[`records/${uid}/${d}`] = rec;
      if (d === date) updates[whereabouts(d, uid)] = 'client';
    }
    Object.assign(updates, auditUpdate(store, uid, 'clock.client', { dates: [...seen], clientId }));
    await store.update(updates);
    return { date, time, flagged: false };
  }

  throw new ApiError('bad_request');
}
