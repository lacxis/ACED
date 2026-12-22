import type { Appraisal, AppraisalStage, AttendanceSettings } from '@/types';
import { ApiError } from '../../server/lib/errors';
import { addDays } from './dates';
import { isWorkingDay } from './schedule';

/*
 * The steps after the line manager (phase 5, owner decisions of 21 Dec 2026).
 * acknowledge: the employee sees the result and answers "I agree" or "I'd like to discuss".
 * talk: one talk; the line manager records the outcome within 5 working days.
 * reply: the employee then has 2 working days to agree or still disagree. It goes to HR either way.
 * All pure: the server runs them inside a transaction and writes the audit log.
 */
export const REPLY_DAYS = 5;
export const TALK_DAYS = 5;
export const SECOND_REPLY_DAYS = 2;

const bad = () => new ApiError('bad_request');
const text = (v: unknown, max: number, required: boolean): string | undefined => {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim() && !required)) return undefined;
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw bad();
  return v.trim();
};

/** `d` itself if it's a working day, otherwise the next one. */
export function nextWorkingDay(d: string, s: AttendanceSettings): string {
  let x = d;
  for (let guard = 0; !isWorkingDay(x, s) && guard < 60; guard++) x = addDays(x, 1);
  return x;
}

/** The date `n` working days after `from` (from itself not counted). */
export function addWorkingDays(from: string, n: number, s: AttendanceSettings): string {
  let d = from, left = n;
  for (let guard = 0; left > 0 && guard < 400; guard++) { d = addDays(d, 1); if (isWorkingDay(d, s)) left--; }
  return d;
}

/** Every score reference on an appraisal: `kpi:<i>` and `qual:<section>:<i>`. */
export function scoreRefs(a: Appraisal): string[] {
  return [...(a.kpis ?? []).map((_, i) => `kpi:${i}`), ...(a.qualitative ?? []).flatMap((s) => (s.items ?? []).map((_, i) => `qual:${s.key}:${i}`))];
}
function managerScore(a: Appraisal, ref: string): number | null {
  const [kind, x, y] = ref.split(':');
  const v = kind === 'kpi' ? a.kpis?.[Number(x)]?.manager : a.qualitative?.find((s) => s.key === x)?.items?.[Number(y)]?.manager;
  return typeof v === 'number' ? v : null;
}

/** Items where the employee's and the line manager's scores differ by 2 or more. */
export function gapsWorthDiscussing(a: Appraisal): string[] {
  const out: string[] = [];
  (a.kpis ?? []).forEach((r, i) => { if (typeof r.staff === 'number' && typeof r.manager === 'number' && Math.abs(r.staff - r.manager) >= 2) out.push(`kpi:${i}`); });
  for (const s of a.qualitative ?? []) (s.items ?? []).forEach((it, i) => {
    if (typeof it.staff === 'number' && typeof it.manager === 'number' && Math.abs(it.staff - it.manager) >= 2) out.push(`qual:${s.key}:${i}`);
  });
  return out;
}

const move = (a: Appraisal, stage: AppraisalStage, today: string, dueBy?: string): Appraisal => {
  const { dueBy: _d, extended: _e, ...rest } = a;
  return { ...rest, stage, stageAt: today, ...(dueBy ? { dueBy } : {}) };
};

/** The employee's answer at `acknowledge`. One talk only: after a talk, it is agree or disagree. */
export function respond(a: Appraisal, input: { answer?: unknown; items?: unknown; note?: unknown }, today: string, s: AttendanceSettings): Appraisal {
  if (a.stage !== 'acknowledge') throw new ApiError('stage_mismatch');
  const note = text(input.note, 2000, false);
  if (input.answer === 'agree') return { ...move(a, 'hr', today), response: { answer: 'agree', ...(note ? { note } : {}), at: today } };
  if (input.answer === 'disagree') {
    if (!a.talk) throw bad();
    return { ...move(a, 'hr', today), response: { answer: 'disagree', ...(note ? { note } : {}), at: today } };
  }
  if (input.answer !== 'discuss' || (a.talk && !a.talk.missed)) throw bad(); // one talk; a missed one can still happen
  const refs = new Set(scoreRefs(a));
  const items = input.items === undefined ? [] : input.items;
  if (!Array.isArray(items) || items.length > 60 || items.some((r) => typeof r !== 'string' || !refs.has(r))) throw bad();
  if (!items.length && !note) throw bad();
  return {
    ...move(a, 'talk', today, addWorkingDays(today, TALK_DAYS, s)),
    response: { answer: 'discuss', ...(items.length ? { items: [...new Set(items as string[])] } : {}), ...(note ? { note } : {}), at: today },
  };
}

