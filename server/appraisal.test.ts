import { scoreAppraisal } from '../src/domain/appraisal-score';
import { describe, it, expect } from 'vitest';
import { memoryStore } from './lib/store.memory';
import { ApiError } from './lib/errors';
import { appraisal } from './appraisal';
import { applyAppraisalPatch } from '../src/domain/appraisal';
import type { Caller } from './lib/caller';
import type { Appraisal } from '../src/types';

const NOW = new Date('2026-12-21T09:00:00Z');
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as ApiError).code; } return 'none'; };
const C = (uid: string, roles: object): Caller => ({ uid, roles: { employee: true, ...roles } as any, name: uid });
const EMP = C('emp', {}), PM = C('pm', {}), MGR = C('mgr', { manager: true }), HR = C('hr1', { hr: true });
const EXEC = C('exec', { executive: true }), ADMIN = C('adm', { admin: true });

const appr = (over: Partial<Appraisal> = {}): Appraisal => ({
  id: 'q4', uid: 'emp', cycleName: 'Q4 2026', period: '', stage: 'employee', pmUid: 'pm', lineManagerUid: 'mgr',
  kpis: [{ kra: 'K', kpi: 'P', target: 'T' }],
  qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1' }] }],
  createdAt: '2026-12-01', ...over,
});
const mk = (a: Appraisal = appr(), roles: object = {}) => memoryStore({
  usersPublic: { emp: { reportingManager: 'mgr' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' }, hr1: { firstName: 'H' }, exec: {}, adm: {} },
  roles: { emp: { employee: true }, ...roles },
  appraisals: { emp: { q4: a } },
}, NOW);
const stored = (s: any) => s.dump().appraisals.emp.q4 as Appraisal;

describe('applyAppraisalPatch', () => {
  it('employee cannot write manager scores', () => {
    const c = appr();
    expect(() => applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], manager: 5 }] }, 'employee')).toThrow(/field_not_allowed/);
    expect(() => applyAppraisalPatch(c, { qualitative: [{ ...c.qualitative[0], items: [{ item: 'i1', manager: 4 }] }] }, 'employee')).toThrow(/field_not_allowed/);
    expect(() => applyAppraisalPatch(c, { strengths: ['x'] }, 'employee')).toThrow(/field_not_allowed/);
    expect(applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], staff: 4 }], position: 'Dev' }, 'employee').kpis[0].staff).toBe(4);
  });
  it('kpi text is not patchable', () => {
    const c = appr();
    for (const role of ['employee', 'pm', 'manager', 'hr'] as const) {
      expect(() => applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], target: 'easy' }] }, role)).toThrow(/field_not_allowed/);
    }
    expect(() => applyAppraisalPatch(c, { stage: 'complete' }, 'hr')).toThrow(/field_not_allowed/);
    expect(() => applyAppraisalPatch(c, { pmUid: 'me' }, 'employee')).toThrow(/field_not_allowed/);
  });
  it('pm writes only pm scores', () => {
    const c = appr();
    expect(applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], pm: 3 }] }, 'pm').kpis[0].pm).toBe(3);
    expect(() => applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], staff: 3 }] }, 'pm')).toThrow(/field_not_allowed/);
  });
  it('rejects out-of-range scores', () => {
    const c = appr();
    expect(() => applyAppraisalPatch(c, { kpis: [{ ...c.kpis[0], staff: 9 }] }, 'employee')).toThrow(/bad_request/);
  });
});

