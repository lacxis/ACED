import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Employee } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import {
  saveMe, readMe, forgetMe, saveToday, readToday, saveSettings, readSettings, clearUserCache, lastSyncKey, SETTINGS_KEY,
} from './offlineCache';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

const me: Employee = {
  uid: 'u1', firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', phone: '0800', department: 'SAP', position: 'Consultant',
  roles: { employee: true }, reportingManager: 'm1', archived: false,
};

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

describe('offline cache', () => {
  it('keeps only the minimal profile', () => {
    saveMe(me);
    const raw = JSON.parse(localStorage.getItem('aced-me:u1')!);
    expect(raw).toEqual({ uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: { employee: true }, archived: false, reportingManager: 'm1' });
    expect(readMe('u1')).toEqual({
      uid: 'u1', firstName: 'Ada', lastName: 'Obi', roles: { employee: true }, archived: false, reportingManager: 'm1',
      email: '', department: '', position: '',
    });
  });

  it('a profile cached for someone else, or garbage, is ignored', () => {
    saveMe(me);
    expect(readMe('u2')).toBeNull();
    localStorage.setItem('aced-me:u3', '{not json');
    expect(readMe('u3')).toBeNull();
    localStorage.setItem('aced-me:u4', JSON.stringify({ uid: 'u4', firstName: 'x' }));
    expect(readMe('u4')).toBeNull();
    forgetMe('u1');
    expect(readMe('u1')).toBeNull();
  });

  it("today's record is only returned for the same day", () => {
    saveToday('u1', '2026-12-21', { clockIn: '08:01', clockOut: null, workLocation: 'office', source: 'self' });
    expect(readToday('u1', '2026-12-21')).toEqual({ rec: { clockIn: '08:01', clockOut: null, workLocation: 'office', source: 'self' } });
    expect(readToday('u1', '2026-12-22')).toBeNull();
    saveToday('u1', '2026-12-22', null);
    expect(readToday('u1', '2026-12-22')).toEqual({ rec: null });
  });

  it('settings round-trip and keep one object while unchanged', () => {
    expect(readSettings()).toBeNull();
    const s = { ...DEFAULT_SETTINGS, geofence: { enabled: true, lat: 6.5, lng: 3.3, radiusM: 500 } };
    saveSettings(s);
    const a = readSettings();
    expect(a).toEqual(s);
    expect(readSettings()).toBe(a);
    localStorage.setItem(SETTINGS_KEY, '[]');
    expect(readSettings()).toBeNull();
  });

  it('sign-out clears the person but keeps the device id and other people', () => {
    saveMe(me);
    saveMe({ ...me, uid: 'u2' });
    saveToday('u1', '2026-12-21', null);
    localStorage.setItem(lastSyncKey('u1'), '123');
    localStorage.setItem('aced-device-id', 'dev-1');
    clearUserCache('u1');
    expect(localStorage.getItem('aced-me:u1')).toBeNull();
    expect(localStorage.getItem('aced-today:u1')).toBeNull();
    expect(localStorage.getItem('aced-last-sync:u1')).toBeNull();
    expect(localStorage.getItem('aced-device-id')).toBe('dev-1');
    expect(readMe('u2')).not.toBeNull();
  });
});
