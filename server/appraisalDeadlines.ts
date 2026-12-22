import type { Appraisal, AppraisalCycle, AppraisalStage, RoleSet } from '../src/types';
import { addDays } from '../src/domain/dates';
import { businessDate } from '../src/domain/time';
import { isHR } from '../src/domain/permissions';
import type { Store } from './lib/store';
import { auditUpdate } from './lib/audit';
import { pushTo, type PushOpts } from './lib/push';

/*
 * Daily, 7 am Lagos (phase 5). A deadline passed with nothing done moves the appraisal on to HR,
 * marked "No reply" or "Talk didn't happen", so nothing waits forever. And the person who has it
 * gets a reminder 3 days before its due date and on the day. Every change is logged; each
 * reminder is sent once a day even if the job is retried.
 */
const AUTO: Partial<Record<AppraisalStage, { action: string; apply: (a: Appraisal, today: string) => Appraisal }>> = {
  acknowledge: { action: 'appraisal.no_reply', apply: (a, t) => ({ ...a, response: { answer: 'none', auto: true, at: t } }) },
  talk: { action: 'appraisal.talk_missed', apply: (a, t) => ({ ...a, talk: { missed: true, at: t } }) },
  reply: { action: 'appraisal.no_reply', apply: (a, t) => ({ ...a, reply: { answer: 'none', auto: true, at: t } }) },
};
const REMIND: Partial<Record<AppraisalStage, string>> = {
  employee: 'Your appraisal is waiting for you', pm: 'An appraisal is waiting for your scores', manager: 'An appraisal is waiting for your scores',
  acknowledge: 'Your appraisal result is waiting', talk: 'Record your appraisal talk', reply: 'Your appraisal is waiting for your reply',
  hr: 'An appraisal is waiting for sign-off',
};

export async function appraisalDeadlines(store: Store, opts: PushOpts = {}): Promise<{ moved: number; reminded: number }> {
  const today = businessDate(store.now());
  const all = (await store.get<Record<string, Record<string, Appraisal>>>('appraisals')) ?? {};
  const cycles = (await store.get<Record<string, AppraisalCycle>>('appraisalCycles')) ?? {};
  const roles = (await store.get<Record<string, RoleSet>>('roles')) ?? {};
  let moved = 0, reminded = 0;
  for (const [uid, byId] of Object.entries(all)) {
    for (const [id, a0] of Object.entries(byId ?? {})) {
      if (!a0 || a0.stage === 'complete') continue;
      const path = `appraisals/${uid}/${id}`;
      const auto = AUTO[a0.stage];
      if (auto && a0.dueBy && today > a0.dueBy) {
        const from = a0.stage;
        const tx = await store.transaction<Appraisal>(path, (cur) => {
          if (cur === null) return null; // nothing cached yet: Firebase calls again with the real record
          if (cur.stage !== from || !cur.dueBy || !(today > cur.dueBy)) return undefined;
          const { dueBy: _d, extended: _e, ...rest } = auto.apply(cur, today);
          return { ...rest, stage: 'hr', stageAt: today, history: [...(cur.history ?? []), { kind: 'auto', from, to: 'hr', by: 'system', at: today }] } as Appraisal;
        });
        if (tx.committed && tx.value) {
          moved++;
          await store.update(auditUpdate(store, 'system', auto.action, { uid, cycle: id, from }));
          for (const u of hrFor(uid, a0, roles)) if (await pushTo(store, u, { title: 'An appraisal moved on to HR', body: from === 'talk' ? 'The talk wasn’t recorded in time.' : 'No reply came in time.', path: '/appraisals' }, opts)) reminded++;
        }
        continue;
      }
      const due = ['acknowledge', 'talk', 'reply'].includes(a0.stage) ? a0.dueBy : cycles[id]?.due?.[a0.stage as keyof AppraisalCycle['due']];
      if (!due || (today !== due && today !== addDays(due, -3))) continue;
      const to = a0.stage === 'employee' || a0.stage === 'acknowledge' || a0.stage === 'reply' ? [uid]
        : a0.stage === 'pm' ? [a0.pmUid] : a0.stage === 'manager' || a0.stage === 'talk' ? [a0.lineManagerUid] : hrFor(uid, a0, roles);
      for (const u of to) {
        if (!u) continue;
        const once = await store.transaction<number>(`jobs/appraisal-remind/${today}/${uid}-${id}-${u}`, (cur) => (cur ? undefined : store.now().getTime()));
        if (!once.committed) continue;
        const body = today === due ? 'It’s due today.' : 'It’s due in 3 days.';
        if (await pushTo(store, u, { title: REMIND[a0.stage] ?? 'An appraisal is waiting', body, path: '/appraisals' }, opts)) reminded++;
      }
    }
  }
  return { moved, reminded };
}

/** Who signs off: the HR person on the appraisal, or every executive when the appraisee is HR. */
function hrFor(uid: string, a: Appraisal, roles: Record<string, RoleSet>): string[] {
  if (roles[uid]?.hr) return Object.entries(roles).filter(([u, r]) => u !== uid && r?.executive).map(([u]) => u);
  if (a.hrUid && a.hrUid !== uid) return [a.hrUid];
  return Object.entries(roles).filter(([u, r]) => u !== uid && isHR(r ?? {})).map(([u]) => u);
}
