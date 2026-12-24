import type { Appraisal } from '@/types';
import { ApiError } from '../../server/lib/errors';
import { gradeForPercent } from './appraisal';

/*
 * Appraisal scoring (phase 5, 22 Dec 2026).
 * The form's key turns a 0–5 score into a percentage: 1 = 50%, 2 = 70%, 3 = 80%, 4 = 90%, 5 = 100%.
 * The form only says 0 is "below 50%"; 0 = 40% is our reading, to confirm with HR.
 * Averages fall on the straight line between two whole scores.
 */
const KEY = [40, 50, 70, 80, 90, 100];

export function keyPercent(score: number): number {
  const s = Math.min(5, Math.max(0, score));
  const lo = Math.floor(s), hi = Math.min(5, lo + 1);
  return Math.round((KEY[lo] + (KEY[hi] - KEY[lo]) * (s - lo)) * 10) / 10;
}

export type FormulaSection = 'kpi' | 'qual';
export type FormulaRater = 'staff' | 'pm' | 'manager';
export interface FormulaWeight { section: FormulaSection; rater: FormulaRater; pct: number }
/** HR's official formula: a weight per section and rater, totalling 100. */
export interface AppraisalFormula { weights: FormulaWeight[] }

export interface AppraisalScore { percent: number; grade: string; provisional: boolean }

const RATERS: Record<FormulaSection, FormulaRater[]> = { kpi: ['staff', 'pm', 'manager'], qual: ['staff', 'manager'] };
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const avg = (v: number[]) => (v.length ? v.reduce((t, x) => t + x, 0) / v.length : null);
const round1 = (n: number) => Math.round(n * 10) / 10;

function scores(a: Appraisal, section: FormulaSection, rater: FormulaRater): number[] {
  const out: number[] = [];
  if (section === 'kpi') for (const r of a.kpis ?? []) { const v = r[rater]; if (isNum(v)) out.push(v); }
  else if (rater !== 'pm') for (const s of a.qualitative ?? []) for (const it of s.items ?? []) { const v = it[rater]; if (isNum(v)) out.push(v); }
  return out;
}

/**
 * The calculated result. Without a formula it is provisional: the key applied to the average of
 * every score given. With one, each section-and-rater average goes through the key and is
 * weighted; a part with no scores (no project manager, say) has its weight shared out over the rest.
 */
export function scoreAppraisal(a: Appraisal, formula?: AppraisalFormula | null): AppraisalScore | null {
  if (!formula || !formula.weights?.length) {
    const all = (['kpi', 'qual'] as const).flatMap((s) => RATERS[s].flatMap((r) => scores(a, s, r)));
    const m = avg(all);
    if (m === null) return null;
    const percent = keyPercent(m);
    return { percent, grade: gradeForPercent(percent), provisional: true };
  }
  let total = 0, weight = 0;
  for (const w of formula.weights) {
    const m = avg(scores(a, w.section, w.rater));
    if (m === null || !(w.pct > 0)) continue;
    total += keyPercent(m) * w.pct; weight += w.pct;
  }
  if (!weight) return null;
  const percent = round1(total / weight);
  return { percent, grade: gradeForPercent(percent), provisional: false };
}

/** Check a formula from HR. Throws bad_request unless it is a clean set of weights totalling 100. */
export function checkFormula(f: unknown): AppraisalFormula {
  const bad = () => new ApiError('bad_request');
  const w = (f as { weights?: unknown } | null)?.weights;
  if (!Array.isArray(w) || !w.length || w.length > 5) throw bad();
  const seen = new Set<string>();
  const weights = w.map((x) => {
    const { section, rater, pct } = (x ?? {}) as Record<string, unknown>;
    if (section !== 'kpi' && section !== 'qual') throw bad();
    if (typeof rater !== 'string' || !RATERS[section].includes(rater as FormulaRater)) throw bad();
    if (!isNum(pct) || pct < 0 || pct > 100 || round1(pct) !== pct) throw bad();
    const k = section + '/' + rater;
    if (seen.has(k)) throw bad();
    seen.add(k);
    return { section: section as FormulaSection, rater: rater as FormulaRater, pct };
  });
  if (Math.abs(weights.reduce((t, x) => t + x.pct, 0) - 100) > 0.001) throw bad();
  return { weights };
}
