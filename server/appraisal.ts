import type { Appraisal, AppraisalCycle, AppraisalStage, RoleSet } from '../src/types';
import { addDays } from '../src/domain/dates';
import { isWorkingDay } from '../src/domain/schedule';
import { carriedGoals } from '../src/domain/appraisal-view';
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
import { loadSettings } from './lib/settings';
import type { PushOpts } from './lib/push';
import type { MailOpts } from './lib/mail';
import { nudgeAppraisals, tell } from './appraisalDeadlines';
import { addWorkingDays, nextWorkingDay, reaskAfterFormula, extendDeadline, recordTalk, replyTo, respond, sendBack, stillDisagrees, REPLY_DAYS } from '../src/domain/appraisal-flow';
import type { AttendanceSettings } from '../src/types';

export type AppraisalInput =
  | { action: 'create'; appraisal: Appraisal }
  | { action: 'save'; uid: string; id: string; patch: Partial<Appraisal> }
  | { action: 'advance'; uid: string; id: string; patch: Partial<Appraisal> }
  | { action: 'formula'; formula: AppraisalFormula | null }
  | { action: 'startCycle'; cycle: { id: string; name: string; period?: string; due: AppraisalCycle['due'] } }
  | { action: 'applyFormula'; cycleId: string }
  | { action: 'respond'; uid: string; id: string; answer: string; items?: string[]; note?: string }
  | { action: 'talk'; uid: string; id: string; outcome: string; reason: string; kpis?: unknown; qualitative?: unknown }
  | { action: 'reply'; uid: string; id: string; answer: string; note?: string }
  | { action: 'sendBack'; uid: string; id: string; note: string; to?: 'manager' | 'talk' }
  | { action: 'extend'; uid: string; id: string }
  | { action: 'nudge'; items: { uid: string; id: string }[] };

export type AppraisalResult = { id: string; stage: AppraisalStage };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const str = (v: unknown): v is string => typeof v === 'string';
const optText = (v: unknown, max: number): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (!str(v) || v.length > max) throw new ApiError('bad_request');
  return v;
};

type OtherResult = { ok: true; reasked?: number; unfinished?: number; nudged?: number; already?: number; unreachable?: number };
export async function appraisal(store: Store, caller: Caller, input: Extract<AppraisalInput, { action: 'formula' | 'startCycle' | 'applyFormula' | 'nudge' }>, opts?: PushOpts & MailOpts): Promise<OtherResult>;
export async function appraisal(store: Store, caller: Caller, input: Exclude<AppraisalInput, { action: 'formula' | 'startCycle' | 'applyFormula' | 'nudge' }>, opts?: PushOpts & MailOpts): Promise<AppraisalResult>;
export async function appraisal(store: Store, caller: Caller, input: AppraisalInput, opts?: PushOpts & MailOpts): Promise<AppraisalResult | OtherResult>;
export async function appraisal(store: Store, caller: Caller, input: AppraisalInput, opts: PushOpts & MailOpts = {}): Promise<AppraisalResult | OtherResult> {
  const a = input as { action?: string };
  if (a.action === 'create') return create(store, caller, input as Extract<AppraisalInput, { action: 'create' }>);
  if (a.action === 'respond' || a.action === 'talk' || a.action === 'reply' || a.action === 'sendBack' || a.action === 'extend') {
    return step(store, caller, input as StepInput);
  }
  if (a.action === 'nudge') return nudgeAppraisals(store, caller, (input as { items?: unknown }).items, opts);
  if (a.action === 'startCycle') return startCycle(store, caller, (input as { cycle?: unknown }).cycle);
  if (a.action === 'applyFormula') return applyFormula(store, caller, (input as { cycleId?: unknown }).cycleId, opts);
  if (a.action === 'formula') return setFormula(store, caller, (input as { formula?: unknown }).formula);
  if (a.action === 'save' || a.action === 'advance') return change(store, caller, input as Extract<AppraisalInput, { action: 'save' | 'advance' }>);
  throw new ApiError('bad_request');
}

