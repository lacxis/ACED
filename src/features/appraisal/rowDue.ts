import type { Appraisal, AppraisalCycle, AppraisalStage } from '@/types';

/** The steps an appraisal goes through, as one short tracker on each row. */
export const STEPS = ['You', 'Project manager', 'Line manager', 'Reply', 'HR'] as const;
const STEP_OF: Record<AppraisalStage, number> = { employee: 0, pm: 1, manager: 2, acknowledge: 3, talk: 3, reply: 3, hr: 4, complete: 5 };
export const stepOf = (s: AppraisalStage) => STEP_OF[s];

const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

/** The current stage's deadline, the same one the form shows, or undefined. */
export function dueOf(a: Appraisal, cycle?: AppraisalCycle): string | undefined {
  if (a.stage === 'complete') return undefined;
  return ['acknowledge', 'talk', 'reply'].includes(a.stage) ? a.dueBy : cycle?.due?.[a.stage as keyof AppraisalCycle['due']];
}

/** "5 days left", "Due today", "2 days late", or '' when there is no deadline. */
export function dueText(due: string | undefined, today: string): string {
  if (!due) return '';
  const n = Math.round((day(due.slice(0, 10)) - day(today)) / 86_400_000);
  if (n === 0) return 'Due today';
  if (n < 0) return `${-n} ${n === -1 ? 'day' : 'days'} late`;
  return `${n} ${n === 1 ? 'day' : 'days'} left`;
}
