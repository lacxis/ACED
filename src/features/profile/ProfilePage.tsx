import { useMemo, useState } from 'react';
import type { Employee, Certificate } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { dayDiff, fmtDay } from '@/domain/dates';
import { reasonFor } from '@/services/api';
import { useStaff } from '@/services/hooks';
import {
  callPeople, useCelebrate, useCerts, useMyAck, usePolicies, useThanks, useWins,
} from '@/services/people';
import { Button, Card, Chip, LoadingState, Sheet, useToast } from '@/ui/components';
import { OfficeWeek } from './OfficeWeek';
import { PhoneCard } from './PhoneCard';
import './ProfilePage.css';

/** Profile: what someone has earned and agreed to. Certificates, wins, thanks, policies, celebrations, office days. */
export function ProfilePage() {
  const { user } = useAuth();
  return user ? <Profile me={user} /> : null;
}

const full = { day: 'numeric', month: 'short', year: 'numeric' } as const;
const quarterStart = (d: string) => `${d.slice(0, 4)}-${String(Math.floor((Number(d.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;

function Profile({ me }: { me: Employee }) {
  return (
    <div className="prof ui-new">
      <header className="prof__top">
        <h1>Profile</h1>
        <p>Your certificates, your wins and the thanks you’ve had. Only you see your wins.</p>
      </header>
      <div className="prof__grid">
        <PhoneCard me={me} />
        <Certs uid={me.uid} />
        <Wins uid={me.uid} />
        <ThanksCard me={me} />
        <OfficeWeek me={me} />
        <Policies uid={me.uid} />
        <Celebrations me={me} />
      </div>
    </div>
  );
}

/* ---------- Certificates ---------- */

type CertDraft = { id?: string; name: string; issuer: string; expires: string };

export function certState(expires: string | undefined, today: string): { tone: 'out' | 'late' | 'in'; text: string } {
  if (!expires) return { tone: 'in', text: 'No end date' };
  const left = dayDiff(today, expires);
  if (left < 0) return { tone: 'out', text: `Ran out ${fmtDay(expires, full)}` };
  if (left <= 90) return { tone: 'late', text: `Runs out in ${left} day${left === 1 ? '' : 's'}` };
  return { tone: 'in', text: `Runs out ${fmtDay(expires, full)}` };
}

function Certs({ uid }: { uid: string }) {
  const certs = useCerts(uid);
  const today = useToday();
  const [draft, setDraft] = useState<CertDraft | null>(null);
  return (
    <Card as="section">
      <div className="prof__head">
        <h2>Certificates</h2>
        <Button variant="ghost" onClick={() => setDraft({ name: '', issuer: '', expires: '' })}>Add one</Button>
      </div>
      <p className="prof__hint">You’ll get a reminder three months and one month before one runs out. Your line manager and HR can see these.</p>
      {certs === undefined ? <LoadingState label="Loading certificates…" /> : certs.length === 0 ? (
        <p className="prof__none">None yet. Add your SAP certificates so renewals don’t slip.</p>
      ) : (
        <ul className="prof__list">
          {certs.map((c) => {
            const s = certState(c.expires, today);
            return (
              <li key={c.id}>
                <button type="button" className="prof__row" onClick={() => setDraft({ id: c.id, name: c.name, issuer: c.issuer ?? '', expires: c.expires ?? '' })}>
                  <span><b>{c.name}</b><small>{c.issuer ? `${c.issuer} · ` : ''}<em className={`prof__st is-${s.tone}`}>{s.text}</em></small></span>
                  <span className="prof__chev" aria-hidden="true">›</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {draft && <CertSheet draft={draft} onClose={() => setDraft(null)} />}
    </Card>
  );
}

function CertSheet({ draft, onClose }: { draft: CertDraft; onClose: () => void }) {
  const [f, setF] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { show } = useToast();
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true); setError('');
    try { await fn(); show(done); onClose(); } catch (e) { setError(reasonFor(e, 'Could not save it. Try again.')); } finally { setBusy(false); }
  };
  const save = () => (!f.name.trim() ? setError('Type the certificate’s name first.') : run(() => callPeople({ action: 'cert.save', ...(f.id ? { id: f.id } : {}), name: f.name, issuer: f.issuer, expires: f.expires }), 'Saved.'));
  return (
    <Sheet open onClose={onClose} title={draft.id ? 'Edit certificate' : 'Add a certificate'}>
      <form className="prof__form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Name<input value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /><small>For example: SAP S/4HANA Plant Maintenance</small></label>
        <label>Who issued it<input value={f.issuer} maxLength={80} onChange={(e) => setF({ ...f, issuer: e.target.value })} /><small>For example: SAP. You can leave it empty.</small></label>
        <label>Runs out on<input type="date" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })} /><small>Leave it empty if it never runs out.</small></label>
        {error && <p className="prof__err" role="alert">{error}</p>}
        <Button type="submit" busy={busy}>Save</Button>
        {draft.id && <Button variant="danger" disabled={busy} onClick={() => void run(() => callPeople({ action: 'cert.remove', id: draft.id! }), 'Removed.')}>Remove it</Button>}
      </form>
    </Sheet>
  );
}

/* ---------- Wins ---------- */

function Wins({ uid }: { uid: string }) {
  const wins = useWins(uid);
  const today = useToday();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const { show } = useToast();
  const from = quarterStart(today);
  const now = (wins ?? []).filter((w) => w.date >= from);
  const earlier = (wins ?? []).length - now.length;
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await callPeople({ action: 'win.save', text }); setText(''); show('Kept for your appraisal.'); }
    catch (e) { show(reasonFor(e, 'Could not keep it. Try again.'), 'error'); } finally { setBusy(false); }
  };
  return (
    <Card as="section">
      <h2>Wins this quarter</h2>
      <p className="prof__hint">A line when something goes well. They show beside your appraisal answers, so you don’t have to remember in March.</p>
      <form className="prof__add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label className="prof__sr" htmlFor="win">What went well</label>
        <input id="win" value={text} maxLength={300} placeholder="For example: closed the cutover a day early" onChange={(e) => setText(e.target.value)} />
        <Button type="submit" busy={busy} disabled={!text.trim()}>Keep</Button>
      </form>
      {wins === undefined ? null : now.length === 0 ? <p className="prof__none">Nothing yet this quarter.</p> : (
        <ul className="prof__wins">
          {now.map((w) => (
            <li key={w.id}>
              <span><b>{w.text}</b><small>{fmtDay(w.date, { day: 'numeric', month: 'short' })}</small></span>
              <button type="button" className="prof__x" aria-label={`Remove “${w.text}”`} onClick={() => void callPeople({ action: 'win.remove', id: w.id }).catch(() => show('Could not remove it.', 'error'))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {earlier > 0 && <p className="prof__hint">{earlier} from earlier quarters.</p>}
    </Card>
  );
}

/* ---------- Thank-you notes ---------- */

function ThanksCard({ me }: { me: Employee }) {
  const got = useThanks(me.uid);
  const [send, setSend] = useState(false);
  const { show } = useToast();
  const toggle = (id: string, shown: boolean) =>
    void callPeople({ action: 'thanks.show', id, shown }).then(() => show(shown ? 'Your line manager will see it at appraisal time.' : 'Taken back.')).catch(() => show('Could not change it.', 'error'));
  return (
    <Card as="section">
      <div className="prof__head">
        <h2>Thank-you notes</h2>
        <Button variant="ghost" onClick={() => setSend(true)}>Say thank you</Button>
      </div>
      {got === undefined ? null : got.length === 0 ? <p className="prof__none">When a colleague thanks you, it lands here.</p> : (
        <ul className="prof__thanks">
          {got.map((t) => (
            <li key={t.id}>
              <blockquote>“{t.text}”</blockquote>
              <div className="prof__by">
                <small>{t.fromName}, {fmtDay(new Date(t.at).toISOString().slice(0, 10), { day: 'numeric', month: 'short' })}</small>
                <label className="prof__check"><input type="checkbox" checked={!!t.shown} onChange={(e) => toggle(t.id, e.target.checked)} />Show at appraisal</label>
              </div>
            </li>
          ))}
        </ul>
      )}
      {send && <ThanksSheet me={me} onClose={() => setSend(false)} />}
    </Card>
  );
}

export function ThanksSheet({ me, to: preset, onClose }: { me: Employee; to?: string; onClose: () => void }) {
  const { staff } = useStaff();
  const people = useMemo(() => staff.filter((s) => s.uid !== me.uid && !s.archived)
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)), [staff, me.uid]);
  const [to, setTo] = useState(preset ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { show } = useToast();
  const name = people.find((p) => p.uid === to)?.firstName;
  const send = async () => {
    setBusy(true); setError('');
    try { await callPeople({ action: 'thanks.send', to, text }); show(`Sent to ${name}.`); onClose(); }
    catch (e) { setError(reasonFor(e, 'Could not send it. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Say thank you">
      <form className="prof__form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label>To
          <select value={to} required onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose a colleague</option>
            {people.map((p) => <option key={p.uid} value={p.uid}>{p.firstName} {p.lastName}</option>)}
          </select>
        </label>
        <label>What for<textarea value={text} maxLength={280} rows={3} required placeholder="For example: thanks for covering the plant visit" onChange={(e) => setText(e.target.value)} /><small>{name ? `Only ${name} sees it, unless they choose to show it at appraisal.` : 'Only they see it, unless they choose to show it at appraisal.'}</small></label>
        {error && <p className="prof__err" role="alert">{error}</p>}
        <Button type="submit" busy={busy} disabled={!to || !text.trim()}>Send</Button>
      </form>
    </Sheet>
  );
}

/* ---------- Policies ---------- */

function Policies({ uid }: { uid: string }) {
  const list = usePolicies();
  const [open, setOpen] = useState<string | null>(null);
  if (!list || list.length === 0) return null;
  return (
    <Card as="section">
      <h2>Policies</h2>
      <ul className="prof__list">
        {list.map((p) => <PolicyRow key={p.id} id={p.id} uid={uid} title={p.title} onOpen={() => setOpen(p.id)} />)}
      </ul>
      {open && <PolicySheet id={open} uid={uid} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function PolicyRow({ id, uid, title, onOpen }: { id: string; uid: string; title: string; onOpen: () => void }) {
  const ack = useMyAck(id, uid);
  return (
    <li>
      <button type="button" className="prof__row" onClick={onOpen}>
        <span><b>{title}</b></span>
        {ack === undefined ? null : ack ? <Chip status="in" label="Accepted" /> : <Chip status="late" label="To read" />}
      </button>
    </li>
  );
}

export function PolicySheet({ id, uid, onClose }: { id: string; uid: string; onClose: () => void }) {
  const list = usePolicies();
  const ack = useMyAck(id, uid);
  const p = list?.find((x) => x.id === id);
  const [busy, setBusy] = useState(false);
  const { show } = useToast();
  if (!p) return null;
  const accept = async () => {
    setBusy(true);
    try { await callPeople({ action: 'policy.ack', id }); show('Accepted. HR can see that you have.'); onClose(); }
    catch (e) { show(reasonFor(e, 'Could not record it. Try again.'), 'error'); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={p.title}>
      <div className="prof__policy">
        <small>Posted by {p.postedBy}, {fmtDay(new Date(p.postedAt).toISOString().slice(0, 10), full)}</small>
        <div className="prof__body">{p.body}</div>
        {ack ? <p className="prof__done">You accepted this on {fmtDay(new Date(ack).toISOString().slice(0, 10), full)}.</p>
          : <Button busy={busy} onClick={() => void accept()}>I’ve read it and accept it</Button>}
      </div>
    </Sheet>
  );
}

/* ---------- Birthdays and anniversaries (opt-in) ---------- */

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function Celebrations({ me }: { me: Employee }) {
  const all = useCelebrate();
  const mine = all?.[me.uid];
  const [edit, setEdit] = useState(false);
  if (all === undefined) return null;
  return (
    <Card as="section">
      <div className="prof__head">
        <h2>Birthday and work anniversary</h2>
        <Button variant="ghost" onClick={() => setEdit(true)}>{mine ? 'Change' : 'Share them'}</Button>
      </div>
      <p className="prof__hint">
        {mine
          ? cap([mine.birthday && `birthday ${Number(mine.birthday.slice(3))} ${MONTHS[Number(mine.birthday.slice(0, 2)) - 1]}`, mine.joined && `joined ACED ${fmtDay(mine.joined, full)}`].filter(Boolean).join(', ')) + '. Colleagues see a line on Today on the day.'
          : 'Off. If you share them, colleagues see a line on Today on the day. Never your age.'}
      </p>
      {edit && <CelebrateSheet cur={mine} onClose={() => setEdit(false)} />}
    </Card>
  );
}

function CelebrateSheet({ cur, onClose }: { cur?: { birthday?: string; joined?: string }; onClose: () => void }) {
  const [bOn, setBOn] = useState(!!cur?.birthday);
  const [month, setMonth] = useState(cur?.birthday?.slice(0, 2) ?? '01');
  const [day, setDay] = useState(cur?.birthday?.slice(3) ?? '01');
  const [jOn, setJOn] = useState(!!cur?.joined);
  const [joined, setJoined] = useState(cur?.joined ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { show } = useToast();
  const save = async () => {
    setBusy(true); setError('');
    try {
      await callPeople({ action: 'celebrate.set', birthday: bOn ? `${month}-${day}` : '', joined: jOn ? joined : '' });
      show('Saved.'); onClose();
    } catch (e) { setError(reasonFor(e, 'Could not save it. Try again.')); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Birthday and work anniversary">
      <form className="prof__form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="prof__check"><input type="checkbox" checked={bOn} onChange={(e) => setBOn(e.target.checked)} />Share my birthday (day and month only)</label>
        {bOn && (
          <div className="prof__two">
            <label>Day<select value={day} onChange={(e) => setDay(e.target.value)}>{Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => <option key={d} value={d}>{Number(d)}</option>)}</select></label>
            <label>Month<select value={month} onChange={(e) => setMonth(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}</select></label>
          </div>
        )}
        <label className="prof__check"><input type="checkbox" checked={jOn} onChange={(e) => setJOn(e.target.checked)} />Mark the day I joined ACED</label>
        {jOn && <label>Joined on<input type="date" value={joined} required onChange={(e) => setJoined(e.target.value)} /></label>}
        {error && <p className="prof__err" role="alert">{error}</p>}
        <Button type="submit" busy={busy}>Save</Button>
      </form>
    </Sheet>
  );
}

export type { Certificate };
