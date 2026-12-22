import type { Appraisal, AppraisalStage, RoleSet } from '../src/types';
import { businessDate } from '../src/domain/time';
import { isHR } from '../src/domain/permissions';
import {
  appraisalEditFlags, applyAppraisalPatch, gradeForPercent, hrCoverRole, nextAppraisalStage,
  qualitativeTemplate, type AppraisalRole,
} from '../src/domain/appraisal';
import { checkFormula, scoreAppraisal, type AppraisalFormula } from '../src/domain/appraisal-score';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';

export type AppraisalInput =
  | { action: 'create'; appraisal: Appraisal }
  | { action: 'save'; uid: string; id: string; patch: Partial<Appraisal> }
  | { action: 'advance'; uid: string; id: string; patch: Partial<Appraisal> }
  | { action: 'formula'; formula: AppraisalFormula | null };

export type AppraisalResult = { id: string; stage: AppraisalStage };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const str = (v: unknown): v is string => typeof v === 'string';
const optText = (v: unknown, max: number): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (!str(v) || v.length > max) throw new ApiError('bad_request');
  return v;
};

export async function appraisal(store: Store, caller: Caller, input: Extract<AppraisalInput, { action: 'formula' }>): Promise<{ ok: true }>;
export async function appraisal(store: Store, caller: Caller, input: Exclude<AppraisalInput, { action: 'formula' }>): Promise<AppraisalResult>;
export async function appraisal(store: Store, caller: Caller, input: AppraisalInput): Promise<AppraisalResult | { ok: true }>;
export async function appraisal(store: Store, caller: Caller, input: AppraisalInput): Promise<AppraisalResult | { ok: true }> {
  const a = input as { action?: string };
  if (a.action === 'create') return create(store, caller, input as Extract<AppraisalInput, { action: 'create' }>);
  if (a.action === 'formula') return setFormula(store, caller, (input as { formula?: unknown }).formula);
  if (a.action === 'save' || a.action === 'advance') return change(store, caller, input as Extract<AppraisalInput, { action: 'save' | 'advance' }>);
  throw new ApiError('bad_request');
}

async function create(store: Store, caller: Caller, inp: Extract<AppraisalInput, { action: 'create' }>): Promise<AppraisalResult> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  const src = inp.appraisal as Partial<Appraisal> | undefined;
  if (!src || typeof src !== 'object' || !str(src.id) || !ID_RE.test(src.id) || !str(src.uid) || !ID_RE.test(src.uid)) throw new ApiError('bad_request');
  if (!str(src.cycleName) || !src.cycleName.trim() || src.cycleName.length > 100) throw new ApiError('bad_request');
  if (!Array.isArray(src.kpis) || !src.kpis.length || src.kpis.length > 100) throw new ApiError('bad_request');
  const kpis = src.kpis.map((r) => {
    if (!r || !str(r.kra) || !str(r.kpi) || !str(r.target) || r.kra.length > 1000 || r.kpi.length > 1000 || r.target.length > 1000) throw new ApiError('bad_request');
    return { kra: r.kra, kpi: r.kpi, target: r.target };
  });
  const pub = await store.get<{ reportingManager?: string }>(`usersPublic/${src.uid}`);
  if (!pub) throw new ApiError('not_found');
  let pmUid: string | undefined;
  if (src.pmUid) {
    if (!str(src.pmUid) || !ID_RE.test(src.pmUid)) throw new ApiError('bad_request');
    if (!(await store.get(`usersPublic/${src.pmUid}`))) throw new ApiError('not_found');
    if (src.pmUid === src.uid) throw new ApiError('bad_request');
    pmUid = src.pmUid;
  }
  const position = optText(src.position, 200), qualification = optText(src.qualification, 200), yearsInPosition = optText(src.yearsInPosition, 50);
  const doc: Appraisal = {
    id: src.id, uid: src.uid, cycleName: src.cycleName.trim(), period: str(src.period) ? src.period.trim().slice(0, 100) : '',
    stage: 'employee',
    ...(pmUid ? { pmUid } : {}),
    ...(pub.reportingManager ? { lineManagerUid: pub.reportingManager } : {}),
    hrUid: caller.uid,
    ...(position ? { position } : {}), ...(qualification ? { qualification } : {}), ...(yearsInPosition ? { yearsInPosition } : {}),
    kpis, qualitative: qualitativeTemplate(), createdAt: businessDate(store.now()),
  };
  const path = `appraisals/${doc.uid}/${doc.id}`;
  const tx = await store.transaction<Appraisal>(path, (cur) => (cur === null ? doc : undefined));
  if (!tx.committed) throw new ApiError('conflict');
  await store.update({
    ...(pmUid ? { [`appraisalIndex/${pmUid}/${doc.uid}`]: doc.id } : {}),
    ...auditUpdate(store, caller.uid, 'appraisal.created', { uid: doc.uid, cycle: doc.id }),
  });
  return { id: doc.id, stage: 'employee' };
}

const SUBMIT_STAMP: Record<AppraisalRole, 'submittedEmployeeAt' | 'submittedPmAt' | 'submittedManagerAt' | 'completedAt'> = {
  employee: 'submittedEmployeeAt', pm: 'submittedPmAt', manager: 'submittedManagerAt', hr: 'completedAt',
};
const AUDIT: Record<AppraisalRole, string> = {
  employee: 'appraisal.employee_submitted', pm: 'appraisal.pm_submitted',
  manager: 'appraisal.manager_submitted', hr: 'appraisal.completed',
};

