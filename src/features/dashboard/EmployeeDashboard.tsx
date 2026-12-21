import { Link } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, Tile } from '@/components/ui';
import { businessDate, businessTime, durationLabel, fmt12 } from '@/domain/time';
import { clocksIn, seesCompanyWide, canDecideCorrections } from '@/domain/permissions';
import { deriveStatus, STATUS_LABEL } from '@/domain/attendance';
import { scheduledLocation, isWfhDay, isWorkingDay, isHoliday, holidayName } from '@/domain/schedule';
import { remainingBalance, leaveTypesFor } from '@/domain/leave';
import { approvedLeaveDates } from '@/domain/reports';
import { useRecord, useHistory, useMyLeaves, useSettings, useLeaveTypes, useStaff, useTodayFor, useApprovalCount, useLeaveEntitlements } from '@/services/hooks';
import { IconArrow } from '@/lib/icons';
import type { AttendanceRecord, LeaveRequest, AttendanceSettings, Employee } from '@/types';

const LOC_LABEL = { office: 'Office', home: 'Work from home', client_site: 'Client site' } as const;

export function EmployeeDashboard() {
  const { user } = useAuth();
  const settings = useSettings();
  const leaveTypes = useLeaveTypes();
  const entitlements = useLeaveEntitlements(user?.uid ?? '');
  const { staff } = useStaff();
  const today = businessDate();
  const { rec } = useRecord(user?.uid ?? '', today);
  const { history } = useHistory(user?.uid ?? '');
  const { leaves } = useMyLeaves(user?.uid ?? '');
  if (!user) return null;

  const iClockIn = clocksIn(user.roles);
  const companyWide = seesCompanyWide(user.roles);
  const onLeaveToday = approvedLeaveDates(leaves, today, today, settings).has(today);
  const holToday = isHoliday(today, settings) ? holidayName(today, settings) : undefined;
  const status = deriveStatus(rec, today, settings, { dayEnded: false, onApprovedLeave: onLeaveToday });
  const clockedIn = !!rec?.clockIn && !rec?.clockOut;
  const done = !!rec?.clockOut;
  const working = isWorkingDay(today, settings);
  const todayLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' }).format(new Date());

  // Days recorded this week (Mon–today) from history.
  const weekStart = mondayOf(today);
  const workingSoFar = daysBetweenInclusive(weekStart, today).filter((d) => isWorkingDay(d, settings)).length;
  const recordedThisWeek = history.filter((h) => h.date >= weekStart && h.date <= today && (h.rec.clockIn || h.rec.declared)).length;

  return (
    <>
      <div style={{ marginBottom: '1.05rem' }}>
        <div style={{ fontWeight: 800, fontSize: '1.3rem', letterSpacing: '-.02em' }}>Good day, {user.firstName}</div>
        <div style={{ color: 'var(--ink-2)', fontSize: '.8rem', marginTop: 3 }}>
          {todayLabel} · {holToday ? 'Public holiday' : isWfhDay(today, settings) ? 'Work-from-home day' : isWorkingDay(today, settings) ? 'Office day' : 'Non-working day'}
        </div>
      </div>

      {iClockIn ? (
        <div className="hero">
          <div style={{ flex: 1 }}>
            <h2 style={{ fontWeight: 800, fontSize: '1.4rem' }}>
              {onLeaveToday ? 'On leave today'
                : holToday ? holToday
                : done ? 'Done for today' : clockedIn ? "You're clocked in"
                : rec?.declared ? (rec.workLocation === 'home' ? 'Working from home' : 'At a client')
                : !working ? 'Rest day'
                : 'Ready to start'}
            </h2>
            <p style={{ color: 'rgba(255,255,255,.78)', fontSize: '.86rem', marginTop: '.4rem' }}>
              {onLeaveToday ? 'Enjoy your time off — nothing to record today.'
                : holToday ? 'Public holiday — nothing to record today.'
                : done ? `Worked ${fmt12(rec!.clockIn)} – ${fmt12(rec!.clockOut)}.`
                : clockedIn ? 'Have a good one. Clock out from the Attendance tab when you finish.'
                : rec?.declared ? (rec.workLocation === 'home' ? 'Marked present for today — enjoy your work-from-home day.' : `Recorded at ${rec.clientRef?.clientId ?? 'a client'} today.`)
                : !working ? 'Enjoy your day off — nothing to record today.'
                : 'Head to the Attendance tab to clock in for the day.'}
            </p>
          </div>
          {clockedIn && (
            <div className="hero-clock" style={{ textAlign: 'center', background: 'rgba(255,255,255,.12)', border: '1px solid rgba(255,255,255,.22)', borderRadius: 20, padding: '1.15rem 1.4rem', marginLeft: 'auto' }}>
              <div style={{ fontSize: '.64rem', fontWeight: 800, letterSpacing: '.1em', color: 'rgba(255,255,255,.7)' }}>TIME ON SITE</div>
              <div className="tnum" style={{ fontSize: '1.9rem', margin: '.15rem 0 .2rem' }}>{durationLabel(rec!.clockIn, businessTime())}</div>
            </div>
          )}
        </div>
      ) : (
        <div className="hero">
          <div style={{ flex: 1 }}>
            <h2 style={{ fontWeight: 800, fontSize: '1.4rem' }}>Company overview</h2>
            <p style={{ color: 'rgba(255,255,255,.78)', fontSize: '.86rem', marginTop: '.4rem' }}>
              {seesCompanyWide(user.roles) ? 'Read-only visibility across the organisation. You approve leave for anyone who reports to you.' : 'Welcome back.'}
            </p>
          </div>
        </div>
      )}

      {companyWide && (
        <div style={{ marginTop: '1.05rem' }}>
          <CompanyPulse staff={staff} settings={settings} today={today} decidesCorrections={canDecideCorrections(user.roles)} />
        </div>
      )}

      {iClockIn && (
        <div className="grid-3" style={{ marginTop: '1.05rem' }}>
          <Tile label="Today" value={STATUS_LABEL[status]} sub={rec?.clockIn ? `in at ${fmt12(rec.clockIn)}` : rec?.declared ? (rec.workLocation === 'home' ? 'working from home' : 'at a client') : 'not clocked in'} tint="var(--green)" />
          <Tile label="This week" value={`${recordedThisWeek} / ${workingSoFar || 0}`} sub="days recorded" tint="var(--orange)" />
          <Tile label="Where today" value={working ? LOC_LABEL[rec?.workLocation ?? scheduledLocation(today, settings)] : 'Rest day'} sub={working ? 'per schedule' : 'weekend'} tint="var(--blue)" />
        </div>
      )}

      {iClockIn && (
        <div style={{ marginTop: '1.05rem' }}>
          <WeekStrip history={history} todayRec={rec} leaves={leaves} settings={settings} today={today} />
        </div>
      )}

      {iClockIn && (
        <div style={{ marginTop: '1.05rem' }}>
          <MonthCard history={history} todayRec={rec} settings={settings} today={today} />
        </div>
      )}

      <div style={{ marginTop: '1.05rem' }}>
        <Card>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Leave balance</div>
          <div className="grid-3">
            {leaveTypesFor(leaveTypes, user.gender).slice(0, 3).map((t) => {
              const total = entitlements[t.id] ?? t.days;
              const left = remainingBalance(total, leaves, t.name);
              const pct = total ? Math.round((left / total) * 100) : 0;
              const tint = pct <= 20 ? 'var(--red)' : pct <= 50 ? 'var(--amber)' : 'var(--green)';
              return (
                <div key={t.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '.3rem' }}>
                    <span style={{ fontSize: '.78rem', fontWeight: 700 }}>{t.name}</span>
                    <span className="muted" style={{ fontSize: '.72rem' }}><b style={{ color: 'var(--ink)' }}>{left}</b>/{total}</span>
                  </div>
                  <div style={{ height: 7, borderRadius: 20, background: 'var(--soft)', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: tint, borderRadius: 20, transition: 'width .6s ease' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </>
  );
}

/** Company pulse for admins/executives: how today looks + what's awaiting them. */
function CompanyPulse({ staff, settings, today, decidesCorrections }: { staff: Employee[]; settings: AttendanceSettings; today: string; decidesCorrections: boolean }) {
  const uids = staff.filter((s) => clocksIn(s.roles) && !s.archived).map((s) => s.uid);
  const { map, loading } = useTodayFor(uids, today);
  const pending = useApprovalCount(true, [], decidesCorrections);
  const working = isWorkingDay(today, settings);

  const recs = uids.map((u) => map[u] ?? null);
  const present = recs.filter((r) => r && (r.clockIn || r.declared)).length;
  const remote = recs.filter((r) => r && r.workLocation !== 'office').length;
  const notIn = uids.length - present;

  return (
    <>
      <div className="grid-4">
        <Tile label="On the clock" value={loading ? '—' : working ? `${present}/${uids.length}` : '—'} sub={working ? 'present today' : 'non-working day'} tint="var(--green)" />
        <Tile label="Working remotely" value={loading ? '—' : String(remote)} sub="home or client" tint="var(--blue)" />
        <Tile label="Not in yet" value={loading || !working ? '—' : String(notIn)} sub={working ? 'no clock-in' : '—'} tint="var(--red)" />
        <Tile label="Awaiting you" value={String(pending)} sub="to approve" tint="var(--orange)" />
      </div>
      <div style={{ display: 'flex', gap: '.6rem', marginTop: '.8rem', flexWrap: 'wrap' }}>
        <QuickLink to="/attendance" label="Today’s register" />
        <QuickLink to="/leave" label="Leave approvals" />
        <QuickLink to="/reports" label="Reports" />
      </div>
    </>
  );
}

function QuickLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} style={{ display: 'inline-flex', alignItems: 'center', gap: '.4rem', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, padding: '.55rem .9rem', fontWeight: 700, fontSize: '.78rem', color: 'var(--ink)', boxShadow: 'var(--sh-sm)' }}>
      {label} <IconArrow size={15} />
    </Link>
  );
}

/** A compact month view: key stats plus a sparkline of recent working days. */
function MonthCard({ history, todayRec, settings, today }: { history: { date: string; rec: AttendanceRecord }[]; todayRec: AttendanceRecord | null; settings: AttendanceSettings; today: string }) {
  const month = today.slice(0, 7);
  const recMap: Record<string, AttendanceRecord> = Object.fromEntries(history.map((h) => [h.date, h.rec]));
  if (todayRec) recMap[today] = todayRec;

  const monthDays = Object.keys(recMap).filter((d) => d.startsWith(month));
  const presentDays = monthDays.filter((d) => { const r = recMap[d]; return r.declared || r.clockIn; }).length;
  const timed = monthDays.map((d) => recMap[d]).filter((r) => r.clockIn);
  const onTime = timed.filter((r) => r.clockIn! <= settings.lateThreshold).length;
  const onTimeRate = timed.length ? Math.round((onTime / timed.length) * 100) : null;

  // Last 12 working days as a sparkline.
  const days: string[] = [];
  const cur = new Date(`${today}T12:00:00Z`);
  while (days.length < 12) {
    const ds = cur.toISOString().slice(0, 10);
    if (isWorkingDay(ds, settings)) days.unshift(ds);
    cur.setUTCDate(cur.getUTCDate() - 1);
  }
  const barFor = (d: string) => {
    const r = recMap[d];
    if (r?.declared || (r?.clockIn && r?.clockOut)) return { h: 100, c: 'var(--green)' };
    if (r?.clockIn) return { h: 62, c: 'var(--orange)' };
    return { h: 22, c: 'var(--line)' };
  };

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '.6rem', marginBottom: '.9rem' }}>
        <div style={{ fontWeight: 800, fontSize: '.96rem' }}>This month</div>
        <div className="muted" style={{ fontSize: '.74rem' }}>{new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'Africa/Lagos' }).format(new Date(`${today}T12:00:00Z`))}</div>
      </div>
      <div className="grid-3" style={{ marginBottom: '1.1rem' }}>
        <MiniStat value={String(presentDays)} label="days present" />
        <MiniStat value={onTimeRate === null ? '—' : `${onTimeRate}%`} label="on time" />
        <MiniStat value={String(timed.length)} label="office days" />
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 46 }}>
        {days.map((d) => { const b = barFor(d); return (
          <div key={d} title={d} style={{ flex: 1, height: `${b.h}%`, minHeight: 4, background: b.c, borderRadius: 4, outline: d === today ? '2px solid var(--orange)' : 'none', outlineOffset: 1, transition: 'height .5s ease' }} />
        ); })}
      </div>
      <div className="muted" style={{ fontSize: '.68rem', marginTop: '.5rem' }}>Last 12 working days · green = full day, amber = clocked in only</div>
    </Card>
  );
}

