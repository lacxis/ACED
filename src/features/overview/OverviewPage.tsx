import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import type { Appraisal, AttendanceRecord, AttendanceSettings, Employee, LeaveRequest } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useNowMinute } from '@/data/useNowMinute';
import { useToday } from '@/data/useToday';
import { STAGE_LABEL } from '@/domain/appraisal';
import { addDays, fmtDay } from '@/domain/dates';
import { clocksIn, isHR, isReadOnly, seesCompanyWide, seesPrivate } from '@/domain/permissions';
import { isLive } from '@/domain/planner';
import { attendancePct, groupTally, mondayOf, type PersonRecords, type Tally } from '@/domain/register';
import { holidayName, isWorkingDay, rulesOn } from '@/domain/schedule';
import { workingDates } from '@/domain/reports';
import { presence, WORKING, type Presence } from '@/domain/team';
import { businessDate, hmToMinutes, nowParts } from '@/domain/time';
import { watchlist, type FlagKind } from '@/domain/watchlist';
import { hmAp } from '@/features/today/view';
import { reasonFor } from '@/services/api';
import { dismissWatch } from '@/services/db';
import { DeclineSheet, titleOf, useDecide } from '@/features/team/Approvals';
import { NudgeButton, useNudge } from '@/features/team/Nudge';
import { useApprovals } from '@/features/team/useApprovals';
import { useAllAppraisals, useAllLeaves, useRangeRecords, useSettings, useStaff, useTodayFor, useWatchDismissed } from '@/services/hooks';
import { ArrivalDial, Button, Card, FloorKey, FloorRing, LoadingState, Stat, useToast, type Arrival, type ArrivalKind, type FloorKind } from '@/ui/components';
import { onceToday, useCountUp } from '@/ui/motion';
import { leaveLabel } from '@/domain/leave';
import { stillLate } from '@/domain/day';
import { useRunningLate } from '@/services/day';
import { Notices } from '@/features/today/Day';
import { lateText } from '@/features/team/late';
import './OverviewPage.css';

const WEEKS = 7;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const FLOOR: Partial<Record<Presence, FloorKind>> = { in: 'in', done: 'in', late: 'late', home: 'away', client: 'away', due: 'out', missing: 'out', unconfirmed: 'out', leave: 'leave' };
const OUT: Presence[] = ['due', 'missing', 'unconfirmed'];
const DIAL_KEY: [ArrivalKind | 'out', string][] = [['in', 'In'], ['late', 'Late'], ['home', 'Home'], ['client', 'Client'], ['out', 'Not in yet']];
const ORDER: FloorKind[] = ['in', 'late', 'away', 'out', 'leave'];

export function OverviewPage() {
  const { user } = useAuth();
  const { staff, loading } = useStaff();
  if (!user) return null;
  if (!seesCompanyWide(user.roles)) return <Navigate to="/" replace />;
  if (loading) return <LoadingState label="Loading the company…" />;
  return <Overview me={user} staff={staff} />;
}

