import { Link } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Tile } from '@/components/ui';
import { clocksIn, seesCompanyWide, canDecideCorrections } from '@/domain/permissions';
import { isWorkingDay } from '@/domain/schedule';
import { useSettings, useStaff, useTodayFor, useApprovalCount } from '@/services/hooks';
import { useToday } from '@/data/useToday';
import { TodayPage } from '@/features/today/TodayPage';
import { IconArrow } from '@/lib/icons';
import type { AttendanceSettings, Employee } from '@/types';

/** The first screen: Today for everyone who clocks in, with the company figures below for HR, admin and executives. */
export function EmployeeDashboard() {
  const { user } = useAuth();
  const settings = useSettings();
  const { staff } = useStaff();
  const today = useToday();
  if (!user) return null;
  const pulse = seesCompanyWide(user.roles) && (
    <div style={{ marginTop: '1.5rem' }}>
      <CompanyPulse staff={staff} settings={settings} today={today} decidesCorrections={canDecideCorrections(user.roles)} />
    </div>
  );
  if (clocksIn(user.roles)) return <TodayPage me={user} staff={staff}>{pulse}</TodayPage>;
  return (
    <>
      <h1 style={{ fontSize: '1.4rem' }}>Good day, {user.firstName}</h1>
      <p style={{ color: 'var(--ink-2)', fontSize: '.92rem', marginTop: '.4rem' }}>You can see the whole company. You approve leave for anyone who reports to you.</p>
      {pulse}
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
