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
  it('line manager writes manager scores and goes to hr', async () => {
    const s = mk(appr({ stage: 'manager' }));
    const r = await appraisal(s, MGR, { action: 'advance', uid: 'emp', id: 'q4', patch: { strengths: ['good'], lineManagerRecommendation: 'ok', kpis: [{ kra: 'K', kpi: 'P', target: 'T', manager: 5 }] } });
    expect(r.stage).toBe('hr');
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
