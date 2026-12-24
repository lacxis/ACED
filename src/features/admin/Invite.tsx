import { useState, type FormEvent } from 'react';
import type { Employee } from '@/types';
import { messageFor, reasonFor } from '@/services/api';
import { createInvite, importPeople, type ImportResult } from '@/services/db';
import { Button, useToast } from '@/ui/components';
import { parsePeople } from './importRows';
import { LinkNote } from './bits';
import { ManagerOptions } from './shared';

const DOMAIN = 'acedconsulting.com';
/** Same checks as the server, said in words. */
export function emailProblem(m: string): string {
  if (!/^[^@\s]+@[^@\s]+$/.test(m)) return 'Enter a full email address.';
  return m.endsWith(`@${DOMAIN}`) ? '' : `Use an @${DOMAIN} address.`;
}

export function InviteOne({ me, staff, onClose, onSent }: { me: Employee; staff: Employee[]; onClose: () => void; onSent: () => void }) {
  const { show } = useToast();
  const [f, setF] = useState({ firstName: '', lastName: '', email: '', reportingManager: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [link, setLink] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const email = f.email.trim().toLowerCase();
    const bad = !f.firstName.trim() || !f.lastName.trim() ? 'Enter a first and last name.' : emailProblem(email);
    setErr(bad);
    if (bad || busy) return;
    setBusy(true);
    try {
      const r = await createInvite({ ...f, email, reportingManager: f.reportingManager || undefined });
      onSent();
      if (r.link) setLink(r.link); else { show(`Invitation sent to ${f.firstName.trim()}.`); onClose(); }
    } catch (x) { setErr(reasonFor(x, 'The invitation didn’t go out. Try again.')); } finally { setBusy(false); }
  };
  if (link) return <div className="adm__stack"><LinkNote name={f.firstName} url={link} /><div className="adm__acts"><Button variant="ghost" onClick={onClose}>Done</Button></div></div>;
  return (
    <section className="ui-card ui-card--default adm__inv"><h2>Invite one person</h2>
      <form noValidate onSubmit={(e) => void send(e)}>
        <div className="adm__three">
          <label>First name<input autoFocus maxLength={60} value={f.firstName} onChange={set('firstName')} autoComplete="off" /></label>
          <label>Last name<input maxLength={60} value={f.lastName} onChange={set('lastName')} autoComplete="off" /></label>
          <label>Work email<input type="email" value={f.email} onChange={set('email')} autoComplete="off" placeholder={`name@${DOMAIN}`} /></label>
          <label>Reports to<select value={f.reportingManager} onChange={set('reportingManager')}><ManagerOptions me={me.uid} staff={staff} /></select></label>
        </div>
        <p className="adm__err" role="alert">{err}</p>
        <p className="adm__muted adm__gap">They get a link by email. It works once and lasts 7 days. Give HR or executive access after they join.</p>
        <div className="adm__acts"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" busy={busy}>Send invitation</Button></div>
      </form>
    </section>
  );
}

export function InviteMany({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [out, setOut] = useState<ImportResult[] | null>(null);
  const rows = parsePeople(text);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = rows.findIndex((r) => !r.firstName || !r.lastName || emailProblem(r.email));
    const bad = !rows.length ? 'Add at least one person.' : rows.length > 200 ? 'Send up to 200 at a time.' : n < 0 ? '' : `Person ${n + 1}: ${!rows[n].firstName || !rows[n].lastName ? 'needs a first name, last name and email.' : emailProblem(rows[n].email)}`;
    setErr(bad);
    if (bad) return;
    setBusy(true);
    try { setOut(await importPeople(rows)); onSent(); } catch (x) { setErr(reasonFor(x, 'We couldn’t send these. Check Invited before trying again.')); } finally { setBusy(false); }
  };
  const file = async (f?: File) => { if (f) { setText(await f.text()); setErr(''); } };
  return (
    <section className="ui-card ui-card--default adm__inv"><h2>Invite several people</h2>
      {out ? (
        <><ul className="adm__out" role="status">{out.map((r, i) => <li key={i}><b>{r.email}</b> {!r.ok ? messageFor((r.error ?? 'server') as Parameters<typeof messageFor>[0]) : r.link ? <>email didn’t go out. Pass this link on privately: <span className="adm__url">{r.link}</span></> : 'invited'}</li>)}</ul><Button onClick={onClose}>Done</Button></>
      ) : (
        <form noValidate onSubmit={(e) => void send(e)}>
          <label className="adm__gap">One person per line: first name, last name, email<textarea autoFocus rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Aisha, Lawan, aisha.lawan@${DOMAIN}`} /></label>
          <label className="adm__gap">Or choose a CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => void file(e.target.files?.[0])} /></label>
          <p className="adm__err" role="alert">{err}</p>
          <p className="adm__muted adm__gap">A CSV file needs a heading row: firstName, lastName, email, and if you like department, position and gender. Everyone joins as staff.</p>
          <div className="adm__acts"><Button variant="ghost" onClick={onClose}>Close</Button><Button type="submit" busy={busy}>{rows.length ? `Send ${rows.length} invitation${rows.length === 1 ? '' : 's'}` : 'Send invitations'}</Button></div>
        </form>
      )}
    </section>
  );
}
