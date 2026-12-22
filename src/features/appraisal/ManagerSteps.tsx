import { useState } from 'react';
import type { Appraisal } from '@/types';
import { gapsWorthDiscussing, scoreRefs, stillDisagrees } from '@/domain/appraisal-flow';
import { gradeForPercent } from '@/domain/appraisal';
import { fmtDay } from '@/domain/dates';
import { refLabel } from '@/domain/appraisal-view';
import type { AppraisalFormula } from '@/domain/appraisal-score';
import { scoreAppraisal } from '@/domain/appraisal-score';
import { advanceAppraisal, extendAppraisal, recordAppraisalTalk, sendAppraisalBack } from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { Button, Card } from '@/ui/components';
import { useAct } from '../admin/shared';
import { ScoreItem } from './ScoreItem';
import type { Names } from './ReplySteps';

const ref = (a: Appraisal) => ({ uid: a.uid, id: a.id });
const managerAt = (a: Appraisal, r: string) => {
  const [k, x, y] = r.split(':');
  return k === 'kpi' ? a.kpis[Number(x)]?.manager : a.qualitative.find((s) => s.key === x)?.items[Number(y)]?.manager;
};

/** After the talk, the line manager changes their own scores or keeps them, with a reason either way. */
export function RecordTalk({ a, names, onDone }: { a: Appraisal; names: Names; onDone: () => void }) {
  const { busy, act } = useAct();
  const [outcome, setOutcome] = useState<'changed' | 'kept' | ''>('');
  const [reason, setReason] = useState('');
  const [next, setNext] = useState<Record<string, number>>({});
  const asked = a.response?.items?.length ? a.response.items : gapsWorthDiscussing(a);
  const list = asked.length ? asked : scoreRefs(a);
  const changed = Object.entries(next).filter(([r, v]) => managerAt(a, r) !== v);
  const gap = !outcome ? 'Choose an outcome first.' : outcome === 'changed' && !changed.length ? 'Change at least one score, or choose Keep scores.' : !reason.trim() ? 'Add a short reason.' : '';
  const send = () => act('talk', async () => {
    const scores = outcome === 'changed' ? {
      kpis: a.kpis.map((_, i) => (`kpi:${i}` in next ? { manager: next[`kpi:${i}`] } : {})),
      qualitative: a.qualitative.map((s) => ({ items: s.items.map((_, i) => (`qual:${s.key}:${i}` in next ? { manager: next[`qual:${s.key}:${i}`] } : {})) })),
    } : {};
    await recordAppraisalTalk(ref(a), outcome as 'changed' | 'kept', reason.trim(), scores);
    notifyApprovers('appraisal', a.uid, a.id);
  }, `Sent to ${names.first}`).then((ok) => ok && onDone());
  return (
    <>
      {a.response && (
        <Card>
          <h3>{names.first} asked about</h3>
          {a.response.items?.map((x) => <p key={x} className="apr-quote">{refLabel(a, x)}</p>)}
          {a.response.note && <p className="apr-quote">“{a.response.note}”</p>}
        </Card>
      )}
      <Card>
        <h3>After you’ve talked</h3>
        <div className="apr__acts" role="group" aria-label="Outcome">
          <button type="button" className="apr-tog" aria-pressed={outcome === 'changed'} onClick={() => setOutcome('changed')}>Change scores</button>
          <button type="button" className="apr-tog" aria-pressed={outcome === 'kept'} onClick={() => setOutcome('kept')}>Keep scores</button>
        </div>
        {outcome === 'changed' && list.map((r) => (
          <ScoreItem key={r} title={refLabel(a, r)} value={next[r] ?? managerAt(a, r)} editable onChange={(v) => setNext((n) => ({ ...n, [r]: v }))} />
        ))}
        {outcome && (
          <label className="apr-field">{outcome === 'changed' ? 'Why are you changing them?' : 'Why do they stay the same?'}
            <textarea value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        <small>{names.first} and HR will see this. The old scores are kept with the record.</small>
        <div className="apr__acts"><Button onClick={send} disabled={!!gap} busy={busy === 'talk'}>Send the outcome to {names.first}</Button></div>
        {gap && <small aria-live="polite">{gap}</small>}
      </Card>
    </>
  );
}

/** Send it back one stage with a note, kept in the history. */
export function SendBack({ a, to, mode, onDone }: { a: Appraisal; to: string; mode?: 'manager' | 'talk'; onDone: () => void }) {
  const { busy, act } = useAct();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  if (!open) return <div className="apr__acts"><Button variant="ghost" onClick={() => setOpen(true)}>{mode === 'talk' ? 'Send back for the talk' : `Send back to ${to}`}</Button></div>;
  const send = () => act('back', async () => { await sendAppraisalBack(ref(a), note.trim(), mode); notifyApprovers('appraisal', a.uid, a.id); }, `Sent back to ${to}`).then((ok) => ok && onDone());
  return (
    <Card>
      <h3>{mode === 'talk' ? 'Send back for the talk' : `Send back to ${to}`}</h3>
      <label className="apr-field">What needs changing?<textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="apr__acts">
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button onClick={send} disabled={!note.trim()} busy={busy === 'back'}>Send back</Button>
      </div>
    </Card>
  );
}

/** HR's final result. A percentage other than the calculated one needs a reason; so does a disagreement. */
export function HrSignOff({ a, formula, names, onDone }: { a: Appraisal; formula: AppraisalFormula | null; names: Names; onDone: () => void }) {
  const { busy, act } = useAct();
  const calc = scoreAppraisal(a, formula);
  const [pct, setPct] = useState(calc ? String(calc.percent) : '');
  const [why, setWhy] = useState('');
  const [note, setNote] = useState(a.hrSignOff ?? '');
  const f = pct.trim() === '' ? NaN : Number(pct);
  const ok = Number.isFinite(f) && f >= 0 && f <= 100;
  const changed = ok && !!calc && Math.abs(f - calc.percent) >= 0.05;
  const disagree = stillDisagrees(a);
  const need = changed || disagree;
  const sign = () => act('sign', async () => {
    await advanceAppraisal(a.uid, a.id, { finalScore: Math.round(f * 10) / 10, hrSignOff: note,
      ...(changed ? { overrideReason: why.trim() } : {}), ...(disagree ? { disagreeReason: why.trim() } : {}) });
    notifyApprovers('appraisal', a.uid, a.id);
  }, 'Appraisal signed off').then((done) => done && onDone());
  return (
    <Card>
      <h3>Final result</h3>
      <label className="apr-field">Final percentage
        <input type="number" inputMode="decimal" min={0} max={100} step={0.1} value={pct} onChange={(e) => setPct(e.target.value)} />
      </label>
      <small aria-live="polite">{ok ? `Grade ${gradeForPercent(f)}. ${calc ? (changed ? `Calculated: ${calc.percent}%${calc.provisional ? ', provisional' : ''}.` : 'Same as calculated.') : ''}` : 'Enter a number from 0 to 100.'}</small>
      {need && (
        <label className="apr-field">{disagree ? 'Reason for your decision' : 'Why did you change it?'}
          <textarea value={why} maxLength={2000} onChange={(e) => setWhy(e.target.value)} />
          <small>Required. It’s kept with the record{disagree ? ` and ${names.first} sees it` : ''}.</small>
        </label>
      )}
      <label className="apr-field">Sign-off note (optional)<textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="apr__acts"><Button onClick={sign} disabled={!ok || (need && !why.trim())} busy={busy === 'sign'}>Sign off</Button></div>
    </Card>
  );
}

/** HR gives this one person a week more on the reply or the talk. Once. */
export function ExtendOnce({ a }: { a: Appraisal }) {
  const { busy, act } = useAct();
  return (
    <Card>
      <div className="apr__row">
        <div className="apr__sp"><h3>{a.stage === 'talk' ? 'The talk is open' : 'Waiting for a reply'}</h3><small>{a.dueBy ? `Due ${fmtDay(a.dueBy)}.` : ''} Everyone else keeps the quarter’s dates.</small></div>
        <Button variant="ghost" onClick={() => act('ext', () => extendAppraisal({ uid: a.uid, id: a.id }), 'One more week given')} disabled={!!a.extended || !a.dueBy} busy={busy === 'ext'}>{a.extended ? 'One more week given' : 'Give one more week'}</Button>
      </div>
    </Card>
  );
}
