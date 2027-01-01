import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Employee } from '@/types';
import { useNowMinute } from '@/data/useNowMinute';
import { useToday } from '@/data/useToday';
import { fmtDay } from '@/domain/dates';
import { canConfigure, clocksIn, isHR } from '@/domain/permissions';
import { presence, PRESENCE_LABEL } from '@/domain/team';
import { hmToMinutes } from '@/domain/time';
import { downloadReport } from '@/features/reports/download';
import { useNudge } from '@/features/team/Nudge';
import { titleOf, useDecide } from '@/features/team/Approvals';
import { useApprovals } from '@/features/team/useApprovals';
import { hmAp } from '@/features/today/view';
import { reasonFor } from '@/services/api';
import { useAllLeaves, useSettings, useTodayFor } from '@/services/hooks';
import { Button, CommandBar, Sheet, useToast, type CommandItem } from '@/ui/components';
import { stillLate } from '@/domain/day';
import { useRunningLate } from '@/services/day';
import './Commands.css';

/** HR and admin run things from the keyboard. Each person only ever sees commands their roles allow. */
export const usesCommands = (me: Employee) => isHR(me.roles) || canConfigure(me.roles);

type Confirm = 'approve' | 'nudge' | null;

/** Mounted only while open, so nothing is read until someone asks. */
export function Commands({ me, staff, onClose }: { me: Employee; staff: Employee[]; onClose: () => void }) {
  const nav = useNavigate();
  const { show } = useToast();
  const hr = isHR(me.roles); const admin = canConfigure(me.roles);
  const today = useToday(); const nowMin = useNowMinute(); const settings = useSettings();
  const people = useMemo(() => staff.filter((s) => !s.archived), [staff]);
  const nameOf = (uid: string) => people.find((p) => p.uid === uid)?.firstName ?? 'Someone';
  const full = (p: Employee) => `${p.firstName} ${p.lastName}`;
  const team = (p: Employee) => { const m = staff.find((s) => s.uid === p.reportingManager); return m ? `${m.firstName}’s team` : 'No line manager'; };

  const { items: waiting } = useApprovals(me, staff);
  const { open: left, go } = useDecide(waiting, nameOf);
  const clockers = useMemo(() => (hr ? people.filter((p) => clocksIn(p.roles)) : []), [hr, people]);
  const { map } = useTodayFor(clockers.map((p) => p.uid), today);
  const { leaves } = useAllLeaves(hr);
  const state = (p: Employee) => presence(map[p.uid], today, settings, nowMin, leaves.some((l) => l.uid === p.uid && l.status === 'approved' && l.startDate <= today && l.endDate >= today));
  const late = useRunningLate([], today, hr);
  const notIn = clockers.filter((p) => state(p) === 'missing' && !stillLate(late[p.uid], nowMin));
  const nudge = useNudge();

  const [bar, setBar] = useState(true);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [person, setPerson] = useState<Employee | null>(null);
  const [busy, setBusy] = useState(false);
  // The bar closes itself before a command runs; everything closes once nothing else is open.
  useEffect(() => { if (!bar && !confirm && !person) onClose(); }, [bar, confirm, person, onClose]);
  const goTo = (to: string) => () => { onClose(); nav(to); };
  const month = today.slice(0, 7);

  const items: CommandItem[] = [];
  if (hr) {
    if (left.length) items.push({ id: 'all', group: 'Do', label: 'Approve everything waiting', hint: `${left.length} to review`, run: () => setConfirm('approve') });
    for (const a of left) items.push({ id: `a-${a.key}`, group: 'Do', label: `Approve ${nameOf(a.uid)}: ${titleOf(a)}`, run: () => { void go(a, true, '', false); onClose(); } });
    if (notIn.length) items.push({ id: 'nudge', group: 'Do', label: 'Nudge everyone not in', hint: `${notIn.length} ${notIn.length === 1 ? 'person' : 'people'}`, run: () => setConfirm('nudge') });
    items.push({ id: 'export', group: 'Do', label: `Export ${fmtDay(`${month}-01`, { month: 'long' })} attendance`, run: () => { onClose(); void downloadReport({ kind: 'month', month }).then((n) => show(`${n} is in your downloads.`), (e) => show(reasonFor(e, 'The file couldn’t be made. Try again.'), 'error')); } });
  }
  if (hr || admin) items.push({ id: 'notice', group: 'Do', label: 'Post a notice', run: goTo('/notifications?post=1') }, { id: 'rollcall', group: 'Do', label: 'Start a roll call', run: goTo('/rollcall') });
  if (admin) {
    items.push(
      { id: 'invite', group: 'Do', label: 'Invite someone', run: goTo('/directory?tab=people&invite=1') },
      { id: 'cover', group: 'Do', label: 'Give temporary HR cover', run: goTo('/directory?tab=access') },
      { id: 'holiday', group: 'Do', label: 'Add a public holiday', run: goTo('/directory?tab=settings') },
    );
  }
  const places: [string, string][] = [
    ...(hr ? [['Overview', '/overview'], ['Approvals', '/attendance?view=approvals'], ['Watchlist', '/overview#watchlist'], ['Appraisals', '/appraisals'], ['Reports', '/reports']] as [string, string][] : []),
    ...(admin ? [['People', '/directory?tab=people'], ['Access', '/directory?tab=access'], ['Settings', '/directory?tab=settings'], ['Activity', '/directory?tab=activity']] as [string, string][] : []),
  ];
  for (const [label, to] of places) if (!items.some((i) => i.id === `go-${label}`)) items.push({ id: `go-${label}`, group: 'Go to', label, run: goTo(to) });
  for (const p of people) {
    items.push({ id: `p-${p.uid}`, group: 'People', typing: true, label: full(p), hint: team(p), run: () => (hr ? setPerson(p) : goTo(`/directory?tab=people&person=${p.uid}`)()) });
  }

  const approveAll = async () => {
    setBusy(true);
    for (const a of left) await go(a, true, '', false);
    setBusy(false); onClose();
  };
  const sendNudges = async () => {
    setBusy(true);
    await nudge.go(notIn.map((p) => ({ uid: p.uid, name: p.firstName })));
    setBusy(false); onClose();
  };

  const list = confirm === 'approve' ? left.map((a) => [`${nameOf(a.uid)}`, titleOf(a)]) : notIn.map((p) => [full(p), team(p)]);
  const st = person ? state(person) : null; const rec = person ? map[person.uid] : null;
  return (
    <>
      <CommandBar open={bar && !confirm && !person} onClose={() => setBar(false)} items={items} placeholder="Type a command or a name" empty="Nothing matches. Try a name, or a word like “export”." />
      <div className="ui-new">
        <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'approve' ? `Approve these ${list.length}?` : `Nudge these ${list.length} ${list.length === 1 ? 'person' : 'people'}?`}>
          <p className="cmds__muted">{confirm === 'approve' ? 'Check the list first. An approval can’t be undone here.' : 'Each gets one message: “You’re not clocked in yet.” People on leave are left out.'}</p>
          <ul className="cmds__list" tabIndex={0} aria-label="Who this is for">{list.map(([n, t]) => <li key={`${n}${t}`}><b>{n}</b><small>{t}</small></li>)}</ul>
          <div className="cmds__acts"><Button variant="ghost" onClick={() => { setBar(true); setConfirm(null); }}>Back</Button>
            <Button busy={busy} onClick={() => void (confirm === 'approve' ? approveAll() : sendNudges())}>{confirm === 'approve' ? 'Approve all' : 'Send nudge'}</Button></div>
        </Sheet>
        <Sheet open={!!person} onClose={onClose} title={person ? full(person) : ''}>
          {person && <>
            <p className="cmds__muted">{team(person)}</p>
            {st && clocksIn(person.roles) && <p className="cmds__today">Today: <b>{st === 'missing' && stillLate(late[person.uid], nowMin) ? 'Running late' : PRESENCE_LABEL[st]}</b>{rec?.clockIn && !rec.declared ? ` at ${hmAp(hmToMinutes(rec.clockIn))}` : ''}</p>}
            <div className="cmds__acts"><Button variant="ghost" onClick={goTo('/reports')}>Reports</Button><Button variant="ghost" onClick={goTo('/appraisals')}>Appraisals</Button>
              {notIn.includes(person) && <Button busy={nudge.busy === person.uid} onClick={() => void nudge.go([{ uid: person.uid, name: person.firstName }]).then(onClose)}>Nudge</Button>}</div>
          </>}
        </Sheet>
      </div>
    </>
  );
}
