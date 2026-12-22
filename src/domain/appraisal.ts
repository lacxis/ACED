import type { QualSection, Appraisal, AppraisalStage } from '@/types';
import { ApiError } from '../../server/lib/errors';

/** The 0–5 scoring key from the ACED appraisal form. */
export const SCORING_KEY: { score: number; label: string; grade: string; pct: string }[] = [
  { score: 0, label: 'Unacceptable', grade: 'D', pct: 'Below 50%' },
  { score: 1, label: 'Poor', grade: 'C', pct: '50–69.9%' },
  { score: 2, label: 'Needs improvement', grade: 'B', pct: '70–79.9%' },
  { score: 3, label: 'Good', grade: 'B+', pct: '80–89.9%' },
  { score: 4, label: 'Very good', grade: 'A', pct: '90–94.9%' },
  { score: 5, label: 'Excellent', grade: 'A+', pct: '95–100%' },
];

/** Grade letter for an overall percentage, per the scoring key. */
export function gradeForPercent(pct: number): string {
  if (pct >= 95) return 'A+';
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B+';
  if (pct >= 70) return 'B';
  if (pct >= 50) return 'C';
  return 'D';
}

/** Section 3 is identical for every employee — the standard ACED attributes. */
export function qualitativeTemplate(): QualSection[] {
  const mk = (key: string, title: string, items: string[]): QualSection => ({ key, title, items: items.map((item) => ({ item })) });
  return [
    mk('integrity', 'Integrity & Professional Conduct', [
      'Demonstrates honesty and ethical behaviour in all responsibilities.',
      'Adheres to company policies, standards, and professional guidelines.',
      'Maintains confidentiality and handles sensitive information responsibly.',
      'Accepts accountability for actions and decisions without shifting responsibility.',
    ]),
    mk('quality', 'Quality of Work & Competence', [
      'Demonstrates strong understanding of assigned job responsibilities.',
      'Produces accurate, reliable, and well-organized work outputs.',
      'Pays attention to detail and minimizes avoidable errors.',
      'Maintains the knowledge and competence required to perform the role effectively.',
    ]),
    mk('initiative', 'Initiative & Problem Solving', [
      'Takes initiative in handling responsibilities without excessive supervision.',
      'Identifies issues early and proposes practical solutions.',
      'Demonstrates resourcefulness when faced with challenges.',
      'Seeks opportunities to improve processes, efficiency, or outcomes.',
    ]),
    mk('communication', 'Communication & Teamwork', [
      'Communicates clearly and professionally with colleagues and stakeholders.',
      'Collaborates effectively with others to achieve shared objectives.',
      'Demonstrates willingness to support team efforts when required.',
      'Handles feedback, disagreements, and differing views constructively.',
    ]),
    mk('discipline', 'Discipline & Reliability', [
      'Demonstrates punctuality and consistent attendance.',
      'Meets deadlines and fulfils commitments reliably.',
      'Responds promptly to assigned responsibilities and requests.',
      'Maintains professionalism and composure when working under pressure.',
    ]),
  ];
}

/** Who is acting, reduced to what the appraisal rules care about. isHr = admin+HR. */
export interface AppraisalActor { uid: string; isHr: boolean; isExecutive: boolean; }

/**
 * Which sections of an appraisal this actor may edit RIGHT NOW. Driven purely by
 * the current stage and the role the actor holds for THIS appraisal — never a
 * fixed precedence, so one person who is (say) both PM and line manager acts at
 * each stage in turn. The final sign-off requires HR, and falls to an executive
 * when the appraisee is themselves HR (to avoid signing their own).
 */
