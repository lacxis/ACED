import { describe, expect, it } from 'vitest';
import { byPlace, lateChoices, rollCount, stillLate } from './day';
import { toIcs } from './ics';

describe('running late', () => {
  it('offers times on the next five minutes, and none past the end of the day', () => {
    expect(lateChoices(8 * 60 + 3, 17 * 60)).toEqual(['08:20', '08:35', '09:05']);
    expect(lateChoices(16 * 60 + 40, 17 * 60)).toEqual(['16:55']);
  });
  it('explains an absence until the time given has passed', () => {
    expect([stillLate({ at: 1, eta: '09:10' }, 550), stillLate({ at: 1, eta: '09:10' }, 551), stillLate({ at: 1 }, 900), stillLate(null, 1)]).toEqual([true, false, true, false]);
  });
});
describe('byPlace', () => {
  it('sorts by name, tells two people with one name apart, and leaves out anyone archived', () => {
    const p = (uid: string, firstName: string, lastName: string, archived = false) => ({ uid, firstName, lastName, archived });
    const r = byPlace({ a: 'office', b: 'office', c: 'home', d: 'office', x: 'office' }, [p('a', 'Tobi', 'Ade'), p('b', 'Ada', 'Obi'), p('c', 'Tobi', 'Eze'), p('d', 'Old', 'One', true)]);
    expect(r.office.map((x) => x.name)).toEqual(['Ada', 'Tobi A']); expect(r.home.map((x) => x.name)).toEqual(['Tobi E']); expect(r.client).toEqual([]);
  });
});
describe('rollCount', () => {
  it('counts the people clocked in, plus anyone else who answers', () => {
    expect(rollCount({ a: { in: true, status: 'safe' }, b: { in: true }, c: { in: false }, d: { status: 'safe' }, e: { in: false, status: 'out' } })).toEqual({ of: 4, safe: 2, out: 1, waiting: ['b'], maybe: ['c'] });
    expect(rollCount(undefined)).toMatchObject({ of: 0, waiting: [] });
  });
});
describe('toIcs', () => {
  it('escapes names, folds long lines by character, and ends every line the way calendars expect', () => {
    const ics = toIcs('ACED leave', [{ id: '1', title: `Ọláyínká; Obi, ${'é'.repeat(60)}\nBEGIN:VEVENT`, start: '2026-12-31', end: '2026-12-31', show: 'free' }], new Date('2026-12-21T08:00:00.123Z'));
    expect(ics).toContain('DTEND;VALUE=DATE:20270101'); expect(ics).toContain('DTSTAMP:20261221T080000Z'); expect(ics).toContain('Ọláyínká\\; Obi\\, ');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75 && !l.includes('\n'))).toBe(true);
    expect(ics.split('\r\n').filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
  });
});
