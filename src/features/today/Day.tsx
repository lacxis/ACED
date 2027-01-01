import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AttendanceSettings, CorrectionRequest, Employee, RunningLate } from '@/types';
import { hide, isHidden } from '@/data/once';
import { fmtDay } from '@/domain/dates';
import { byPlace, lateChoices, PLACES } from '@/domain/day';
import { forgottenOut, type DayRecord } from '@/domain/run';
import { hmToMinutes } from '@/domain/time';
import { reasonFor } from '@/services/api';
import { callDay, postedAt, useNotices, useWhereabouts } from '@/services/day';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { Button, Card, Sheet, useToast } from '@/ui/components';
import { hmAp } from './view';

const time = (hm: string) => hmAp(hmToMinutes(hm));

/* ---------- Company notices ---------- */

const WEEK_MS = 7 * 86_400_000;
const LONG = 220;
/** Notices from the last week, newest first, until this person puts them away on this device. */
export function Notices({ uid }: { uid: string }) {
  const all = useNotices();
  const [gone, setGone] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const list = (all ?? []).filter((a) => Date.now() - postedAt(a) < WEEK_MS && !isHidden(`notice:${uid}:${a.id}`));
  if (!list.length) return null;
  return (
    <>
      {list.slice(0, 2).map((a) => {
        const long = a.body.length > LONG && open !== a.id;
        return (
          <section key={a.id} className="ui-card ui-card--default today__notice" aria-label={`Notice: ${a.title}`}>
            <h2>{a.title}</h2>
            <p>{long ? `${a.body.slice(0, LONG).trimEnd()}…` : a.body}</p>
            <small>{a.by}, {fmtDay(a.createdAt)}</small>
            <div className="today__acts">
              {long && <button type="button" className="today__link" onClick={() => setOpen(a.id)}>Read it all</button>}
              <button type="button" className="today__link" onClick={() => { hide(`notice:${uid}:${a.id}`); setGone(gone + 1); }}>Put away<span className="today__sr"> {a.title}</span></button>
            </div>
          </section>
        );
      })}
      {list.length > 2 && <Link className="today__link" to="/notifications">See all {list.length} notices</Link>}
    </>
  );
}

/* ---------- Running late ---------- */

/** What they already said, or the button to say it. */
export function LateLine({ late, who, onOpen }: { late: RunningLate | null | undefined; who: string; onOpen: () => void }) {
  const { show: toast } = useToast();
  if (!late) return <Button variant="ghost" onClick={onOpen}>Running late?</Button>;
  return (
    <div className="today__late">
      <p>You said you’re running late{late.eta ? `, in by about ${time(late.eta)}` : ''}. {who} can see it.</p>
      <div className="today__acts">
        <button type="button" className="today__link" onClick={onOpen}>Change it</button>
        <button type="button" className="today__link" onClick={() => void callDay({ action: 'late.cancel' }).catch((e) => toast(reasonFor(e, 'That didn’t work. Try again.'), 'error'))}>Take it back</button>
      </div>
    </div>
  );
}