function Overview({ me, staff }: { me: Employee; staff: Employee[] }) {
  const today = useToday();
  const nowMin = useNowMinute();
  const settings = useSettings();
  const people = useMemo(() => staff.filter((s) => !s.archived && clocksIn(s.roles)), [staff]);
  const uids = useMemo(() => people.map((p) => p.uid), [people]);
  const { map, loading } = useTodayFor(uids, today);
  const { leaves } = useAllLeaves(true);
  const lastMonday = addDays(mondayOf(today), -7);
  const from = addDays(lastMonday, -7 * (WEEKS - 1));
  const { data, loading: loadingWeeks, failed } = useRangeRecords(uids, from, today);
  const past = !loadingWeeks && !failed;

  const states = people.map((p) => {
    const onLeave = leaves.some((l) => l.uid === p.uid && l.status === 'approved' && l.startDate <= today && l.endDate >= today);
    return { p, st: presence(map[p.uid], today, settings, nowMin, onLeave) };
  });
  const n = (...k: Presence[]) => states.filter((s) => k.includes(s.st)).length;
  const inn = n(...WORKING); const late = n('late'); const remote = n('home', 'client'); const out = n(...OUT); const away = n('leave');
  const waiting = useApprovals(me, staff).items.length;
  const arrivals = states.flatMap(({ p, st }): Arrival[] => {
    const at = WORKING.includes(st) ? arrivedAt(map[p.uid]) : null;
    const loc = map[p.uid]?.workLocation;
    return at === null ? [] : [{ id: p.uid, name: p.firstName, at, kind: loc === 'home' ? 'home' : loc === 'client_site' ? 'client' : hmToMinutes(rulesOn(today, settings).lateThreshold) < at ? 'late' : 'in' }];
  });
  const open = isWorkingDay(today, settings);
  const ring = states.map((s) => FLOOR[s.st]).filter((k): k is FloorKind => !!k).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));

  const weeks = useMemo(() => Array.from({ length: WEEKS }, (_, i) => {
    const mon = addDays(from, i * 7);
    return { mon, t: groupTally(uids, data, leaves, settings, mon, addDays(mon, 6), today) };
  }), [from, uids, data, leaves, settings, today]);
  const hour = nowMin < 720 ? 'morning' : nowMin < 1020 ? 'afternoon' : 'evening';
  const viewOnly = isReadOnly(me.roles);
  // The figures count up on the first open of the day only; after that they are simply there.
  const [fresh] = useState(() => onceToday('overview', today));

  return (
    <div className="over ui-new">
      <header className="over__top">
        <div><h1>Good {hour}, {me.firstName}</h1><p>{fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}, whole company</p></div>
        <div className="over__acts"><Link className="over__link" to="/rollcall">Roll call</Link>{viewOnly && <span className="over__chip">View only</span>}</div>
      </header>
      {!clocksIn(me.roles) && <Notices uid={me.uid} />}
      {loading ? <LoadingState label="Loading today…" /> : (
        <>
          {/* Anything that needs them comes first. */}
          {isHR(me.roles) && waiting > 0 && <div className="over__first"><SignOff me={me} staff={staff} /></div>}
          {!open && !inn ? (
            <>
              <Closed today={today} people={people} leaves={leaves} settings={settings} />
              {past && <LastWeek now={weeks[WEEKS - 1].t} before={weeks[WEEKS - 2].t} play={fresh} />}
              {failed && <PastFailed />}
            </>
          ) : isHR(me.roles) ? (
            <>
              <div className="over__tiles">
                <Card><Stat label="In today" value={<><Count to={inn} play={fresh} />/{people.length}</>} /></Card><Card><Stat label="Late" value={<Count to={late} play={fresh} />} /></Card>
                <Card><Stat label="Not in yet" value={<Count to={out} play={fresh} />} /></Card><Card><Stat label="Home or client" value={<Count to={remote} play={fresh} />} /></Card>
              </div>
              <div className="over__two over__first">
                <Card as="section">
                  <h2>Arrivals on the clock</h2>
                  <ArrivalDial arrivals={arrivals} out={states.filter((s) => OUT.includes(s.st)).map((s) => ({ id: s.p.uid, name: s.p.firstName }))} nowMin={nowMin} time={hmAp}
                    value={open || inn ? `${inn}/${people.length}` : 'Closed'} caption={`at ${hmAp(nowMin)}`} label={`${inn} of ${people.length} people are in, each shown at their arrival time`} />
                  <ul className="ui-dial__key">{DIAL_KEY.map(([k, t]) => <li key={k}><svg viewBox="0 0 16 16" aria-hidden="true"><circle className={`ui-dial__d is-${k}`} cx="8" cy="8" r="5.5" /></svg>{t}</li>)}</ul>
                  <Link className="over__link" to="/attendance?who=all">See everyone</Link>
                </Card>
                {waiting === 0 && <SignOff me={me} staff={staff} />}
              </div>
              {past && <LastWeek now={weeks[WEEKS - 1].t} before={weeks[WEEKS - 2].t} play={fresh} />}
              {failed && <PastFailed />}
            </>
          ) : (
            <div className="over__hero">
              <FloorRing people={ring} value={open || inn ? `${inn}/${people.length}` : 'Closed'} caption={`at ${hmAp(nowMin)}`} label={`${inn} of ${people.length} people are in`} />
              <div className="over__now">
                <h2>{!open ? 'Today is not a working day.' : out ? `${plural(inn, 'person').replace('persons', 'people')} ${inn === 1 ? 'is' : 'are'} in. ${out} ${out === 1 ? 'isn’t' : 'aren’t'} yet.` : 'Everyone is accounted for.'}</h2>
                <FloorKey items={[
                  { kind: 'in', label: `On time ${inn - late - remote}` }, { kind: 'late', label: `Late ${late}` }, { kind: 'away', label: `Home or client ${remote}` },
                  { kind: 'out', label: `Not in yet ${out}` }, { kind: 'leave', label: `On leave ${away}` },
                ]} />
                <Link className="over__link" to="/attendance?who=all">See everyone</Link>
                {past && <LastWeek now={weeks[WEEKS - 1].t} before={weeks[WEEKS - 2].t} play={fresh} />}
                {failed && <PastFailed />}
              </div>
            </div>
          )}
          <div className="over__two">
            {isHR(me.roles) && past && <div id="watchlist" className="over__anchor"><Watchlist people={people} data={data} today={map} leaves={leaves} settings={settings} /></div>}
            {past && <LateBars weeks={weeks} />}
            <ByTeam staff={staff} states={states} past={past} data={data} leaves={leaves} settings={settings} lastMonday={lastMonday} today={today} />
            {seesPrivate(me.roles) && <Appraisals me={me} staff={staff} />}
          </div>
        </>
      )}
    </div>
  );
}

