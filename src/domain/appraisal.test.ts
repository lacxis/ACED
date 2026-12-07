import { describe, it, expect } from 'vitest';
import {
  gradeForPercent, nextAppraisalStage, appraisalEditFlags, canActOnAppraisalNow,
  provisionalScore, kpiTotals, qualitativeTemplate,
} from './appraisal';
import type { Appraisal } from '@/types';

const base = (over: Partial<Appraisal> = {}): Appraisal => ({
  id: 'q4', uid: 'emp', cycleName: 'Q4 2026', period: '', stage: 'employee',
  pmUid: 'pm', lineManagerUid: 'mgr', kpis: [], qualitative: [], createdAt: '2026-12-01', ...over,
});
const actor = (uid: string, roles: { admin?: boolean; executive?: boolean } = {}) =>
  ({ uid, isAdmin: !!roles.admin, isExecutive: !!roles.executive });

describe('gradeForPercent', () => {
  it('maps percentages to the ACED grade bands', () => {
    expect(gradeForPercent(96)).toBe('A+');
    expect(gradeForPercent(95)).toBe('A+');
    expect(gradeForPercent(92)).toBe('A');
    expect(gradeForPercent(85)).toBe('B+');
    expect(gradeForPercent(74)).toBe('B');
    expect(gradeForPercent(60)).toBe('C');
    expect(gradeForPercent(49)).toBe('D');
  });
});

describe('nextAppraisalStage', () => {
  it('runs employee → pm → manager → hr → complete when all assignees exist', () => {
    const a = base();
    expect(nextAppraisalStage('employee', a)).toBe('pm');
    expect(nextAppraisalStage('pm', a)).toBe('manager');
    expect(nextAppraisalStage('manager', a)).toBe('hr');
    expect(nextAppraisalStage('hr', a)).toBe('complete');
  });
  it('skips the PM stage when there is no project manager', () => {
    const a = base({ pmUid: undefined });
    expect(nextAppraisalStage('employee', a)).toBe('manager');
  });
  it('goes straight to HR when there is no PM and no line manager', () => {
    const a = base({ pmUid: undefined, lineManagerUid: undefined });
    expect(nextAppraisalStage('employee', a)).toBe('hr');
    expect(nextAppraisalStage('pm', a)).toBe('hr');
  });
});

describe('appraisalEditFlags — role + stage gating', () => {
  it('lets only the employee edit at the employee stage', () => {
    const a = base({ stage: 'employee' });
    expect(appraisalEditFlags(a, actor('emp'), false).employee).toBe(true);
    expect(appraisalEditFlags(a, actor('pm'), false).pm).toBe(false);
    expect(appraisalEditFlags(a, actor('mgr'), false).manager).toBe(false);
  });
  it('lets only the PM edit at the pm stage', () => {
    const a = base({ stage: 'pm' });
    expect(appraisalEditFlags(a, actor('pm'), false).pm).toBe(true);
    expect(appraisalEditFlags(a, actor('emp'), false).employee).toBe(false);
  });
  it('a person who is BOTH pm and line manager acts at each stage in turn, never out of order', () => {
    const a = base({ pmUid: 'x', lineManagerUid: 'x' });
    const x = actor('x');
    // at pm stage: can act as pm, not yet as manager
    expect(appraisalEditFlags({ ...a, stage: 'pm' }, x, false)).toMatchObject({ pm: true, manager: false });
    // at manager stage: now acts as manager
    expect(appraisalEditFlags({ ...a, stage: 'manager' }, x, false)).toMatchObject({ pm: false, manager: true });
  });
  it('HR sign-off goes to an admin for a normal employee', () => {
    const a = base({ stage: 'hr' });
    expect(appraisalEditFlags(a, actor('hr', { admin: true }), false).hr).toBe(true);
    expect(appraisalEditFlags(a, actor('exec', { executive: true }), false).hr).toBe(false);
  });
  it('HR sign-off goes to an executive (not an admin) when the appraisee is an admin', () => {
    const a = base({ stage: 'hr' });
    expect(appraisalEditFlags(a, actor('exec', { executive: true }), true).hr).toBe(true);
    expect(appraisalEditFlags(a, actor('hr', { admin: true }), true).hr).toBe(false);
  });
});

describe('canActOnAppraisalNow — review queue', () => {
  it('surfaces a pm-stage item to the PM only', () => {
    const a = base({ stage: 'pm' });
    expect(canActOnAppraisalNow(a, actor('pm'), false)).toBe(true);
    expect(canActOnAppraisalNow(a, actor('mgr'), false)).toBe(false);
    expect(canActOnAppraisalNow(a, actor('hr', { admin: true }), false)).toBe(false);
  });
  it('never surfaces the employee self-fill stage in the review queue', () => {
    const a = base({ stage: 'employee' });
    expect(canActOnAppraisalNow(a, actor('emp'), false)).toBe(false);
  });
});

describe('scoring maths', () => {
  it('totals KPI ratings per rater', () => {
    const a = base({ kpis: [{ kra: 'a', kpi: '', target: '', staff: 4, pm: 3, manager: 5 }, { kra: 'b', kpi: '', target: '', staff: 2 }] });
    expect(kpiTotals(a)).toEqual({ staff: 6, pm: 3, manager: 5 });
  });
  it('provisional score averages all ratings into a percentage + grade', () => {
    const a = base({ kpis: [{ kra: 'a', kpi: '', target: '', staff: 5, pm: 5, manager: 5 }] });
    expect(provisionalScore(a)).toEqual({ percent: 100, grade: 'A+' });
    expect(provisionalScore(base())).toBeNull();
  });
  it('the qualitative template has the five standard ACED sections', () => {
    expect(qualitativeTemplate().map((s) => s.key)).toEqual(['integrity', 'quality', 'initiative', 'communication', 'discipline']);
  });
});
