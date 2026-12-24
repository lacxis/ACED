import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { DEFAULT_SETTINGS } from '@/domain/schedule';

const h = vi.hoisted(() => ({ settingsCb: null as null | ((s: unknown) => void) }));

vi.mock('@/services/db', () => ({
  subscribeSettings: (cb: (s: unknown) => void) => { h.settingsCb = cb; return () => {}; },
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

import { useSettings, useSettingsState } from '@/services/hooks';
import { useSettingsResource } from './providers';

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

const geofenced = { ...DEFAULT_SETTINGS, workStart: '07:30', geofence: { enabled: true, lat: 6.52, lng: 3.38, radiusM: 500 } };

function Probe() {
  const s = useSettings();
  const st = useSettingsState();
  const r = useSettingsResource();
  return <div data-testid="out">{JSON.stringify({ start: s.workStart, gf: !!s.geofence?.enabled, known: st.known, res: r.status })}</div>;
}
const out = () => JSON.parse(screen.getByTestId('out').textContent!);

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('settings cache', () => {
  it('no answer and nothing cached: defaults, marked unknown', () => {
    render(<Probe />);
    expect(out()).toEqual({ start: DEFAULT_SETTINGS.workStart, gf: false, known: false, res: 'loading' });
  });

  it('a database answer is cached as the last good settings', () => {
    render(<Probe />);
    act(() => h.settingsCb!(geofenced));
    expect(out()).toEqual({ start: '07:30', gf: true, known: true, res: 'ready' });
    expect(JSON.parse(localStorage.getItem('aced-settings')!)).toMatchObject({ workStart: '07:30', geofence: { enabled: true } });
  });

  it('before the database answers, the cached settings are used ahead of the defaults', () => {
    localStorage.setItem('aced-settings', JSON.stringify(geofenced));
    render(<Probe />);
    expect(out()).toEqual({ start: '07:30', gf: true, known: true, res: 'ready' });
  });
});
