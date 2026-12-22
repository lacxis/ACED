import type { Appraisal, AppraisalStage } from '@/types';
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
