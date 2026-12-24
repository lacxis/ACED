import { describe, it, expect } from 'vitest';
import { keyPercent, scoreAppraisal, checkFormula, type AppraisalFormula } from './appraisal-score';
import { qualitativeTemplate } from './appraisal';
import type { Appraisal } from '@/types';

const base = (): Appraisal => ({
  id: '2026-Q4', uid: 'u1', cycleName: 'Q4 2026', period: '', stage: 'hr', createdAt: '2026-10-01',
  kpis: [{ kra: 'a', kpi: 'b', target: 'c' }, { kra: 'd', kpi: 'e', target: 'f' }],
  qualitative: qualitativeTemplate(),
});
const fill = (a: Appraisal, v: { staff?: number; pm?: number; manager?: number }): Appraisal => ({
  ...a,
  kpis: a.kpis.map((r) => ({ ...r, ...v })),
  qualitative: a.qualitative.map((s) => ({ ...s, items: s.items.map((it) => ({ ...it, staff: v.staff, manager: v.manager })) })),
});

describe('keyPercent: the form key, 0 to 5 into a percentage', () => {
  it('whole scores land on the key', () => {
    expect([0, 1, 2, 3, 4, 5].map(keyPercent)).toEqual([40, 50, 70, 80, 90, 100]);
  });
  it('averages fall on the straight line between', () => {
    expect(keyPercent(3.5)).toBe(85);
    expect(keyPercent(1.5)).toBe(60);
    expect(keyPercent(0.5)).toBe(45);
  });
});

describe('scoreAppraisal without a formula: provisional', () => {
  it('all 3s give 80%, B+ (the old straight division gave 60%, C)', () => {
    expect(scoreAppraisal(fill(base(), { staff: 3, pm: 3, manager: 3 }))).toEqual({ percent: 80, grade: 'B+', provisional: true });
  });
  it('all 5s give 100%, A+; nothing scored gives null', () => {
    expect(scoreAppraisal(fill(base(), { staff: 5, manager: 5 }))).toEqual({ percent: 100, grade: 'A+', provisional: true });
    expect(scoreAppraisal(base())).toBeNull();
  });
});

describe('scoreAppraisal with a formula', () => {
  const F: AppraisalFormula = { weights: [
    { section: 'kpi', rater: 'manager', pct: 50 },
    { section: 'kpi', rater: 'pm', pct: 20 },
    { section: 'qual', rater: 'manager', pct: 30 },
  ] };
  it('weights each rater and section after the key', () => {
    const a = fill(base(), { staff: 5, pm: 4, manager: 3 });
    // kpi manager 3 → 80, kpi pm 4 → 90, qual manager 3 → 80: 0.5*80 + 0.2*90 + 0.3*80 = 82
    expect(scoreAppraisal(a, F)).toEqual({ percent: 82, grade: 'B+', provisional: false });
  });
  it('a rater who is missing has their weight shared out over the others', () => {
    const a = fill(base(), { staff: 5, manager: 4 }); // no project manager scores
    // only kpi manager (50) and qual manager (30) remain: both 90
    expect(scoreAppraisal(a, F)).toEqual({ percent: 90, grade: 'A', provisional: false });
  });
  it('a formula with nothing scored yet gives null', () => {
    expect(scoreAppraisal(base(), F)).toBeNull();
  });
});

describe('checkFormula', () => {
  it('accepts weights that total 100 and returns them cleaned', () => {
    expect(checkFormula({ weights: [{ section: 'kpi', rater: 'manager', pct: 60 }, { section: 'qual', rater: 'manager', pct: 40 }] }))
      .toEqual({ weights: [{ section: 'kpi', rater: 'manager', pct: 60 }, { section: 'qual', rater: 'manager', pct: 40 }] });
  });
  it('refuses a total other than 100, a duplicate, a project manager on qualities, and junk', () => {
    const bad = [
      { weights: [{ section: 'kpi', rater: 'manager', pct: 60 }] },
      { weights: [{ section: 'kpi', rater: 'manager', pct: 50 }, { section: 'kpi', rater: 'manager', pct: 50 }] },
      { weights: [{ section: 'qual', rater: 'pm', pct: 100 }] },
      { weights: [{ section: 'kpi', rater: 'boss', pct: 100 }] },
      { weights: [{ section: 'kpi', rater: 'manager', pct: -10 }, { section: 'qual', rater: 'manager', pct: 110 }] },
      { weights: [] }, {}, null,
    ];
    for (const f of bad) expect(() => checkFormula(f)).toThrow();
  });
});
