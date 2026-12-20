import type { AttendanceRecord } from '../src/types';
import type { Position } from '../src/domain/geo';
import { evaluateGeofence } from '../src/domain/geo';
import { acceptOffline, type OfflineStamp } from '../src/domain/offline';
import { isWorkingDay } from '../src/domain/schedule';
import { businessDate, businessTime, hmToMinutes } from '../src/domain/time';
import { clocksIn } from '../src/domain/permissions';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { loadSettings } from './lib/settings';

export type ClockInput =
  | { action: 'in'; location: 'office'; position?: Position; offline?: OfflineStamp; deviceId?: string }
  | { action: 'out'; offline?: OfflineStamp }
  | { action: 'wfh' }
  | { action: 'client'; dates: string[]; clientId: string };

export type ClockResult = { date: string; time: string; flagged: boolean };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function validOffline(o: unknown): o is OfflineStamp {
  const s = o as OfflineStamp;
  return !!s && typeof s === 'object' && [s.deviceTime, s.offsetMs, s.lastSyncAt].every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** Resolve the stamp: trusted device time if the offline rule accepts it, else server time (flagged). */
function stamp(input: { offline?: OfflineStamp }, now: Date) {
  const nowMs = now.getTime();
  if (input.offline === undefined || input.offline === null) {
    return { time: businessTime(now), by: 'server' as const, flagged: false };
  }
  if (validOffline(input.offline)) {
    const r = acceptOffline(input.offline, nowMs);
    if (r.accept) return { time: businessTime(new Date(r.at)), by: 'device' as const, flagged: false };
  }
  return { time: businessTime(now), by: 'server' as const, flagged: true };
}

export async function clock(store: Store, caller: Caller, input: ClockInput): Promise<ClockResult> {
  if (!clocksIn(caller.roles)) throw new ApiError('forbidden');
  const now = store.now();
  const nowMs = now.getTime();
  const date = businessDate(now);
  const uid = caller.uid;
  const settings = await loadSettings(store);
  const base = `records/${uid}/${date}`;
  const a = input as { action?: string };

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
    const st = stamp(inp, now);
    const tx = await store.transaction<string>(`${base}/clockIn`, (cur) => (cur ? undefined : st.time));
    if (!tx.committed) throw new ApiError('already_clocked_in');
    const updates: Record<string, unknown> = {
      [`${base}/clockOut`]: null,
      [`${base}/workLocation`]: 'office',
      [`${base}/source`]: 'self',
      [`${base}/createdAt`]: now.toISOString(),
      [`${base}/stampedBy`]: st.by,
      ...(st.flagged ? { [`${base}/review`]: { reason: 'offline_unverified', at: nowMs } } : {}),
      ...(typeof inp.deviceId === 'string' && inp.deviceId ? { [`${base}/deviceId`]: inp.deviceId.slice(0, 100) } : {}),
      ...auditUpdate(store, uid, 'clock.in', { date, time: st.time, stampedBy: st.by, flagged: st.flagged }),
    };
    await store.update(updates);
    return { date, time: st.time, flagged: st.flagged };
  }

  if (a.action === 'out') {
    const inp = input as Extract<ClockInput, { action: 'out' }>;
    const rec = await store.get<AttendanceRecord>(base);
    if (!rec?.clockIn || rec.clockOut) throw new ApiError('not_clocked_in');
    const st = stamp(inp, now);
    if (hmToMinutes(st.time) < hmToMinutes(settings.workEnd)) {
      const eo = await store.get<{ status?: string }>(`earlyOut/${uid}/${date}`);
      if (eo?.status !== 'approved') throw new ApiError('early_out_needed');
    }
    await store.update({
      [`${base}/clockOut`]: st.time,
      ...(st.flagged ? { [`${base}/review`]: { reason: 'offline_unverified', at: nowMs } } : {}),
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
    await store.update({ [base]: rec, ...auditUpdate(store, uid, 'clock.wfh', { date }) });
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
    }
    Object.assign(updates, auditUpdate(store, uid, 'clock.client', { dates: [...seen], clientId }));
    await store.update(updates);
    return { date, time, flagged: false };
  }

  throw new ApiError('bad_request');
}