export function appraisalEditFlags(
  a: Pick<Appraisal, 'stage' | 'uid' | 'pmUid' | 'lineManagerUid'>,
  actor: AppraisalActor,
  appraiseeIsHr: boolean,
) {
  return {
    employee: a.stage === 'employee' && actor.uid === a.uid,
    pm: a.stage === 'pm' && actor.uid === a.pmUid,
    manager: a.stage === 'manager' && actor.uid === a.lineManagerUid,
    hr: a.stage === 'hr' && (appraiseeIsHr ? actor.isExecutive : actor.isHr),
    /** Phase 5: the employee answers the result (and again after the talk). */
    respond: (a.stage === 'acknowledge' || a.stage === 'reply') && actor.uid === a.uid,
    /** Phase 5: the line manager records the talk. */
    talk: a.stage === 'talk' && actor.uid === a.lineManagerUid && actor.uid !== a.uid,
  };
}

/** True when this actor has an action to take at the appraisal's current stage
 *  in the review queue (the employee's own fill-in stage is shown elsewhere). */
export function canActOnAppraisalNow(
  a: Pick<Appraisal, 'stage' | 'uid' | 'pmUid' | 'lineManagerUid'>,
  actor: AppraisalActor,
  appraiseeIsHr: boolean,
): boolean {
  const f = appraisalEditFlags(a, actor, appraiseeIsHr);
  return f.pm || f.manager || f.hr || f.talk;
}

/**
 * The stage role HR may take over because that stage's assignee (project manager or line
 * manager) is archived or missing, so the appraisal is not stuck. `isActive(uid)` says
 * whether a uid has an existing, non-archived profile. Never on your own appraisal.
 */
export function hrCoverRole(
  a: Pick<Appraisal, 'stage' | 'uid' | 'pmUid' | 'lineManagerUid'>,
  actor: AppraisalActor,
  isActive: (uid: string | undefined) => boolean,
): 'pm' | 'manager' | null {
  if (!actor.isHr || actor.uid === a.uid) return null;
  if (a.stage === 'pm' && !isActive(a.pmUid)) return 'pm';
  if (a.stage === 'manager' && !isActive(a.lineManagerUid)) return 'manager';
  return null;
}

/** The stage an appraisal advances to on submit, skipping stages with no assignee. */
export function nextAppraisalStage(
  stage: AppraisalStage,
  a: Pick<Appraisal, 'pmUid' | 'lineManagerUid'>,
): AppraisalStage {
  if (stage === 'employee') return a.pmUid ? 'pm' : a.lineManagerUid ? 'manager' : 'hr';
  if (stage === 'pm') return a.lineManagerUid ? 'manager' : 'hr';
  if (stage === 'manager') return 'acknowledge';
  if (stage === 'acknowledge' || stage === 'talk' || stage === 'reply') return 'hr';
  return 'complete';
}

export const STAGE_LABEL: Record<AppraisalStage, string> = {
  employee: 'With employee', pm: 'With project manager', manager: 'With line manager',
  acknowledge: 'With employee to reply', talk: 'Talking it over', reply: 'With employee to reply',
  hr: 'With HR', complete: 'Complete',
};

const num = (v?: number) => (typeof v === 'number' ? v : null);

/** Per-rater totals across the KPI rows. */
export function kpiTotals(a: Appraisal) {
  const sum = (sel: (r: Appraisal['kpis'][number]) => number | undefined) =>
    a.kpis.reduce((t, r) => t + (num(sel(r)) ?? 0), 0);
  return { staff: sum((r) => r.staff), pm: sum((r) => r.pm), manager: sum((r) => r.manager) };
}

/** Per-rater totals across all qualitative items. */
export function qualTotals(a: Appraisal) {
  let staff = 0, manager = 0;
  for (const s of a.qualitative) for (const it of s.items) { staff += num(it.staff) ?? 0; manager += num(it.manager) ?? 0; }
  return { staff, manager };
}

// The overall score lives in appraisal-score.ts (phase 5): the form's key, and HR's formula.

// ---------- Field-level write map (enforced by the server) ----------

export type AppraisalRole = 'employee' | 'pm' | 'manager' | 'hr';

