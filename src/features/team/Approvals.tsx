import { useEffect, useMemo, useRef, useState } from 'react';
import type { AttendanceRecord, AttendanceSettings, Employee, LeaveRequest } from '@/types';
import { fmtDay, fmtRange } from '@/domain/dates';
import { balanceIn } from '@/domain/planner';
import { leaveImpact } from '@/domain/team';
import { hmToMinutes } from '@/domain/time';
import { hmAp } from '@/features/today/view';
import { useLeaveEntitlements, useLeaveReason, useLeaveTypes } from '@/services/hooks';
import { reasonFor } from '@/services/api';
import { Button, Card, Sheet, SwipeCard, useToast } from '@/ui/components';
import { leaveLabel } from '@/domain/leave';
import { decide, type Approval } from './useApprovals';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const at = (hm?: string | null) => (hm ? hmAp(hmToMinutes(hm)) : '');

export interface ApprovalsProps {
  items: Approval[];
  leaves: LeaveRequest[];
  staff: Employee[];
  settings: AttendanceSettings;
  today: Record<string, AttendanceRecord | null>;
  nowMin: number;
}

/** Runs a decision, keeps the item out of sight until the live list drops it, and puts it back if the server refuses. */
/** How long an approval can be undone before it is sent. Tests set 0 to send at once. */
export const UNDO = { ms: 5000 };

