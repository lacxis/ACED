import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ getToken: vi.fn(), callServer: vi.fn(async () => ({})) }));
vi.mock('firebase/messaging', () => ({ getMessaging: () => ({}), getToken: h.getToken }));
vi.mock('@/firebase/config', () => ({ app: {} }));
vi.mock('@/services/api', () => ({ callServer: h.callServer }));

import { turnOnPush, PUSH_WAIT_MS } from './push';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };

beforeEach(() => {
  vi.stubGlobal('localStorage', mem());
  vi.stubEnv('VITE_FB_VAPID_KEY', 'test-key');
  vi.stubGlobal('Notification', Object.assign(function () {}, { permission: 'default', requestPermission: vi.fn(async () => 'granted') }));
  vi.stubGlobal('PushManager', function () {});
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: vi.fn(async () => ({})) } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('turning on notifications', () => {
  it('gives up when the push service never answers, so the button can be tried again', async () => {
    vi.useFakeTimers();
    h.getToken.mockReturnValue(new Promise(() => {}));
    const p = turnOnPush(true);
    const seen = expect(p).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(PUSH_WAIT_MS + 1);
    await seen;
    expect(h.callServer).not.toHaveBeenCalled();
    expect(localStorage.getItem('aced-push')).toBeNull();
  });
  it('still turns on when the push service answers', async () => {
    h.getToken.mockResolvedValue('tok');
    await expect(turnOnPush(false)).resolves.toBe('on');
    expect(h.callServer).toHaveBeenCalledWith('push', { action: 'register', token: 'tok', remind: false });
  });
});