/**
 * Which role the caller holds for this appraisal at its current stage, or null.
 * `coveredFor` is set when HR acts for a project manager or line manager who is
 * archived or missing (`assigneeActive` false).
 */
function actingRole(
  cur: Appraisal, caller: Caller, appraiseeIsHr: boolean, assigneeActive: boolean,
): { role: AppraisalRole; coveredFor?: 'pm' | 'manager' } | null {
  const actor = { uid: caller.uid, isHr: isHR(caller.roles), isExecutive: !!caller.roles.executive };
  const f = appraisalEditFlags(cur, actor, appraiseeIsHr);
  if (f.employee) return { role: 'employee' };
  // Nobody acts as pm, manager or hr on their own appraisal (covers cover grants, self-reporting, HR+executive).
  if (caller.uid === cur.uid) return null;
  if (f.pm) return { role: 'pm' };
  if (f.manager) return { role: 'manager' };
  if (f.hr) return { role: 'hr' };
  const cover = hrCoverRole(cur, actor, () => assigneeActive);
  return cover ? { role: cover, coveredFor: cover } : null;
}

/**
 * HR's official scoring formula (phase 5). Checked to total 100, stored with who set it, and
 * audited. `null` clears it, so results go back to provisional. A quarter copies the formula
 * when it starts, so changing it here never rescores a finished appraisal.
 */
async function setFormula(store: Store, caller: Caller, formula: unknown): Promise<{ ok: true }> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  const f = formula === null ? null : checkFormula(formula);
  await store.update({
    appraisalFormula: f ? { ...f, setBy: caller.uid, setAt: businessDate(store.now()) } : null,
    ...auditUpdate(store, caller.uid, f ? 'appraisal.formula_set' : 'appraisal.formula_cleared', f ? { weights: f.weights } : {}),
  });
  return { ok: true };
}

/** Compute the stored result of a save/advance against the live appraisal. */
function compute(cur: Appraisal, role: AppraisalRole, patch: Partial<Appraisal>, advance: boolean, today: string, formula: AppraisalFormula | null = null): Appraisal {
  let next = applyAppraisalPatch(cur, patch, role);
  if (role === 'hr') {
    const wasSet = typeof patch.finalScore === 'number';
    if (advance || wasSet) {
      const percent = typeof next.finalScore === 'number' ? next.finalScore : (scoreAppraisal(next, formula)?.percent ?? 0);
      next = { ...next, finalScore: percent, finalGrade: gradeForPercent(percent) };
    }
  }
  if (advance) next = { ...next, stage: nextAppraisalStage(cur.stage, cur), [SUBMIT_STAMP[role]]: today };
  return next;
}

async function change(store: Store, caller: Caller, inp: Extract<AppraisalInput, { action: 'save' | 'advance' }>): Promise<AppraisalResult> {
  if (!str(inp.uid) || !ID_RE.test(inp.uid) || !str(inp.id) || !ID_RE.test(inp.id) || !inp.patch || typeof inp.patch !== 'object') {
    throw new ApiError('bad_request');
  }
  const advance = inp.action === 'advance';
  const path = `appraisals/${inp.uid}/${inp.id}`;
  const cur0 = await store.get<Appraisal>(path);
  if (!cur0) throw new ApiError('not_found');
  const roles = await store.get<RoleSet>(`roles/${inp.uid}`);
  const appraiseeIsHr = !!roles?.hr;
  const today = businessDate(store.now());
  // The quarter's own formula, copied when it started; none means provisional scoring.
  const formula = (await store.get<{ formula?: AppraisalFormula }>(`appraisalCycles/${inp.id}`))?.formula ?? null;
  const full0: Appraisal = { ...cur0, id: inp.id, uid: inp.uid };
  // The current stage's assignee (pm or line manager): still an active profile?
  const assignee = cur0.stage === 'pm' ? cur0.pmUid : cur0.stage === 'manager' ? cur0.lineManagerUid : undefined;
  const assigneeRow = assignee ? await store.get<{ archived?: boolean }>(`usersPublic/${assignee}`) : null;
  const assigneeActive = !!assigneeRow && assigneeRow.archived !== true;

  const acting = actingRole(full0, caller, appraiseeIsHr, assigneeActive);
  if (!acting) {
    const related = [full0.uid, full0.pmUid, full0.lineManagerUid].includes(caller.uid) || isHR(caller.roles) || !!caller.roles.executive;
    throw new ApiError(related ? 'stage_mismatch' : 'forbidden');
  }
  const { role, coveredFor } = acting;
  compute(full0, role, inp.patch, advance, today, formula); // throws field_not_allowed / bad_request

  const stage = cur0.stage;
  const tx = await store.transaction<Appraisal>(path, (cur) => {
    if (cur === null) return null;
    if (cur.stage !== stage) return undefined;
    try { return compute({ ...cur, id: inp.id, uid: inp.uid }, role, inp.patch, advance, today, formula); } catch { return undefined; }
  });
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || !tx.value) throw new ApiError('conflict');
  // HR acting for an archived or missing assignee is always audited, saves included.
  const cover = coveredFor ? { coveredFor, coveredUid: assignee ?? null } : {};
  if (advance) {
    await store.update(auditUpdate(store, caller.uid, AUDIT[role], { uid: inp.uid, cycle: inp.id, stage: tx.value.stage, ...cover }));
  } else if (coveredFor) {
    await store.update(auditUpdate(store, caller.uid, 'appraisal.saved', { uid: inp.uid, cycle: inp.id, stage: tx.value.stage, ...cover }));
  }
  return { id: inp.id, stage: tx.value.stage };
}
