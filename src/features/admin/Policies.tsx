import { useState } from 'react';
import type { Employee } from '@/types';
import { fmtDay } from '@/domain/dates';
import { clocksIn } from '@/domain/permissions';
import { reasonFor } from '@/services/api';
import { callPeople, useAllAcks, usePolicies } from '@/services/people';
import { Button, Card, LoadingState, useToast } from '@/ui/components';

/** HR and admin post policies; everyone is asked to read and accept each one on Today. Here: who has, and who hasn't. */
export function Policies({ staff }: { staff: Employee[] }) {
  const list = usePolicies();
  const acks = useAllAcks(true);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState<string | null>(null);
  const { show } = useToast();
  const people = staff.filter((s) => !s.archived && clocksIn(s.roles));
  const post = async () => {
    setBusy(true);
    try { await callPeople({ action: 'policy.post', title, body }); setTitle(''); setBody(''); show('Posted. Everyone sees it on Today until they accept it.'); }
    catch (e) { show(reasonFor(e, 'Could not post it. Try again.'), 'error'); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    try { await callPeople({ action: 'policy.remove', id }); setGone(null); show('Removed, with its acceptances.'); }
    catch (e) { show(reasonFor(e, 'Could not remove it.'), 'error'); }
  };
  return (
    <div className="adm__pol">
      <Card as="section">
        <h2>Post a policy</h2>
        <p className="adm__muted">Everyone is asked to read it and tap “I accept”. You see who has.</p>
        <form className="adm__fields" onSubmit={(e) => { e.preventDefault(); void post(); }}>
          <label>Title<input value={title} maxLength={120} required placeholder="For example: Leave policy 2027" onChange={(e) => setTitle(e.target.value)} /></label>
          <label>Text<textarea value={body} maxLength={8000} rows={8} required onChange={(e) => setBody(e.target.value)} /><small>Plain text. Blank lines start a new paragraph.</small></label>
          <div><Button type="submit" busy={busy} disabled={!title.trim() || !body.trim()}>Post it</Button></div>
        </form>
      </Card>
      {list === undefined ? <LoadingState label="Loading policies…" /> : list.map((p) => {
        const got = acks?.[p.id] ?? {};
        const yes = people.filter((s) => got[s.uid]); const no = people.filter((s) => !got[s.uid]);
        return (
          <Card as="section" key={p.id}>
            <div className="adm__polh"><h2>{p.title}</h2><span className={`adm__chip ${no.length ? 'is-warn' : 'is-good'}`}>{yes.length} of {people.length} accepted</span></div>
            <p className="adm__muted">Posted by {p.postedBy}, {fmtDay(new Date(p.postedAt).toISOString().slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            <div className="adm__polbar" aria-hidden="true"><span style={{ transform: `scaleX(${people.length ? yes.length / people.length : 0})` }} /></div>
            {no.length > 0 && <p><b>Still to accept:</b> {no.map((s) => `${s.firstName} ${s.lastName}`).join(', ')}</p>}
            {gone === p.id ? (
              <div className="adm__acts"><Button variant="ghost" onClick={() => setGone(null)}>Keep it</Button><Button variant="danger" onClick={() => void remove(p.id)}>Remove it and its acceptances</Button></div>
            ) : <button type="button" className="adm__link" onClick={() => setGone(p.id)}>Remove</button>}
          </Card>
        );
      })}
    </div>
  );
}
