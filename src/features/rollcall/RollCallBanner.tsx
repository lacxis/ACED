import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Employee } from '@/types';
import { businessTime, hmToMinutes } from '@/domain/time';
import { canConfigure, isHR } from '@/domain/permissions';
import { ServerError } from '@/services/api';
import { callDay, useMyRollCall, useRollCallLive } from '@/services/day';
import { Button } from '@/ui/components';
import { hmAp } from '@/features/today/view';
import './RollCall.css';

const at = (ms: number) => hmAp(hmToMinutes(businessTime(new Date(ms))));

/** On every screen while a roll call is on. Part of the app's first load, so it never waits for a download. */
export function RollCallBanner({ me }: { me: Employee }) {
  const live = useRollCallLive();
  const mine = useMyRollCall(live?.id ?? null, me.uid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [change, setChange] = useState(false);
  if (!live) return null;
  const answer = async (status: 'safe' | 'out') => {
    setBusy(true); setError('');
    try { await callDay({ action: 'rollcall.answer', id: live.id, status }); setChange(false); }
    catch (e) {
      setError(e instanceof ServerError && e.code === 'not_found' ? 'The roll call has just ended.'
        : 'It didn’t send. Tell the person with the list, then try again.');
    } finally { setBusy(false); }
  };
  const asked = !!mine; // on the list, or answered anyway
  const done = mine?.status && !change;
  return (
    <section className={`roll ui-new${done ? ' is-done' : asked ? '' : ' is-quiet'}`} aria-label="Roll call" role={done ? undefined : 'alert'}>
      <div>
        <h2>{done ? (mine.status === 'safe' ? 'You’re marked safe' : 'You’re marked as not in the building') : live.drill ? 'Roll call, practice' : 'Roll call: are you safe?'}</h2>
        <p>{done ? `At ${at(mine.at ?? live.startedAt)}${mine.by ? ` by ${mine.by}` : ''}. ${mine.status === 'safe' ? 'Stay with your group until it’s over.' : ''}`
          : asked ? (live.drill ? `${live.byName} started a practice at ${at(live.startedAt)}.` : 'Get to safety first, then answer.')
          : `${live.byName} started one at the office${live.drill ? ' for practice' : ''}. Answer only if you’re in the building.`}</p>
        {error && <p className="roll__err" role="alert">{error}</p>}
      </div>
      <div className="roll__acts">
        {done ? <button type="button" className="roll__link" onClick={() => setChange(true)}>Change it</button> : (
          <>
            <Button size="lg" busy={busy} onClick={() => void answer('safe')}>I’m safe</Button>
            {asked && <Button variant="ghost" disabled={busy} onClick={() => void answer('out')}>I’m not in the building</Button>}
          </>
        )}
        {(isHR(me.roles) || canConfigure(me.roles)) && <Link className="roll__link" to="/rollcall">See the list</Link>}
      </div>
    </section>
  );
}