describe('appraisal server', () => {
  it('nobody edits after advancing', async () => {
    const s = mk(appr({ stage: 'pm' }));
    expect(await code(appraisal(s, EMP, { action: 'save', uid: 'emp', id: 'q4', patch: { position: 'x' } }))).toBe('stage_mismatch');
    expect(stored(s).position).toBeUndefined();
  });
  it('unrelated people and admin are forbidden', async () => {
    const s = mk();
    const inp = { action: 'save', uid: 'emp', id: 'q4', patch: { position: 'x' } } as const;
    expect(await code(appraisal(s, C('rando', {}), inp))).toBe('forbidden');
    expect(await code(appraisal(s, ADMIN, inp))).toBe('forbidden');
  });
  it('employee advance moves to pm and stamps the time', async () => {
    const s = mk();
    const r = await appraisal(s, EMP, { action: 'advance', uid: 'emp', id: 'q4', patch: { position: 'Dev', kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 4 }] } });
    expect(r.stage).toBe('pm');
    expect(stored(s)).toMatchObject({ stage: 'pm', position: 'Dev', submittedEmployeeAt: '2026-12-21' });
    expect(Object.values((s.dump() as any).audit)).toHaveLength(1);
  });
  it('employee cannot reach a stage by claiming it in the patch', async () => {
    const s = mk();
    expect(await code(appraisal(s, EMP, { action: 'save', uid: 'emp', id: 'q4', patch: { stage: 'complete' } }))).toBe('field_not_allowed');
    expect(stored(s).stage).toBe('employee');
  });
  it('line manager writes manager scores and hands the result to the employee (phase 5)', async () => {
    const s = mk(appr({ stage: 'manager' }));
    const r = await appraisal(s, MGR, { action: 'advance', uid: 'emp', id: 'q4', patch: { strengths: ['good'], lineManagerRecommendation: 'ok', kpis: [{ kra: 'K', kpi: 'P', target: 'T', manager: 5 }] } });
    expect(r.stage).toBe('acknowledge');
    expect(stored(s).kpis[0].manager).toBe(5);
  });
  it('hr final sets grade from percent', async () => {
    const s = mk(appr({ stage: 'hr' }));
    const inp = { action: 'advance', uid: 'emp', id: 'q4', patch: { finalScore: 92, hrSignOff: 'signed' } } as const;
    expect(await code(appraisal(s, HR, { ...inp, patch: { ...inp.patch, finalGrade: 'D' } as any }))).toBe('field_not_allowed');
    const r = await appraisal(s, HR, inp);
    expect(r.stage).toBe('complete');
    expect(stored(s)).toMatchObject({ stage: 'complete', finalScore: 92, finalGrade: 'A', hrSignOff: 'signed', completedAt: '2026-12-21' });
  });
  it('hr with no score falls back to the provisional percent', async () => {
    const a = appr({ stage: 'hr', kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 5, pm: 5, manager: 5 }] });
    const s = mk(a);
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} });
    expect(stored(s)).toMatchObject({ finalScore: 100, finalGrade: 'A+' });
  });
  it('HR appraisee is signed off by executive, not HR', async () => {
    const s = mk(appr({ stage: 'hr' }), { emp: { employee: true, hr: true } });
    const inp = { action: 'advance', uid: 'emp', id: 'q4', patch: { finalScore: 80 } } as const;
    expect(await code(appraisal(s, HR, inp))).toBe('stage_mismatch');
    expect((await appraisal(s, EXEC, inp)).stage).toBe('complete');
  });
  it('a complete appraisal is locked', async () => {
    const s = mk(appr({ stage: 'complete' }));
    for (const who of [EMP, PM, MGR, HR, EXEC]) {
      expect(await code(appraisal(s, who, { action: 'save', uid: 'emp', id: 'q4', patch: { finalScore: 1 } }))).toBe('stage_mismatch');
    }
  });
  it('missing appraisal is not_found', async () => {
    expect(await code(appraisal(mk(), EMP, { action: 'save', uid: 'emp', id: 'nope', patch: {} }))).toBe('not_found');
  });
  it('skips pm when there is none', async () => {
    const s = mk(appr({ pmUid: undefined }));
    expect((await appraisal(s, EMP, { action: 'advance', uid: 'emp', id: 'q4', patch: {} })).stage).toBe('manager');
  });
});

