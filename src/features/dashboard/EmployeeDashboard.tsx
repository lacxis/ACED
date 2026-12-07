import { useAuth } from '@/context/AuthContext';
import { Card, Tile } from '@/components/ui';
import { businessDate, businessTime, durationLabel, fmt12 } from '@/domain/time';
import { clocksIn, seesCompanyWide } from '@/domain/permissions';
import { deriveStatus, STATUS_LABEL } from '@/domain/attendance';
import { scheduledLocation, isWfhDay, isWorkingDay } from '@/domain/schedule';
import { remainingBalance } from '@/domain/leave';
import { approvedLeaveDates } from '@/domain/reports';
import { useRecord, useHistory, useMyLeaves, useSettings, useLeaveTypes } from '@/services/hooks';
import type { AttendanceRecord, LeaveRequest, AttendanceSettings } from '@/types';

const LOC_LABEL = { office: 'Office', home: 'Work from home', client_site: 'Client site' } as const;

export function EmployeeDashboard() {
  const { user } = useAuth();
  const settings = useSettings();
  const leaveTypes = useLeaveTypes();
  const today = businessDate();
  const { rec } = useRecord(user?.uid ?? '', today);
  const { history } = useHistory(user?.uid ?? '');
  const { leaves } = useMyLeaves(user?.uid ?? '');
  if (!user) return null;

  const iClockIn = clocksIn(user.roles);
  const status = deriveStatus(rec, today, settings, { dayEnded: false });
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
          {todayLabel} · {isWfhDay(today, settings) ? 'Work-from-home day' : isWorkingDay(today, settings) ? 'Office day' : 'Non-working day'}
        </div>
      </div>

      {iClockIn ? (
        <div className="hero">
          <div style={{ flex: 1 }}>
            <h2 style={{ fontWeight: 800, fontSize: '1.4rem' }}>
              {done ? 'Done for today' : clockedIn ? "You're clocked in"
                : rec?.declared ? (rec.workLocation === 'home' ? 'Working from home' : 'At a client')
                : !working ? 'Rest day'
                : 'Ready to start'}
            </h2>
            <p style={{ color: 'rgba(255,255,255,.78)', fontSize: '.86rem', marginTop: '.4rem' }}>
              {done ? `Worked ${fmt12(rec!.clockIn)} – ${fmt12(rec!.clockOut)}.`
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

      <div style={{ marginTop: '1.05rem' }}>
        <Card>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Leave balance</div>
          <div className="grid-3">
            {leaveTypes.slice(0, 3).map((t) => (
              <div key={t.id} style={{ textAlign: 'center' }}>
                <div style={{ fontWeight: 800, fontSize: '1.6rem' }}>{remainingBalance(t.days, leaves, t.name)}</div>
                <div style={{ fontSize: '.78rem', fontWeight: 700, marginTop: '.2rem' }}>{t.name}</div>
                <small className="muted">days left</small>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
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
