import { describe, it, expect, vi, afterEach } from 'vitest';
import { sharedListener } from './shared';
import { LOAD_TIMEOUT_MS, SLOW_MESSAGE, type Resource } from './resource';
import { messageFor } from '@/services/api';

function fake<T>() {
  const h = { subs: 0, unsubs: 0, onData: (_v: T) => {}, onError: (_e: unknown) => {} };
  const subscribe = (d: (v: T) => void, e: (x: unknown) => void) => {
    h.subs++; h.onData = d; h.onError = e;
    return () => { h.unsubs++; };
  };
  return { h, subscribe };
}

describe('sharedListener', () => {
  afterEach(() => vi.useRealTimers());

  it('two subscribers share one listener', () => {
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    const a: Resource<number>[] = []; const b: Resource<number>[] = [];
    l.subscribe((r) => a.push(r)); l.subscribe((r) => b.push(r));
    expect(h.subs).toBe(1);
    h.onData(7);
    expect(a[a.length - 1]).toEqual({ status: 'ready', data: 7 });
    expect(b[b.length - 1]).toEqual({ status: 'ready', data: 7 });
    expect(l.current()).toEqual({ status: 'ready', data: 7 });
  });

  it('last unsubscribe tears down', () => {
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    const u1 = l.subscribe(() => {}); const u2 = l.subscribe(() => {});
    u1(); expect(h.unsubs).toBe(0);
    u2(); expect(h.unsubs).toBe(1);
    l.subscribe(() => {});
    expect(h.subs).toBe(2);
  });

  it('timeout gives error but late data recovers', () => {
    vi.useFakeTimers();
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    l.subscribe(() => {});
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS);
    const r = l.current();
    expect(r.status === 'error' && r.message).toBe(SLOW_MESSAGE);
    expect(h.unsubs).toBe(0);
    h.onData(3);
    expect(l.current()).toEqual({ status: 'ready', data: 3 });
  });

  it('permission denied becomes error state', () => {
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    l.subscribe(() => {});
    h.onError(Object.assign(new Error('permission_denied at /corrections'), { code: 'PERMISSION_DENIED' }));
    const r = l.current();
    expect(r.status).toBe('error');
    expect(r.status === 'error' && r.message).toBe(messageFor('forbidden'));
  });

  it('a subscriber that leaves during a synchronous answer stops the listener', () => {
    let subs = 0; let unsubs = 0; let fail: (e: unknown) => void = () => {};
    // First time: an error. On retry the answer is cached and comes inside subscribe(), before it returns.
    const subscribe = (d: (v: number) => void, e: (x: unknown) => void) => {
      subs++; fail = e;
      if (subs > 1) d(5);
      return () => { unsubs++; };
    };
    const l = sharedListener('k', subscribe);
    let leaveOnReady = false;
    const leave = l.subscribe((r) => { if (leaveOnReady && r.status === 'ready') leave(); });
    fail(new Error('boom'));
    const r = l.current();
    if (r.status !== 'error') throw new Error('expected error');
    leaveOnReady = true;
    r.retry();
    expect(subs).toBe(2);
    expect(unsubs).toBe(2); // the first listener (retry) and the second (left during its own answer)
  });

  it('leaving while still loading stops the listener and the slow timer', () => {
    vi.useFakeTimers();
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    const seen: Resource<number>[] = [];
    const leave = l.subscribe((r) => seen.push(r));
    leave();
    expect(h.unsubs).toBe(1);
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS * 2);
    expect(l.current()).toEqual({ status: 'loading' });
    expect(seen).toEqual([{ status: 'loading' }]);
    h.onData(9); // a late answer from the stopped listener is ignored
    expect(l.current()).toEqual({ status: 'loading' });
  });

  it('retry resubscribes', () => {
    const { h, subscribe } = fake<number>();
    const l = sharedListener('k', subscribe);
    l.subscribe(() => {});
    h.onError(new Error('boom'));
    const r = l.current();
    if (r.status !== 'error') throw new Error('expected error');
    r.retry();
    expect(h.unsubs).toBe(1);
    expect(h.subs).toBe(2);
    expect(l.current()).toEqual({ status: 'loading' });
    h.onData(1);
    expect(l.current()).toEqual({ status: 'ready', data: 1 });
  });
});