describe('appraisal self-action', () => {
  const patch = { finalScore: 100, hrSignOff: 'me' };
  it('employee with active HR cover cannot sign off their own appraisal', async () => {
    const s = mk(appr({ stage: 'hr' }));
    const cover = C('emp', { hr: true });
    expect(await code(appraisal(s, cover, { action: 'advance', uid: 'emp', id: 'q4', patch }))).toBe('stage_mismatch');
    expect(stored(s).stage).toBe('hr');
  });
  it('appraisee who is HR and executive cannot sign off their own appraisal', async () => {
    const s = mk(appr({ stage: 'hr' }), { emp: { employee: true, hr: true } });
    expect(await code(appraisal(s, C('emp', { hr: true, executive: true }), { action: 'advance', uid: 'emp', id: 'q4', patch }))).toBe('stage_mismatch');
  });
  it('appraisee who is their own line manager cannot act at the manager stage', async () => {
    const s = mk(appr({ stage: 'manager', lineManagerUid: 'emp' }));
    expect(await code(appraisal(s, EMP, { action: 'advance', uid: 'emp', id: 'q4', patch: { strengths: ['x'] } }))).toBe('stage_mismatch');
  });
  it('appraisee who is their own pm cannot act at the pm stage', async () => {
    const s = mk(appr({ stage: 'pm', pmUid: 'emp' }));
    expect(await code(appraisal(s, EMP, { action: 'advance', uid: 'emp', id: 'q4', patch: {} }))).toBe('stage_mismatch');
  });
  it('create rejects pmUid equal to the employee', async () => {
    const s = memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, hr1: { firstName: 'H' } } }, NOW);
    expect(await code(appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'n', pmUid: 'emp' }) }))).toBe('bad_request');
  });
  it('create still works when reportingManager is the employee', async () => {
    const s = memoryStore({ usersPublic: { emp: { reportingManager: 'emp' }, hr1: { firstName: 'H' } } }, NOW);
    await appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'n', pmUid: undefined }) });
    expect((s.dump() as any).appraisals.emp.n.lineManagerUid).toBe('emp');
  });
  it('legacy appraisal missing kpis and qualitative does not crash', async () => {
    const legacy = { ...appr(), kpis: undefined, qualitative: undefined } as any;
    const s = mk(legacy);
    expect(await code(appraisal(s, EMP, { action: 'save', uid: 'emp', id: 'q4', patch: { position: 'x' } }))).toBe('none');
    const s2 = mk({ ...legacy, stage: 'hr' });
    expect(await code(appraisal(s2, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} }))).toBe('none');
    expect(await code(appraisal(mk(legacy), EMP, { action: 'save', uid: 'emp', id: 'q4', patch: { kpis: [{}] } as any }))).toBe('field_not_allowed');
  });
});

describe('appraisal create', () => {
  const draft = appr({ id: 'new', stage: 'complete', pmUid: 'pm', lineManagerUid: 'someone-else', finalScore: 100, kpis: [{ kra: 'K', kpi: 'P', target: 'T', manager: 5 } as any] });
  const mkEmpty = () => memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' }, hr1: { firstName: 'H' } } }, NOW);
  it('create is HR only', async () => {
    const s = mkEmpty();
    for (const who of [EMP, MGR, ADMIN, EXEC]) {
      expect(await code(appraisal(s, who, { action: 'create', appraisal: draft }))).toBe('forbidden');
    }
    expect((s.dump() as any).appraisals).toBeUndefined();
  });
  it('create stores a clean employee-stage appraisal and the pm index', async () => {
    const s = mkEmpty();
    await appraisal(s, HR, { action: 'create', appraisal: draft });
    const d = s.dump() as any;
    expect(d.appraisals.emp.new).toMatchObject({ stage: 'employee', lineManagerUid: 'mgr', hrUid: 'hr1', pmUid: 'pm', createdAt: '2026-12-21' });
    expect(d.appraisals.emp.new.finalScore).toBeUndefined();
    expect(d.appraisals.emp.new.kpis[0].manager).toBeUndefined();
    expect(d.appraisals.emp.new.qualitative).toHaveLength(5);
    expect(d.appraisalIndex.pm.emp).toBe('new');
  });
  it('create twice conflicts', async () => {
    const s = mkEmpty();
    await appraisal(s, HR, { action: 'create', appraisal: draft });
    expect(await code(appraisal(s, HR, { action: 'create', appraisal: draft }))).toBe('conflict');
  });
  it('create for an unknown employee is not_found', async () => {
    expect(await code(appraisal(mkEmpty(), HR, { action: 'create', appraisal: { ...draft, uid: 'ghost' } }))).toBe('not_found');
  });
});

