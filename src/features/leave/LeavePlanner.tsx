import { useMemo, useRef, useState } from 'react';
import type { AttendanceSettings, Employee, LeaveRequest } from '@/types';
import { useToday } from '@/data/useToday';
import { useConnection } from '@/data/connection';
import { addDays, addMonths, fmtDay, fmtRange } from '@/domain/dates';
import { canWithdrawLeave, leaveTypesFor, overlaps } from '@/domain/leave';
import { hasActiveLineManager } from '@/domain/permissions';
import { balanceIn, breakFor, clashes, isLive, leaveDaysIn, smartPicks, trackSteps } from '@/domain/planner';
import { isWorkingDay } from '@/domain/schedule';
import { useLeaveEntitlements, useLeaveReason, useLeaveTypes, useMyLeaves, useSettings, useTeamAway } from '@/services/hooks';
import { notifyApprovers } from '@/services/notify';
import { reasonFor } from '@/services/api';
import * as api from '@/services/db';
import { Button, Calendar, Card, LoadingState, useToast, type CalendarMark } from '@/ui/components';
import { addToOutlook, OutlookCard } from './Outlook';
import './LeavePlanner.css';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Pick days, see what they get you and who else is away, then send. */
export function LeavePlanner({ me, staff }: { me: Employee; staff: Employee[] }) {
  const today = useToday();
  const settings = useSettings();
  const { show: toast } = useToast();
  const online = useConnection() === 'online';
  const { leaves, loading } = useMyLeaves(me.uid);
  const allTypes = useLeaveTypes();
  const types = useMemo(() => leaveTypesFor(allTypes, me.gender), [allTypes, me.gender]);
  const entitlements = useLeaveEntitlements(me.uid);
  const [typeId, setTypeId] = useState('');
  const type = types.find((t) => t.id === typeId) ?? types[0];

  const [month, setMonth] = useState(today.slice(0, 7));
  const next = addMonths(month, 1);
  const firstShown = `${month}-01`; const lastShown = addDays(`${addMonths(month, 2)}-01`, -1);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [reason, setReason] = useState('');
  const [cover, setCover] = useState('');
  const [handover, setHandover] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<HTMLElement>(null);

  const boss = staff.find((s) => s.uid === me.reportingManager);
  const manager = hasActiveLineManager(me.reportingManager, boss) ? boss?.firstName ?? 'your line manager' : null;
  // Read from the first shown day to the last, or to the end of the chosen range when that is later.
  const awayTo = range && range.end > lastShown ? range.end : lastShown;
  const awayFrom = range && range.start < firstShown ? range.start : firstShown;
  const away = useTeamAway(me.reportingManager, awayFrom, awayTo);
  const mates = staff.filter((s) => s.uid !== me.uid && !s.archived).sort((a, b) => a.firstName.localeCompare(b.firstName));
  const nameOf = (uid: string) => staff.find((s) => s.uid === uid)?.firstName ?? 'A teammate';

  const live = useMemo(() => leaves.filter(isLive), [leaves]);
  const mine = useMemo(() => {
    const m = new Map<string, LeaveRequest>();
    for (const r of live) for (let d = r.startDate; d <= r.endDate; d = addDays(d, 1)) if (isWorkingDay(d, settings)) m.set(d, r);
    return m;
  }, [live, settings]);

  const total = type ? entitlements[type.id] ?? type.days : 0;
  const year = today.slice(0, 4);
  const name = type?.name ?? '';
  const bal = balanceIn(year, total, leaves, name, settings);
  /** Days still free to ask for in a year: allowance less approved leave and requests still waiting. */
  const freeIn = (y: string) => total - leaveDaysIn(y, leaves, name, ['approved', 'pending', 'manager_approved'], settings);
  const fits = (days: string[]) => [...new Set(days.map((d) => d.slice(0, 4)))].every((y) => days.filter((d) => d.startsWith(y)).length <= freeIn(y));
  const picks = useMemo(() => (type && !type.singleStage ? smartPicks(today, settings, new Set(mine.keys()), fits) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fits` is made of these
    [today, settings, mine, type, total, leaves]);

  const chosen = range ? breakFor(range.start, range.end, settings) : null;
  const both = chosen ? clashes(away, chosen.days, me.uid) : [];
  const clash = range && live.some((r) => overlaps({ ...r, id: 'new', startDate: range.start, endDate: range.end }, [r]));
  const over = !!chosen && !fits(chosen.days);
  const selected = new Set(chosen?.days ?? []);
  const span = new Set<string>();
  if (chosen) for (let d = chosen.from; d <= chosen.to; d = addDays(d, 1)) if (!selected.has(d)) span.add(d);

  const marks: Record<string, CalendarMark> = {}; const notes: Record<string, string> = {};
  for (const [d, people] of Object.entries(away)) {
    const names = Object.keys(people).filter((u) => u !== me.uid).map(nameOf);
    if (names.length) { marks[d] = 'away'; notes[d] = `${and(names)} away or asking to be`; }
  }
  for (const [d, r] of mine) { marks[d] = r.status === 'approved' ? 'leave' : 'pending'; notes[d] = r.status === 'approved' ? 'your leave' : 'your request, waiting'; }
  for (const h of settings.holidays ?? []) { marks[h.date] = 'holiday'; notes[h.date] = h.name; }

  // First tap starts a range, a later day ends it, anything else starts again. Tapping the only day clears it.
  const tap = (d: string) => {
    setError('');
    setRange((r) => (r && r.start === r.end && d === r.start ? null : r && r.start === r.end && d > r.start ? { start: r.start, end: d } : { start: d, end: d }));
  };
  const usePick = (start: string, end: string) => {
    setError(''); setRange({ start, end }); setMonth(start.slice(0, 7));
    requestAnimationFrame(() => request.current?.scrollIntoView?.({ block: 'nearest' }));
  };
  const clear = () => { setRange(null); setReason(''); setCover(''); setHandover(''); setError(''); };

  const send = async () => {
    if (!chosen || !type || !range) return;
    setBusy(true); setError('');
    try {
      const draft = {
        type: name, singleStage: !!type.singleStage, startDate: chosen.start, endDate: chosen.end, days: chosen.days.length,
        reason: reason.trim(), status: 'pending' as const, createdAt: today,
      };
      const id = await (cover ? api.applyLeave(me.uid, draft, { cover, handover }) : api.applyLeave(me.uid, draft));
      notifyApprovers('leave', me.uid, id);
      clear();
      toast(`Sent to ${manager ?? 'HR'}.`);
    } catch (e) { setError(reasonFor(e, 'Could not send it. Try again.')); } finally { setBusy(false); }
  };

  const canSelect = (d: string) => isWorkingDay(d, settings) && !mine.has(d);
  const cal = { marks, notes, selected, span, canSelect, onSelect: tap, onlyMonth: true, today };
  const problem = clash ? 'This overlaps leave you already have.' : over && !type?.singleStage ? `That’s more ${name.toLowerCase()} leave than you have left.` : '';

  return (
    <div className="plan ui-new">
      <header className="plan__top"><h1>Leave</h1><p>Your allowance starts again on 1 January.</p></header>
      {loading ? <LoadingState label="Loading your leave…" /> : (
        <div className="plan__grid">
          <div className="plan__side">
            <Card as="section">
              <h2 className="plan__sr">Balance</h2>
              <p className="plan__bal"><b>{bal.left}</b><span>{type?.name ?? ''} {bal.left === 1 ? 'day' : 'days'} left of {total} in {year}<br />{bal.used} used{bal.waiting ? `, ${bal.waiting} waiting for approval` : ''}</span></p>
              {types.length > 1 && (
                <div className="plan__kinds" role="radiogroup" aria-label="Kind of leave">
                  {types.map((t) => <button key={t.id} type="button" role="radio" aria-checked={t.id === type?.id} onClick={() => setTypeId(t.id)}>{t.name}</button>)}
                </div>
              )}
            </Card>

            {picks.length > 0 && (
              <Card as="section">
                <h2>Smart picks</h2>
                <p className="plan__muted">The best breaks in the year ahead, with public holidays counted in.</p>
                <ul className="plan__picks">
                  {picks.map((p) => (
                    <li key={p.label}><button type="button" aria-pressed={range?.start === p.start && range.end === p.end} onClick={() => usePick(p.start, p.end)}>
                      <b>{p.label}: {plural(p.total, 'day')} off in a row</b>
                      <span>Take {fmtRange(p.start, p.end)}{p.start.slice(0, 4) !== year ? ` ${p.start.slice(0, 4)}` : ''}, {plural(p.days.length, 'leave day')}{p.around.length ? `, around ${and(p.around)}` : ''}. You’re off {fmtDay(p.from)} to {fmtDay(p.to)}.</span>
                    </button></li>
                  ))}
                </ul>
              </Card>
            )}

          </div>

          <div className="plan__main">
            <section className="ui-card ui-card--default plan__cal" aria-label="Calendar">
              <div className="plan__nav">
                <h2>{!range ? 'Tap your first day' : range.start === range.end ? 'Tap the last day' : 'Your days'}</h2>
                <Button variant="ghost" onClick={() => setMonth(addMonths(month, -1))}><span aria-hidden="true">‹</span><span className="plan__sr">Earlier month</span></Button>
                <Button variant="ghost" onClick={() => setMonth(next)}><span aria-hidden="true">›</span><span className="plan__sr">Later month</span></Button>
              </div>
              <div className="plan__months"><Calendar month={month} {...cal} /><Calendar month={next} {...cal} /></div>
              <Legend />
            </section>

            {chosen && range && (
              <section ref={request} className="ui-card ui-card--default plan__req" aria-label="Your request">
                <h2>{fmtRange(chosen.start, chosen.end)}</h2>
                <p aria-live="polite"><b>{plural(chosen.days.length, 'leave day')}</b> {chosen.days.length === 1 ? 'gets' : 'get'} you <b>{plural(chosen.total, 'day')} off in a row</b>, {fmtDay(chosen.from)} to {fmtDay(chosen.to)}.</p>
                {both.map((c) => <p key={c.uid} className="plan__warn">{nameOf(c.uid)} is also away or asking to be on {c.days.length > 2 ? plural(c.days.length, 'of these day') : and(c.days.map((d) => fmtRange(d, d)))}. {manager ?? 'HR'} will see this too.</p>)}
                {range.start < today && <p className="plan__warn">This includes days that have already passed.</p>}
                {over && type?.singleStage && <p className="plan__warn">That’s more than your {name.toLowerCase()} leave for the year. You can still ask.</p>}
                <div className="plan__two">
                  <label>First day<input type="date" value={range.start} onChange={(e) => { const v = e.target.value; if (v) setRange({ start: v, end: v > range.end ? v : range.end }); }} /></label>
                  <label>Last day<input type="date" min={range.start} value={range.end} onChange={(e) => { const v = e.target.value; if (v >= range.start) setRange({ ...range, end: v }); }} /></label>
                </div>
                <label>Reason, if you want to give one<input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /><small>Only {manager ? `${manager} and HR` : 'HR'} can read it.</small></label>
                <label>Who covers for you, if anyone
                  <select value={cover} onChange={(e) => setCover(e.target.value)}>
                    <option value="">Nobody in particular</option>
                    {mates.map((s) => <option key={s.uid} value={s.uid}>{s.firstName} {s.lastName}</option>)}
                  </select>
                </label>
                {cover && <label>Handover note<textarea rows={3} value={handover} maxLength={1000} placeholder="For example: open tickets, client contacts, where the files are" onChange={(e) => setHandover(e.target.value)} /><small>Only {mates.find((s) => s.uid === cover)?.firstName} sees it, on Today, while you’re away.</small></label>}
                {(error || problem) && <p className="plan__err" role="alert">{error || problem}</p>}
                <div className="plan__acts">
                  <Button onClick={() => void send()} busy={busy} disabled={!!problem || !online}>{online ? `Send to ${manager ?? 'HR'}` : 'Connect to send'}</Button>
                  <Button variant="ghost" onClick={clear}>Clear</Button>
                </div>
              </section>
            )}
          </div>
          <div className="plan__side"><Requests leaves={leaves} manager={manager} uid={me.uid} settings={settings} /><OutlookCard leads={staff.some((s) => s.reportingManager === me.uid && !s.archived)} /></div>
        </div>
      )}
    </div>
  );
}

function Legend() {
  return (
    <ul className="plan__legend">
      <li><svg viewBox="0 0 8 8" aria-hidden="true"><path d="M4 .5 7.5 4 4 7.5.5 4Z" /></svg>Public holiday</li>
      <li><svg viewBox="0 0 8 8" aria-hidden="true"><path d="M4 .5 7.5 7.5H.5Z" /></svg>Teammate away</li>
      <li><svg viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="3.5" /></svg>Your leave</li>
      <li><svg viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="2.75" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>Waiting</li>
    </ul>
  );
}

const SHOWN = 4;
function Requests({ leaves, manager, uid, settings }: { leaves: LeaveRequest[]; manager: string | null; uid: string; settings: AttendanceSettings }) {
  const [all, setAll] = useState(false);
  // Waiting requests first, then newest. Withdrawn ones stay under "Show all".
  const rank = (r: LeaveRequest) => (canWithdrawLeave(r.status) ? 0 : r.status === 'cancelled' ? 2 : 1);
  const sorted = [...leaves].sort((a, b) => rank(a) - rank(b) || (a.startDate < b.startDate ? 1 : -1));
  const main = sorted.filter((r) => r.status !== 'cancelled').slice(0, SHOWN);
  const list = all ? sorted : main;
  return (
    <Card as="section">
      <h2>My requests</h2>
      {!leaves.length && <p className="plan__muted">Nothing yet. Pick days on the calendar and send them.</p>}
      <ul className="plan__reqs">{list.map((r) => <Request key={r.id} r={r} manager={manager} uid={uid} settings={settings} />)}</ul>
      {leaves.length > main.length && <Button variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${leaves.length}`}</Button>}
    </Card>
  );
}