/** One tap on a time sends it. */
export function LateSheet({ open, onClose, who, nowMin, rules }: { open: boolean; onClose: () => void; who: string; nowMin: number; rules: AttendanceSettings }) {
  const { show: toast } = useToast();
  const [eta, setEta] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async (at: string) => {
    if (at && (hmToMinutes(at) <= nowMin || at > rules.workEnd)) { setError(`Pick a time between now and ${time(rules.workEnd)}.`); return; }
    setBusy(true); setError('');
    try {
      const r = await callDay({ action: 'late.tell', ...(at ? { eta: at } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      toast(r.told ? `Sent to ${who}.` : `Saved. We couldn’t alert ${who}, but they’ll see it in ACED.`);
      setEta(''); setNote(''); onClose();
    } catch (e) { setError(reasonFor(e, 'Could not send it. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Running late">
      <form className="today__form" onSubmit={(e) => { e.preventDefault(); void send(eta); }}>
        <p>Tap when you’ll be in and {who} is told straight away. The late line stays at {time(rules.lateThreshold)}.</p>
        <label>A short note, if you like<input value={note} maxLength={140} placeholder="For example: traffic on the bridge" onChange={(e) => setNote(e.target.value)} /></label>
        <div className="today__times">{lateChoices(nowMin, hmToMinutes(rules.workEnd)).map((t) => <Button key={t} disabled={busy} onClick={() => void send(t)}>By {time(t)}</Button>)}</div>
        <div className="today__two">
          <label>Another time<input type="time" value={eta} onChange={(e) => setEta(e.target.value)} /></label>
          <Button type="submit" variant="ghost" busy={busy}>{eta ? 'Send this time' : 'Send, not sure when'}</Button>
        </div>
        {error && <p className="today__err" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}

/* ---------- Forgot to clock out ---------- */

/** The last day left open, with a likely time ready to send. HR still has to confirm it. */
export function ForgotOut({ me, today, settings, history, corrections, skip }: {
  me: Employee; today: string; settings: AttendanceSettings; history: DayRecord[]; corrections: CorrectionRequest[] | null;
  /** A day already handled by the "wasn't sent" message. */
  skip: string;
}) {
  const { show: toast } = useToast();
  const [other, setOther] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  if (!corrections) return null; // never offer a fix that was already asked for
  const asked = new Set(corrections.filter((c) => c.status !== 'cancelled').map((c) => c.date));
  const f = forgottenOut(history, asked, settings, today);
  if (!f || f.date === skip || f.date === done || isHidden(`forgot:${me.uid}:${f.date}`)) return null;
  const send = async (out: string, reason: string) => {
    if (!out || out <= f.clockIn) { setError(`Pick a time after ${time(f.clockIn)}, when you clocked in.`); return; }
    setBusy(true); setError('');
    try {
      const id = await api.requestCorrection(me.uid, { date: f.date, clockOut: out, reason, status: 'pending', createdAt: today });
      notifyApprovers('correction', me.uid, id);
      setDone(f.date); toast('Sent to HR to confirm.');
    } catch (e) { setError(reasonFor(e, 'Could not send it. Try again.')); } finally { setBusy(false); }
  };
  const open = other !== null || !f.suggest;
  return (
    <section className="today__msg is-warn" aria-label="Forgot to clock out">
      <b>You didn’t clock out on {fmtDay(f.date, { weekday: 'long', day: 'numeric', month: 'short' })}</b>
      <p>{f.suggest ? (f.usual ? `You usually leave at ${time(f.suggest)}. Was it about then?` : `Work ended at ${time(f.suggest)}. Was it about then?`) : 'When did you leave?'} HR confirms it.</p>
      {open ? (
        <form className="today__form today__out" onSubmit={(e) => { e.preventDefault(); void send(other ?? '', 'Forgot to clock out'); }}>
          <label>I left at<input type="time" value={other ?? ''} onChange={(e) => setOther(e.target.value)} /></label>
          <Button type="submit" busy={busy}>Send to HR</Button>
        </form>
      ) : (
        <div className="today__acts">
          <Button busy={busy} onClick={() => void send(f.suggest!, f.usual ? 'Forgot to clock out. This is my usual time.' : 'Forgot to clock out. This is when work ended.')}>Yes, {time(f.suggest!)}</Button>
          <Button variant="ghost" onClick={() => setOther(f.suggest ?? '')}>Another time</Button>
        </div>
      )}
      {error && <p className="today__err" role="alert">{error}</p>}
      <button type="button" className="today__link" onClick={() => { hide(`forgot:${me.uid}:${f.date}`); setDone(f.date); }}>Leave it as it is</button>
    </section>
  );
}

/* ---------- Forgot to clock in ---------- */

/** Today: in since earlier than the clock says, or not clocked in at all. Nothing shows for someone in on time. */
export function CameInEarlier({ clockIn, asked, onOpen }: { clockIn: string | null; asked: CorrectionRequest | undefined; onOpen: () => void }) {
  if (asked) return <p className="today__asked">You told HR you came in at {time(asked.clockIn!)}. Waiting for HR to confirm it.</p>;
  return <Button variant="ghost" onClick={onOpen}>{clockIn ? `In earlier than ${time(clockIn)}?` : 'Forgot to clock in?'}</Button>;
}

/** A recent working day with nothing on it. */
export function ForgotDay({ uid, date, onOpen }: { uid: string; date: string | null; onOpen: () => void }) {
  const [gone, setGone] = useState('');
  if (!date || gone === date || isHidden(`missing:${uid}:${date}`)) return null;
  return (
    <section className="today__msg is-warn" aria-label="Nothing recorded">
      <b>Nothing recorded on {fmtDay(date, { weekday: 'long', day: 'numeric', month: 'short' })}</b>
      <p>If you worked and forgot to clock in, add your times. HR confirms them.</p>
      <div className="today__acts"><Button onClick={onOpen}>Add my times</Button></div>
      <button type="button" className="today__link" onClick={() => { hide(`missing:${uid}:${date}`); setGone(date); }}>I wasn’t working</button>
    </section>
  );
}

/* ---------- Where everyone is ---------- */

const FEW = 8;
/** Places only. No times, nobody marked late, and no word about anyone who isn't listed. */
export function WhereCard({ me, staff, today }: { me: Employee; staff: Employee[]; today: string }) {
  const where = useWhereabouts(today);
  const [all, setAll] = useState(false);
  if (where === undefined) return null;
  const by = byPlace(where ?? {}, staff);
  const rows = PLACES.map(([k, label]) => ({ k, label, people: by[k] })).filter((r) => r.people.length);
  const more = rows.some((r) => r.people.length > FEW);
  return (
    <Card as="section">
      <div className="today__ct"><h2>Where everyone is</h2></div>
      {!rows.length ? <p className="today__note">Nobody has checked in yet today.</p> : (
        <ul className="today__where">
          {rows.map((r) => (
            <li key={r.k} className={`is-${r.k}`}>
              <b>{r.label}<span>{r.people.length}</span></b>
              <p>{(all ? r.people : r.people.slice(0, FEW)).map((p) => (p.uid === me.uid ? 'You' : p.name)).join(', ')}{!all && r.people.length > FEW ? ` and ${r.people.length - FEW} more` : ''}</p>
            </li>
          ))}
        </ul>
      )}
      {more && <button type="button" className="today__link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show everyone'}</button>}
      <p className="today__note">Colleagues see the place only, never your times.</p>
    </Card>
  );
}
