import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, PageHeader } from '@/components/ui';
import { isWorkingDay, isHoliday } from '@/domain/schedule';
import { leaveTypesFor } from '@/domain/leave';
import { balanceIn } from '@/domain/planner';
import { approvedLeaveDates } from '@/domain/reports';
import { useRecord, useHistory, useMyLeaves, useSettings, useLeaveTypes, useStaff, useLeaveEntitlements } from '@/services/hooks';
import { useToday } from '@/data/useToday';
import { MyHistory } from '@/features/attendance/AttendancePage';
import { MyCorrections } from '@/features/attendance/Corrections';
import type { AttendanceRecord, LeaveRequest, AttendanceSettings, Employee } from '@/types';

/** My month. Old cards in the new colours for now; the four-card story replaces them in slice 3. */
export function MonthPage() {
  const { user } = useAuth();
  return user ? <Month me={user} /> : null;
}

function Month({ me }: { me: Employee }) {
  const today = useToday();
  const settings = useSettings();
  const { staff } = useStaff();
  const { rec } = useRecord(me.uid, today);
  const { history } = useHistory(me.uid);
  const { leaves } = useMyLeaves(me.uid);
  const [params] = useSearchParams();
  const fix = params.get('fix') ? { date: params.get('fix')!, clockIn: params.get('in') ?? '', clockOut: params.get('out') ?? '' } : undefined;
  const gap = { marginTop: '1.05rem' };
  return (
    <>
      <PageHeader title="My month" subtitle="Your days, your balances and any time that needs fixing." />
      {fix && <MyCorrections me={me} staff={staff} prefill={fix} />}
      <div style={fix ? gap : undefined}><WeekStrip history={history} todayRec={rec} leaves={leaves} settings={settings} today={today} /></div>
      <div style={gap}><MonthCard history={history} todayRec={rec} settings={settings} today={today} /></div>
      <div style={gap}><Balances me={me} leaves={leaves} settings={settings} today={today} /></div>
      <div style={gap}><MyHistory uid={me.uid} settings={settings} /></div>
      {!fix && <div style={gap}><MyCorrections me={me} staff={staff} /></div>}
    </>
  );
}

function Balances({ me, leaves, settings, today }: { me: Employee; leaves: LeaveRequest[]; settings: AttendanceSettings; today: string }) {
  const types = useLeaveTypes();
  const entitlements = useLeaveEntitlements(me.uid);
  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Leave balance</div>
      <div className="grid-3">
        {leaveTypesFor(types, me.gender).slice(0, 3).map((t) => {
          const total = entitlements[t.id] ?? t.days;
          const { left } = balanceIn(today.slice(0, 4), total, leaves, t.name, settings);
          return (
            <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '.88rem' }}>
              <b>{t.name}</b><span className="muted">{left} of {total} left</span>
            </div>
          );
        })}
      </div>
    </Card>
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
