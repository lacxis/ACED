import { describe, expect, it } from 'vitest';
import { celebrations, expiresIn, yearsSince } from './people';

describe('celebrations', () => {
  it('finds birthdays and anniversaries on the day, with the years', () => {
    const rows = { a: { birthday: '01-04' }, b: { joined: '2023-01-04' }, c: { birthday: '05-05', joined: '2027-01-04' } };
    expect(celebrations(rows, '2027-01-04')).toEqual([{ uid: 'a', kind: 'birthday' }, { uid: 'b', kind: 'anniversary', years: 4 }]);
  });
  it('marks a 29 February birthday on the 28th in other years', () => {
    expect(celebrations({ a: { birthday: '02-29' } }, '2027-02-28')).toHaveLength(1);
    expect(celebrations({ a: { birthday: '02-29' } }, '2028-02-28')).toHaveLength(0);
  });
  it('counts whole years', () => {
    expect(yearsSince('2020-06-10', '2027-06-09')).toBe(6);
    expect(yearsSince('2020-06-10', '2027-06-10')).toBe(7);
  });
  it('knows when a certificate runs out in exactly n days', () => {
    expect(expiresIn('2027-04-04', '2027-01-04', 90)).toBe(true);
    expect(expiresIn('2027-02-03', '2027-01-04', 30)).toBe(true);
    expect(expiresIn('2027-02-04', '2027-01-04', 30)).toBe(false);
    expect(expiresIn(undefined, '2027-01-04', 30)).toBe(false);
  });
});

describe('leave labels', async () => {
  const { leaveLabel } = await import('./leave');
  it('adds "leave" only when the name lacks it', () => {
    expect(leaveLabel('Sick')).toBe('Sick leave');
    expect(leaveLabel('Maternity Leave')).toBe('Maternity Leave');
    expect(leaveLabel('Unpaid', true)).toBe('unpaid leave');
  });
});