describe('HR covers a stage whose assignee is archived or missing', () => {
  const audits = (s: any) => Object.values(s.dump().audit ?? {}) as any[];
  const adv = (patch: Partial<Appraisal> = {}) => ({ action: 'advance', uid: 'emp', id: 'q4', patch }) as const;

  it('HR acts as project manager when the PM is archived; audited with coveredFor', async () => {
    const s = mk(appr({ stage: 'pm' }));
    expect(await code(appraisal(s, HR, adv()))).toBe('stage_mismatch'); // PM active: not HR's turn
    await s.update({ 'usersPublic/pm/archived': true });
    const kpis = [{ ...appr().kpis[0], pm: 4 }];
    expect(await appraisal(s, HR, { action: 'save', uid: 'emp', id: 'q4', patch: { kpis } })).toEqual({ id: 'q4', stage: 'pm' });
    expect(audits(s)[0]).toMatchObject({ actor: 'hr1', action: 'appraisal.saved', detail: { coveredFor: 'pm', coveredUid: 'pm' } });
    expect(await appraisal(s, HR, adv({ kpis }))).toEqual({ id: 'q4', stage: 'manager' });
    expect(stored(s).kpis[0].pm).toBe(4);
    const a = audits(s).find((x) => x.action === 'appraisal.pm_submitted');
    expect(a.detail).toMatchObject({ coveredFor: 'pm', coveredUid: 'pm', stage: 'manager' });
  });
  it('HR acts as line manager when the manager is deleted or the stage has no manager', async () => {
    const s = mk(appr({ stage: 'manager' }));
    await s.update({ 'usersPublic/mgr': null });
    expect(await appraisal(s, HR, adv({ strengths: ['steady'] }))).toEqual({ id: 'q4', stage: 'acknowledge' });
    expect(stored(s).strengths).toEqual(['steady']);
    const s2 = mk(appr({ stage: 'manager', lineManagerUid: undefined }));
    expect(await appraisal(s2, HR, adv())).toEqual({ id: 'q4', stage: 'acknowledge' });
    expect(audits(s2)[0].detail.coveredFor).toBe('manager');
  });
  it('cover writes only that role\'s fields', async () => {
    const s = mk(appr({ stage: 'pm' }));
    await s.update({ 'usersPublic/pm/archived': true });
    expect(await code(appraisal(s, HR, adv({ strengths: ['x'] })))).toBe('field_not_allowed');
    expect(await code(appraisal(s, HR, adv({ finalScore: 90 })))).toBe('field_not_allowed');
  });
  it('nobody covers their own appraisal, and non-HR never covers', async () => {
    const s = memoryStore({
      usersPublic: { hr1: { reportingManager: 'gone' }, gone: { archived: true }, adm: {}, mgr: {} },
      roles: { hr1: { employee: true, hr: true } },
      appraisals: { hr1: { q4: appr({ uid: 'hr1', stage: 'manager', lineManagerUid: 'gone' }) } },
    }, NOW);
    expect(await code(appraisal(s, HR, { action: 'advance', uid: 'hr1', id: 'q4', patch: {} }))).toBe('stage_mismatch');
    const s2 = mk(appr({ stage: 'manager' }));
    await s2.update({ 'usersPublic/mgr/archived': true });
    for (const who of [ADMIN, EXEC, PM]) {
      expect(await code(appraisal(s2, who, adv()))).not.toBe('none');
    }
    expect(stored(s2).stage).toBe('manager');
  });
});