const TOP_FIELDS: Record<AppraisalRole, string[]> = {
  employee: ['position', 'qualification', 'yearsInPosition', 'employeeComment'],
  pm: [],
  manager: ['strengths', 'improvements', 'lineManagerRecommendation', 'nextGoals'],
  hr: ['finalScore', 'hrSignOff', 'overrideReason', 'disagreeReason'],
};
const KPI_FIELDS: Record<AppraisalRole, string[]> = { employee: ['staff'], pm: ['pm'], manager: ['manager'], hr: [] };
const QUAL_FIELDS: Record<AppraisalRole, string[]> = { employee: ['staff'], pm: [], manager: ['manager'], hr: [] };
const MAX_TEXT = 4000;

const bad = () => new ApiError('field_not_allowed');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkScore(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 5) throw new ApiError('bad_request');
  return v;
}
function checkText(v: unknown): string {
  if (typeof v !== 'string' || v.length > MAX_TEXT) throw new ApiError('bad_request');
  return v;
}

/** Merge one row: only `allowed` keys may differ from the current row; the rest must be unchanged. */
function mergeRow<T>(cur: T, row: unknown, allowed: string[]): T {
  if (!isObj(row)) throw new ApiError('bad_request');
  const out: Record<string, unknown> = { ...(cur as object) };
  const curRec = cur as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(row)) {
    if (allowed.includes(k)) {
      if (v === undefined) delete out[k]; else out[k] = checkScore(v);
    } else if (v !== undefined && v !== curRec[k]) throw bad();
  }
  return out as T;
}

/**
 * Apply a patch from `role`, returning the new appraisal. Throws `field_not_allowed`
 * for any field outside the role's write map. `kra`, `kpi`, `target`, the participants
 * and `stage` are never patchable (they are set only when the appraisal is created).
 */
export function applyAppraisalPatch(
  current0: Appraisal, patch: Partial<Appraisal>, role: AppraisalRole,
): Appraisal {
  if (!isObj(patch)) throw new ApiError('bad_request');
  // Legacy records may lack these; treat as empty rather than crash.
  const current: Appraisal = {
    ...current0,
    kpis: current0.kpis ?? [],
    qualitative: (current0.qualitative ?? []).map((s) => ({ ...s, items: s.items ?? [] })),
  };
  const out: Appraisal = { ...current };
  const rec = out as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === 'kpis') {
      if (!Array.isArray(v) || v.length !== current.kpis.length) throw bad();
      out.kpis = current.kpis.map((r, i) => mergeRow(r, v[i], KPI_FIELDS[role]));
    } else if (k === 'qualitative') {
      if (!Array.isArray(v) || v.length !== current.qualitative.length) throw bad();
      out.qualitative = current.qualitative.map((s, si) => {
        const ps: unknown = (v as unknown[])[si];
        if (!isObj(ps) || ps.key !== s.key || ps.title !== s.title || !Array.isArray(ps.items) || ps.items.length !== s.items.length) throw bad();
        return { ...s, items: s.items.map((it, ii) => mergeRow(it, (ps.items as unknown[])[ii], QUAL_FIELDS[role])) };
      });
    } else if (TOP_FIELDS[role].includes(k)) {
      if (k === 'strengths' || k === 'improvements') {
        if (!Array.isArray(v) || v.length > 50) throw new ApiError('bad_request');
        rec[k] = v.map(checkText);
      } else if (k === 'nextGoals') {
        if (!Array.isArray(v) || v.length > 30) throw new ApiError('bad_request');
        rec[k] = v.map((g) => {
          if (!isObj(g)) throw new ApiError('bad_request');
          const t = (x: unknown) => { if (typeof x !== 'string' || x.length > 1000) throw new ApiError('bad_request'); return x; };
          return { kra: t(g.kra), kpi: t(g.kpi), target: t(g.target) };
        });
      } else if (k === 'finalScore') {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) throw new ApiError('bad_request');
        rec[k] = v;
      } else rec[k] = checkText(v);
    } else if (JSON.stringify(v) !== JSON.stringify(rec[k])) throw bad();
  }
  return out;
}
