import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import type { Employee, RollCall, RollCallPerson } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { fmtDay } from '@/domain/dates';
import { rollCount } from '@/domain/day';
import { canConfigure, clocksIn, isHR, seesCompanyWide } from '@/domain/permissions';
import { businessDate, businessTime, hmToMinutes } from '@/domain/time';
import { hmAp } from '@/features/today/view';
import { reasonFor, ServerError } from '@/services/api';
import { callDay, usePhones, useRollCallLive, useRollCalls, useWhereabouts } from '@/services/day';
import { useStaff } from '@/services/hooks';
import { Button, Card, HoldButton, LoadingState, Sheet, useToast } from '@/ui/components';
import './RollCall.css';

const at = (ms: number) => hmAp(hmToMinutes(businessTime(new Date(ms))));
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** HR and admin start and run a roll call; executives can watch it. */
export function RollCallPage() {
  const { user } = useAuth();
  if (!user) return null;
  if (!seesCompanyWide(user.roles)) return <Navigate to="/" replace />;
  return <Page me={user} />;
}

function Page({ me }: { me: Employee }) {
  const { staff } = useStaff();
  const live = useRollCallLive();
  const calls = useRollCalls(true);
  const phones = usePhones();
  const phoneOf = (s?: Employee) => (s ? phones?.[s.uid] ?? s.phone : undefined);
  const runs = isHR(me.roles) || canConfigure(me.roles);
  if (live === undefined || calls === undefined) return <div className="rollp ui-new"><LoadingState label="Loading…" /></div>;
  const call = live ? calls.find((c) => c.id === live.id) : undefined;
  return (
    <div className="rollp ui-new">
      <header className="rollp__top"><h1>Roll call</h1><p>{live ? `Started by ${live.byName} at ${at(live.startedAt)}${live.drill ? '. This is a practice.' : ''}` : 'Check that everyone in the office is safe.'}</p></header>
      {live ? <Live id={live.id} call={call} staff={staff} runs={runs} phoneOf={phoneOf} /> : runs ? <Start missing={phones === undefined ? [] : staff.filter((s) => !s.archived && clocksIn(s.roles) && !phoneOf(s)).map((s) => `${s.firstName} ${s.lastName}`)} /> : <Card><p>No roll call is on.</p></Card>}
      <Past calls={calls.filter((c) => c.endedAt).slice(0, 5)} staff={staff} />
    </div>
  );
}

function Start({ missing }: { missing: string[] }) {
  const today = useToday();
  const where = useWhereabouts(today);
  const [drill, setDrill] = useState(false);
  const [busy, setBusy] = useState(false);
  const { show } = useToast();
  const n = Object.values(where ?? {}).filter((p) => p === 'office').length;
  const start = async () => {
    if (busy) return;
    setBusy(true);
    try { await callDay({ action: 'rollcall.start', drill }); }
    catch (e) { show(e instanceof ServerError && e.code === 'conflict' ? 'Someone else has just started one.' : reasonFor(e, 'It didn’t start. Try again.'), 'error'); } finally { setBusy(false); }
  };
  return (
    <Card as="section">
      <h2>{n ? `${people(n)} clocked in at the office` : 'Nobody is clocked in at the office'}</h2>
      <p>Each gets an alert and taps “I’m safe”. People due in who haven’t clocked in are asked too, in case they’re in the building.</p>
      <label className="rollp__opt"><input type="checkbox" checked={drill} onChange={(e) => setDrill(e.target.checked)} /><span><b>This is a practice</b><small>The alert says so, and it’s marked in the record.</small></span></label>
      <HoldButton label={busy ? 'Starting…' : drill ? 'Hold to start a practice' : 'Hold to start a roll call'} holdMs={1000} disabled={busy} onComplete={() => void start()} />
      {missing.length > 0 && (
        <details className="rollp__miss"><summary>{people(missing.length)} {missing.length === 1 ? 'has' : 'have'} no phone number in ACED</summary>
          <p>{missing.join(', ')}. They can add it in Profile, or an admin can in Admin, People.</p></details>
      )}
      <p className="rollp__muted">In danger, call the emergency services first. This list doesn’t call anyone for you.</p>
    </Card>
  );
}

