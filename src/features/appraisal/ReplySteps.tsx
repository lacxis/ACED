import { useState } from 'react';
import type { Appraisal } from '@/types';
import { gapsWorthDiscussing } from '@/domain/appraisal-flow';
import { refLabel } from '@/domain/appraisal-view';
import { respondToAppraisal, replyToAppraisal } from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { Button, Card } from '@/ui/components';
import { useAct } from '../admin/shared';

export interface Names { first: string; manager: string; hr: string }
const ref = (a: Appraisal) => ({ uid: a.uid, id: a.id });
const scoreAt = (a: Appraisal, r: string) => {
  const [k, x, y] = r.split(':');
  return k === 'kpi' ? a.kpis[Number(x)] : a.qualitative.find((s) => s.key === x)?.items[Number(y)];
};

function Pick({ value, on, label }: { value: 'agree' | 'discuss' | 'disagree' | ''; on: (v: 'agree' | 'discuss' | 'disagree') => void; label: [string, 'discuss' | 'disagree', string] }) {
  return (
    <div className="apr__acts" role="group" aria-label="Your answer">
      <button type="button" className="apr-tog" aria-pressed={value === 'agree'} onClick={() => on('agree')}>I agree</button>
      <button type="button" className="apr-tog" aria-pressed={value === label[1]} onClick={() => on(label[1])}>{label[2]}</button>
    </div>
  );
}

/** The employee sees the result: "I agree" goes to HR; "I'd like to discuss" asks the line manager to talk. */
export function ResultReply({ a, names, onDone }: { a: Appraisal; names: Names; onDone: () => void }) {
  const { busy, act } = useAct();
  const [answer, setAnswer] = useState<'agree' | 'discuss' | 'disagree' | ''>('');
  const [picks, setPicks] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const gaps = gapsWorthDiscussing(a);
  // One talk only: after a talk (sent back since), the choice is agree or still disagree.
  const talked = !!a.talk && !a.talk.missed;
  const discuss = answer === 'discuss';
  const ready = answer === 'agree' || answer === 'disagree' || (discuss && (picks.length > 0 || note.trim() !== ''));
  const send = () => act('reply', async () => {
    await respondToAppraisal(ref(a), answer as 'agree' | 'discuss' | 'disagree', { ...(discuss && picks.length ? { items: picks } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    notifyApprovers('appraisal', a.uid, a.id);
  }, discuss ? `${names.manager} has been asked to talk` : 'Sent to HR').then((ok) => ok && onDone());
  return (
    <Card>
      <h3>What do you think?</h3>
      <Pick value={answer} on={setAnswer} label={talked ? ['', 'disagree', 'I still disagree'] : ['', 'discuss', 'I’d like to discuss']} />
      {discuss && gaps.length > 0 && (
        <fieldset className="apr-picks">
          <legend>What would you like to talk about?</legend>
          {gaps.map((r) => (
            <label key={r} className="apr-opt">
              <input type="checkbox" checked={picks.includes(r)} onChange={(e) => setPicks((p) => (e.target.checked ? [...p, r] : p.filter((x) => x !== r)))} />
              <span>{refLabel(a, r)}<br /><small>You {scoreAt(a, r)?.staff}, {names.manager} {scoreAt(a, r)?.manager}</small></span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="apr-field">{discuss ? `${gaps.length ? 'Or tell' : 'Tell'} ${names.manager} in your own words` : 'Comment (optional)'}
        <textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="apr__acts">
        <Button onClick={send} disabled={!ready} busy={busy === 'reply'}>{!answer ? 'Choose one to continue' : discuss ? `Ask ${names.manager} to talk` : 'Send to HR'}</Button>
      </div>
      <small>If you don’t reply in 5 working days, it moves to HR and the record says so.</small>
    </Card>
  );
}

/** After the talk: "I agree" or "I still disagree". It goes to HR either way. */
export function SecondReply({ a, names, onDone }: { a: Appraisal; names: Names; onDone: () => void }) {
  const { busy, act } = useAct();
  const [answer, setAnswer] = useState<'agree' | 'discuss' | 'disagree' | ''>('');
  const [note, setNote] = useState('');
  const send = () => act('reply2', async () => {
    await replyToAppraisal(ref(a), answer as 'agree' | 'disagree', note.trim() || undefined);
    notifyApprovers('appraisal', a.uid, a.id);
  }, 'Sent to HR').then((ok) => ok && onDone());
  return (
    <Card>
      <h3>Are you happy with this?</h3>
      <Pick value={answer} on={setAnswer} label={['', 'disagree', 'I still disagree']} />
      <label className="apr-field">Comment (optional)<textarea value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="apr__acts"><Button onClick={send} disabled={!answer} busy={busy === 'reply2'}>{answer ? 'Send to HR' : 'Choose one to continue'}</Button></div>
      <small>Either way it goes to {names.hr}, who makes the final decision.</small>
    </Card>
  );
}

/** What was asked, what the line manager decided, and the employee's answer. For the employee and HR. */
export function TalkCard({ a, names, forHr }: { a: Appraisal; names: Names; forHr: boolean }) {
  const r = a.response, t = a.talk, rep = a.reply;
  if (!r && !t) return null;
  const who = forHr ? names.first : 'You';
  const disagrees = rep?.answer === 'disagree' || r?.answer === 'disagree';
  const title = t?.missed ? 'The talk didn’t happen' : disagrees ? (forHr ? `${names.first} still disagrees` : 'You still disagree')
    : rep?.answer === 'agree' ? 'Talked, and agreed' : r?.answer === 'agree' ? 'Agreed with the result' : r?.answer === 'none' ? 'No reply' : t ? 'Outcome of the talk' : 'Asked to discuss';
  return (
    <Card>
      <h3><span className={t?.missed || disagrees || r?.answer === 'none' ? 'apr__warn' : 'apr__good'}>{title}</span></h3>
      {r?.answer === 'none' && <p className="apr-quote">No reply came within 5 working days.</p>}
      {r?.answer === 'discuss' && <>
        <small className="apr__note">{who} asked about</small>
        {r.items?.map((x) => <p key={x} className="apr-quote">{refLabel(a, x)}</p>)}
      </>}
      {r?.note && <p className="apr-quote">“{r.note}”</p>}
      {t?.missed && <p className="apr-quote">{names.manager} didn’t record a talk within 5 working days. This doesn’t count against {forHr ? names.first : 'you'}.</p>}
      {t && !t.missed && <>
        <small className="apr__note">{names.manager} {t.outcome === 'changed' ? 'changed the scores' : 'kept the scores'}</small>
        {t.changes?.map((c) => <p key={c.ref} className="apr-quote">{refLabel(a, c.ref)} <b>{c.from ?? '–'} to {c.to}</b></p>)}
        {t.reason && <p className="apr-quote">“{t.reason}”</p>}
      </>}
      {rep && <>
        <small className="apr__note">{who} answered</small>
        <p className="apr-quote">{rep.answer === 'none' ? 'No reply came in time.' : rep.answer === 'agree' ? 'Agreed.' : 'Still disagrees.'}{rep.note ? ` “${rep.note}”` : ''}</p>
      </>}
    </Card>
  );
}