describe('phase 5 scoring on the server', () => {
  const threes = () => appr({ stage: 'hr', kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 3, pm: 3, manager: 3 }],
    qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', staff: 3, manager: 3 }] }] });
  it('with no formula, all 3s sign off at 80%, B+ by the form\'s key', async () => {
    const s = mk(threes());
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} });
    expect(stored(s)).toMatchObject({ finalScore: 80, finalGrade: 'B+' });
  });
  it('the quarter\'s own formula is used when it has one', async () => {
    const a = appr({ stage: 'hr', kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 5, pm: 4, manager: 3 }],
      qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', staff: 5, manager: 5 }] }] });
    const s = mk(a);
    await s.update({ 'appraisalCycles/q4': { name: 'Q4 2026', formula: { weights: [{ section: 'kpi', rater: 'manager', pct: 50 }, { section: 'qual', rater: 'manager', pct: 50 }] } } });
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} });
    expect(stored(s)).toMatchObject({ finalScore: 90, finalGrade: 'A' }); // (80 + 100) / 2
  });
  it('HR sets the formula; it is checked, stored and audited; nobody else may', async () => {
    const s = mk();
    const formula = { weights: [{ section: 'kpi', rater: 'manager', pct: 70 }, { section: 'qual', rater: 'manager', pct: 30 }] };
    expect(await code(appraisal(s, ADMIN, { action: 'formula', formula } as any))).toBe('forbidden');
    expect(await code(appraisal(s, MGR, { action: 'formula', formula } as any))).toBe('forbidden');
    expect(await code(appraisal(s, HR, { action: 'formula', formula: { weights: [{ section: 'kpi', rater: 'manager', pct: 70 }] } } as any))).toBe('bad_request');
    await appraisal(s, HR, { action: 'formula', formula } as any);
    const d = s.dump() as any;
    expect(d.appraisalFormula).toMatchObject({ ...formula, setBy: 'hr1', setAt: '2026-12-21' });
    expect(JSON.stringify(d.audit)).toContain('appraisal.formula_set');
  });
  it('HR clears the formula with null, back to provisional', async () => {
    const s = mk();
    await s.update({ appraisalFormula: { weights: [{ section: 'kpi', rater: 'manager', pct: 100 }] } });
    await appraisal(s, HR, { action: 'formula', formula: null } as any);
    expect((s.dump() as any).appraisalFormula ?? null).toBeNull();
  });
});

describe('phase 5 quarters', () => {
  const W = { weights: [{ section: 'kpi', rater: 'manager', pct: 50 }, { section: 'qual', rater: 'manager', pct: 50 }] };
  const mkQ = () => memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' }, hr1: { firstName: 'H' } } }, NOW);
  const cyc = { id: '2027-q1', name: 'Q1 2027', period: 'January to March 2027', due: { employee: '2027-01-15', pm: '2027-01-29', manager: '2027-02-12', hr: '2027-02-26' } };
  it('HR starts a quarter: dates checked, today\'s formula copied, audited; once only; nobody else', async () => {
    const s = mkQ();
    await s.update({ appraisalFormula: { ...W, setBy: 'hr1', setAt: '2026-12-20' } });
    expect(await code(appraisal(s, MGR, { action: 'startCycle', cycle: cyc } as any))).toBe('forbidden');
    expect(await code(appraisal(s, HR, { action: 'startCycle', cycle: { ...cyc, due: { ...cyc.due, manager: '2027-01-01' } } } as any))).toBe('bad_request');
    await appraisal(s, HR, { action: 'startCycle', cycle: cyc } as any);
    const d = s.dump() as any;
    expect(d.appraisalCycles['2027-q1']).toMatchObject({ name: 'Q1 2027', due: cyc.due, formula: W, startedBy: 'hr1', startedAt: '2026-12-21' });
    expect(JSON.stringify(d.audit)).toContain('appraisal.cycle_started');
    expect(await code(appraisal(s, HR, { action: 'startCycle', cycle: cyc } as any))).toBe('conflict');
  });
  it('an appraisal created with no quarter record makes one, with 2 weeks a stage and no formula', async () => {
    const s = mkQ();
    await appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'q9', kpis: [{ kra: 'K', kpi: 'P', target: 'T' }] }) });
    expect((s.dump() as any).appraisalCycles.q9.formula ?? null).toBeNull(); // the database keeps no empty values
    expect((s.dump() as any).appraisalCycles.q9).toMatchObject({ name: 'Q4 2026', due: { employee: '2027-01-04', pm: '2027-01-18', manager: '2027-02-01', hr: '2027-02-15' } });
  });
  it('last quarter\'s drafted goals fill section 2 when HR gives none', async () => {
    const s = mkQ();
    await s.update({ 'appraisals/emp/q3': { ...appr({ id: 'q3', stage: 'complete', createdAt: '2026-07-01' }), nextGoals: [{ kra: 'Grow', kpi: 'Two clients', target: 'By March' }] } });
    await appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'q4b', kpis: [] }) });
    expect((s.dump() as any).appraisals.emp.q4b.kpis).toEqual([{ kra: 'Grow', kpi: 'Two clients', target: 'By March' }]);
    expect(await code(appraisal(mkQ(), HR, { action: 'create', appraisal: appr({ id: 'q4c', kpis: [] }) }))).toBe('bad_request');
  });
  it('the line manager drafts next quarter\'s goals at their stage, and nobody else', () => {
    const c = appr({ stage: 'manager' });
    const goals = [{ kra: 'Grow', kpi: 'Two clients', target: 'By March' }];
    expect(applyAppraisalPatch(c, { nextGoals: goals } as any, 'manager').nextGoals).toEqual(goals);
    expect(() => applyAppraisalPatch(c, { nextGoals: goals } as any, 'employee')).toThrow(/field_not_allowed/);
    expect(() => applyAppraisalPatch(c, { nextGoals: [{ kra: 1 }] } as any, 'manager')).toThrow(/bad_request/);
  });
  it('HR applies the formula once to an open quarter: unfinished ones use it, finished ones keep their result', async () => {
    const s = mkQ();
    await s.update({
      appraisalCycles: { q4: { name: 'Q4 2026', formula: null, due: cyc.due } },
      appraisals: {
        emp: { q4: appr({ stage: 'hr', kpis: [{ kra: 'K', kpi: 'P', target: 'T', manager: 3 }], qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', manager: 5 }] }] }) },
        pm: { q4: appr({ uid: 'pm', stage: 'complete', finalScore: 70, finalGrade: 'B', lineManagerUid: 'mgr' }) },
      },
    });
    expect(await code(appraisal(s, HR, { action: 'applyFormula', cycleId: 'q4' } as any))).toBe('bad_request'); // no formula saved yet
    await s.update({ appraisalFormula: { ...W, setBy: 'hr1', setAt: '2026-12-20' } });
    expect(await code(appraisal(s, MGR, { action: 'applyFormula', cycleId: 'q4' } as any))).toBe('forbidden');
    expect(await appraisal(s, HR, { action: 'applyFormula', cycleId: 'q4' } as any)).toEqual({ ok: true, unfinished: 1 });
    expect(await code(appraisal(s, HR, { action: 'applyFormula', cycleId: 'q4' } as any))).toBe('conflict');
    const d = s.dump() as any;
    expect(d.appraisalCycles.q4).toMatchObject({ formula: W, formulaAppliedAt: '2026-12-21', formulaAppliedBy: 'hr1' });
    expect(d.appraisals.pm.q4).toMatchObject({ finalScore: 70, finalGrade: 'B' });
    expect(JSON.stringify(d.audit)).toContain('appraisal.formula_applied');
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} });
    expect((s.dump() as any).appraisals.emp.q4).toMatchObject({ finalScore: 90 }); // (80 + 100) / 2
  });
});

