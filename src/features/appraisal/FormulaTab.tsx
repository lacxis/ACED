import { useState } from 'react';
import type { Appraisal } from '@/types';
import { fmtDay } from '@/domain/dates';
import { gradeForPercent } from '@/domain/appraisal';
import { scoreAppraisal, type AppraisalFormula, type FormulaRater, type FormulaSection } from '@/domain/appraisal-score';
import { saveAppraisalFormula } from '@/services/db';
import { useAppraisalFormula } from '@/services/hooks';
import { Button, Card, LoadingState } from '@/ui/components';
import { useAct } from '../admin/shared';
import './Appraisals.css';

/* HR's scoring formula (phase 5), as in the approved mockup: a weight per section and rater,
   the form's key, and a preview on one past appraisal. Saving is for quarters started from now;
   applying it to the open quarter is a separate, one-off action on the quarter. */

type Key = 'ks' | 'kp' | 'km' | 'qs' | 'qm';
const PARTS: { k: Key; section: FormulaSection; rater: FormulaRater; title: string; who: string }[] = [
  { k: 'ks', section: 'kpi', rater: 'staff', title: 'Key results', who: 'own score' },
  { k: 'kp', section: 'kpi', rater: 'pm', title: 'Key results', who: 'project manager' },
  { k: 'km', section: 'kpi', rater: 'manager', title: 'Key results', who: 'line manager' },
  { k: 'qs', section: 'qual', rater: 'staff', title: 'Qualities', who: 'own score' },
  { k: 'qm', section: 'qual', rater: 'manager', title: 'Qualities', who: 'line manager' },
];
const EXAMPLE: Record<Key, number> = { ks: 10, kp: 20, km: 40, qs: 10, qm: 20 };
const KEY_ROWS: [number, number, string, string][] = [[5, 100, 'A+', '95–100%'], [4, 90, 'A', '90–94.9%'], [3, 80, 'B+', '80–89.9%'], [2, 70, 'B', '70–79.9%'], [1, 50, 'C', '50–69.9%'], [0, 40, 'D', 'below 50%']];

const fromFormula = (f?: AppraisalFormula | null): Record<Key, string> => {
  const out = { ks: '', kp: '', km: '', qs: '', qm: '' } as Record<Key, string>;
  for (const p of PARTS) { const w = f?.weights.find((x) => x.section === p.section && x.rater === p.rater); if (w) out[p.k] = String(w.pct); }
  return out;
};
const toFormula = (v: Record<Key, string>): AppraisalFormula => ({
  weights: PARTS.filter((p) => Number(v[p.k]) > 0).map((p) => ({ section: p.section, rater: p.rater, pct: Number(v[p.k]) })),
});

export function FormulaTab({ sample }: { sample?: { name: string; appraisal: Appraisal } }) {
  const { formula, known } = useAppraisalFormula();
  if (!known) return <LoadingState label="Loading the formula…" />;
  return <FormulaForm key={JSON.stringify(formula ?? null)} formula={formula} sample={sample} />;
}

function FormulaForm({ formula, sample }: { formula: (AppraisalFormula & { setAt?: string }) | null; sample?: { name: string; appraisal: Appraisal } }) {
  const { busy, act } = useAct();
  const [v, setV] = useState(() => fromFormula(formula));
  const total = Math.round(PARTS.reduce((t, p) => t + (Number(v[p.k]) || 0), 0) * 10) / 10;
  const ready = total === 100 && PARTS.every((p) => v[p.k] === '' || (Number(v[p.k]) >= 0 && Number(v[p.k]) <= 100));
  const now = sample ? scoreAppraisal(sample.appraisal, formula) : null;
  const these = sample && ready ? scoreAppraisal(sample.appraisal, toFormula(v)) : null;

  return (
    <div className="apr">
      <header className="apr__top"><div>
        <h2>Scoring formula</h2>
        <p>{formula
          ? `In use since ${fmtDay(formula.setAt ?? '', { day: 'numeric', month: 'short', year: 'numeric' })}. Quarters started from now use it; finished appraisals never change.`
          : 'Waiting for HR’s official weights. Until then every score counts equally and results are marked provisional.'}</p>
      </div></header>
      <div className="apr__two">
        <Card>
          <div className="apr__row"><h3 className="apr__sp">Weights</h3><b className={total === 100 ? 'apr__good' : 'apr__warn'}>{total}% of 100%</b></div>
          {PARTS.map((p) => (
            <label className="apr__wt" key={p.k}>
              <span>{p.title}, <small>{p.who}</small></span>
              <input type="number" inputMode="decimal" min={0} max={100} step={0.1} value={v[p.k]}
                onChange={(e) => setV({ ...v, [p.k]: e.target.value })} />
            </label>
          ))}
          <small className="apr__note">With no project manager, that weight is shared among the others.</small>
          <div className="apr__acts">
            <Button variant="ghost" onClick={() => setV(Object.fromEntries(PARTS.map((p) => [p.k, String(EXAMPLE[p.k])])) as Record<Key, string>)}>Try example weights</Button>
            <Button disabled={!ready || busy !== ''} onClick={() => act('save', () => saveAppraisalFormula(toFormula(v)), 'Saved. Quarters started from now use these weights.')}>Save the weights</Button>
          </div>
          {formula && <Button variant="ghost" disabled={busy !== ''} onClick={() => act('clear', () => saveAppraisalFormula(null), 'Results are provisional again.')}>Go back to provisional</Button>}
        </Card>
        <div className="apr__stack">
          <Card>
            <h3>From scores to a grade</h3>
            <small>As on the ACED form. An average of 3.5 falls halfway, at 85%.</small>
            <table className="apr__key"><tbody>{KEY_ROWS.map(([n, pct, g, r]) => <tr key={n}><th scope="row">{n}</th><td>{pct}%</td><td><b>{g}</b></td><td><small>{r}</small></td></tr>)}</tbody></table>
          </Card>
          {sample && (
            <Card>
              <h3>Try it on {sample.name}</h3>
              <div className="apr__row apr__try">
                <div><small>{formula ? 'The weights in use' : 'Equal weights'}</small><b className="apr__big">{now ? now.grade : '–'}</b>{now ? `${now.percent}%` : 'No scores'}</div>
                <div data-testid="try-these"><small>These settings</small><b className="apr__big">{these ? gradeForPercent(these.percent) : '–'}</b>{these ? `${these.percent}%` : ready ? 'No scores' : 'Needs 100%'}</div>
              </div>
              <small className="apr__note">A preview only. Finished appraisals never change.</small>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
