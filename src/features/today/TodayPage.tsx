import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AttendanceSettings, Employee } from '@/types';
import { businessDate, businessTime, hmToMinutes } from '@/domain/time';
import { holidayName, isHoliday, isWorkingDay, scheduledLocation, rulesOn } from '@/domain/schedule';
import { approvedLeaveDates, workingDates } from '@/domain/reports';
import { onTimeRun, usualArrival, forgottenDay } from '@/domain/run';
import { useAuth } from '@/context/AuthContext';
import { clocksIn } from '@/domain/permissions';
import { OverviewPage } from '@/features/overview/OverviewPage';
import { useHistory, useMyCorrections, useMyEarlyOut, useMyLeaves, useStaff } from '@/services/hooks';
import { useMyLate } from '@/services/day';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { useNowMinute } from '@/data/useNowMinute';
import { useToday } from '@/data/useToday';
import { clearAtWork, showAtWork } from '@/data/push';
import { Button, Card, ClockRing, LoadingState, Sheet, useToast } from '@/ui/components';
import { hmAp, todayView, type HoldAction } from './view';
import { useClock } from './useClock';
import { EarlySheet, PlaceSheet } from './sheets';
import { heldDays, noteHeld, stampFor, TEACH_DAYS, type Stamp } from './stamp';
import { addDays, fmtDay, fmtRange } from '@/domain/dates';
import { isLive } from '@/domain/planner';
import { onceToday } from '@/ui/motion';
import { OfficeWeek } from '@/features/profile/OfficeWeek';
import { TodayFirst, TodayLight } from './Extras';
import { FixSheet, type FixDraft } from '@/features/month/FixSheet';
import { CameInEarlier, ForgotDay, ForgotOut, LateLine, LateSheet, Notices, WhereCard } from './Day';
import { leaveLabel } from '@/domain/leave';
import './TodayPage.css';

const PLAIN: Record<HoldAction, string> = { in: 'Clock in', out: 'Clock out', wfh: 'Confirm home day', early: 'Ask to leave early' };
const KIND = { on: 'on time', grace: 'late, covered by a grace day', late: 'late', missed: 'not in', today: 'today' };
const SHORT_DAY = { weekday: 'short', day: 'numeric', month: 'short' } as const;
const minuteOf = (ms: number) => hmToMinutes(businessTime(new Date(ms)));

/** What a day is on the schedule: "Office", "Home", a holiday's name, or null for a rest day. */
function dayKind(d: string, s: AttendanceSettings): string | null {
  if (isHoliday(d, s)) return holidayName(d, s) ?? 'Public holiday';
  if (!isWorkingDay(d, s)) return null;
  return scheduledLocation(d, s) === 'home' ? 'Home' : 'Office';
}
function tomorrowText(today: string, s: AttendanceSettings): string {
  const d = addDays(today, 1);
  const kind = dayKind(d, s);
  if (isHoliday(d, s)) return `Tomorrow is a public holiday: ${kind}.`;
  return kind === null ? 'Enjoy your days off.' : `Tomorrow, ${fmtDay(d, { weekday: 'long' })}, is ${kind === 'Home' ? 'a home day' : 'an office day'}.`;
}

/** The first screen: Today for everyone who clocks in, the company overview for executives. */
export function HomePage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  if (!user) return null;
  return clocksIn(user.roles) ? <TodayPage me={user} staff={staff} /> : <OverviewPage />;
}

