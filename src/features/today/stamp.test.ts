import { beforeEach, describe, expect, it, vi } from 'vitest';
import { heldDays, noteHeld, stampFor } from './stamp';

describe('teaching the hold', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, clear: () => m.clear() });
  });
  it('remembers up to three different days, once each', () => {
    noteHeld('u1', '2027-01-04'); noteHeld('u1', '2027-01-04'); noteHeld('u1', '2027-01-05');
    expect(heldDays('u1')).toEqual(['2027-01-04', '2027-01-05']);
    noteHeld('u1', '2027-01-06'); noteHeld('u1', '2027-01-07');
    expect(heldDays('u1')).toHaveLength(3);
  });
  it('keeps people apart and survives rubbish in storage', () => {
    localStorage.setItem('aced-hold-days:u2', '{not json');
    expect(heldDays('u2')).toEqual([]);
    noteHeld('u1', '2027-01-04');
    expect(heldDays('u2')).toEqual([]);
  });
});

describe('the stamp', () => {
  it('says on time or late against the late line', () => {
    expect(stampFor('in', '08:05', { late: '08:45' })).toEqual({ top: 'In', value: '8:05', bottom: 'On time' });
    expect(stampFor('in', '08:46', { late: '08:45' }).bottom).toBe('Late');
    expect(stampFor('in', '08:45', { late: '08:45' }).bottom).toBe('On time');
  });
  it('gives the hours worked at clock-out', () => {
    expect(stampFor('out', '17:10', { late: '08:45', from: '08:05' })).toEqual({ top: 'Out', value: '5:10', bottom: '9 h 05 m' });
  });
});