function Live({ id, call, staff, runs, phoneOf }: { id: string; call?: RollCall; staff: Employee[]; runs: boolean; phoneOf: (s?: Employee) => string | undefined }) {
  const { show } = useToast();
  const [busy, setBusy] = useState('');
  const [ending, setEnding] = useState(false);
  const c = rollCount(call?.people);
  const act = async (key: string, f: () => Promise<unknown>, done = '') => {
    setBusy(key);
    try { await f(); if (done) show(done); } catch (e) { show(e instanceof ServerError && e.code === 'rate_limited' ? 'You asked less than a minute ago. Give them a moment.' : reasonFor(e, 'That didn’t work. Try again.'), 'error'); } finally { setBusy(''); }
  };
  const mark = (uid: string, status: 'safe' | null) => act(uid, () => callDay({ action: 'rollcall.mark', id, uid, status }));
  const end = () => act('end', async () => { await callDay({ action: 'rollcall.end', id }); setEnding(false); }, 'Roll call ended.');
  const answered = (s: 'safe' | 'out') => Object.entries(call?.people ?? {}).filter(([, p]) => p.status === s).sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0));
  const done = c.safe + c.out;
  const row = (uid: string, p?: RollCallPerson) => {
    const s = staff.find((x) => x.uid === uid); const name = s ? `${s.firstName} ${s.lastName}` : 'Someone'; const phone = phoneOf(s);
    return (
      <li key={uid}>
        <div><b>{name}</b>{p ? <small>{at(p.at ?? 0)}{p.by ? `, by ${p.by}` : ''}</small> : phone ? <a className="roll__link" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>Call {phone}</a> : <small>No phone number in ACED</small>}</div>
        {runs && (p ? (p.by && p.status === 'safe' ? <Button variant="ghost" busy={busy === uid} onClick={() => void mark(uid, null)}>Undo<span className="rollp__sr"> for {name}</span></Button> : null)
          : <Button busy={busy === uid} onClick={() => void mark(uid, 'safe')}>Mark safe<span className="rollp__sr"> {name}</span></Button>)}
      </li>
    );
  };
  return (
    <>
      <Card as="section">
        <p className="rollp__big" role="status"><b>{done}<small> of {c.of}</small></b><span>{c.waiting.length ? `accounted for. ${people(c.waiting.length)} ${c.waiting.length === 1 ? 'hasn’t' : 'haven’t'} answered.` : 'accounted for. Everyone who clocked in has answered.'}</span></p>
        <div className="rollp__bar" aria-hidden="true"><span style={{ transform: `scaleX(${c.of ? done / c.of : 0})` }} /></div>
        {runs && <div className="roll__acts">
          {(c.waiting.length > 0 || c.maybe.length > 0) && <Button variant="ghost" busy={busy === 'again'} onClick={() => void act('again', () => callDay({ action: 'rollcall.again', id }), 'Asked again.')}>Ask again</Button>}
          <Button variant={c.waiting.length ? 'ghost' : 'primary'} busy={busy === 'end' && !ending} onClick={() => (c.waiting.length ? setEnding(true) : void end())}>End roll call</Button>
        </div>}
      </Card>
      <div className="rollp__two">
        {c.waiting.length > 0 && <Card as="section"><h2>No answer yet</h2><ul className="rollp__list">{c.waiting.map((u) => row(u))}</ul></Card>}
        {c.maybe.length > 0 && <Card as="section"><h2>Due in, not clocked in</h2><p className="rollp__muted">They may have forgotten to clock in, so check if they’re in the building.</p><ul className="rollp__list">{c.maybe.map((u) => row(u))}</ul></Card>}
        {c.safe > 0 && <Card as="section"><h2>Safe</h2><ul className="rollp__list is-safe">{answered('safe').map(([u, p]) => row(u, p))}</ul></Card>}
        {c.out > 0 && <Card as="section"><h2>Not in the building</h2><ul className="rollp__list">{answered('out').map(([u, p]) => row(u, p))}</ul></Card>}
      </div>
      <Sheet open={ending} onClose={() => setEnding(false)} title="End the roll call?">
        <div className="rollp__end">
          <p>{people(c.waiting.length)} {c.waiting.length === 1 ? 'hasn’t' : 'haven’t'} answered. Once it ends nobody can answer, and the record shows them as unanswered.</p>
          <div className="roll__acts"><Button variant="danger" busy={busy === 'end'} onClick={() => void end()}>End it anyway</Button><Button variant="ghost" onClick={() => setEnding(false)}>Keep it open</Button></div>
        </div>
      </Sheet>
    </>
  );
}

function Past({ calls, staff }: { calls: (RollCall & { id: string })[]; staff: Employee[] }) {
  if (!calls.length) return null;
  const first = (u: string) => staff.find((s) => s.uid === u)?.firstName ?? 'Someone';
  return (
    <Card as="section">
      <h2>Earlier roll calls</h2>
      <ul className="rollp__list">
        {calls.map((r) => {
          const c = rollCount(r.people); const mins = Math.max(1, Math.round(((r.endedAt ?? r.startedAt) - r.startedAt) / 60_000));
          return <li key={r.id}><div><b>{fmtDay(businessDate(new Date(r.startedAt)))}, {at(r.startedAt)}{r.drill ? ', practice' : ''}</b><small>{c.safe + c.out} of {c.of} accounted for in {mins} min{c.waiting.length ? `. No answer from ${c.waiting.map(first).join(', ')}` : ''}</small></div></li>;
        })}
      </ul>
      <Link className="roll__link" to="/overview">Back to Overview</Link>
    </Card>
  );
}
