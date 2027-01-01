import { useMemo } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import type { Employee, LeaveRequest } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { useNowMinute } from '@/data/useNowMinute';
import { addDays, fmtDay, fmtRange } from '@/domain/dates';
import { clocksIn, managesPeople, myReports, seesCompanyWide } from '@/domain/permissions';
import { isLive } from '@/domain/planner';
import { isWorkingDay, rulesOn } from '@/domain/schedule';
import { availability, awayOn, presence, PRESENCE_LABEL, WORKING, type Presence } from '@/domain/team';
import { hmToMinutes } from '@/domain/time';
import { hm, hmAp } from '@/features/today/view';
import { useAllLeaves, useSettings, useStaff, useTodayFor } from '@/services/hooks';
import { Card, LoadingState, Tabs } from '@/ui/components';
import { Approvals, Decided } from './Approvals';
import { NudgeButton, useNudge } from './Nudge';
import { useApprovals } from './useApprovals';
import { Flip } from '@/ui/components/Flip';
import { useOfficePlan } from '@/services/people';
import { mondayOf } from '@/features/profile/OfficeWeek';
import { stillLate } from '@/domain/day';
import { useRunningLate } from '@/services/day';
import { lateText } from './late';
import './TeamPage.css';

/** Right now, the people to look at first: not in, then late, then in, away, done and off. */
const RIGHT_NOW: Presence[] = ['missing', 'unconfirmed', 'due', 'late', 'in', 'client', 'home', 'done', 'leave', 'off'];

const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function TeamPage() {
  const { user } = useAuth();
  const { staff, loading } = useStaff();
  if (!user) return null;
  if (loading) return <div className="team ui-new"><LoadingState label="Loading your team…" /></div>;
  const reports = myReports(user.uid, staff);
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  // Your own clock, history and time fixes live on Today and My month.
  if (!manages) return <Navigate to={clocksIn(user.roles) ? '/month' : '/'} replace />;
  return <Team me={user} staff={staff} reports={reports} />;
}

