import { describe, it, expect } from 'vitest';
import { acceptOffline } from './offline';

const H = 3_600_000;
const NOW = Date.parse('2026-12-21T12:00:00Z'); // 13:00 Lagos
const stamp = (ago: number, extra = {}) => ({ deviceTime: NOW - ago, offsetMs: 0, lastSyncAt: NOW - 5 * H, ...extra });

describe('acceptOffline', () => {
  it('accepts same-day stamp sent 3 h later', () => {
    expect(acceptOffline(stamp(3 * H), NOW)).toEqual({ accept: true, at: NOW - 3 * H });
  });
  it('rejects stamp from yesterday', () => {
    const now = Date.parse('2026-12-21T06:00:00Z'); // 07:00 Lagos
    expect(acceptOffline({ deviceTime: Date.parse('2026-12-20T18:00:00Z'), offsetMs: 0, lastSyncAt: now - 12 * H }, now)).toEqual({ accept: false });
  });
  it('rejects stamp in the future', () => {
    expect(acceptOffline(stamp(-5 * 60_000), NOW)).toEqual({ accept: false });
  });
  it('rejects stamp older than 12 h', () => {
    const now = Date.parse('2026-12-21T22:00:00Z'); // 23:00 Lagos, same day
    expect(acceptOffline({ deviceTime: now - 13 * H, offsetMs: 0, lastSyncAt: now - 14 * H }, now)).toEqual({ accept: false });
  });
  it('rejects when last sync is 8 days old', () => {
    expect(acceptOffline(stamp(H, { lastSyncAt: NOW - 8 * 24 * H }), NOW)).toEqual({ accept: false });
  });
  it('applies offset', () => {
    const r = acceptOffline({ deviceTime: NOW - 3 * H - 600_000, offsetMs: 600_000, lastSyncAt: NOW - 5 * H }, NOW);
    expect(r).toEqual({ accept: true, at: NOW - 3 * H });
  });
});