function MiniStat({ value, label }: { value: string; label: string }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontWeight: 800, fontSize: '1.6rem', letterSpacing: '-.02em' }}>{value}</div>
      <small className="muted" style={{ fontSize: '.73rem' }}>{label}</small>
    </div>
  );
}

function mondayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const dow = d.getUTCDay(); // 0 Sun … 6 Sat
  const diff = dow === 0 ? 6 : dow - 1;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}
function daysBetweenInclusive(a: string, b: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${a}T12:00:00Z`); const end = new Date(`${b}T12:00:00Z`);
  while (cur <= end) { out.push(cur.toISOString().slice(0, 10)); cur.setUTCDate(cur.getUTCDate() + 1); }
  return out;
}
function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
function WeekStrip({ history, todayRec, leaves, settings, today }: {
  history: { date: string; rec: AttendanceRecord }[]; todayRec: AttendanceRecord | null; leaves: LeaveRequest[]; settings: AttendanceSettings; today: string;
}) {
  const monday = mondayOf(today);
  const days = [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
  const recMap: Record<string, AttendanceRecord> = Object.fromEntries(history.map((h) => [h.date, h.rec]));
  // The live record for today is authoritative — a client/WFH declaration made just
  // now should colour the strip immediately, not wait for the history snapshot to refetch.
  if (todayRec) recMap[today] = todayRec;
  const leaveSet = approvedLeaveDates(leaves, days[0], days[4], settings);

  function cell(date: string): { color: string; label: string; h: number } {
    if (isHoliday(date, settings)) return { color: 'var(--purple)', label: 'Holiday', h: 30 };
    if (date > today || !isWorkingDay(date, settings)) return { color: 'var(--line)', label: '—', h: 18 };
    const rec = recMap[date] ?? null;
    // Actual attendance wins over a leave marker — if the person worked that day,
    // show the work, not "Leave".
    // At a client, or a confirmed WFH day, or clocked in AND out -> complete (green).
    if (rec?.declared || (rec?.clockIn && rec?.clockOut)) {
      const label = rec?.workLocation === 'client_site' ? 'Client' : rec?.workLocation === 'home' ? 'WFH' : 'Present';
      return { color: 'var(--green)', label, h: 62 };
    }
    // Clocked in but not out yet -> in progress (orange). Turns green at clock-out.
    if (rec?.clockIn && !rec?.clockOut) return { color: 'var(--orange)', label: 'Clocked in', h: 44 };
    // On approved leave (and not working) -> leave.
    if (leaveSet.has(date)) return { color: 'var(--ink-3)', label: 'Leave', h: 30 };
    // Nothing recorded -> absent (grey).
    return { color: 'var(--ink-3)', label: 'Absent', h: 26 };
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>This week</div>
      <div style={{ display: 'flex', gap: '.5rem' }}>
        {days.map((date, i) => {
          const c = cell(date);
          const isToday = date === today;
          return (
            <div key={date} style={{ flex: 1, textAlign: 'center' }}>
              <div style={{ height: 66, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                <div style={{ width: '58%', height: c.h, background: c.color, borderRadius: 8, transition: 'height .5s ease', outline: isToday ? '2px solid var(--orange)' : 'none', outlineOffset: 2 }} title={c.label} />
              </div>
              <div style={{ fontSize: '.68rem', fontWeight: 800, marginTop: '.4rem', color: isToday ? 'var(--orange)' : 'var(--ink-2)' }}>{DOW[i]}</div>
              <div style={{ fontSize: '.6rem', color: 'var(--ink-3)' }}>{c.label}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