export function TodayPage({ me, staff }: { me: Employee; staff: Employee[] }) {
  const today = useToday();
  const nav = useNavigate();
  const { show: toast } = useToast();
  const clock = useClock(me, today);
  const { settings, rec, queued, missed } = clock;
  const rules = rulesOn(today, settings);
  const early = useMyEarlyOut(me.uid, today);
  const { leaves } = useMyLeaves(me.uid);
  const { history } = useHistory(me.uid);
  const { corrections, loading: fixesLoading } = useMyCorrections(me.uid);
  const late = useMyLate(me.uid, today);

  const nowMin = useNowMinute();
  const [popRun] = useState(() => onceToday(`run:${me.uid}`, today));

  // Where they say they are, if it isn't what the schedule says. Belongs to one day only.
  const [pick, setPick] = useState<{ day: string; place: 'office' | 'home' } | null>(null);
  const place = pick?.day === today ? pick.place : scheduledLocation(today, settings) === 'home' ? 'home' : 'office';
  const [sheet, setSheet] = useState<'early' | 'place' | 'plan' | 'late' | null>(null);
  const [short, setShort] = useState(false);

  const leaveDays = useMemo(() => approvedLeaveDates(leaves, addDays(today, -366), today, settings), [leaves, settings, today]);
  const days = useMemo(() => [...history.filter((h) => h.date !== today), ...(rec ? [{ date: today, rec }] : [])], [history, rec, today]);
  const run = useMemo(() => onTimeRun(days, leaveDays, settings, today), [days, leaveDays, settings, today]);
  const manager = staff.find((s) => s.uid === me.reportingManager && !s.archived)?.firstName ?? 'your line manager';
  const tell = staff.some((s) => s.uid === me.reportingManager && !s.archived) ? manager : 'HR';

  const view = todayView({
    nowMin, settings: rules, rec, onLeave: leaveDays.has(today), working: isWorkingDay(today, settings), place,
    holiday: isHoliday(today, settings) ? holidayName(today, settings) : undefined,
    queued: { in: queued.in === undefined ? undefined : minuteOf(queued.in), out: queued.out === undefined ? undefined : minuteOf(queued.out) },
    online: clock.online, early: early?.status, earlyNote: early?.note, manager, usual: usualArrival(history, today),
    weekdayName: fmtDay(today, { weekday: 'long' }), graceLeft: run.graceLeft, tomorrow: tomorrowText(today, settings),
  });
  const { action } = view;
  useEffect(() => { setShort(false); }, [action]);
  // Where notifications are on, a quiet one says since when they've been at work.
  const atWork = rec?.clockIn && !rec.clockOut && !rec.declared ? rec.clockIn : '';
  useEffect(() => { void (atWork ? showAtWork(hmAp(hmToMinutes(atWork))) : clearAtWork()).catch(() => {}); }, [atWork]);

  // The centre pulses until they have held it on three different days.
  const [taught, setTaught] = useState(() => heldDays(me.uid).length >= TEACH_DAYS);
  // The stamp lands only when the server's record arrives after a hold on this screen, never on load.
  const asked = useRef<'in' | 'out' | null>(null);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const seen = useRef({ in: rec?.clockIn, out: rec?.clockOut });
  useEffect(() => {
    const was = seen.current; seen.current = { in: rec?.clockIn, out: rec?.clockOut };
    if (asked.current === 'in' && rec?.clockIn && !was.in) setStamp(stampFor('in', rec.clockIn, { late: rules.lateThreshold }));
    else if (asked.current === 'out' && rec?.clockOut && !was.out) setStamp(stampFor('out', rec.clockOut, { late: rules.lateThreshold, from: rec.clockIn ?? undefined }));
    else return;
    asked.current = null;
    const t = setTimeout(() => setStamp(null), 2400);
    return () => clearTimeout(t);
  }, [rec?.clockIn, rec?.clockOut, rules.lateThreshold]);

  const act = (a: HoldAction) => {
    setShort(false);
    if (!taught) setTaught(noteHeld(me.uid, today).length >= TEACH_DAYS);
    if (a === 'in' || a === 'out') asked.current = a;
    if (a === 'in') void clock.clockIn();
    else if (a === 'out') void clock.clockOut();
    else if (a === 'wfh') void clock.confirmHome();
    else setSheet('early');
  };
  const kind = dayKind(today, settings);
  const sub = isHoliday(today, settings) ? 'public holiday' : kind === null ? 'rest day' : `${kind.toLowerCase()} day`;
  const canMove = !rec && queued.in === undefined && (view.kicker === 'Office day' || view.kicker === 'Home day');
  const greet = nowMin < 720 ? 'morning' : nowMin < 1020 ? 'afternoon' : 'evening';
  // Only what differs from an ordinary office day: home days this week, your leave, and holidays.
  const homeDays = workingDates(addDays(today, 1), addDays(today, 7), settings).filter((d) => dayKind(d, settings) === 'Home').slice(0, 2);
  const myLeave = leaves.filter((l) => isLive(l) && l.endDate > today && l.startDate <= addDays(today, 21)).sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
  const holidays = (settings.holidays ?? []).filter((h) => h.date > today && h.date <= addDays(today, 21) && isWorkingDay(h.date, { ...settings, holidays: [] })).sort((a, b) => (a.date < b.date ? -1 : 1));
  // Forgot to clock in: today, and the latest past day with nothing on it. Both go to HR as a time fix.
  const [fix, setFix] = useState<FixDraft | null>(null);
  const askedToday = corrections.find((c) => c.date === today && c.status === 'pending' && c.clockIn);
  const canSayEarlier = !fixesLoading && clock.online && queued.in === undefined && isWorkingDay(today, settings) && !leaveDays.has(today) && !rec?.declared
    && nowMin >= hmToMinutes(rules.workStart) && (!rec?.clockIn || rec.clockIn > rules.workStart) && rec?.source !== 'correction';
  const dayPlace = (d: string): FixDraft['place'] => (scheduledLocation(d, settings) === 'home' ? 'home' : 'office');
  const sayEarlier = () => setFix({ date: today, clockIn: rec?.clockIn ?? '', clockOut: rec?.clockOut ?? '', reason: 'Forgot to clock in', missed: false, hasRecord: !!rec, place: pick?.day === today ? place : dayPlace(today), onlyIn: !!rec || nowMin < hmToMinutes(rules.workEnd) });
  const emptyDay = useMemo(() => {
    if (fixesLoading) return null;
    const covered = new Set([...leaveDays, ...corrections.filter((c) => c.status !== 'cancelled').map((c) => c.date)]);
    for (const l of leaves.filter(isLive)) for (let d = l.startDate; d <= l.endDate; d = addDays(d, 1)) covered.add(d);
    return forgottenDay(history, covered, settings, today);
  }, [fixesLoading, corrections, leaves, leaveDays, history, settings, today]);
  const missedDay = missed ? businessDate(new Date(missed.deviceTime)) : '';

  return (
    <div className="today ui-new">
      <header className="today__top">
        <div>
          <h1>Good {greet}, {me.firstName}</h1>
          <p>{fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}, {sub}</p>
        </div>
        <span className={`today__net${clock.online ? ' is-on' : ''}`} role="status">{clock.online ? 'Online' : 'No signal'}</span>
      </header>

      <div className="today__grid">
        <section aria-label="Clock">
          {clock.loading ? <LoadingState label="Loading your day…" /> : (
            <>
              <ClockRing
                nowMin={nowMin} start={hmToMinutes(rules.workStart)} end={hmToMinutes(rules.workEnd)} late={hmToMinutes(rules.lateThreshold)}
                fill={view.fill} kicker={view.kicker} value={view.value} hint={view.hint} busy={clock.busy}
                onHold={action ? () => act(action) : undefined} onShort={() => setShort(true)}
                teach={!taught} stamp={stamp}
              />
              {/* One message, always right under the ring, so it is never below the fold on a small phone. */}
              <div className={`today__msg is-${clock.error ? 'bad' : view.tone}`} role="status">
                <b>{clock.error ? 'That didn’t work' : view.title}</b>
                <p>{clock.error || view.text}</p>
                {short && action && (
                  <>
                    <Button onClick={() => act(action)} busy={clock.busy}>{PLAIN[action]}</Button>
                    <small>Or hold the ring until the circle fills.</small>
                  </>
                )}
                {!short && !askedToday && canMove && place === 'office' && clock.online && nowMin < hmToMinutes(rules.workEnd) && <LateLine late={late} who={tell} onOpen={() => setSheet('late')} />}
                {!short && canSayEarlier && <CameInEarlier clockIn={rec?.clockIn ?? null} asked={askedToday} onOpen={sayEarlier} />}
                {!short && view.canSend && <Button variant="ghost" onClick={() => void clock.sendNow()} busy={clock.busy}>Send now</Button>}
                {early?.status === 'pending' && rec?.clockIn && !rec.clockOut && (
                  <Button variant="ghost" onClick={() => { api.cancelEarlyOut(me.uid, today).catch(() => toast('Could not cancel. Try again.', 'error')); }}>Cancel request</Button>
                )}
              </div>
              {missed && (
                <div className="today__msg is-bad">
                  <b>{fmtDay(missedDay, { weekday: 'long' })}’s clock-{missed.action} wasn’t sent</b>
                  <p>The day ended before your phone had signal.</p>
                  <div className="today__acts">
                    <Button onClick={() => nav(`/month?fix=${missedDay}&${missed.action}=${businessTime(new Date(missed.deviceTime))}`)}>
                      Ask for a time fix, {hmAp(minuteOf(missed.deviceTime))}
                    </Button>
                    <Button variant="ghost" onClick={clock.dismissMissed}>Dismiss</Button>
                  </div>
                </div>
              )}
              <ForgotOut me={me} today={today} settings={settings} history={history} corrections={fixesLoading ? null : corrections} skip={missedDay} />
              <ForgotDay uid={me.uid} date={emptyDay === missedDay ? null : emptyDay} onOpen={() => emptyDay && setFix({ date: emptyDay, clockIn: '', clockOut: '', reason: 'Forgot to clock in', missed: false, hasRecord: false, place: dayPlace(emptyDay) })} />
              {canMove && <button type="button" className="today__link" onClick={() => setSheet('place')}>Working somewhere else today?</button>}
              {canMove && place === 'office' && settings.geofence?.enabled && <p className="today__note">Your location is checked when you clock in.</p>}
            </>
          )}
        </section>

        <div className="today__side">
          <Notices uid={me.uid} />
          <TodayFirst me={me} today={today} />
          <TodayLight me={me} staff={staff} today={today} />
          <WhereCard me={me} staff={staff} today={today} />
          <Card as="section">
            <div className="today__ct"><h2>On-time run</h2><span>{run.graceLeft} grace {run.graceLeft === 1 ? 'day' : 'days'} left</span></div>
            <div className="today__run"><b>{run.run}</b><p>{run.run === 1 ? 'working day' : 'working days'} in a row. A late day uses a grace day, so your run carries on.</p></div>
            {run.days.length > 0 && (
              <ul className={`today__dots${popRun ? ' is-pop' : ''}`} aria-label="Your last working days">
                {run.days.slice(-14).map((d, n) => {
                  const label = `${fmtDay(d.date, SHORT_DAY)}, ${KIND[d.kind]}`;
                  return <li key={d.date} className={`is-${d.kind}`} title={label} style={{ animationDelay: `${n * 45}ms` }}><span className="today__sr">{label}</span></li>;
                })}
              </ul>
            )}
          </Card>
          <Card as="section">
            <div className="today__ct"><h2>Coming up</h2></div>
            <ul className="today__next">
              {[
                ...homeDays.map((d) => ({ at: d, k: d, b: fmtDay(d, SHORT_DAY), t: 'Home day' })),
                ...myLeave.map((l) => ({ at: l.startDate, k: l.id, b: fmtRange(l.startDate, l.endDate), t: `Your ${leaveLabel(l.type, true)}${l.status === 'approved' ? '' : ', waiting'}` })),
                ...holidays.map((h) => ({ at: h.date, k: h.date, b: fmtDay(h.date, SHORT_DAY), t: `${h.name}, day off` })),
              ].sort((a, b) => (a.at < b.at ? -1 : 1)).map((x) => <li key={x.k}><b>{x.b}</b><span>{x.t}</span></li>)}
            </ul>
            {!homeDays.length && !myLeave.length && !holidays.length && <p className="today__note">Office days as usual for the next three weeks.</p>}
            <div className="today__acts">
              <button type="button" className="today__link" onClick={() => setSheet('plan')}>Plan your office days</button>
              {holidays.length > 0 && <Link className="today__link" to="/leave">Plan leave around the holiday</Link>}
            </div>
          </Card>
        </div>
      </div>

      <EarlySheet
        open={sheet === 'early'} onClose={() => setSheet(null)} manager={manager} end={hmAp(hmToMinutes(rules.workEnd))} online={clock.online}
        send={async (reason) => {
          await api.requestEarlyOut(me.uid, today, reason);
          notifyApprovers('earlyout', me.uid, today);
          setSheet(null);
          toast(`Sent to ${manager}.`);
        }}
      />
      <FixSheet draft={fix} uid={me.uid} today={today} onClose={() => setFix(null)} />
      <LateSheet open={sheet === 'late'} onClose={() => setSheet(null)} who={tell} nowMin={nowMin} rules={rules} />
      <Sheet open={sheet === 'plan'} onClose={() => setSheet(null)} title="Office days ahead">
        <OfficeWeek me={me} bare />
      </Sheet>
      <PlaceSheet
        open={sheet === 'place'} onClose={() => setSheet(null)} today={today} settings={settings} online={clock.online}
        onPlace={(p) => { setPick({ day: today, place: p }); setSheet(null); }}
        onClient={async (dates, client) => {
          if (await clock.declareClient(dates, client)) toast(`Recorded ${dates.length} ${dates.length === 1 ? 'day' : 'days'} at ${client}.`);
          setSheet(null);
        }}
      />
    </div>
  );
}