describe('phase 5 steps on the server', () => {
  const scored = (over: Partial<Appraisal> = {}) => appr({ kpis: [{ kra: 'K', kpi: 'P', target: 'T', staff: 5, pm: 3, manager: 3 }],
    qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', staff: 4, manager: 3 }] }], ...over });
  const audits = (s: any) => Object.values(s.dump().audit ?? {}).map((x: any) => x.action);
  it('the line manager submits: the employee gets the result with 5 working days to answer', async () => {
    const s = mk(scored({ stage: 'manager' }));
    expect((await appraisal(s, MGR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} })).stage).toBe('acknowledge');
    expect(stored(s)).toMatchObject({ stage: 'acknowledge', stageAt: '2026-12-21', dueBy: '2026-12-29' }); // 25 Dec is a default holiday
  });
  it('only the employee answers; "discuss" opens the talk; only their line manager records it', async () => {
    const s = mk(scored({ stage: 'acknowledge' }));
    expect(await code(appraisal(s, MGR, { action: 'respond', uid: 'emp', id: 'q4', answer: 'agree' } as any))).toBe('stage_mismatch');
    expect(await code(appraisal(s, HR, { action: 'respond', uid: 'emp', id: 'q4', answer: 'agree' } as any))).toBe('stage_mismatch');
    await appraisal(s, EMP, { action: 'respond', uid: 'emp', id: 'q4', answer: 'discuss', items: ['kpi:0'] } as any);
    expect(stored(s).stage).toBe('talk');
    expect(await code(appraisal(s, EMP, { action: 'talk', uid: 'emp', id: 'q4', outcome: 'kept', reason: 'x' } as any))).toBe('stage_mismatch');
    await appraisal(s, MGR, { action: 'talk', uid: 'emp', id: 'q4', outcome: 'changed', reason: 'Fair', kpis: [{ manager: 4 }] } as any);
    expect(stored(s)).toMatchObject({ stage: 'reply', talk: { changes: [{ ref: 'kpi:0', from: 3, to: 4 }] } });
    await appraisal(s, EMP, { action: 'reply', uid: 'emp', id: 'q4', answer: 'disagree', note: 'Still 5' } as any);
    expect(stored(s).stage).toBe('hr');
    expect(audits(s)).toEqual(expect.arrayContaining(['appraisal.responded', 'appraisal.talk_recorded', 'appraisal.replied']));
  });
  it('HR signs off: a different final percentage needs a reason, and so does a disagreement', async () => {
    const s = mk(scored({ stage: 'hr', reply: { answer: 'disagree', at: '2026-12-20' } }));
    // calculated: average of 5,3,3,4,3 = 3.6 → 86%
    expect(await code(appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: { finalScore: 90 } }))).toBe('bad_request');
    expect(await code(appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: { finalScore: 90, overrideReason: 'Client praise' } }))).toBe('bad_request');
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: { finalScore: 90, overrideReason: 'Client praise', disagreeReason: 'Talked it through' } });
    expect(stored(s)).toMatchObject({ stage: 'complete', finalScore: 90, finalGrade: 'A', calculated: { percent: 86, provisional: true }, overrideReason: 'Client praise' });
  });
  it('sign-off at the calculated percentage needs no reason', async () => {
    const s = mk(scored({ stage: 'hr' }));
    await appraisal(s, HR, { action: 'advance', uid: 'emp', id: 'q4', patch: {} });
    expect(stored(s)).toMatchObject({ stage: 'complete', finalScore: 86, calculated: { percent: 86 } });
  });
  it('the current owner sends it back with a note; HR extends once; both audited', async () => {
    const s = mk(scored({ stage: 'manager' }));
    expect(await code(appraisal(s, PM, { action: 'sendBack', uid: 'emp', id: 'q4', note: 'x' } as any))).toBe('stage_mismatch');
    await appraisal(s, MGR, { action: 'sendBack', uid: 'emp', id: 'q4', note: 'Score target 2' } as any);
    expect(stored(s).stage).toBe('pm');
    const s2 = mk(scored({ stage: 'talk', dueBy: '2026-12-30' }));
    expect(await code(appraisal(s2, MGR, { action: 'extend', uid: 'emp', id: 'q4' } as any))).toBe('forbidden');
    await appraisal(s2, HR, { action: 'extend', uid: 'emp', id: 'q4' } as any);
    expect(stored(s2)).toMatchObject({ dueBy: '2027-01-06', extended: true });
    expect([...audits(s), ...audits(s2)]).toEqual(expect.arrayContaining(['appraisal.sent_back', 'appraisal.extended']));
  });
  it('an employee who is HR never extends or signs their own', async () => {
    const s = mk(scored({ stage: 'talk', dueBy: '2026-12-30' }), { emp: { employee: true, hr: true } });
    expect(await code(appraisal(s, C('emp', { hr: true }), { action: 'extend', uid: 'emp', id: 'q4' } as any))).toBe('forbidden');
  });
  it('HR covers the talk when the line manager has left', async () => {
    const s = mk(scored({ stage: 'talk', dueBy: '2026-12-30' }));
    await s.update({ 'usersPublic/mgr/archived': true });
    await appraisal(s, HR, { action: 'talk', uid: 'emp', id: 'q4', outcome: 'kept', reason: 'Reviewed with the employee' } as any);
    expect(stored(s).stage).toBe('reply');
  });
});

