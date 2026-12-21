import { describe, it, expect } from 'vitest';
import { shouldHandle } from './swRoutes';

const get = (url: string, mode = 'cors') => ({ url, method: 'GET', mode });

describe('service worker routing', () => {
  it('functions calls bypass the worker', () => {
    expect(shouldHandle(get('https://app.example/.netlify/functions/clock'))).toBe('bypass');
    expect(shouldHandle(get('https://app.example/.netlify/functions/clock', 'navigate'))).toBe('bypass');
  });
  it('firebase calls bypass', () => {
    for (const u of [
      'https://aced-default-rtdb.firebaseio.com/x.json',
      'https://aced-default-rtdb.europe-west1.firebasedatabase.app/x',
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup',
      'https://securetoken.googleapis.com/v1/token',
    ]) expect(shouldHandle(get(u))).toBe('bypass');
  });
  it('POST bypasses', () => {
    expect(shouldHandle({ url: 'https://app.example/', method: 'POST', mode: 'navigate' })).toBe('bypass');
    expect(shouldHandle({ url: 'https://app.example/assets/a.js', method: 'PUT', mode: 'cors' })).toBe('bypass');
  });
  it('navigation uses shell', () => {
    expect(shouldHandle(get('https://app.example/', 'navigate'))).toBe('navigate');
    expect(shouldHandle(get('https://app.example/join', 'navigate'))).toBe('navigate');
    expect(shouldHandle(get('https://app.example/ui', 'navigate'))).toBe('navigate');
  });
  it('static asset precached', () => {
    expect(shouldHandle(get('https://app.example/assets/index-abc.js', 'no-cors'))).toBe('precache');
  });
  it('malformed url bypasses', () => {
    expect(shouldHandle(get('not a url'))).toBe('bypass');
  });
});

describe('update checks', () => {
  it('re-checks on visible at most hourly', async () => {
    const { scheduleUpdateChecks } = await import('./swUpdate');
    let t = 0;
    const handlers: Array<() => void> = [];
    const doc = { visibilityState: 'visible' as DocumentVisibilityState, addEventListener: (_: string, h: () => void) => { handlers.push(h); }, removeEventListener: () => {} };
    const reg = { update: async () => {} };
    let calls = 0; reg.update = async () => { calls++; };
    scheduleUpdateChecks(reg, doc as never, () => t);
    handlers[0](); expect(calls).toBe(0);
    t = 61 * 60 * 1000; handlers[0](); expect(calls).toBe(1);
    t += 1000; handlers[0](); expect(calls).toBe(1);
  });
});
