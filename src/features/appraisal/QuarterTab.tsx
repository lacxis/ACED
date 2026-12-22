import { useState } from 'react';
import type { Appraisal, AppraisalCycle } from '@/types';
import { addDays, fmtDay } from '@/domain/dates';
import { businessDate } from '@/domain/time';
import { applyFormulaToCycle, startAppraisalCycle } from '@/services/db';
import { useAppraisalFormula, useSettings } from '@/services/hooks';
import { isWorkingDay } from '@/domain/schedule';
import { Button, Card } from '@/ui/components';
import { useAct } from '../admin/shared';

/* Start a quarter (name, period, due date per stage: two weeks each by default), and apply HR's
   saved formula once to an open quarter. Finished appraisals never change. */
const QUARTERS = ['January to March', 'April to June', 'July to September', 'October to December'];
const STAGES: [keyof AppraisalCycle['due'], string][] = [['employee', 'Self-review'], ['pm', 'Project manager'], ['manager', 'Line manager'], ['hr', 'HR sign-off']];
const idOf = (name: string) => name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

export function QuarterTab({ cycles, list }: { cycles: Record<string, AppraisalCycle>; list: Appraisal[] }) {
  const { busy, act } = useAct();
  const { formula } = useAppraisalFormula();
  const today = businessDate();
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const next = m >= 10 ? `Q1 ${y + 1}` : `Q${Math.floor((m - 1) / 3) + 2} ${y}`;
  const [name, setName] = useState(next);
  const qm = /^Q([1-4])\s+(\d{4})$/i.exec(name.trim());
  const [period, setPeriod] = useState('');
  const shownPeriod = period || (qm ? `${QUARTERS[Number(qm[1]) - 1]} ${qm[2]}` : '');
  const [due, setDue] = useState<AppraisalCycle['due']>({ employee: addDays(today, 14), pm: addDays(today, 28), manager: addDays(today, 42), hr: addDays(today, 56) });
  const [asking, setAsking] = useState('');
  const settings = useSettings();
  const offDay = STAGES.find(([k]) => due[k] && !isWorkingDay(due[k], settings));
  const ordered = !offDay && STAGES.every(([k], i) => due[k] >= today && (i === 0 || due[k] >= due[STAGES[i - 1][0]]));
  const exists = !!cycles[idOf(name)];
  const start = () => act('start', () => startAppraisalCycle({ id: idOf(name), name: name.trim(), period: shownPeriod, due }), `${name.trim()} started`);
  const open = Object.entries(cycles).filter(([id]) => list.some((a) => a.id === id && a.stage !== 'complete'));
  const unfinished = (id: string) => list.filter((a) => a.id === id && a.stage !== 'complete').length;

  return (
    <div className="apr__two">
      <Card>
        <h2>Start a quarter</h2>
        <small>{formula ? 'HR’s saved weights are copied into the quarter when it starts.' : 'No weights saved yet, so results will be provisional.'}</small>
        <label className="apr-field">Name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></label>
        <label className="apr-field">Period<input value={shownPeriod} maxLength={100} onChange={(e) => setPeriod(e.target.value)} /></label>
        {STAGES.map(([k, l]) => (
          <label key={k} className="apr-field">{l} due<input type="date" value={due[k]} min={today} onChange={(e) => setDue({ ...due, [k]: e.target.value })} /></label>
        ))}
        <small aria-live="polite">{exists ? `${name.trim()} has already started.` : offDay ? `${offDay[1]} is due on a weekend or holiday. Pick a working day.` : !ordered ? 'Each date must be today or later, and not before the stage above it.' : 'The reply and the talk each get 5 working days from when they open.'}</small>
        <div className="apr__acts"><Button onClick={start} disabled={!idOf(name) || exists || !ordered} busy={busy === 'start'}>Start {name.trim() || 'the quarter'}</Button></div>
      </Card>
      <Card>
        <h2>Apply the formula to an open quarter</h2>
        <small>Once a quarter. Unfinished appraisals are scored with HR’s saved weights from then on; finished ones keep their result.</small>
        {!open.length && <p className="apr-quote">No quarter has unfinished appraisals.</p>}
        {open.map(([id, c]) => (
          <div key={id} className="apr-qrow">
            <div className="apr__row"><div className="apr__sp"><b>{c.name}</b><br /><small>{c.formulaAppliedAt ? `Formula applied ${fmtDay(c.formulaAppliedAt)}` : c.formula ? 'Started with HR’s weights' : 'Provisional'}</small></div>
              {!c.formulaAppliedAt && asking !== id && <Button variant="ghost" onClick={() => setAsking(id)} disabled={!formula}>Apply once</Button>}
            </div>
            {asking === id && (
              <div className="apr-note" role="note">
                <b>Apply the saved weights to {c.name}?</b><br />The {unfinished(id)} unfinished appraisals will be scored with them. You can only do this once a quarter.
                <div className="apr__acts"><Button variant="ghost" onClick={() => setAsking('')}>Cancel</Button>
                  <Button onClick={() => act('apply', () => applyFormulaToCycle(id), `Applied to ${c.name}`).then((ok) => ok && setAsking(''))} busy={busy === 'apply'}>Apply to {c.name}</Button></div>
              </div>
            )}
          </div>
        ))}
        {!formula && <small>Save weights under Scoring formula first.</small>}
      </Card>
    </div>
  );
}