describe('review fixes on the server', () => {
  const mkQ = () => memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' }, hr1: { firstName: 'H' } } }, NOW);
  it('carried goals come only from a finished appraisal', async () => {
    const s = mkQ();
    await s.update({ 'appraisals/emp/q3': { ...appr({ id: 'q3', stage: 'manager', createdAt: '2026-10-01' }), nextGoals: [{ kra: 'Draft', kpi: '', target: '' }] } });
    expect(await code(appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'q4z', kpis: [] }) }))).toBe('bad_request');
  });
  it('a quarter\'s due dates must be working days', async () => {
    const cyc = { id: '2027-q1', name: 'Q1 2027', due: { employee: '2027-01-16', pm: '2027-01-29', manager: '2027-02-12', hr: '2027-02-26' } }; // 16 Jan is a Saturday
    expect(await code(appraisal(mkQ(), HR, { action: 'startCycle', cycle: cyc } as any))).toBe('bad_request');
  });
  it('default due dates fall on working days', async () => {
    const s = mkQ();
    await appraisal(s, HR, { action: 'create', appraisal: appr({ id: 'q9', kpis: [{ kra: 'K', kpi: 'P', target: 'T' }] }) });
    expect((s.dump() as any).appraisalCycles.q9.due).toEqual({ employee: '2027-01-04', pm: '2027-01-18', manager: '2027-02-01', hr: '2027-02-15' });
    const s2 = memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, pm: { firstName: 'P' }, mgr: { firstName: 'M' } } }, new Date('2026-12-12T09:00:00Z')); // a Saturday start → +14 is Sat 26 Dec → Mon 28 Dec
    await appraisal(s2, HR, { action: 'create', appraisal: appr({ id: 'q8', kpis: [{ kra: 'K', kpi: 'P', target: 'T' }] }) });
    expect((s2.dump() as any).appraisalCycles.q8.due.employee).toBe('2026-12-28');
  });
});

