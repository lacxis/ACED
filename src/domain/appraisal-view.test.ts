import { describe, it, expect } from 'vitest';
import { quarterRange, stageStep, gradeByQuarter, scoredCount, missingFor, refLabel } from './appraisal-view';
import type { Appraisal } from '@/types';

const ap = (over: Partial<Appraisal>): Appraisal => ({ id: 'q', uid: 'emp', cycleName: 'Q4 2026', period: '', stage: 'complete', createdAt: '2026-10-01', kpis: [], qualitative: [], ...over });

describe('appraisal view helpers', () => {
  it('a quarter name gives its days, up to today', () => {
    expect(quarterRange('Q4 2026', '2026-12-21')).toEqual({ from: '2026-10-01', to: '2026-12-21' });
    expect(quarterRange('Q3 2026', '2026-12-21')).toEqual({ from: '2026-07-01', to: '2026-09-30' });
    expect(quarterRange('Mid-year review', '2026-12-21')).toBeNull();
  });
  it('the dial has five stages: talk and reply sit with the result', () => {
    expect(['employee', 'pm', 'manager', 'acknowledge', 'talk', 'reply', 'hr', 'complete'].map((s) => stageStep(s as any))).toEqual([0, 1, 2, 3, 3, 3, 4, 5]);
  });
  it('grade by quarter: the last four, oldest first; open ones have no grade yet', () => {
    const list = [ap({ id: 'a', cycleName: 'Q1 2026', createdAt: '2026-04-01', finalScore: 84 }), ap({ id: 'b', cycleName: 'Q2 2026', createdAt: '2026-07-01', finalScore: 86 }),
      ap({ id: 'c', cycleName: 'Q3 2026', createdAt: '2026-10-01', finalScore: 91 }), ap({ id: 'd', cycleName: 'Q4 2026', createdAt: '2027-01-02', stage: 'manager' }), ap({ id: 'z', cycleName: 'Q4 2025', createdAt: '2026-01-02', finalScore: 70 })];
    expect(gradeByQuarter(list)).toEqual([
      { id: 'a', label: 'Q1', percent: 84, grade: 'B+', final: true }, { id: 'b', label: 'Q2', percent: 86, grade: 'B+', final: true },
      { id: 'c', label: 'Q3', percent: 91, grade: 'A', final: true }, { id: 'd', label: 'Q4', percent: null, grade: null, final: false },
    ]);
  });
  it('counts what is scored and what is left for one rater', () => {
    const a = ap({ kpis: [{ kra: 'K', kpi: '', target: '', staff: 3 }, { kra: 'L', kpi: '', target: '' }], qualitative: [{ key: 'q', title: 'Q', items: [{ item: 'i', staff: 2 }] }] });
    expect(scoredCount(a, 'staff')).toEqual({ done: 2, total: 3 });
    expect(missingFor(a, 'staff')).toBe(1);
    expect(missingFor(a, 'pm')).toBe(2); // the project manager scores key results only
  });
  it('names a score reference', () => {
    const a = ap({ kpis: [{ kra: 'Go-live support', kpi: '', target: '' }], qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'Is honest' }] }] });
    expect(refLabel(a, 'kpi:0')).toBe('Go-live support');
    expect(refLabel(a, 'qual:integrity:0')).toBe('Is honest');
  });
});

import { managerSpread } from './appraisal-view';
describe('how each manager scores', () => {
  const m = (uid: string, lm: string, score: number | undefined) => ap({ id: 'q4', uid, lineManagerUid: lm, kpis: [{ kra: 'K', kpi: '', target: '', manager: score }], qualitative: [] });
  it('each manager\'s average and spread against the company; too few to compare under 3', () => {
    const r = managerSpread([m('a', 'bola', 4), m('b', 'bola', 5), m('c', 'bola', 3), m('d', 'tunde', 2), m('e', 'tunde', 2), m('f', 'tunde', 2), m('g', 'halima', 5), m('h', 'halima', undefined)]);
    expect(r.company).toBeCloseTo(23 / 7, 5);
    expect(r.managers).toEqual([
      { uid: 'bola', scores: [4, 5, 3], average: 4, spread: 2, vsCompany: 0.7 },
      { uid: 'halima', scores: [5], average: 5, spread: 0, vsCompany: null },
      { uid: 'tunde', scores: [2, 2, 2], average: 2, spread: 0, vsCompany: -1.3 },
    ]);
  });
});

import { carriedGoals } from './appraisal-view';
describe('goals carried into the next quarter', () => {
  it('come from the latest finished appraisal that has them', () => {
    const g = (kra: string) => [{ kra, kpi: '', target: 'T' }];
    const list = [ap({ id: 'q2', createdAt: '2026-07-01', nextGoals: g('old') }), ap({ id: 'q3', createdAt: '2026-10-01', nextGoals: g('newest finished') }),
      ap({ id: 'q4', createdAt: '2027-01-01', stage: 'manager', nextGoals: g('draft, not finished') }), ap({ id: 'x', uid: 'other', createdAt: '2027-01-02', nextGoals: g('someone else') })];
    expect(carriedGoals(list, 'emp')).toEqual(g('newest finished'));
    expect(carriedGoals([], 'emp')).toEqual([]);
  });
});

import { quarterRoster } from './appraisal-view';
describe('everyone in a quarter', () => {
  it('started, ready with last quarter\'s goals, or needs their own form; archived and non-appraised left out', () => {
    const p = (uid: string, roles: object = { employee: true }, extra: object = {}) => ({ uid, firstName: uid, lastName: 'T', roles, ...extra } as any);
    const staff = [p('ada'), p('ben'), p('cy'), p('dan', { employee: true }, { archived: true }), p('eve', { admin: true })];
    const list = [ap({ id: 'q1-2027', uid: 'ada', stage: 'employee' }), ap({ id: 'q4', uid: 'ben', stage: 'complete', pmUid: 'cy', nextGoals: [{ kra: 'Grow', kpi: '', target: '' }] })];
    expect(quarterRoster(staff, list, 'q1-2027')).toEqual([
      { uid: 'ada', status: 'started' },
      { uid: 'ben', status: 'ready', goals: 1, pmUid: 'cy' },
      { uid: 'cy', status: 'form' },
    ]);
  });
});
