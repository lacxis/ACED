import { useMemo, useState, type CSSProperties } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Tile, Button, EmptyState, SkeletonList, PageHeader } from '@/components/ui';
import { IconChart } from '@/lib/icons';
import { clocksIn, seesCompanyWide, myReports } from '@/domain/permissions';
import { businessDate } from '@/domain/time';
import { workingDates, approvedLeaveDates, monthStats, type MonthStats } from '@/domain/reports';
import { useStaff, useSettings, useMonthRecords, useAllLeaves, useLeavesFor } from '@/services/hooks';
import type { LeaveRequest } from '@/types';

const monthLabel = (m: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }).format(new Date(`${m}-15T12:00:00Z`));
const lastDayOf = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).getUTCDate(); };

export function ReportsPage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  const settings = useSettings();
  const [month, setMonth] = useState(businessDate().slice(0, 7));

  const companyWide = user ? seesCompanyWide(user.roles) : false;
  const scope = useMemo(
    () => (!user ? [] : (companyWide ? staff.filter((s) => clocksIn(s.roles)) : myReports(user.uid, staff).filter((s) => clocksIn(s.roles)))),
    [user, companyWide, staff],
  );
  const scopeUids = scope.map((s) => s.uid);

  const { data: records, loading } = useMonthRecords(scopeUids, month);
  const all = useAllLeaves(companyWide);
  const scoped = useLeavesFor(companyWide ? [] : scopeUids);
  const leaves: LeaveRequest[] = companyWide ? all.leaves : scoped.leaves;

  const from = `${month}-01`;
  const today = businessDate();
  const monthEnd = `${month}-${String(lastDayOf(month)).padStart(2, '0')}`;
  const to = monthEnd < today ? monthEnd : today;
  const days = useMemo(() => (from > today ? [] : workingDates(from, to, settings)), [from, to, settings, today]);

  const rows = useMemo(() => scope.map((s) => {
    const leaveSet = approvedLeaveDates(leaves.filter((l) => l.uid === s.uid), from, to, settings);
    return { s, stats: monthStats(records[s.uid] ?? {}, days, settings, leaveSet) };
  }), [scope, leaves, records, days, from, to, settings]);

  const totals = rows.reduce<MonthStats>((a, r) => ({
    present: a.present + r.stats.present, late: a.late + r.stats.late, office: a.office + r.stats.office,
    wfh: a.wfh + r.stats.wfh, client: a.client + r.stats.client, absent: a.absent + r.stats.absent,
    leaveDays: a.leaveDays + r.stats.leaveDays, workingDays: a.workingDays + r.stats.workingDays,
  }), { present: 0, late: 0, office: 0, wfh: 0, client: 0, absent: 0, leaveDays: 0, workingDays: 0 });
  const rate = (p: number, ab: number) => { const t = p + ab; return t ? Math.round((p / t) * 100) : 100; };

  function exportCsv() {
    const header = ['Employee', 'Present', 'Late', 'Office', 'WFH', 'Client', 'Absent', 'Leave', 'Attendance %'];
    const lines = rows.map((r) => [
      `${r.s.firstName} ${r.s.lastName}`, r.stats.present, r.stats.late, r.stats.office, r.stats.wfh,
      r.stats.client, r.stats.absent, r.stats.leaveDays, rate(r.stats.present, r.stats.absent),
    ].join(','));
    const csv = [header.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `aced-attendance-${month}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  if (!user) return null;

  return (
    <>
      <PageHeader title="Reports" subtitle={`${companyWide ? 'Company attendance' : 'Your team'} · ${monthLabel(month)}`}
        action={
          <div style={{ display: 'flex', gap: '.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => setMonth(e.target.value)} style={inp} />
            <Button variant="ghost" onClick={() => window.print()}>Print / PDF</Button>
            <Button variant="ghost" onClick={exportCsv}>Export CSV</Button>
          </div>
        } />

      <div className="printable">
      <div className="print-only" style={{ marginBottom: '1rem' }}>
        <div style={{ fontWeight: 800, fontSize: '1.2rem' }}>ACED Attendance — {companyWide ? 'Company' : 'Team'} report</div>
        <div style={{ color: 'var(--ink-2)', fontSize: '.85rem' }}>{monthLabel(month)}</div>
      </div>
      <div className="grid-4" style={{ marginBottom: '1.05rem' }}>
        <Tile label="Attendance" value={`${rate(totals.present, totals.absent)}%`} sub="present vs absent" tint="var(--green)" />
        <Tile label="Late arrivals" value={String(totals.late)} sub={`after ${settings.lateThreshold}`} tint="var(--amber)" />
        <Tile label="Remote days" value={String(totals.wfh + totals.client)} sub="WFH + client" tint="var(--blue)" />
        <Tile label="Leave days" value={String(totals.leaveDays)} sub="approved" tint="var(--purple)" />
      </div>

      {!loading && rows.length > 0 && (totals.office + totals.wfh + totals.client + totals.leaveDays + totals.absent) > 0 && (
        <Card style={{ marginBottom: '1.05rem' }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Where the month went</div>
          <StackedBar segments={[
            { label: 'Office', value: totals.office, color: 'var(--green)' },
            { label: 'WFH', value: totals.wfh, color: 'var(--blue)' },
            { label: 'Client', value: totals.client, color: 'var(--teal)' },
            { label: 'Leave', value: totals.leaveDays, color: 'var(--purple)' },
            { label: 'Absent', value: totals.absent, color: 'var(--red)' },
          ]} />
        </Card>
      )}

      {!loading && rows.length > 0 && (
        <Card style={{ marginBottom: '1.05rem' }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Attendance by person</div>
          <div style={{ display: 'grid', gap: '.6rem' }}>
            {[...rows].sort((a, b) => rate(b.stats.present, b.stats.absent) - rate(a.stats.present, a.stats.absent)).map(({ s, stats }) => {
              const r = rate(stats.present, stats.absent);
              const c = r >= 90 ? 'var(--green)' : r >= 75 ? 'var(--amber)' : 'var(--red)';
              return (
                <div key={s.uid} style={{ display: 'flex', alignItems: 'center', gap: '.7rem' }}>
                  <div style={{ width: 120, flexShrink: 0, fontSize: '.78rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.firstName} {s.lastName}</div>
                  <div style={{ flex: 1, height: 10, borderRadius: 20, background: 'var(--soft)', overflow: 'hidden' }}>
                    <div style={{ width: `${r}%`, height: '100%', background: c, borderRadius: 20, transition: 'width .6s ease' }} />
                  </div>
                  <div className="tnum" style={{ width: 40, textAlign: 'right', fontSize: '.78rem', fontWeight: 700 }}>{r}%</div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card>
        <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Per employee</div>
        {loading ? <SkeletonList rows={4} />
          : rows.length === 0 ? <EmptyState icon={IconChart} title="Nothing to report" hint="No one is in scope for this report yet." />
          : (
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr><Th>Employee</Th><Th>Present</Th><Th>Late</Th><Th>Office</Th><Th>WFH</Th><Th>Client</Th><Th>Absent</Th><Th>Leave</Th><Th>Rate</Th></tr></thead>
              <tbody>
                {rows.map(({ s, stats }) => (
                  <tr key={s.uid}>
                    <Td><b style={{ fontSize: '.8rem' }}>{s.firstName} {s.lastName}</b></Td>
                    <Td>{stats.present}</Td><Td>{stats.late}</Td><Td>{stats.office}</Td><Td>{stats.wfh}</Td>
                    <Td>{stats.client}</Td><Td>{stats.absent}</Td><Td>{stats.leaveDays}</Td>
                    <Td><b>{rate(stats.present, stats.absent)}%</b></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="muted" style={{ fontSize: '.72rem', marginTop: '.8rem' }}>
          Counts cover working days from the 1st to {to === today ? 'today' : 'month end'}. Days on approved leave are excluded from present/absent.
        </div>
      </Card>
      </div>
    </>
  );
}

function StackedBar({ segments }: { segments: { label: string; value: number; color: string }[] }) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  return (
    <>
      <div style={{ display: 'flex', height: 18, borderRadius: 20, overflow: 'hidden', background: 'var(--soft)' }}>
        {segments.filter((s) => s.value > 0).map((s) => (
          <div key={s.label} style={{ width: `${(s.value / total) * 100}%`, background: s.color, transition: 'width .6s ease' }} title={`${s.label}: ${s.value}`} />
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem 1rem', marginTop: '.8rem' }}>
        {segments.map((s) => (
          <span key={s.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '.4rem', fontSize: '.74rem', fontWeight: 600, color: 'var(--ink-2)' }}>
            <span style={{ width: 9, height: 9, borderRadius: 3, background: s.color }} />{s.label} <b style={{ color: 'var(--ink)' }}>{s.value}</b>
          </span>
        ))}
      </div>
    </>
  );
}

const inp: CSSProperties = { padding: '.5rem .65rem', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--card)', fontFamily: 'inherit', fontSize: '.82rem', color: 'var(--ink)', minWidth: 168, colorScheme: 'inherit' };
const table: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '.8rem', minWidth: 520 };
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', fontSize: '.64rem', textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--ink-3)', fontWeight: 800, padding: '.5rem .55rem' }}>{children}</th>; }
function Td({ children }: { children?: React.ReactNode }) { return <td style={{ padding: '.6rem .55rem', borderTop: '1px solid var(--line-2)', color: 'var(--ink)' }}>{children}</td>; }
