import { useState } from 'react';
import type { Appraisal, AppraisalCycle, AppraisalStage, Employee } from '@/types';
import { fmtDay } from '@/domain/dates';
import { nudgeAppraisalHolders } from '@/services/db';
import { Button, EmptyState } from '@/ui/components';
import { useAct } from '../admin/shared';

/* HR's view of one quarter: a column per stage, who is in it, and Nudge (one reminder a person a day). */
const COLS: { key: string; title: string; stages: AppraisalStage[]; due?: keyof AppraisalCycle['due'] }[] = [
  { key: 'employee', title: 'Self-review', stages: ['employee'], due: 'employee' },
  { key: 'pm', title: 'Project manager', stages: ['pm'], due: 'pm' },
  { key: 'manager', title: 'Line manager', stages: ['manager'], due: 'manager' },
  { key: 'reply', title: 'Employee reply', stages: ['acknowledge', 'talk', 'reply'] },
  { key: 'hr', title: 'HR sign-off', stages: ['hr'], due: 'hr' },
  { key: 'complete', title: 'Finished', stages: ['complete'] },
];

export function StageBoard({ list, staff, cycle, onOpen, onSignOff }: {
  list: Appraisal[]; staff: Employee[]; cycle?: AppraisalCycle; onOpen: (a: Appraisal) => void; onSignOff: () => void;
}) {
  const { busy, act } = useAct();
  const [nudged, setNudged] = useState<Record<string, boolean>>({});
  if (!list.length) return <EmptyState title="No appraisals in this quarter yet" hint="Start a quarter, then start each person’s appraisal." />;
  const name = (uid: string) => staff.find((s) => s.uid === uid)?.firstName ?? 'Someone who left';
  const done = list.filter((a) => a.stage === 'complete').length;
  const nudge = (key: string, items: Appraisal[]) => act(`n-${key}`, async () => {
    await nudgeAppraisalHolders(items.map((a) => ({ uid: a.uid, id: a.id })));
    setNudged((n) => ({ ...n, [key]: true }));
  }, 'Reminders sent. Anyone already reminded today was skipped.');
  return (
    <div className="apr__stack">
      <div>
        <h2>{done} of {list.length} appraisals finished</h2>
        <small>{cycle?.name ?? list[0].cycleName}{cycle?.due?.hr ? `, closes ${fmtDay(cycle.due.hr)}` : ''}. Reminders go out 3 days before each due date, and on the day.</small>
        <div className="apr-prog" role="img" aria-label={`${done} of ${list.length} finished`}><i style={{ width: `${(done / list.length) * 100}%` }} /></div>
      </div>
      <div className="apr-board">
        {COLS.map((c) => {
          const items = list.filter((a) => c.stages.includes(a.stage));
          const due = c.due && cycle?.due?.[c.due];
          return (
            <section key={c.key} className="apr-col" aria-labelledby={`col-${c.key}`}>
              <header><span className="apr-col__n">{items.length}</span><h3 id={`col-${c.key}`}>{c.title}</h3><small>{c.key === 'complete' ? 'Signed off' : due ? `Due ${fmtDay(due)}` : 'Own deadline each'}</small></header>
              <ul>
                {items.map((a) => (
                  <li key={`${a.uid}/${a.id}`}><button type="button" className="apr-per" onClick={() => onOpen(a)}>{name(a.uid)}
                    <small>{a.stage === 'talk' ? 'Talk needed' : a.stage === 'reply' ? 'After the talk' : a.stage === 'acknowledge' ? 'Seeing the result' : `${name(a.lineManagerUid ?? '')}’s team`}</small></button></li>
                ))}
              </ul>
              {c.key === 'hr' ? <Button variant="ghost" onClick={onSignOff} disabled={!items.length}>Review {items.length}<span className="apr-sr"> for sign-off</span></Button>
                : c.key !== 'complete' && <Button variant="ghost" onClick={() => nudge(c.key, items)} disabled={!items.length || nudged[c.key]} busy={busy === `n-${c.key}`}>{nudged[c.key] ? 'Reminded' : `Nudge ${items.length}`}<span className="apr-sr"> in {c.title}</span></Button>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
