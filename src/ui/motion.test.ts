import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onceToday } from './motion';

describe('once a day', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } });
  });
  it('plays on the first open of each day only', () => {
    expect(onceToday('overview', '2027-01-04')).toBe(true);
    expect(onceToday('overview', '2027-01-04')).toBe(false);
    expect(onceToday('run', '2027-01-04')).toBe(true);
    expect(onceToday('overview', '2027-01-05')).toBe(true);
  });
  it('never plays when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => {} });
    expect(onceToday('overview', '2027-01-04')).toBe(false);
  });
});
