import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/schedule';
import { memoryStore } from './lib/store.memory';
import { expireCover, mondayDigest, teamWeek } from './digest';

type Rec = Record<string, unknown>;
const office = (clockIn = '08:00') => ({ clockIn, clockOut: '17:05', workLocation: 'office', source: 'self' });
const home = () => ({ clockIn: null, clockOut: null, declared: true, workLocation: 'home', source: 'self' });
/** A full week from a Monday: office Mon, Tue, Thu; home Wed, Fri (the default rules). `late` and `missing` are day numbers 0 to 4. */
function week(mon: string, late: number[] = [], missing: number[] = []): Record<string, Rec> {
  const out: Record<string, Rec> = {};
  for (let i = 0; i < 5; i++) {
    if (missing.includes(i)) continue;
    const d = `${mon.slice(0, 8)}${String(Number(mon.slice(8)) + i).padStart(2, '0')}`;
    out[d] = i === 2 || i === 4 ? home() : office(late.includes(i) ? '08:30' : '08:00');
  }
  return out;
}
const pub = (firstName: string, extra: object = {}) => ({ firstName, lastName: 'X', email: `${firstName.toLowerCase()}@acedconsulting.com`, ...extra });
const seed = () => ({
  settings: { attendance: DEFAULT_SETTINGS },
  usersPublic: { ade: pub('Ade', { reportingManager: 'bola' }), uche: pub('Uche', { reportingManager: 'bola' }), bola: pub('Bola', { reportingManager: 'dayo' }), femi: pub('Femi', { reportingManager: 'tunde' }), tunde: pub('Tunde'), dayo: pub('Dayo') },
  roles: { ade: { employee: true }, uche: { employee: true }, bola: { employee: true, manager: true }, femi: { employee: true }, tunde: { employee: true, manager: true }, dayo: { executive: true } },
  records: {
    ade: { '2026-12-01': office(), ...week('2026-12-07'), ...week('2026-12-14') },
    uche: { '2026-12-01': office(), ...week('2026-12-07', [0, 1]), ...week('2026-12-14', [0], [1]) },
    bola: { '2026-12-01': office(), ...week('2026-12-07'), ...week('2026-12-14') },
    femi: { '2026-12-01': office(), ...week('2026-12-07'), ...week('2026-12-14', [3]) },
    tunde: { '2026-12-01': office(), ...week('2026-12-07'), ...week('2026-12-14') },
  },
  leaves: { ade: { l1: { type: 'Annual', startDate: '2026-12-28', endDate: '2026-12-29', days: 2, status: 'approved' } }, uche: { l2: { type: 'Annual', startDate: '2027-01-04', endDate: '2027-01-04', days: 1, status: 'pending' }, l3: { type: 'Annual', startDate: '2026-12-22', endDate: '2026-12-23', days: 2, status: 'approved' } } },
  appraisals: { ade: { q4: { cycleName: 'Q4 2026', stage: 'complete' } }, uche: { q4: { cycleName: 'Q4 2026', stage: 'manager', lineManagerUid: 'dayo' } }, femi: { q3: { cycleName: 'Q3 2026', stage: 'complete' } } },
});
function mail() {
  const sent: { to: string; subject: string; html: string }[] = [];
  return { sent, opts: { baseUrl: 'https://x.test', domain: 'acedconsulting.com', send: async (m: { to: string; subject: string; html: string }) => { sent.push(m); } } };
}

describe('Monday email to executives', () => {
  it('last week in numbers, compared with the week before, and never a name', async () => {
    const m = mail(); const s = memoryStore(seed(), new Date('2026-12-21T06:00:00Z')); // Monday, 7 am Lagos
    expect(await mondayDigest(s, m.opts)).toEqual({ sent: 1 });
    const [e] = m.sent;
    // 5 people x 5 days = 25 due; Uche missed one office day.
    expect(e).toMatchObject({ to: 'dayo@acedconsulting.com', subject: 'ACED last week: 96% attendance' });
    for (const bit of ['A steady week, with 1 unexplained absence', 'Attendance, 14 to 18 Dec', 'Late arrivals', '2, no change', 'Unexplained absences', '1, 1 more', 'People away next week', 'Q4 2026 appraisals finished', '1 of 2', 'For you: 1 appraisal to score.', 'Names are left out on purpose']) expect(e.html).toContain(bit);
    for (const name of ['Ade', 'Uche', 'Bola', 'Femi', 'Tunde']) expect(e.html).not.toContain(name);
  });
  it('goes once, however often the schedule fires', async () => {
    const m = mail(); const s = memoryStore(seed(), new Date('2026-12-21T06:00:00Z'));
    await mondayDigest(s, m.opts); expect(await mondayDigest(s, m.opts)).toEqual({ sent: 0 });
    expect(m.sent).toHaveLength(1);
  });
});

describe('Friday email to line managers', () => {
  it('each manager gets their own team, with names, and nobody else’s', async () => {
    const m = mail(); const s = memoryStore(seed(), new Date('2026-12-18T17:00:00Z')); // Friday, 6 pm Lagos
    expect(await teamWeek(s, m.opts)).toEqual({ sent: 3 });
    const bola = m.sent.find((x) => x.to === 'bola@acedconsulting.com')!;
    expect(bola.subject).toBe('Your team this week: 90% attendance');
    for (const bit of ['1: Uche', 'Uche (22 to 23 Dec)', '1 leave request waiting for you.', 'Only your own team is in it.']) expect(bola.html).toContain(bit);
    expect(bola.html).not.toContain('Femi');
    const tunde = m.sent.find((x) => x.to === 'tunde@acedconsulting.com')!;
    expect(tunde.html).toContain('1: Femi');
    expect(tunde.html).not.toContain('Uche');
  });
});

describe('ended HR cover', () => {
  it('is removed and logged; cover still running stays', async () => {
    const now = new Date('2026-12-21T23:15:00Z');
    const s = memoryStore({ roleGrants: { kemi: { hr: { until: now.getTime() - 1 } }, sade: { hr: { until: now.getTime() + 864e5 } } } }, now);
    expect(await expireCover(s)).toEqual({ ended: ['kemi'] });
    const d = s.dump() as any;
    expect(d.roleGrants).toEqual({ sade: { hr: { until: now.getTime() + 864e5 } } });
    expect(Object.values(d.audit)).toEqual([expect.objectContaining({ actor: 'system', action: 'roles.coverEnded', detail: { uid: 'kemi', role: 'hr' } })]);
  });
});
