import { businessDate } from './time';

/** All values are ms epoch. `offsetMs` = server − device at the last sync. */
export type OfflineStamp = { deviceTime: number; offsetMs: number; lastSyncAt: number };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Decide whether an offline clock stamp can be trusted. See spec 6.1. */
export function acceptOffline(s: OfflineStamp, nowMs: number): { accept: true; at: number } | { accept: false } {
  const at = s.deviceTime + s.offsetMs;
  if (![s.deviceTime, s.offsetMs, s.lastSyncAt, nowMs].every(Number.isFinite)) return { accept: false };
  const ok =
    businessDate(new Date(at)) === businessDate(new Date(nowMs)) &&
    nowMs - at <= 12 * HOUR &&
    at <= nowMs + 60_000 &&
    at >= s.lastSyncAt &&
    nowMs - s.lastSyncAt <= 7 * DAY;
  return ok ? { accept: true, at } : { accept: false };
}