/** A day the office is shut: one line instead of a page of zeros, then who is away when it opens. */
function Closed({ today, people, leaves, settings }: { today: string; people: Employee[]; leaves: LeaveRequest[]; settings: AttendanceSettings }) {
  const name = holidayName(today, settings);
  const back = workingDates(addDays(today, 1), addDays(today, 21), settings)[0];
  const away = back ? people.filter((p) => leaves.some((l) => l.uid === p.uid && isLive(l) && l.startDate <= back && l.endDate >= back)) : [];
  return (
    <div className="over__closed"><Card as="section">
      <h2>{name ? `Closed for ${name}` : 'Closed today'}</h2>
      {back && <p>Back {fmtDay(back, { weekday: 'long', day: 'numeric', month: 'short' })}, {people.length - away.length} of {people.length} expected.</p>}
      {away.length > 0 && <p className="over__muted">Away that day: {away.map((p) => p.firstName).join(', ')}.</p>}
    </Card></div>
  );
}

/** Clock-in time, or for a home or client day the moment it was declared. */
function arrivedAt(rec?: AttendanceRecord | null): number | null {
  if (rec?.clockIn) return hmToMinutes(rec.clockIn);
  return rec?.declared && rec.createdAt ? Math.floor(nowParts(new Date(rec.createdAt)).sod / 60) : null;
}
const Count = ({ to, play, suffix = '' }: { to: number; play: boolean; suffix?: string }) => <>{useCountUp(to, play)}{suffix}</>;
const PastFailed = () => <p className="over__muted" role="status">We couldn’t load the past weeks. Today’s numbers are right. Reload to try again.</p>;

function change(now: number, was: number): string {
  const d = now - was;
  return d === 0 ? 'no change' : `${Math.abs(d)} ${d < 0 ? 'fewer' : 'more'}`;
}
function LastWeek({ now, before, play = false }: { now: Tally; before: Tally; play?: boolean }) {
  const a = attendancePct(now); const b = attendancePct(before);
  return (
    <dl className="over__nums">
      <div><dd>{a === null ? '–' : <Count to={a} play={play} suffix="%" />}</dd><dt>attendance <small>last week{a !== null && b !== null ? `, ${a === b ? 'no change' : `${plural(Math.abs(a - b), 'point')} ${a > b ? 'up' : 'down'}`}` : ''}</small></dt></div>
      <div><dd>{now.late}</dd><dt>late arrivals <small>last week, {change(now.late, before.late)}</small></dt></div>
      <div><dd>{now.absent}</dd><dt>days with no record <small>last week, {change(now.absent, before.absent)}</small></dt></div>
    </dl>
  );
}

function LateBars({ weeks }: { weeks: { mon: string; t: Tally }[] }) {
  const max = Math.max(1, ...weeks.map((w) => w.t.late));
  const none = weeks.every((w) => w.t.late === 0);
  return (
    <Card as="section">
      <h2>{none ? `No late arrivals in ${weeks.length} weeks` : 'Late arrivals each week'}</h2>
      <p className="over__muted">Whole company, by week starting</p>
      <ol className="over__bars">{weeks.map((w, i) => <li key={w.mon} className={i === weeks.length - 1 ? 'is-now' : ''}><b>{w.t.late}</b><i style={{ height: `${Math.max(2, (w.t.late / max) * 90)}px` }} /><span>{fmtDay(w.mon, { day: 'numeric', month: 'short' })}</span></li>)}</ol>
    </Card>
  );
}

