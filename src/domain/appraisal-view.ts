import type { Appraisal, AppraisalStage, Employee } from '@/types';
import { gradeForPercent } from './appraisal';

/** The days a quarter named like "Q4 2026" covers, up to today. Null for any other name. */
export function quarterRange(cycleName: string, today: string): { from: string; to: string } | null {
  const m = /^Q([1-4])\s+(\d{4})$/i.exec(cycleName.trim());
  if (!m) return null;
  const q = Number(m[1]), y = m[2];
  const from = `${y}-${String(q * 3 - 2).padStart(2, '0')}-01`;
  const end = `${y}-${String(q * 3).padStart(2, '0')}-${q === 1 || q === 4 ? '31' : '30'}`;
  return { from, to: end < today ? end : today };
}

/** Where an appraisal sits on the five-stage dial: 0 self-review … 4 HR, 5 finished. */
export function stageStep(stage: AppraisalStage): number {
  return ({ employee: 0, pm: 1, manager: 2, acknowledge: 3, talk: 3, reply: 3, hr: 4, complete: 5 } as const)[stage];
}

export interface QuarterGrade { id: string; label: string; percent: number | null; grade: string | null; final: boolean }
/** The person's last four quarters, oldest first. Only finished ones carry a grade. */
export function gradeByQuarter(list: Appraisal[]): QuarterGrade[] {
  return [...list].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).slice(-4).map((a) => {
    const final = a.stage === 'complete' && typeof a.finalScore === 'number';
    return { id: a.id, label: a.cycleName.split(/\s+/)[0], percent: final ? a.finalScore! : null, grade: final ? gradeForPercent(a.finalScore!) : null, final };
  });
}

/** Next quarter's goals for a person: from their latest finished appraisal that has them. */
export function carriedGoals(list: Appraisal[], uid: string): { kra: string; kpi: string; target: string }[] {
  const done = list.filter((a) => a.uid === uid && a.stage === 'complete' && a.nextGoals?.length).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return done[0]?.nextGoals ?? [];
}

export type RosterEntry =
  | { uid: string; status: 'started' }
  | { uid: string; status: 'ready'; goals: number; pmUid?: string }
  | { uid: string; status: 'form' };

/**
 * Everyone appraised in a quarter (active staff with the employee role): already started, ready to
 * start from last quarter's goals (and the same project manager, if still here), or needing their own form.
 */
export function quarterRoster(staff: Employee[], list: Appraisal[], cycleId: string): RosterEntry[] {
  const active = (uid?: string) => !!uid && staff.some((s) => s.uid === uid && !s.archived);
  return staff.filter((s) => !s.archived && s.roles?.employee).map((s): RosterEntry => {
    if (list.some((a) => a.uid === s.uid && a.id === cycleId)) return { uid: s.uid, status: 'started' };
    const goals = carriedGoals(list, s.uid);
    if (!goals.length) return { uid: s.uid, status: 'form' };
    const last = list.filter((a) => a.uid === s.uid && a.stage === 'complete' && a.nextGoals?.length).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    return { uid: s.uid, status: 'ready', goals: goals.length, ...(active(last?.pmUid) && last?.pmUid !== s.uid ? { pmUid: last!.pmUid } : {}) };
  });
}

type Rater = 'staff' | 'pm' | 'manager';
const cells = (a: Appraisal, r: Rater) => [
  ...a.kpis.map((k) => k[r]),
  ...(r === 'pm' ? [] : a.qualitative.flatMap((s) => s.items.map((it) => (r === 'staff' ? it.staff : it.manager)))),
];
export function scoredCount(a: Appraisal, r: Rater): { done: number; total: number } {
  const c = cells(a, r);
  return { done: c.filter((v) => typeof v === 'number').length, total: c.length };
}
export const missingFor = (a: Appraisal, r: Rater) => { const c = scoredCount(a, r); return c.total - c.done; };

/** The words for a score reference (`kpi:<i>` or `qual:<section>:<i>`). */
export function refLabel(a: Appraisal, ref: string): string {
  const [kind, x, y] = ref.split(':');
  return (kind === 'kpi' ? a.kpis[Number(x)]?.kra : a.qualitative.find((s) => s.key === x)?.items[Number(y)]?.item) ?? ref;
}

export interface ManagerRow { uid: string; scores: number[]; average: number; spread: number; vsCompany: number | null }
/**
 * Each line manager's average score (one number a person: the mean of the manager's scores on them)
 * against the company's. A conversation starter for HR: it never changes a score. Under 3 people
 * scored, there is no comparison.
 */
export function managerSpread(list: Appraisal[]): { company: number | null; managers: ManagerRow[] } {
  const by = new Map<string, number[]>();
  for (const a of list) {
    if (!a.lineManagerUid) continue;
    const v = [...a.kpis.map((k) => k.manager), ...a.qualitative.flatMap((s) => s.items.map((i) => i.manager))].filter((x): x is number => typeof x === 'number');
    if (!v.length) continue;
    const avg = v.reduce((x, y) => x + y, 0) / v.length;
    by.set(a.lineManagerUid, [...(by.get(a.lineManagerUid) ?? []), Math.round(avg * 100) / 100]);
  }
  const all = [...by.values()].flat();
  const company = all.length ? all.reduce((x, y) => x + y, 0) / all.length : null;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const managers = [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([uid, scores]) => {
    const average = scores.reduce((x, y) => x + y, 0) / scores.length;
    return { uid, scores, average: r1(average), spread: r1(Math.max(...scores) - Math.min(...scores)), vsCompany: scores.length >= 3 && company !== null ? r1(average - company) : null };
  });
  return { company, managers };
}
