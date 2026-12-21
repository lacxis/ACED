import { describe, it, expect } from 'vitest';
import { shouldHandle, cacheableAsset } from './swRoutes';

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

describe('runtime asset cache', () => {
  const res = (status: number, type: string) => new Response('x', { status, headers: { 'Content-Type': type } });
  it('caches a real asset', () => {
    expect(cacheableAsset(res(200, 'text/javascript'))).toBe(true);
    expect(cacheableAsset(res(200, 'font/woff2'))).toBe(true);
  });
  it('never caches an error or an HTML fallback under an asset URL', () => {
    expect(cacheableAsset(res(404, 'text/html'))).toBe(false);
    expect(cacheableAsset(res(200, 'text/html; charset=utf-8'))).toBe(false);
    expect(cacheableAsset(res(500, 'text/javascript'))).toBe(false);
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

describe('netlify routing', () => {
  it('a missing /assets/ file is a 404 page, checked before the SPA fallback', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const toml = readFileSync('netlify.toml', 'utf8');
    const rules = [...toml.matchAll(/\[\[redirects\]\]([\s\S]*?)(?=\n\[|$)/g)].map((m) => m[1]);
    const assets = rules.findIndex((r) => /from = "\/assets\/\*"/.test(r));
    const spa = rules.findIndex((r) => /from = "\/\*"/.test(r));
    expect(assets).toBeGreaterThanOrEqual(0);
    expect(assets).toBeLessThan(spa);
    expect(rules[assets]).toMatch(/to = "\/404\.html"/);
    expect(rules[assets]).toMatch(/status = 404/);
    expect(rules[assets]).not.toMatch(/force\s*=\s*true/);
    expect(existsSync('public/404.html')).toBe(true);
  });
});
