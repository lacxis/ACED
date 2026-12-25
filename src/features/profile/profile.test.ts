import { describe, expect, it, vi } from 'vitest';
vi.mock('@/firebase/config', () => ({ auth: {}, db: {} }));
import { certState } from './ProfilePage';
import { mondayOf } from './OfficeWeek';

describe('profile helpers', () => {
  it('says how long a certificate has left, warning inside three months', () => {
    expect(certState(undefined, '2027-01-04')).toEqual({ tone: 'in', text: 'No end date' });
    expect(certState('2027-03-01', '2027-01-04')).toEqual({ tone: 'late', text: 'Runs out in 56 days' });
    expect(certState('2027-01-05', '2027-01-04').text).toBe('Runs out in 1 day');
    expect(certState('2026-12-01', '2027-01-04').tone).toBe('out');
    expect(certState('2028-01-04', '2027-01-04').tone).toBe('in');
  });
  it('finds the Monday of any day', () => {
    expect(mondayOf('2027-01-04')).toBe('2027-01-04');
    expect(mondayOf('2027-01-10')).toBe('2027-01-04');
    expect(mondayOf('2027-01-08')).toBe('2027-01-04');
  });
});
