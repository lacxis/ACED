import { useEffect, useState } from 'react';
import type { AttendanceRecord, AttendanceSettings, Employee } from '@/types';
import { businessTime } from '@/domain/time';
import { useRecord, useSettingsState } from '@/services/hooks';
import * as api from '@/services/db';
import { ServerError, messageFor } from '@/services/api';
import { getPosition, evaluateGeofence, type Position } from '@/domain/geo';
import { useConnection } from '@/data/connection';
import { readToday, saveToday } from '@/data/offlineCache';
import {
  QUEUED, clearMissedClock, hasPendingClock, missedClock, pendingTimes, queueClock, retryQueuedClock, subscribeClockQueue,
  type MissedClock, type Outcome,
} from '@/data/clockQueue';

/** How long to wait for today's record before showing the phone's own copy. */
const RECORD_WAIT_MS = 3000;
const QUEUED_TEXTS = new Set<string>(Object.values(QUEUED));
const isOffline = (e: unknown) => e instanceof ServerError && e.code === 'offline';
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
/** The server's own reason where it gave one, else `fallback`. */
export const reasonFor = (e: unknown, fallback: string) =>
  (e instanceof ServerError && e.code !== 'server' && e.code !== 'bad_request' ? messageFor(e.code) : fallback);

export interface ClockState {
  rec: AttendanceRecord | null;
  loading: boolean;
  online: boolean;
  settings: AttendanceSettings;
  /** Device times of clocks saved on this phone. */
  queued: { in?: number; out?: number };
  missed: MissedClock | null;
  busy: boolean;
  error: string;
  clockIn: () => Promise<void>;
  clockOut: () => Promise<void>;
  confirmHome: () => Promise<boolean>;
  declareClient: (dates: string[], client: string) => Promise<boolean>;
  sendNow: () => Promise<void>;
  dismissMissed: () => void;
}

/** Today's record and every way of changing it, online or not. */
export function useClock(me: Employee, today: string): ClockState {
  const uid = me.uid;
  const { settings, known: settingsKnown } = useSettingsState();
  const liveRec = useRecord(uid, today);
  const connection = useConnection();
  // Keep today's record on the device; offline, before the database answers, show that copy
  // (nothing cached: show the clock-in ring, the queue and the server handle a duplicate).
  useEffect(() => { if (!liveRec.loading) saveToday(uid, today, liveRec.rec); }, [uid, today, liveRec.loading, liveRec.rec]);
  // An open app whose connection goes silent still counts as online for minutes: stop waiting after 3 s.
  const [noAnswer, setNoAnswer] = useState(false);
  useEffect(() => {
    setNoAnswer(false);
    if (!liveRec.loading) return;
    const t = setTimeout(() => setNoAnswer(true), RECORD_WAIT_MS);
    return () => clearTimeout(t);
  }, [uid, today, liveRec.loading]);
  const offlineStart = liveRec.loading && (connection === 'offline' || noAnswer);
  const rec = offlineStart ? readToday(uid, today)?.rec ?? null : liveRec.rec;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [queued, setQueued] = useState<{ in?: number; out?: number }>({});
  const [missed, setMissed] = useState<MissedClock | null>(null);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      setMissed(missedClock(uid));
      void pendingTimes(uid).then((q) => { if (live) setQueued(q); });
    };
    refresh();
    const unsub = subscribeClockQueue(refresh);
    return () => { live = false; unsub(); };
  }, [uid]);
  // "Saved, will be sent" shows from the queue state itself, so only real problems become a message.
  const show = (o: Outcome) => { if (o.tone === 'error' && !QUEUED_TEXTS.has(o.msg)) setError(o.msg); };

  async function run(fn: () => Promise<void>, fail: string): Promise<boolean> {
    setBusy(true); setError('');
    try { await fn(); return true; } catch (e) { setError(reasonFor(e, fail)); return false; } finally { setBusy(false); }
  }

  const clockIn = async () => {
    await run(async () => {
      if (await hasPendingClock(uid, 'in')) { show(await retryQueuedClock(uid, 'in')); return; }
      let position: Position | undefined;
      const gf = settings.geofence;
      if (gf?.enabled) {
        try { position = await getPosition(); }
        catch { setError('Office clock-in needs your location. Allow it for ACED in your browser settings, then try again.'); return; }
        const { within, distance } = evaluateGeofence(position, gf);
        if (!within) { setError(`You’re about ${distance} m from ${gf.label || 'the office'}. You can clock in within ${gf.radiusM} m.`); return; }
      } else if (!settingsKnown) {
        // Settings never loaded on this device: the geofence may be on, so send a position if one can be had.
        try { position = await getPosition(); } catch { /* the server decides */ }
      }
      const body = { location: 'office', ...(position ? { position } : {}) };
      if (browserOffline()) { show(await queueClock(uid, 'in', body)); return; }
      try { await api.clockIn(uid, today, businessTime(), 'office', undefined, position); }
      catch (e) { if (!isOffline(e)) throw e; show(await queueClock(uid, 'in', body)); }
    }, 'Could not clock in. Try again.');
  };

  const clockOut = async () => {
    await run(async () => {
      if (await hasPendingClock(uid, 'out')) { show(await retryQueuedClock(uid, 'out')); return; }
      // A clock-in still waiting on this phone has to go first, so the clock-out queues behind it.
      if (browserOffline() || await hasPendingClock(uid, 'in')) { show(await queueClock(uid, 'out', {})); return; }
      try { await api.clockOut(uid, today, businessTime()); }
      catch (e) { if (!isOffline(e)) throw e; show(await queueClock(uid, 'out', {})); }
    }, 'Could not clock out. Try again.');
  };

  return {
    rec, loading: liveRec.loading && !offlineStart, online: connection === 'online' && !browserOffline(),
    settings, queued, missed, busy, error, clockIn, clockOut,
    confirmHome: () => run(() => api.confirmWfh(uid, today), 'Could not confirm. Try again.'),
    declareClient: (dates, client) => run(() => api.declareClient(uid, dates, client), 'Could not record client work. Try again.'),
    sendNow: async () => {
      await run(async () => { show(await retryQueuedClock(uid, queued.in !== undefined ? 'in' : 'out')); }, 'Could not send it. Try again.');
    },
    dismissMissed: () => clearMissedClock(uid),
  };
}
