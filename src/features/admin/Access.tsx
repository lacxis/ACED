import { useState, type FormEvent } from 'react';
import type { Employee } from '@/types';
import { useToday } from '@/data/useToday';
import { addDays, fmtDay } from '@/domain/dates';
import { businessDate } from '@/domain/time';
import { grantHrCover, revokeHrCover, saveSettings, setRoles } from '@/services/db';
import { useAccessChecked, useRoleGrants } from '@/services/hooks';
import { Button, Card } from '@/ui/components';
import { full, useAct } from './shared';

const WHO = ['Line manager', 'HR', 'Admin', 'Executive'];
const TABLE: [string, ...string[]][] = [
  ['First leave approval', 'Own team', '', '', ''], ['Final leave approval', '', 'Yes', '', ''], ['Time fixes', '', 'Yes', '', ''], ['See who’s in', 'Own team', 'Yes', 'Yes', 'Yes'],
  ['Leave reasons', 'Own team', 'Yes', 'No', 'Yes'], ['Appraisal scores', 'Own team', 'Yes', 'No', 'Yes'], ['Invite and give access', '', '', 'Yes', ''], ['Settings and activity log', '', '', 'Yes', ''],
];

export function Access({ me, staff }: { me: Employee; staff: Employee[] }) {
  const today = useToday();
  const grants = useRoleGrants();
  const checked = useAccessChecked();
  const { busy, act } = useAct();
  const [who, setWho] = useState(''); const [last, setLast] = useState(''); const [err, setErr] = useState('');
  const live = staff.filter((p) => !p.archived);
  const until = (uid: string) => grants[uid]?.hr?.until ?? 0;
  const covering = live.filter((p) => until(p.uid) > Date.now());
  const can = live.filter((p) => p.uid !== me.uid && !p.roles.hr && !p.roles.executive && until(p.uid) <= Date.now());
  const max = addDays(today, 89);
  const give = async (e: FormEvent) => {
    e.preventDefault();
    const bad = !who ? 'Choose a person.' : !last || last <= today || last > max ? `Choose a last day from tomorrow to ${fmtDay(max)}.` : '';
    setErr(bad);
    // Cover runs to the end of the last day, Lagos time.
    if (!bad && await act('give', () => grantHrCover(who, Date.parse(`${last}T23:59:59+01:00`)), `${staff.find((p) => p.uid === who)?.firstName} has HR access until ${fmtDay(last)}.`)) { setWho(''); setLast(''); }
  };

  const held = live.filter((p) => p.roles.admin || p.roles.hr);
  const left = held.filter((p) => !checked[p.uid]).length;
  const keep = (p: Employee) => act(`k${p.uid}`, () => saveSettings({ action: 'accessChecked', uid: p.uid }), '');
  const drop = (p: Employee) => act(`d${p.uid}`, async () => { await setRoles(p.uid, { ...p.roles, admin: false }); await saveSettings({ action: 'accessChecked', uid: p.uid }); }, `${p.firstName} is no longer an admin.`);

  return (
    <>
      <header className="adm__top"><div><h1>Access</h1><p>Who can do what, and for how long</p></div></header>
      <div className="adm__stack">
        <Card as="section"><h2>Temporary HR cover</h2><p className="adm__muted">For when HR is away. It ends by itself and is written to the activity log.</p>
          {!covering.length && <p className="adm__gap">Nobody is covering at the moment.</p>}
          <ul className="adm__rows">{covering.map((p) => <li key={p.uid} className="adm__row"><span><b>{full(p)}</b><small>Has HR access until {fmtDay(businessDate(new Date(until(p.uid))))}</small></span><span className="adm__acts"><Button variant="ghost" disabled={!!busy} busy={busy === p.uid} onClick={() => void act(p.uid, () => revokeHrCover(p.uid), `${p.firstName} no longer has HR access.`)}>End now<span className="adm__sr">, {p.firstName}</span></Button></span></li>)}</ul>
          <form noValidate className="adm__three" onSubmit={(e) => void give(e)}>
            <label>Person<select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose</option>{can.map((p) => <option key={p.uid} value={p.uid}>{full(p)}</option>)}</select></label>
            <label>Last day<input type="date" min={addDays(today, 1)} max={max} value={last} onChange={(e) => setLast(e.target.value)} /></label>
            <Button type="submit" busy={busy === 'give'}>Give cover</Button>
          </form>
          <p className="adm__err" role="alert">{err}</p><p className="adm__muted adm__gap">Up to 90 days. You can’t give it to yourself.</p>
        </Card>
        <Card as="section"><div className="adm__ct"><h2>Check before launch</h2><i className={`adm__chip ${left ? 'is-warn' : 'is-good'}`}>{left ? `${left} to check` : 'All checked'}</i></div>
          <p className="adm__muted">The new app separates HR from admin. These people hold admin or HR access today.</p>
          <ul className="adm__rows">{held.map((p) => (
            <li key={p.uid} className="adm__row">
              <span><b>{full(p)}</b><small>Has {p.roles.admin && p.roles.hr ? 'admin and HR' : p.roles.admin ? 'admin only' : 'HR only'}</small></span>
              <span><small>{p.roles.admin && !p.roles.hr ? 'Can’t see leave reasons or appraisal scores.' : p.roles.admin ? 'If someone else runs admin, they could keep HR only.' : 'Can’t change people, access or settings.'}</small></span>
              {checked[p.uid] ? <span><i className="adm__chip is-good">Checked</i></span> : (
                <span className="adm__acts">
                  {p.roles.admin && p.roles.hr && p.uid !== me.uid && <Button variant="ghost" disabled={!!busy} busy={busy === `d${p.uid}`} onClick={() => void drop(p)}>Remove admin<span className="adm__sr"> from {p.firstName}</span></Button>}
                  <Button variant="ghost" disabled={!!busy} busy={busy === `k${p.uid}`} onClick={() => void keep(p)}>{p.roles.admin && p.roles.hr ? 'Keep both' : 'That’s right'}<span className="adm__sr"> for {p.firstName}</span></Button>
                </span>
              )}
            </li>
          ))}</ul>
        </Card>
        <section><h2>Who can do what</h2>
          <div className="adm__scroll" tabIndex={0} role="region" aria-label="Access table"><table><thead><tr><th scope="col">Action</th>{WHO.map((w) => <th key={w} scope="col">{w}</th>)}</tr></thead><tbody>{TABLE.map(([a, ...c]) => <tr key={a}><th scope="row">{a}</th>{c.map((x, i) => <td key={i}>{x || '–'}</td>)}</tr>)}</tbody></table></div>
        </section>
      </div>
    </>
  );
}
