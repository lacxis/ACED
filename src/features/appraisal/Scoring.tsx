import { useState } from 'react';
import type { Appraisal } from '@/types';
import { missingFor } from '@/domain/appraisal-view';
import { scoreAppraisal, type AppraisalFormula } from '@/domain/appraisal-score';
import { advanceAppraisal, saveAppraisal } from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { Button, Card } from '@/ui/components';
import { useAct } from '../admin/shared';
import { ScoreSheet, type Rater, type SheetNames } from './ScoreSheet';
import { SendBack } from './ManagerSteps';

type Goal = { kra: string; kpi: string; target: string };

/* Scoring for whoever has the form now: the employee's self-review, the project manager's key
   results, or the line manager's scores with comments and next quarter's goals. Saved as a draft
   any time; submitting locks it and moves it on. */
export function Scoring({ a, rater, names, nextName, backTo, formula, onDone }: {
  a: Appraisal; rater: Rater; names: SheetNames & { manager: string }; nextName: string; backTo?: string;
  formula: AppraisalFormula | null; onDone: () => void;
}) {
  const { busy, act } = useAct();
  const [d, setD] = useState<Appraisal>(() => structuredClone(a));
  const left = missingFor(d, rater);
  const mgr = rater === 'manager';
  const setKpi = (i: number, v: number) => setD((x) => ({ ...x, kpis: x.kpis.map((r, j) => (j === i ? { ...r, [rater]: v } : r)) }));
  const setQual = (si: number, ii: number, v: number) => setD((x) => ({ ...x, qualitative: x.qualitative.map((s, j) => (j !== si ? s : { ...s, items: s.items.map((it, k) => (k === ii ? { ...it, [rater === 'staff' ? 'staff' : 'manager']: v } : it)) })) }));
  const goals: Goal[] = d.nextGoals?.length ? d.nextGoals : [{ kra: '', kpi: '', target: '' }];
  const setGoal = (i: number, k: keyof Goal, v: string) => setD((x) => { const g = [...goals]; g[i] = { ...g[i], [k]: v }; return { ...x, nextGoals: g }; });
  const two = (l?: string[]) => [l?.[0] ?? '', l?.[1] ?? ''];
  const setList = (k: 'strengths' | 'improvements', i: number, v: string) => setD((x) => { const l = two(x[k]); l[i] = v; return { ...x, [k]: l }; });

  const patch = (): Partial<Appraisal> => rater === 'staff'
    ? { kpis: d.kpis, qualitative: d.qualitative, position: d.position, qualification: d.qualification, yearsInPosition: d.yearsInPosition, employeeComment: d.employeeComment }
    : rater === 'pm' ? { kpis: d.kpis }
    : { kpis: d.kpis, qualitative: d.qualitative, strengths: two(d.strengths), improvements: two(d.improvements), lineManagerRecommendation: d.lineManagerRecommendation,
      nextGoals: goals.filter((g) => g.kra.trim()) };
  const save = () => act('save', () => saveAppraisal(a.uid, a.id, patch()), 'Saved. You can carry on later.');
  const submit = () => act('submit', async () => { await advanceAppraisal(a.uid, a.id, patch()); notifyApprovers('appraisal', a.uid, a.id); }, `Sent to ${nextName}`).then((ok) => ok && onDone());
  const calc = mgr ? scoreAppraisal(d, formula) : null;

  return (
    <div className="apr__stack">
      {rater === 'staff' && <Card><small><b>0</b> unacceptable, <b>1</b> poor, <b>2</b> needs improvement, <b>3</b> good, <b>4</b> very good, <b>5</b> excellent</small></Card>}
      {rater === 'pm' && <Card><small>You only see and score the key results.</small></Card>}
      {calc && <Card><h3>{calc.percent}%, grade {calc.grade}</h3><small>From every score so far, {calc.provisional ? 'provisional' : 'HR’s formula'}. {names.staff}’s{names.pm && a.pmUid ? ` and ${names.pm}’s` : ''} scores sit under each scale.</small></Card>}
      {rater === 'staff' && (
        <Card>
          <h3>About you</h3>
          <label className="apr-field">Position<input value={d.position ?? ''} maxLength={200} onChange={(e) => setD({ ...d, position: e.target.value })} /></label>
          <label className="apr-field">Years in position<input value={d.yearsInPosition ?? ''} maxLength={50} onChange={(e) => setD({ ...d, yearsInPosition: e.target.value })} /></label>
          <label className="apr-field">Highest qualification<input value={d.qualification ?? ''} maxLength={200} onChange={(e) => setD({ ...d, qualification: e.target.value })} /></label>
        </Card>
      )}
      <ScoreSheet a={d} rater={rater} editable names={names} onKpi={setKpi} onQual={setQual} />
      {mgr && (
        <Card>
          <h3>In your words</h3>
          {[0, 1].map((i) => <label key={`s${i}`} className="apr-field">Going well {i + 1}<textarea value={two(d.strengths)[i]} maxLength={2000} onChange={(e) => setList('strengths', i, e.target.value)} /></label>)}
          {[0, 1].map((i) => <label key={`w${i}`} className="apr-field">To work on {i + 1}<textarea value={two(d.improvements)[i]} maxLength={2000} onChange={(e) => setList('improvements', i, e.target.value)} /></label>)}
          <label className="apr-field">Recommendation (optional)<textarea value={d.lineManagerRecommendation ?? ''} maxLength={2000} onChange={(e) => setD({ ...d, lineManagerRecommendation: e.target.value })} /></label>
        </Card>
      )}
      {mgr && (
        <Card>
          <h3>Goals for next quarter</h3>
          <small>These fill in {names.staff}’s key results next quarter.</small>
          {goals.map((g, i) => (
            <div key={i} className="apr-goal">
              <label className="apr-field">Goal {i + 1}<input value={g.kra} maxLength={1000} onChange={(e) => setGoal(i, 'kra', e.target.value)} /></label>
              <label className="apr-field">Target<input value={g.target} maxLength={1000} onChange={(e) => setGoal(i, 'target', e.target.value)} /></label>
            </div>
          ))}
          <div className="apr__acts"><Button variant="ghost" onClick={() => setD({ ...d, nextGoals: [...goals, { kra: '', kpi: '', target: '' }] })} disabled={goals.length >= 30}>Add a goal</Button></div>
        </Card>
      )}
      {rater === 'staff' && <Card><label className="apr-field">Your comments (optional)<textarea value={d.employeeComment ?? ''} maxLength={2000} onChange={(e) => setD({ ...d, employeeComment: e.target.value })} /></label></Card>}
      <div>
        <div className="apr__acts">
          <Button variant="ghost" onClick={save} busy={busy === 'save'}>Save for later</Button>
          <Button onClick={submit} disabled={left > 0} busy={busy === 'submit'}>{left ? `${left} score${left > 1 ? 's' : ''} left before you can submit` : `Submit to ${nextName}`}</Button>
        </div>
        <small>Once submitted, your scores are locked.</small>
      </div>
      {backTo && <SendBack a={a} to={backTo} onDone={onDone} />}
    </div>
  );
}