function Team({ me, staff, reports }: { me: Employee; staff: Employee[]; reports: Employee[] }) {
  const today = useToday();
  const nowMin = useNowMinute();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  const wide = seesCompanyWide(me.roles);
  const everyone = wide && (params.get('who') === 'all' || !reports.length);
  const approving = params.get('view') === 'approvals';
  const set = (k: string, v: string | null) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  const people = useMemo(() => (everyone ? staff.filter((s) => clocksIn(s.roles)) : reports).filter((s) => !s.archived), [everyone, staff, reports]);
  const uids = useMemo(() => people.map((s) => s.uid), [people]);
  const { map, loading } = useTodayFor(uids, today);
  const wideLeaves = useAllLeaves(wide);
  const { items, leaves: mine } = useApprovals(me, staff);
  const leaves = wide ? wideLeaves.leaves : mine;

  const rows = people.map((p) => {
    const onLeave = leaves.some((l) => l.uid === p.uid && l.status === 'approved' && l.startDate <= today && l.endDate >= today);
    return { p, rec: map[p.uid] ?? null, st: presence(map[p.uid], today, settings, nowMin, onLeave) };
  });
  const by = (...ks: Presence[]) => rows.filter((r) => ks.includes(r.st));
  const working = by(...WORKING); const nudge = useNudge();
  const said = useRunningLate(uids, today, wide);
  const isLate = (r: { p: Employee; st: Presence }) => ['missing', 'due'].includes(r.st) && stillLate(said[r.p.uid], nowMin);
  const missing = by('missing').filter((r) => !isLate(r)); const coming = rows.filter(isLate); const remote = by('home', 'client'); const due = by('due').filter((r) => !isLate(r));
  const names = and(missing.slice(0, 3).map((r) => r.p.firstName).concat(missing.length > 3 ? [`${missing.length - 3} more`] : []));
  const lateLine = hmAp(hmToMinutes(rulesOn(today, settings).lateThreshold));
  const open = isWorkingDay(today, settings);

  return (
    <div className="team ui-new">
      <header className="team__top"><h1>{everyone ? 'Everyone' : 'Your team'}</h1><p>{fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}, {hmAp(nowMin)}</p></header>
      <div className="team__bar">
        <Tabs tabs={[{ id: 'today', label: 'Today' }, { id: 'approvals', label: `Approvals${items.length ? ` (${items.length})` : ''}` }]} value={approving ? 'approvals' : 'today'} onChange={(v) => set('view', v === 'approvals' ? v : null)} />
        {wide && reports.length > 0 && !approving && (
          <button type="button" className="team__link" onClick={() => set('who', everyone ? null : 'all')}>{everyone ? 'Show only my team' : 'Show everyone'}</button>
        )}
      </div>

      {approving ? (
        <div className="team__grid" role="tabpanel" aria-labelledby="tab-approvals">
          <Approvals items={items} leaves={leaves} staff={staff} settings={settings} today={map} nowMin={nowMin} />
          <Decided leaves={mine} staff={staff} />
        </div>
      ) : loading ? <LoadingState label="Loading today…" /> : !people.length ? (
        <div className="team__clear"><b>Nobody here yet</b><p>People who report to you show up here.</p></div>
      ) : (
        <div role="tabpanel" aria-labelledby="tab-today" className="team__today">
          <Card as="section">
            <h2 className="team__sr">In short</h2>
            <div className="team__brief">
              <span className="team__big">{working.length}<small>/{people.length}</small></span>
              <p>
                {!open ? 'Today is not a working day. ' : `${working.length} of ${people.length} working${remote.length ? `, ${remote.length} remotely` : ''}. `}
                {missing.length > 0 ? <><b>{names}</b> {missing.length > 1 ? 'aren’t in and have' : 'isn’t in and has'} no leave. </> : due.length ? `${due.length} still due before ${lateLine}. ` : open && !coming.length ? 'Everyone is accounted for. ' : ''}
                {coming.length > 0 && `${and(coming.map((r) => r.p.firstName))} ${coming.length > 1 ? 'are' : 'is'} running late. `}
                {items.length > 0 && <button type="button" className="team__link" onClick={() => set('view', 'approvals')}>{items.length === 1 ? '1 request is' : `${items.length} requests are`} waiting for you</button>}
              </p>
            </div>
          </Card>
          <div className="team__grid">
            <Card as="section">
              <h2>Right now</h2>
              {rows.every((r) => r.st === 'off') ? <p className="team__muted">Everyone is off today.</p> : (
              <ul className="team__mates">
                {[...rows].sort((x, y) => RIGHT_NOW.indexOf(x.st) - RIGHT_NOW.indexOf(y.st)).map(({ p, rec, st }) => (
                  <li key={p.uid} className={`is-${st}`}><span className="team__av" aria-hidden="true">{p.firstName[0]}{p.lastName[0]}</span><b>{p.firstName}</b><small><Flip text={isLate({ p, st }) ? 'Running late' : st === 'client' && rec?.clientRef?.clientId ? `At ${rec.clientRef.clientId}` : `${PRESENCE_LABEL[st]}${rec?.clockIn ? ` ${hm(hmToMinutes(rec.clockOut && st === 'done' ? rec.clockOut : rec.clockIn))}` : ''}`} /></small></li>
                ))}
              </ul>
              )}
            </Card>
            <div className="team__side">
              {coming.length > 0 && (
                <Card as="section">
                  <h2>Running late</h2>
                  <ul className="team__list">{coming.map(({ p }) => <li key={p.uid}><div><b>{p.firstName} {p.lastName}</b><small>{lateText(said[p.uid])}</small></div></li>)}</ul>
                </Card>
              )}
              {missing.length > 0 && (
                <Card as="section">
                  <h2>Not in, no leave</h2>
                  <ul className="team__list">{missing.map(({ p }) => <li key={p.uid}><div><b>{p.firstName} {p.lastName}</b><small>Office day, nothing recorded</small></div><NudgeButton uid={p.uid} name={p.firstName} nudge={nudge} /></li>)}</ul>
                </Card>
              )}
              <OfficeAhead people={people} today={today} />
              <Cover uids={uids} leaves={leaves} today={today} />
              <Away people={people} leaves={leaves} today={today} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Office days ahead: who said they'll be in, day by day, for the rest of this week and next. */
function OfficeAhead({ people, today }: { people: Employee[]; today: string }) {
  const mon = mondayOf(today);
  const a = useOfficePlan(mon); const b = useOfficePlan(addDays(mon, 7));
  const days = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].map((n) => addDays(mon, n)).filter((d) => d > today);
  const names = (d: string) => people.filter((p) => (d < addDays(mon, 7) ? a : b)?.[p.uid]?.[d]).map((p) => p.firstName);
  const rows = days.map((d) => ({ d, who: names(d) })).filter((r) => r.who.length);
  if (a === undefined || b === undefined || rows.length === 0) return null;
  return (
    <Card as="section">
      <h2>Office days ahead</h2>
      <ul className="team__list">
        {rows.map(({ d, who }) => <li key={d}><div><b>{fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' })}</b><small>{and(who)}</small></div><span className="team__n">{who.length}</span></li>)}
      </ul>
    </Card>
  );
}

function Cover({ uids, leaves, today }: { uids: string[]; leaves: LeaveRequest[]; today: string }) {
  const settings = useSettings();
  const days = useMemo(() => availability(uids, leaves, settings, today), [uids, leaves, settings, today]);
  const min = settings.minAvailablePct ?? 75;
  return (
    <Card as="section">
      <h2>Who’s available</h2>
      <p className="team__muted">Next {days.length} working days, counting requests still waiting.</p>
      <ol className="team__cover">
        {days.map((d) => (
          <li key={d.date} className={d.low ? 'is-low' : ''}>
            <span className="team__sr">{fmtDay(d.date)}: {d.available} of {d.of}{d.low ? ', low' : ''}</span>
            <b aria-hidden="true">{d.available}</b><i aria-hidden="true"><i style={{ height: `${(d.available / Math.max(1, d.of)) * 100}%` }} /></i><small aria-hidden="true">{fmtDay(d.date, { weekday: 'narrow' })} {Number(d.date.slice(8))}</small>
          </li>
        ))}
      </ol>
      {days.some((d) => d.low) && <p className="team__muted">Striped bars are days with fewer than {min}% available.</p>}
    </Card>
  );
}

/** Leave in the next four weeks, approved and asked for. */
function Away({ people, leaves, today }: { people: Employee[]; leaves: LeaveRequest[]; today: string }) {
  const to = addDays(today, 28);
  const list = leaves.filter((l) => isLive(l) && l.startDate <= to && l.endDate >= today && people.some((p) => p.uid === l.uid)).sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
  const now = awayOn(people.map((p) => p.uid), leaves.filter((l) => l.status === 'approved'), today).length;
  return (
    <Card as="section">
      <h2>Away in the next four weeks</h2>
      {now > 0 && <p className="team__muted">{now} away today.</p>}
      {!list.length ? <p className="team__muted">Nobody has leave booked.</p> : (
        <ul className="team__list">{list.map((l) => { const p = people.find((x) => x.uid === l.uid)!; return <li key={`${l.uid}/${l.id}`}><div><b>{p.firstName} {p.lastName}</b><small>{fmtRange(l.startDate, l.endDate)}</small></div>{l.status !== 'approved' && <span className="team__st">Waiting</span>}</li>; })}</ul>
      )}
    </Card>
  );
}
