import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Employee } from '@/types';
import { fmtDay } from '@/domain/dates';
import { businessDate } from '@/domain/time';
import { cancelInvite, listInvites, resendInvite, type PendingInvite } from '@/services/db';
import { useRoleGrants } from '@/services/hooks';
import { Button } from '@/ui/components';
import { InviteMany, InviteOne } from './Invite';
import { PersonEditor } from './PersonEditor';
import { full, useAct } from './shared';
import { LinkNote, Pick } from './bits';

const ACCESS: [keyof Employee['roles'], string][] = [['manager', 'Team views'], ['hr', 'HR'], ['admin', 'Admin'], ['executive', 'Executive']];
const accessOf = (p: Employee) => ACCESS.filter(([k]) => p.roles[k]).map(([, l]) => l);
const dayOf = (ms: number) => fmtDay(businessDate(new Date(ms)));

export function People({ me, staff }: { me: Employee; staff: Employee[] }) {
  const [params] = useSearchParams();
  const [view, setView] = useState<'list' | 'tree'>('list');
  const [filter, setFilter] = useState<'all' | 'inv' | 'none' | 'gone'>(params.get('show') === 'invited' ? 'inv' : 'all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(params.get('person') ?? '');
  const [inviting, setInviting] = useState<'' | 'one' | 'many'>(params.get('invite') ? 'one' : '');
  const grants = useRoleGrants();
  // Invitations are private to the server, so the list is asked for, not listened to.
  const [invites, setInvites] = useState<PendingInvite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => listInvites().then((l) => { setInvites(l); setFailed(false); }, () => setFailed(true));
  useEffect(() => { void load(); }, []);

  const live = staff.filter((p) => !p.archived);
  const none = live.filter((p) => !p.roles.executive && !live.some((s) => s.uid === p.reportingManager));
  const gone = staff.filter((p) => p.archived);
  const find = q.trim().toLowerCase();
  const list = (filter === 'gone' ? gone : filter === 'none' ? none : live).filter((p) => !find || `${full(p)} ${p.position} ${p.department} ${accessOf(p).join(' ')}`.toLowerCase().includes(find));
  const manages = (uid: string) => live.filter((p) => p.reportingManager === uid).length;
  const asking = (invites ?? []).filter((i) => i.askedAt);
  const sent = () => { void load(); setFilter('inv'); setView('list'); };

  return (
    <>
      <header className="adm__top">
        <div><h1>People</h1><p>{live.length} people{invites ? `, ${invites.length} invited` : ''}</p></div>
        <div className="adm__acts"><Button variant="ghost" onClick={() => setInviting('many')}>Invite several</Button><Button onClick={() => setInviting('one')}>Invite someone</Button></div>
      </header>
      {inviting === 'one' && <InviteOne me={me} staff={staff} onClose={() => setInviting('')} onSent={sent} />}
      {inviting === 'many' && <InviteMany onClose={() => setInviting('')} onSent={sent} />}
      {asking.length > 0 && filter !== 'inv' && <p className="adm__ask"><b>{asking.map((i) => `${i.firstName} ${i.lastName}`).join(', ')}</b> asked for a new link. <button type="button" className="adm__link" onClick={() => { setView('list'); setFilter('inv'); }}>See invitations</button></p>}
      {none.length > 0 && filter !== 'none' && (
        <p className="adm__ask">{none.length === 1 ? '1 person has' : `${none.length} people have`} no line manager. <button type="button" className="adm__link" onClick={() => { setView('list'); setFilter('none'); setOpen(''); }}>Assign</button></p>
      )}
      <Pick label="View" value={view} onChange={setView} options={[['list', 'List'], ['tree', 'Reporting lines']]} />
      {view === 'tree' ? <Lines staff={live} onPick={(p) => { setView('list'); setFilter('all'); setQ(full(p)); setOpen(p.uid); }} /> : (
        <>
          <div className="adm__find">
            <input type="search" placeholder="Search name, job or access" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
            <Pick label="Filter" value={filter} onChange={(f) => { setFilter(f); setOpen(''); }} options={[['all', `Everyone ${live.length}`], ['inv', `Invited${invites ? ` ${invites.length}` : ''}`], ['none', `No manager ${none.length}`], ['gone', `Archived ${gone.length}`]]} />
          </div>
          {filter === 'inv' ? (
            failed ? <p role="alert">We couldn’t load the invitations. <button type="button" className="adm__link" onClick={() => void load()}>Try again</button></p>
              : !invites ? <p role="status">Loading invitations…</p> : <Invited invites={invites} staff={staff} onChanged={load} />
          ) : (
            <ul className="adm__rows">
              {!list.length && <li className="adm__none">{find ? 'Nobody matches. Try a shorter search.' : 'Nobody here.'}</li>}
              {list.map((p) => {
                const boss = staff.find((s) => s.uid === p.reportingManager);
                const cover = grants[p.uid]?.hr?.until ?? 0;
                return (
                  <li key={p.uid}>
                    <button type="button" className="adm__row" aria-expanded={open === p.uid} onClick={() => setOpen(open === p.uid ? '' : p.uid)}>
                      <span><b>{full(p)}</b><small>{p.position || p.department || p.email}</small></span>
                      <span className="adm__chips">
                        {accessOf(p).map((l) => <i key={l} className="adm__chip">{l}</i>)}
                        {cover > Date.now() && <i className="adm__chip is-warn">HR cover to {dayOf(cover)}</i>}
                        {manages(p.uid) > 0 && <i className="adm__chip is-quiet">Manages {manages(p.uid)}</i>}
                      </span>
                      <span><small>{p.archived ? `Archived${p.archivedAt ? ` ${dayOf(p.archivedAt)}` : ''}` : boss && !boss.archived ? `Reports to ${full(boss)}` : p.roles.executive || filter !== 'none' ? '' : 'No line manager yet'}</small></span>
                    </button>
                    {open === p.uid && <PersonEditor key={p.uid} me={me} p={p} staff={staff} onGone={() => setOpen('')} />}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function Invited({ invites, staff, onChanged }: { invites: PendingInvite[]; staff: Employee[]; onChanged: () => Promise<void> }) {
  const { busy, act } = useAct();
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const resend = async (i: PendingInvite) => {
    let url: string | undefined;
    const ok = await act(`r${i.id}`, async () => { url = (await resendInvite(i.id)).link; }, 'New link made. The old one no longer works.');
    if (ok) { setLink(url ? { name: i.firstName, url } : null); await onChanged(); }
  };
  return (
    <>
      {link && <LinkNote name={link.name} url={link.url} />}
      {!invites.length && <p>No invitations are waiting.</p>}
      <ul className="adm__rows">
        {invites.map((i) => {
          const old = i.expiresAt < Date.now(); const boss = staff.find((s) => s.uid === i.reportingManager);
          return (
            <li key={i.id} className="adm__row">
              <span><b>{i.firstName} {i.lastName}</b><small>{i.email}{boss ? `, reports to ${full(boss)}` : ''}</small></span>
              <span><i className={`adm__chip ${old ? 'is-bad' : ''}`}>{old ? 'Expired' : 'Expires'} {dayOf(i.expiresAt)}</i>{i.askedAt && <> <i className="adm__chip is-warn">Asked for a new link</i></>}</span>
              <span className="adm__acts">
                <Button variant="ghost" disabled={!!busy} busy={busy === `c${i.id}`} onClick={async () => { if (await act(`c${i.id}`, () => cancelInvite(i.id), 'Invitation cancelled. The link no longer works.')) await onChanged(); }}>Cancel<span className="adm__sr"> {i.firstName}’s invitation</span></Button>
                <Button variant="ghost" disabled={!!busy} busy={busy === `r${i.id}`} onClick={() => void resend(i)}>Send again<span className="adm__sr"> to {i.firstName}</span></Button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Lines({ staff, onPick }: { staff: Employee[]; onPick: (p: Employee) => void }) {
  const uids = new Set(staff.map((p) => p.uid));
  // Started from each top person; `seen` keeps an old looped line from repeating forever.
  const node = (p: Employee, seen: string[]) => {
    const kids = staff.filter((k) => k.reportingManager === p.uid && !seen.includes(k.uid));
    return <li key={p.uid}><button type="button" className="adm__per" onClick={() => onPick(p)}>{full(p)}<small>{p.position}</small></button>{kids.length > 0 && <ul>{kids.map((k) => node(k, [...seen, p.uid]))}</ul>}</li>;
  };
  return <><ul className="adm__tree">{staff.filter((p) => !p.reportingManager || !uids.has(p.reportingManager)).map((p) => node(p, [p.uid]))}</ul><p className="adm__muted adm__gap">Choose a person to change who they report to.</p></>;
}
