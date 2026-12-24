import { describe, it, expect, vi, beforeEach } from 'vitest';

// Each onValue call is kept so a test can answer the profile and the roles in any order.
const h = vi.hoisted(() => ({ listeners: new Map<string, { ok: (s: { val: () => unknown }) => void; fail: (e: unknown) => void }>() }));

vi.mock('@/firebase/config', () => ({ db: {} }));
vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path: string) => path,
  onValue: (path: string, ok: (s: { val: () => unknown }) => void, fail: (e: unknown) => void) => {
    h.listeners.set(path, { ok, fail });
    return () => h.listeners.delete(path);
  },
  get: vi.fn(), set: vi.fn(), update: vi.fn(), push: vi.fn(), child: vi.fn(),
  query: vi.fn(), orderByChild: vi.fn(), orderByKey: vi.fn(), startAt: vi.fn(), endAt: vi.fn(),
  limitToLast: vi.fn(), limitToFirst: vi.fn(),
}));

import { subscribeMe } from './db';

const answer = (path: string, val: unknown) => h.listeners.get(path)!.ok({ val: () => val });
const row = { firstName: 'Grace', lastName: 'Obi', email: 'grace@acedconsulting.com', status: 'active' };

describe('subscribeMe', () => {
  beforeEach(() => h.listeners.clear());

  it('waits for the roles before saying who someone is, so HR is never shown as staff for a moment', () => {
    const cb = vi.fn();
    subscribeMe('u1', cb);
    answer('usersPublic/u1', row);
    expect(cb).not.toHaveBeenCalled();
    answer('roles/u1', { hr: true, employee: true });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0].roles).toMatchObject({ hr: true });
  });

  it('works whichever answer comes first', () => {
    const cb = vi.fn();
    subscribeMe('u1', cb);
    answer('roles/u1', { admin: true });
    expect(cb).not.toHaveBeenCalled();
    answer('usersPublic/u1', row);
    expect(cb.mock.lastCall![0].roles).toMatchObject({ admin: true });
  });

  it('someone with no roles yet still loads, with none', () => {
    const cb = vi.fn();
    subscribeMe('u1', cb);
    answer('usersPublic/u1', row);
    answer('roles/u1', null);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).not.toBeNull();
  });

  it('a roles read that fails does not leave the app loading forever', () => {
    const cb = vi.fn(); const onError = vi.fn();
    subscribeMe('u1', cb, onError);
    answer('usersPublic/u1', row);
    h.listeners.get('roles/u1')!.fail(new Error('permission_denied'));
    expect(onError).toHaveBeenCalled();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('no profile still reports null once both have answered', () => {
    const cb = vi.fn();
    subscribeMe('u1', cb);
    answer('usersPublic/u1', null);
    answer('roles/u1', null);
    expect(cb).toHaveBeenLastCalledWith(null);
  });
});