type ScorePatch = { kpis?: unknown; qualitative?: unknown };
/** The line manager's record of the talk: changed scores (old and new kept) or kept, with a reason either way. */
export function recordTalk(a: Appraisal, input: { outcome?: unknown; reason?: unknown } & ScorePatch, today: string, s: AttendanceSettings): Appraisal {
  if (a.stage !== 'talk') throw new ApiError('stage_mismatch');
  const reason = text(input.reason, 2000, true)!;
  let next: Appraisal = a;
  const changes: { ref: string; from: number | null; to: number }[] = [];
  if (input.outcome === 'changed') {
    const score = (v: unknown) => { if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 5) throw bad(); return v; };
    const kp = input.kpis, qp = input.qualitative;
    const kpis = a.kpis.map((r, i) => {
      const p = Array.isArray(kp) ? (kp[i] as { manager?: unknown } | undefined) : undefined;
      return p && p.manager !== undefined ? { ...r, manager: score(p.manager) } : r;
    });
    const qualitative = a.qualitative.map((sec, si) => {
      const ps = Array.isArray(qp) ? (qp[si] as { items?: { manager?: unknown }[] } | undefined) : undefined;
      return { ...sec, items: sec.items.map((it, ii) => { const p = ps?.items?.[ii]; return p && p.manager !== undefined ? { ...it, manager: score(p.manager) } : it; }) };
    });
    next = { ...a, kpis, qualitative };
    for (const ref of scoreRefs(a)) { const from = managerScore(a, ref), to = managerScore(next, ref); if (to !== null && to !== from) changes.push({ ref, from, to }); }
    if (!changes.length) throw bad();
  } else if (input.outcome !== 'kept') throw bad();
  return {
    ...move(next, 'reply', today, addWorkingDays(today, SECOND_REPLY_DAYS, s)),
    talk: { outcome: input.outcome as 'changed' | 'kept', reason, ...(changes.length ? { changes } : {}), at: today },
  };
}

/** The employee's second answer, after the talk. To HR either way. */
export function replyTo(a: Appraisal, input: { answer?: unknown; note?: unknown }, today: string): Appraisal {
  if (a.stage !== 'reply') throw new ApiError('stage_mismatch');
  if (input.answer !== 'agree' && input.answer !== 'disagree') throw bad();
  const note = text(input.note, 2000, false);
  return { ...move(a, 'hr', today), reply: { answer: input.answer, ...(note ? { note } : {}), at: today } };
}

/** Does the employee still disagree when it reaches HR? Then HR must give a reason. */
export function stillDisagrees(a: Appraisal): boolean {
  return a.reply?.answer === 'disagree' || a.response?.answer === 'disagree';
}

/**
 * Return to the stage before, with a note. HR returns to the line manager, which clears the
 * employee's answers (kept in the history) so they are asked again; or, when the talk didn't
 * happen, back to the talk.
 */
export function sendBack(a: Appraisal, input: { note?: unknown; to?: unknown }, by: string, today: string, s: AttendanceSettings): Appraisal {
  const note = text(input.note, 1000, true)!;
  const ev = (to: AppraisalStage, extra: object = {}) => ({ kind: 'sendBack' as const, from: a.stage, to, by, at: today, note, ...extra });
  const hist = a.history ?? [];
  if (a.stage === 'pm') return { ...move(a, 'employee', today), history: [...hist, ev('employee')] };
  if (a.stage === 'manager') { const to = a.pmUid ? 'pm' : 'employee'; return { ...move(a, to, today), history: [...hist, ev(to)] }; }
  if (a.stage !== 'hr') throw new ApiError('stage_mismatch');
  if (input.to === 'talk') {
    if (!a.talk?.missed) throw bad();
    const { talk: _t, ...rest } = a;
    return { ...move(rest as Appraisal, 'talk', today, addWorkingDays(today, TALK_DAYS, s)), history: [...hist, ev('talk')] };
  }
  if (input.to !== undefined && input.to !== 'manager') throw bad();
  const { response, reply, ...rest } = a;
  const cleared = { ...(response ? { response } : {}), ...(reply ? { reply } : {}) };
  return { ...move(rest as Appraisal, 'manager', today), history: [...hist, ev('manager', Object.keys(cleared).length ? { cleared } : {})] };
}

/**
 * HR's weights changed the grade of an appraisal the employee already answered (now with HR):
 * it goes back to them to reply to the new result. Their earlier answers are kept on record; a talk
 * they already had stays (one talk only). Null when nothing needs to change.
 */
export function reaskAfterFormula(a: Appraisal, before: { percent: number; grade: string } | null, after: { percent: number; grade: string } | null,
  by: string, today: string, s: AttendanceSettings): Appraisal | null {
  if (a.stage !== 'hr' || !a.response || a.response.answer === 'none' || !before || !after || before.grade === after.grade) return null;
  const { response, reply, ...rest } = a;
  const cleared = { response, ...(reply ? { reply } : {}) };
  return {
    ...move(rest as Appraisal, 'acknowledge', today, addWorkingDays(today, REPLY_DAYS, s)),
    history: [...(a.history ?? []), { kind: 'formula', from: 'hr', to: 'acknowledge', by, at: today, note: `${before.grade} ${before.percent}% → ${after.grade} ${after.percent}%`, cleared }],
  };
}

/** HR gives one person a week more on a reply or talk. Once. */
export function extendDeadline(a: Appraisal, by: string, today: string, s: AttendanceSettings): Appraisal {
  if (!['acknowledge', 'talk', 'reply'].includes(a.stage) || !a.dueBy || a.extended) throw bad();
  const dueBy = nextWorkingDay(addDays(a.dueBy, 7), s);
  return { ...a, dueBy, extended: true, history: [...(a.history ?? []), { kind: 'extend', from: a.stage, to: a.stage, by, at: today, note: `Until ${dueBy}` }] };
}
