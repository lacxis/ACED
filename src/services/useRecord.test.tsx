// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

const cbs = vi.hoisted(() => ({}) as Record<string, (r: unknown) => void>);
vi.mock('@/services/db', () => ({
  subscribeRecord: (uid: string, date: string, cb: (r: unknown) => void) => { cbs[`${uid} ${date}`] = cb; return () => {}; },
}));
vi.mock('@/data/providers', () => ({}));

import { useRecord } from './hooks';

afterEach(cleanup);

it("a new day never shows the old day's record, even before the database answers", () => {
  const old = { clockIn: '08:00', clockOut: '17:00' };
  const seen: { date: string; loading: boolean; rec: unknown }[] = [];
  const { result, rerender } = renderHook(({ date }) => {
    const r = useRecord('u1', date);
    seen.push({ date, ...r });
    return r;
  }, { initialProps: { date: '2026-12-21' } });
  act(() => cbs['u1 2026-12-21'](old));
  expect(result.current).toEqual({ rec: old, loading: false });

  rerender({ date: '2026-12-22' }); // midnight passes with no signal: no answer for the new day
  expect(seen.filter((s) => s.date === '2026-12-22').every((s) => s.loading && s.rec === null)).toBe(true);

  act(() => cbs['u1 2026-12-22'](null));
  expect(result.current).toEqual({ rec: null, loading: false });
});