async function create(store: Store, caller: Caller, inp: Extract<AppraisalInput, { action: 'create' }>): Promise<AppraisalResult> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  const src = inp.appraisal as Partial<Appraisal> | undefined;
  if (!src || typeof src !== 'object' || !str(src.id) || !ID_RE.test(src.id) || !str(src.uid) || !ID_RE.test(src.uid)) throw new ApiError('bad_request');
  if (!str(src.cycleName) || !src.cycleName.trim() || src.cycleName.length > 100) throw new ApiError('bad_request');
  if (!Array.isArray(src.kpis) || src.kpis.length > 100) throw new ApiError('bad_request');
  // No key results given: last quarter's goals, drafted by the line manager, fill section 2.
  let given = src.kpis;
  if (!given.length) {
    const past = Object.values((await store.get<Record<string, Appraisal>>(`appraisals/${src.uid}`)) ?? {}).map((x) => ({ ...x, uid: src.uid as string }));
    given = carriedGoals(past, src.uid as string);
    if (!given.length) throw new ApiError('bad_request');
  }
  const kpis = given.map((r) => {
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
  // A quarter record holds the due dates and formula; one is made with the defaults if HR didn't start it first.
  const today = businessDate(store.now());
  const due = defaultDue(today, await loadSettings(store));
  await store.transaction<AppraisalCycle>(`appraisalCycles/${doc.id}`, (cur) => (cur === null
    ? { name: doc.cycleName, period: doc.period, due, formula: null, startedAt: today, startedBy: caller.uid } : undefined));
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

/** Two weeks a stage from the start, the default when HR doesn't set dates. */
export function defaultDue(start: string, s: AttendanceSettings): AppraisalCycle['due'] {
  const d = (n: number) => nextWorkingDay(addDays(start, n), s);
  return { employee: d(14), pm: d(28), manager: d(42), hr: d(56) };
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const stripFormula = (f: (AppraisalFormula & { setAt?: string; setBy?: string }) | null | undefined): AppraisalFormula | null =>
  (f && Array.isArray(f.weights) && f.weights.length ? { weights: f.weights } : null);

/** HR starts a quarter: its name, period and due dates, and a copy of today's formula. Once per quarter. */
async function startCycle(store: Store, caller: Caller, c0: unknown): Promise<OtherResult> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  const c = (c0 ?? {}) as Record<string, unknown>, due = (c.due ?? {}) as Record<string, unknown>;
  const today = businessDate(store.now());
  if (!str(c.id) || !ID_RE.test(c.id) || !str(c.name) || !c.name.trim() || c.name.length > 100) throw new ApiError('bad_request');
  const order = ['employee', 'pm', 'manager', 'hr'] as const;
  const dates = order.map((k) => due[k]);
  const settings = await loadSettings(store);
  if (dates.some((d) => !str(d) || !DAY_RE.test(d) || d < today || !isWorkingDay(d, settings)) || dates.some((d, i) => i > 0 && (d as string) < (dates[i - 1] as string))) throw new ApiError('bad_request');
  const formula = stripFormula(await store.get(`appraisalFormula`));
  const cycle: AppraisalCycle = {
    name: c.name.trim(), period: str(c.period) ? c.period.trim().slice(0, 100) : '',
    due: Object.fromEntries(order.map((k, i) => [k, dates[i]])) as AppraisalCycle['due'],
    formula, startedAt: today, startedBy: caller.uid,
  };
  const tx = await store.transaction<AppraisalCycle>(`appraisalCycles/${c.id}`, (cur) => (cur === null ? cycle : undefined));
  if (!tx.committed) throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, 'appraisal.cycle_started', { cycle: c.id, due: cycle.due, formula: !!formula }));
  return { ok: true };
}

/**
 * HR applies today's formula once to an open quarter. Unfinished appraisals are scored with it from
 * now on; finished ones keep the result they were signed off with. Refused a second time.
 */