export function useDecide(items: Approval[], nameOf: (uid: string) => string) {
  const { show: toast } = useToast();
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [declining, setDeclining] = useState<Approval | null>(null);
  // Approvals waiting out their Undo. Leaving the screen or the app sends them straight away, so none is lost.
  const waiting = useRef(new Map<string, () => void>());
  useEffect(() => {
    const flush = () => { for (const send of [...waiting.current.values()]) send(); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);
  const unsend = (key: string) => setSent((s) => { const n = new Set(s); n.delete(key); return n; });
  /** `undo: false` sends at once: the command bar closes straight away, and Approve all is confirmed first. */
  const go = async (a: Approval, approve: boolean, note = '', undo = true) => {
    setSent((s) => new Set(s).add(a.key));
    if (approve && undo && UNDO.ms > 0) {
      let settled = false;
      const send = () => { if (settled) return; settled = true; clearTimeout(t); waiting.current.delete(a.key); void commit(a, approve, note); };
      const t = setTimeout(send, UNDO.ms);
      waiting.current.set(a.key, send);
      toast(`Approving ${nameOf(a.uid)}’s request…`, 'info', { label: 'Undo', onClick: () => { if (settled) return; settled = true; clearTimeout(t); waiting.current.delete(a.key); unsend(a.key); } }, UNDO.ms);
      return;
    }
    await commit(a, approve, note);
  };
  const commit = async (a: Approval, approve: boolean, note: string) => {
    try {
      await decide(a, approve, note);
      toast(approve ? (a.kind === 'leave' && !a.final ? `Approved. ${nameOf(a.uid)}’s leave is now with HR.` : `Approved for ${nameOf(a.uid)}.`) : `Declined. ${nameOf(a.uid)} will see why.`);
    } catch (e) {
      unsend(a.key);
      toast(reasonFor(e, 'That didn’t go through. Try again.'), 'error');
    }
  };
  return { open: items.filter((a) => !sent.has(a.key)), go, declining, setDeclining };
}

export function DeclineSheet({ item, name, onClose, onSend }: { item: Approval | null; name: string; onClose: () => void; onSend: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Sheet open={!!item} onClose={onClose} title={`Decline ${name}’s request?`}>
      <form className="team__form" onSubmit={(e) => { e.preventDefault(); onSend(note.trim()); setNote(''); }}>
        <label>Why, if you want to say<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="team__muted">{name} will see this.</p>
        <Button type="submit" variant="danger">Decline</Button>
      </form>
    </Sheet>
  );
}

/** One request at a time: swipe right to approve, left to decline, or use the buttons. */
export function Approvals(p: ApprovalsProps) {
  const nameOf = (uid: string) => p.staff.find((s) => s.uid === uid)?.firstName ?? 'Someone';
  const { open, go, declining, setDeclining } = useDecide(p.items, nameOf);
  const [skip, setSkip] = useState(0);
  if (!open.length) return <div className="team__clear"><b>All clear</b><p>Nothing is waiting for you.</p></div>;
  const a = open[skip % open.length];
  return (
    <div className="team__approve">
      <div className={`team__stack${open.length > 2 ? ' has-2' : open.length > 1 ? ' has-1' : ''}`}>
        <SwipeCard key={a.key} title={titleOf(a)} meta={`${fullName(p.staff, a.uid)}, ${KIND[a.kind](a)}`} onApprove={() => void go(a, true)} onDecline={() => setDeclining(a)}>
          <Facts a={a} {...p} />
        </SwipeCard>
      </div>
      <p className="team__count" aria-live="polite">{open.length === 1 ? 'The only one waiting' : `${open.length} waiting`}
        {open.length > 1 && <Button variant="ghost" onClick={() => setSkip(skip + 1)}>Show the next one</Button>}
      </p>
      <DeclineSheet item={declining} name={declining ? nameOf(declining.uid) : ''} onClose={() => setDeclining(null)} onSend={(note) => { const d = declining; setDeclining(null); if (d) void go(d, false, note); }} />
    </div>
  );
}

const fullName = (staff: Employee[], uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
const KIND: Record<Approval['kind'], (a: Approval) => string> = {
  early: () => 'early leave', fix: () => 'time fix', leave: (a) => (a.kind === 'leave' ? leaveLabel(a.req.type, true) : ''),
};
export function titleOf(a: Approval): string {
  if (a.kind === 'early') return `Leave early on ${fmtDay(a.req.date)}`;
  if (a.kind === 'fix') return `${fmtDay(a.req.date)}: ${[a.req.clockIn && `in ${at(a.req.clockIn)}`, a.req.clockOut && `out ${at(a.req.clockOut)}`].filter(Boolean).join(', ')}`;
  return `${fmtRange(a.req.startDate, a.req.endDate)}, ${plural(a.req.days, 'day')}`;
}

/** What the person deciding needs to know. */
export function Facts({ a, leaves, staff, settings, today, nowMin }: { a: Approval } & Omit<ApprovalsProps, 'items'>) {
  if (a.kind === 'leave') return <LeaveFacts a={a} leaves={leaves} staff={staff} settings={settings} />;
  const rec = today[a.uid];
  const worked = a.kind === 'early' && rec?.clockIn && !rec.clockOut ? nowMin - hmToMinutes(rec.clockIn) : null;
  return (
    <ul className="team__facts">
      <li>“{a.req.reason}”</li>
      {worked !== null && worked > 0 && <li>Has worked {Math.floor(worked / 60)}h {worked % 60}m today</li>}
      {a.kind === 'fix' && <li>{a.req.status === 'approved' ? 'Approved, but the day has not changed yet. Approve again to finish.' : 'Approving changes that day’s record'}</li>}
    </ul>
  );
}

function LeaveFacts({ a, leaves, staff, settings }: { a: Extract<Approval, { kind: 'leave' }>; leaves: LeaveRequest[]; staff: Employee[]; settings: AttendanceSettings }) {
  const r = a.req;
  const { reason } = useLeaveReason(r.uid, r.id);
  const types = useLeaveTypes();
  const entitlements = useLeaveEntitlements(r.uid);
  const boss = staff.find((s) => s.uid === r.uid)?.reportingManager;
  const team = useMemo(() => staff.filter((s) => !s.archived && (s.uid === r.uid || (boss && s.reportingManager === boss))).map((s) => s.uid), [staff, boss, r.uid]);
  const impact = useMemo(() => leaveImpact(r, team, leaves, settings), [r, team, leaves, settings]);
  const type = types.find((t) => t.name.toLowerCase() === r.type.toLowerCase());
  const year = r.startDate.slice(0, 4);
  const left = type ? balanceIn(year, entitlements[type.id] ?? type.days, leaves.filter((l) => l.uid === r.uid), r.type, settings).left - r.days : null;
  const names = impact.others.map((u) => staff.find((s) => s.uid === u)?.firstName ?? 'A teammate');
  return (
    <ul className="team__facts">
      {reason && <li>“{reason}”</li>}
      {left !== null && (left < 0 ? <li className="is-warn">{plural(-left, 'day')} more than the {year} allowance</li> : <li>{plural(left, 'day')} left for {year} after this</li>)}
      {team.length > 1 && <li className={names.length ? 'is-warn' : ''}>{names.length ? `${and(names)} also away then` : 'Nobody else away then'}</li>}
      {team.length > 1 && impact.fewest && <li className={impact.fewest.low ? 'is-warn' : ''}>Fewest available: {impact.fewest.available} of {impact.fewest.of} on {fmtDay(impact.fewest.date)}</li>}
      {r.managerApprovedBy && <li>{r.managerApprovedBy} said yes</li>}
      <li>{a.final ? 'Your approval is final' : 'HR gives the final yes after you'}</li>
    </ul>
  );
}

const DONE = { approved: 'Approved', manager_approved: 'With HR', rejected: 'Declined' } as Record<string, string>;
/** The last decisions on leave, so a manager can look back. */
export function Decided({ leaves, staff }: { leaves: LeaveRequest[]; staff: Employee[] }) {
  const list = leaves.filter((r) => DONE[r.status]).map((r) => ({ r, when: r.rejectedAt ?? r.approvedAt ?? r.managerApprovedAt ?? r.createdAt })).sort((a, b) => (a.when < b.when ? 1 : -1)).slice(0, 8);
  if (!list.length) return null;
  return (
    <Card as="section">
      <h2>Recently decided</h2>
      <ul className="team__list">
        {list.map(({ r }) => (
          <li key={`${r.uid}/${r.id}`}><div><b>{fullName(staff, r.uid)}</b><small>{r.type}, {fmtRange(r.startDate, r.endDate)}{r.rejectedBy ? `. By ${r.rejectedBy}` : r.approvedBy ? `. By ${r.approvedBy}` : ''}</small></div><span className={`team__st is-${r.status}`}>{DONE[r.status]}</span></li>
        ))}
      </ul>
    </Card>
  );
}