function ByTeam({ staff, states, past, data, leaves, settings, lastMonday, today }: {
  staff: Employee[]; states: { p: Employee; st: Presence }[]; past: boolean; data: Record<string, PersonRecords>; leaves: LeaveRequest[]; settings: AttendanceSettings; lastMonday: string; today: string;
}) {
  const next = addDays(mondayOf(today), 7);
  const teams = useMemo(() => {
    const m = new Map<string, { p: Employee; st: Presence }[]>();
    for (const s of states) { const k = s.p.reportingManager && staff.some((x) => x.uid === s.p.reportingManager && !x.archived) ? s.p.reportingManager : ''; m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m].sort((a, b) => Number(!a[0]) - Number(!b[0]) || b[1].length - a[1].length);
  }, [states, staff]);
  return (
    <Card as="section">
      <h2>By team</h2>
      <table className="over__table">
        <thead><tr><th scope="col">Line manager</th><th scope="col">In now</th><th scope="col">Late last week</th><th scope="col">Away next week</th></tr></thead>
        <tbody>
          {teams.map(([mgr, list]) => {
            const ids = list.map((x) => x.p.uid);
            const gone = ids.filter((u) => leaves.some((l) => l.uid === u && isLive(l) && l.startDate <= addDays(next, 6) && l.endDate >= next)).length;
            return (
              <tr key={mgr || 'none'}>
                <th scope="row">{mgr ? staff.find((s) => s.uid === mgr)?.firstName : 'No line manager'}</th>
                <td className="over__nw">{list.filter((x) => WORKING.includes(x.st)).length} of {list.length}</td>
                <td>{past ? groupTally(ids, data, leaves, settings, lastMonday, addDays(lastMonday, 6), today).late : '–'}</td>
                <td>{gone}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

/** What HR has the last word on: leave a line manager has passed, and time fixes. */
function SignOff({ me, staff }: { me: Employee; staff: Employee[] }) {
  const { items } = useApprovals(me, staff);
  const nameOf = (uid: string) => staff.find((s) => s.uid === uid)?.firstName ?? 'Someone';
  const { open, go, declining, setDeclining } = useDecide(items, nameOf);
  return (
    <Card as="section">
      <div className="over__ct"><h2>Final sign-off</h2><span>{open.length}</span></div>
      {!open.length ? <p className="over__muted">Nothing waiting. Leave arrives here once a line manager has approved it, and time fixes come straight to you.</p> : (
        <ul className="over__list">
          {open.slice(0, 6).map((a) => {
            const p = staff.find((s) => s.uid === a.uid);
            return (
              <li key={a.key}>
                <div><b>{p ? `${p.firstName} ${p.lastName}` : a.uid}</b><small>{a.kind === 'leave' ? `${leaveLabel(a.req.type)}, ` : a.kind === 'fix' ? 'Time fix, ' : ''}{titleOf(a)}{a.kind === 'leave' ? (a.req.managerApprovedBy ? `. ${a.req.managerApprovedBy} said yes` : '') : `. “${a.req.reason}”`}</small></div>
                <span className="over__acts"><Button variant="ghost" onClick={() => setDeclining(a)}>Decline<span className="over__sr"> {nameOf(a.uid)}</span></Button>
                <Button onClick={() => void go(a, true)}>Approve<span className="over__sr"> {nameOf(a.uid)}</span></Button></span>
              </li>
            );
          })}
        </ul>
      )}
      {open.length > 0 && <Link className="over__link" to="/attendance?view=approvals">Open one by one, with who else is away</Link>}
      <DeclineSheet item={declining} name={declining ? nameOf(declining.uid) : ''} onClose={() => setDeclining(null)} onSend={(note) => { const d = declining; setDeclining(null); if (d) void go(d, false, note); }} />
    </Card>
  );
}

const ACTION: Record<FlagKind, string> = { out: '', offline: 'Mark checked', device: 'Looked at', late: 'Dismiss', long: 'Dismiss' };
const TAG: Record<FlagKind, string> = { out: 'Not in yet', offline: 'No signal', device: 'One phone', late: 'Often late', long: 'Long days' };
const SHOW = 6;

/** Set rules from the design, each with its reason and one action. Dismissing is logged and lasts until the facts change. */
function Watchlist({ people, data, today: todayRecs, leaves, settings }: { people: Employee[]; data: Record<string, PersonRecords>; today: Record<string, AttendanceRecord | null>; leaves: LeaveRequest[]; settings: AttendanceSettings }) {
  const today = useToday(); const nowMin = useNowMinute();
  const dismissed = useWatchDismissed(true);
  const { show } = useToast();
  const nudge = useNudge();
  const late = useRunningLate([], today, true);
  const said = (f: { kind: FlagKind; uid: string }) => f.kind === 'out' && stillLate(late[f.uid], nowMin);
  const [gone, setGone] = useState<string[]>([]); const [all, setAll] = useState(false); const [busy, setBusy] = useState('');
  const flags = useMemo(() => {
    const recs = Object.fromEntries(people.map((p) => [p.uid, { ...(data[p.uid]?.recs ?? {}), ...(todayRecs[p.uid] ? { [today]: todayRecs[p.uid] as AttendanceRecord } : {}) }]));
    return watchlist({ people: people.map((p) => ({ uid: p.uid, name: `${p.firstName} ${p.lastName}` })), recs, leaves, settings, today, nowMin, dismissed, fmt: { time: hmAp, day: (d) => fmtDay(d) } });
  }, [people, data, todayRecs, leaves, settings, today, nowMin, dismissed]).filter((f) => !gone.includes(f.key));
  const dismiss = async (key: string) => {
    setBusy(key);
    try { await dismissWatch(key); setGone((g) => [...g, key]); show('Done. It comes back if it happens again.'); } catch (e) { show(reasonFor(e, 'That didn’t save. Try again.'), 'error'); } finally { setBusy(''); }
  };
  if (!dismissed) return null;
  return (
    <Card as="section">
      <div className="over__ct"><h2>Watchlist</h2><span>{flags.length}</span></div>
      <p className="over__muted">Set rules, not guesses. Each flag says why it was raised.</p>
      {!flags.length ? <p className="over__muted">Nothing to look at right now.</p> : (
        <ul className="over__list">
          {(all ? flags : flags.slice(0, SHOW)).map((f) => (
            <li key={f.key}>
              <div><span className="over__tag">{said(f) ? 'Running late' : TAG[f.kind]}</span><b>{said(f) ? f.title.replace(/ isn’t in.*$/, ' is running late') : f.title}</b><small>{said(f) ? lateText(late[f.uid]) : f.detail}</small>{f.rec && <small>{whyCheck(f.rec)}</small>}</div>
              {f.kind === 'out' && !said(f) && <NudgeButton uid={f.uid} name={f.title.replace(/ isn’t in.*$/, '')} nudge={nudge} />}
              {ACTION[f.kind] && <Button variant="ghost" busy={busy === f.key} onClick={() => void dismiss(f.key)}>{ACTION[f.kind]}<span className="over__sr"> for {f.title}</span></Button>}
            </li>
          ))}
        </ul>
      )}
      {flags.length > SHOW && <button type="button" className="over__link over__more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${flags.length}`}</button>}
    </Card>
  );
}

const at = (ms: number) => hmAp(Math.round((ms - Date.parse(`${businessDate(new Date(ms))}T00:00:00+01:00`)) / 60_000));
/** The reason in plain words, with the times the server saw. */
export function whyCheck(r: AttendanceRecord): string {
  const e = r.offlineIn ?? r.offlineOut;
  if (r.review?.reason === 'offline_late' && e) return `Tapped at ${at(e.tapAt)}, reached us at ${at(e.arrivedAt)}. The time was kept.`;
  if (!e) return 'The phone’s time couldn’t be confirmed, so we used the time it reached us.';
  return `The phone said ${at(e.tapAt)}${e.lastSyncAt ? '' : ', and had never synced'}. We used ${at(e.arrivedAt)}, when it reached us.`;
}

const STAGES: Appraisal['stage'][] = ['employee', 'pm', 'manager', 'hr', 'complete'];
function Appraisals({ me, staff }: { me: Employee; staff: Employee[] }) {
  const nav = useNavigate();
  const { appraisals } = useAllAppraisals(true);
  const cycle = appraisals.reduce((m, a) => (a.id > m ? a.id : m), '');
  const list = appraisals.filter((a) => a.id === cycle);
  if (!list.length) return null;
  const mine = list.filter((a) => a.stage === 'manager' && a.lineManagerUid === me.uid);
  const name = (uid: string) => staff.find((s) => s.uid === uid)?.firstName ?? 'someone';
  return (
    <Card as="section">
      <h2>{list[0].cycleName} appraisals: {list.filter((a) => a.stage === 'complete').length} of {list.length} finished</h2>
      <ul className="over__stages">{STAGES.map((s) => <li key={s}><b>{list.filter((a) => a.stage === s).length}</b>{STAGE_LABEL[s]}</li>)}</ul>
      {mine.length > 0 && <><p className="over__muted">For you to score: {mine.map((a) => name(a.uid)).join(', ')}.</p><Button onClick={() => nav('/appraisals')}>Open appraisals</Button></>}
    </Card>
  );
}