async function applyFormula(store: Store, caller: Caller, cycleId: unknown, opts: PushOpts & MailOpts = {}): Promise<OtherResult> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  if (!str(cycleId) || !ID_RE.test(cycleId)) throw new ApiError('bad_request');
  const formula = stripFormula(await store.get(`appraisalFormula`));
  if (!formula) throw new ApiError('bad_request');
  const today = businessDate(store.now());
  let prev: AppraisalFormula | null = null;
  const tx = await store.transaction<AppraisalCycle>(`appraisalCycles/${cycleId}`, (cur) => {
    if (cur === null) return null;
    if (cur.formulaAppliedAt) return undefined;
    prev = stripFormula(cur.formula);
    return { ...cur, formula, formulaAppliedAt: today, formulaAppliedBy: caller.uid };
  });
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed) throw new ApiError('conflict');
  const all = (await store.get<Record<string, Record<string, Appraisal>>>('appraisals')) ?? {};
  const unfinished = Object.values(all).filter((byId) => byId?.[cycleId] && byId[cycleId].stage !== 'complete').length;
  await store.update(auditUpdate(store, caller.uid, 'appraisal.formula_applied', { cycle: cycleId, weights: formula.weights, unfinished }));
  // Anyone who already answered and whose grade the weights change is asked again.
  const settings = await loadSettings(store);
  let reasked = 0;
  for (const [uid, byId] of Object.entries(all)) {
    const a0 = byId?.[cycleId];
    if (!a0 || a0.stage !== 'hr') continue;
    const path = `appraisals/${uid}/${cycleId}`;
    let note = '';
    const r = await store.transaction<Appraisal>(path, (cur) => {
      if (cur === null) return null;
      const next = reaskAfterFormula({ ...cur, uid, id: cycleId }, scoreAppraisal(cur, prev), scoreAppraisal(cur, formula), caller.uid, today, settings);
      if (!next) return undefined;
      note = next.history![next.history!.length - 1].note ?? '';
      const { id: _i, uid: _u, ...stored } = next;
      return stored as Appraisal;
    });
    if (!r.committed || r.value === null) continue;
    reasked++;
    const how = await tell(store, uid, { title: 'Your appraisal result changed', body: `HR applied the company’s scoring weights: ${note}. Please reply to the new result.`, path: '/appraisals' }, opts);
    await store.update(auditUpdate(store, caller.uid, 'appraisal.reasked', { uid, cycle: cycleId, change: note, how }));
  }
  return { ok: true, unfinished, ...(reasked ? { reasked } : {}) };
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
function compute(cur: Appraisal, role: AppraisalRole, patch: Partial<Appraisal>, advance: boolean, today: string, formula: AppraisalFormula | null = null, s?: AttendanceSettings): Appraisal {
  let next = applyAppraisalPatch(cur, patch, role);
  if (role === 'hr') {
    const wasSet = typeof patch.finalScore === 'number';
    if (advance || wasSet) {
      const calc = scoreAppraisal(next, formula);
      const percent = typeof next.finalScore === 'number' ? next.finalScore : (calc?.percent ?? 0);
      next = { ...next, finalScore: percent, finalGrade: gradeForPercent(percent) };
      if (advance) {
        // A final percentage other than the calculated one needs a reason; so does a disagreement.
        if (calc && Math.abs(percent - calc.percent) >= 0.05 && !next.overrideReason?.trim()) throw new ApiError('bad_request');
        if (stillDisagrees(next) && !next.disagreeReason?.trim()) throw new ApiError('bad_request');
        if (calc) next = { ...next, calculated: { percent: calc.percent, provisional: calc.provisional } };
      }
    }
  }
  if (advance) {
    const stage = nextAppraisalStage(cur.stage, cur);
    const { dueBy: _d, extended: _e, ...rest } = next;
    next = { ...rest, stage, stageAt: today, [SUBMIT_STAMP[role]]: today,
      ...(stage === 'acknowledge' && s ? { dueBy: addWorkingDays(today, REPLY_DAYS, s) } : {}) };
  }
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
  const settings = await loadSettings(store);
  compute(full0, role, inp.patch, advance, today, formula, settings); // throws field_not_allowed / bad_request

  const stage = cur0.stage;
  const tx = await store.transaction<Appraisal>(path, (cur) => {
    if (cur === null) return null;
    if (cur.stage !== stage) return undefined;
    try { return compute({ ...cur, id: inp.id, uid: inp.uid }, role, inp.patch, advance, today, formula, settings); } catch { return undefined; }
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

type StepInput = Extract<AppraisalInput, { action: 'respond' | 'talk' | 'reply' | 'sendBack' | 'extend' }>;
const STEP_AUDIT: Record<StepInput['action'], string> = {
  respond: 'appraisal.responded', talk: 'appraisal.talk_recorded', reply: 'appraisal.replied', sendBack: 'appraisal.sent_back', extend: 'appraisal.extended',
};

/**
 * The steps after the line manager (phase 5): the employee's answer, the talk, the second
 * answer, send-back and HR's one extension. Who may act is checked here against the live
 * record; the change itself is a pure function in domain/appraisal-flow, run in a transaction.
 */
async function step(store: Store, caller: Caller, inp: StepInput): Promise<AppraisalResult> {
  if (!str(inp.uid) || !ID_RE.test(inp.uid) || !str(inp.id) || !ID_RE.test(inp.id)) throw new ApiError('bad_request');
  const path = `appraisals/${inp.uid}/${inp.id}`;
  const cur0 = await store.get<Appraisal>(path);
  if (!cur0) throw new ApiError('not_found');
  const a0: Appraisal = { ...cur0, id: inp.id, uid: inp.uid };
  const own = caller.uid === a0.uid, hr = isHR(caller.roles) && !own;
  const appraiseeIsHr = !!(await store.get<RoleSet>(`roles/${inp.uid}`))?.hr;
  const active = async (uid?: string) => { if (!uid) return false; const r = await store.get<{ archived?: boolean }>(`usersPublic/${uid}`); return !!r && r.archived !== true; };
  const lmOrCover = async () => (caller.uid === a0.lineManagerUid && !own) || (hr && !(await active(a0.lineManagerUid)));

  let allowed: boolean;
  if (inp.action === 'extend') { if (!hr) throw new ApiError('forbidden'); allowed = true; }
  else if (inp.action === 'respond') allowed = own && a0.stage === 'acknowledge';
  else if (inp.action === 'reply') allowed = own && a0.stage === 'reply';
  else if (inp.action === 'talk') allowed = a0.stage === 'talk' && (await lmOrCover());
  else allowed = !own && (
    (a0.stage === 'pm' && (caller.uid === a0.pmUid || (hr && !(await active(a0.pmUid)))))
    || (a0.stage === 'manager' && (await lmOrCover()))
    || (a0.stage === 'hr' && (appraiseeIsHr ? !!caller.roles.executive : hr)));
  if (!allowed) {
    const related = [a0.uid, a0.pmUid, a0.lineManagerUid].includes(caller.uid) || isHR(caller.roles) || !!caller.roles.executive;
    throw new ApiError(related ? 'stage_mismatch' : 'forbidden');
  }

  const settings = await loadSettings(store);
  const today = businessDate(store.now());
  const run = (a: Appraisal): Appraisal => {
    const i = inp as Record<string, unknown>;
    switch (inp.action) {
      case 'respond': return respond(a, { answer: i.answer, items: i.items, note: i.note }, today, settings);
      case 'talk': return recordTalk(a, { outcome: i.outcome, reason: i.reason, kpis: i.kpis, qualitative: i.qualitative }, today, settings);
      case 'reply': return replyTo(a, { answer: i.answer, note: i.note }, today);
      case 'sendBack': return sendBack(a, { note: i.note, to: i.to }, caller.uid, today, settings);
      default: return extendDeadline(a, caller.uid, today, settings);
    }
  };
  run(a0); // throws bad_request / stage_mismatch before the write
  const stage = a0.stage;
  const tx = await store.transaction<Appraisal>(path, (cur) => {
    if (cur === null) return null;
    if (cur.stage !== stage) return undefined;
    try { const { id: _i, uid: _u, ...out } = run({ ...cur, id: inp.id, uid: inp.uid }); return out as Appraisal; } catch { return undefined; }
  });
  if (tx.committed && tx.value === null) throw new ApiError('not_found');
  if (!tx.committed || !tx.value) throw new ApiError('conflict');
  await store.update(auditUpdate(store, caller.uid, STEP_AUDIT[inp.action], { uid: inp.uid, cycle: inp.id, from: stage, stage: tx.value.stage }));
  return { id: inp.id, stage: tx.value.stage };
}