function Request({ r, manager, uid, settings }: { r: LeaveRequest; manager: string | null; uid: string; settings: AttendanceSettings }) {
  const today = useToday();
  const { show: toast } = useToast();
  const { reason, declined } = useLeaveReason(uid, r.id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Someone who has moved team since keeps the name of the person who actually said yes.
  const steps = trackSteps(r, r.managerApprovedBy?.split(' ')[0] ?? manager);
  const now = steps.find((s) => s.state === 'now');
  const label = r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? `Declined${r.rejectedBy ? ` by ${r.rejectedBy.split(' ')[0]}` : ''}` : r.status === 'cancelled' ? 'Withdrawn' : `With ${now?.label ?? 'HR'}`;
  const back = breakFor(r.startDate, r.endDate, settings);
  const withdraw = async () => {
    setBusy(true);
    try { await api.cancelLeave(uid, r.id); toast('Request withdrawn.'); setAsking(false); }
    catch (e) { toast(reasonFor(e, 'Could not withdraw it. Try again.'), 'error'); } finally { setBusy(false); }
  };
  return (
    <li>
      <div className="plan__row"><b>{fmtRange(r.startDate, r.endDate)}{r.startDate.slice(0, 4) !== r.createdAt.slice(0, 4) ? ` ${r.startDate.slice(0, 4)}` : ''}</b><span className={`plan__st is-${r.status}`}>{label}</span></div>
      <p className="plan__muted">{r.type}, {plural(r.days, 'day')}{r.status === 'approved' && back ? `. Back at work ${fmtDay(addDays(back.to, 1))}` : ''}{reason ? `. “${reason}”` : ''}</p>
      {r.status === 'rejected' && declined && <p className="plan__warn">“{declined}”</p>}
      {r.status !== 'cancelled' && (
        <ol className="plan__track">{steps.map((s) => <li key={s.label} className={`is-${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>{s.label}<span className="plan__sr">{s.state === 'done' ? ', done' : s.state === 'no' ? ', declined' : s.state === 'now' ? ', waiting' : ', not yet'}</span></li>)}</ol>
      )}
      {r.status === 'approved' && r.endDate >= today && <button type="button" className="plan__link" onClick={() => addToOutlook(r)}>Add to Outlook<span className="plan__sr"> {fmtRange(r.startDate, r.endDate)}</span></button>}
      {canWithdrawLeave(r.status) && (asking ? (
        <div className="plan__acts"><Button variant="danger" busy={busy} onClick={() => void withdraw()}>Withdraw request</Button><Button variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div>
      ) : <button type="button" className="plan__link" onClick={() => setAsking(true)}>Withdraw<span className="plan__sr"> {fmtRange(r.startDate, r.endDate)}</span></button>)}
    </li>
  );
}