describe('applying the weights re-asks those whose grade changed', () => {
  it('back to the employee with a due date; same grade, unanswered and finished ones untouched', async () => {
    const s = memoryStore({ usersPublic: { emp: { reportingManager: 'mgr' }, e2: { reportingManager: 'mgr' }, e3: { reportingManager: 'mgr' }, mgr: {}, hr1: {} } }, NOW);
    const scores = { kpis: [{ kra: 'K', kpi: 'P', target: 'T', manager: 1 }], qualitative: [{ key: 'integrity', title: 'Integrity', items: [{ item: 'i1', manager: 5 }] }] };
    const heavy = { weights: [{ section: 'kpi', rater: 'manager', pct: 90 }, { section: 'qual', rater: 'manager', pct: 10 }] };
    await s.update({
      appraisalCycles: { q4: { name: 'Q4 2026', formula: null, due: { employee: '2026-12-01', pm: '2026-12-08', manager: '2026-12-15', hr: '2027-01-15' } } },
      appraisalFormula: heavy,
      appraisals: {
        emp: { q4: appr({ stage: 'hr', ...scores, response: { answer: 'agree', at: '2026-12-18' } }) },
        e2: { q4: appr({ uid: 'e2', stage: 'hr', ...scores, response: { answer: 'none', at: '2026-12-18', auto: true } }) },
        e3: { q4: appr({ uid: 'e3', stage: 'complete', ...scores, finalScore: 70, finalGrade: 'B', response: { answer: 'agree', at: '2026-12-01' } }) },
      },
    } as any);
    const before = scoreAppraisal({ ...appr(), ...scores } as Appraisal, null)!, after = scoreAppraisal({ ...appr(), ...scores } as Appraisal, heavy as any)!;
    expect(before.grade).not.toBe(after.grade);
    expect(await appraisal(s, HR, { action: 'applyFormula', cycleId: 'q4' } as any)).toEqual({ ok: true, unfinished: 2, reasked: 1 });
    const d = s.dump() as any;
    expect(d.appraisals.emp.q4).toMatchObject({ stage: 'acknowledge', dueBy: '2026-12-29' });
    expect(d.appraisals.emp.q4.response).toBeUndefined();
    expect(d.appraisals.emp.q4.history.slice(-1)[0]).toMatchObject({ kind: 'formula', note: `${before.grade} ${before.percent}% → ${after.grade} ${after.percent}%` });
    expect(d.appraisals.e2.q4.stage).toBe('hr');
    expect(d.appraisals.e3.q4).toMatchObject({ stage: 'complete', finalScore: 70 });
    expect(Object.values(d.audit ?? {}).some((x: any) => x.action === 'appraisal.reasked')).toBe(true);
  });
});
