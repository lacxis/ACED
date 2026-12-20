import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Badge, Tile, Button, EmptyState, SkeletonList, PageHeader } from '@/components/ui';
import { IconLeaf } from '@/lib/icons';
import { workingDaysBetween, remainingBalance, overlaps, canWithdrawLeave, leaveTypesFor, leaveApprovalAction } from '@/domain/leave';
import { useToast } from '@/context/ToastContext';
import { businessDate } from '@/domain/time';
import { managesPeople, myReports, canConfigure, seesCompanyWide, isHR } from '@/domain/permissions';
import { useStaff, useMyLeaves, useAllLeaves, useLeavesFor, useSettings, useLeaveTypes, useLeaveEntitlements, useLeaveReason } from '@/services/hooks';
import * as api from '@/services/db';
import { notifyApprovers, leaveApprovers } from '@/services/notify';
import type { Employee, AttendanceSettings, LeaveRequest } from '@/types';

const fmtDate = (d: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'Africa/Lagos' }).format(new Date(`${d}T12:00:00Z`));

/** Everyone can apply for their own leave. */
function MyLeave({ me, staff, settings }: { me: Employee; staff: Employee[]; settings: AttendanceSettings }) {
  const uid = me.uid;
  const toast = useToast();
  const { leaves, loading } = useMyLeaves(uid);
  const allTypes = useLeaveTypes();
  const leaveTypes = useMemo(() => leaveTypesFor(allTypes, me.gender), [allTypes, me.gender]);
  const entitlements = useLeaveEntitlements(uid);
  const [type, setType] = useState('');
  useEffect(() => { if (leaveTypes.length && !leaveTypes.some((t) => t.id === type)) setType(leaveTypes[0].id); }, [leaveTypes, type]);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const days = start && end ? workingDaysBetween(start, end, settings) : 0;

  async function submit() {
    setError('');
    if (!start || !end) { setError('Pick a start and end date.'); return; }
    if (days < 1) { setError('That range has no working days.'); return; }
    const chosenType = leaveTypes.find((t) => t.id === type) ?? leaveTypes[0];
    const draft = {
      type: chosenType.name, singleStage: !!chosenType.singleStage,
      startDate: start, endDate: end, days, reason, status: 'pending' as const, createdAt: businessDate(),
    };
    if (overlaps({ ...draft, id: 'new', uid }, leaves)) { setError('This overlaps leave you already have.'); return; }
    setBusy(true);
    try {
      await api.applyLeave(uid, draft);
      notifyApprovers(leaveApprovers(me, staff), 'leave', `${me.firstName} ${me.lastName}`,
        `${draft.type}, ${start} to ${end} (${days} day${days > 1 ? 's' : ''})`);
      setStart(''); setEnd(''); setReason('');
      toast('Leave request submitted');
    }
    catch { setError('Could not submit. Try again.'); }
    finally { setBusy(false); }
  }
  const cancel = (id: string) => api.cancelLeave(uid, id).then(() => toast('Request withdrawn')).catch(() => {});
  const [confirmId, setConfirmId] = useState<string | null>(null);

  return (
    <>
      <div className="grid-3" style={{ marginBottom: '1.05rem' }}>
        {leaveTypes.map((t) => {
          const total = entitlements[t.id] ?? t.days;
          const left = remainingBalance(total, leaves, t.name);
          const used = Math.max(0, total - left);
          const pct = total ? Math.round((left / total) * 100) : 0;
          const tint = pct <= 20 ? 'var(--red)' : pct <= 50 ? 'var(--amber)' : 'var(--green)';
          return (
            <Card key={t.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ fontSize: '.78rem', color: 'var(--ink-2)', fontWeight: 700 }}>{t.name}</span>
                <span className="muted" style={{ fontSize: '.7rem' }}>{used}/{total} used</span>
              </div>
              <div style={{ fontWeight: 800, fontSize: '1.85rem', letterSpacing: '-.02em', margin: '.35rem 0 .5rem' }}>{left}<span style={{ fontSize: '.8rem', fontWeight: 700, color: 'var(--ink-3)' }}> left</span></div>
              <div style={{ height: 7, borderRadius: 20, background: 'var(--soft)', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: tint, borderRadius: 20, transition: 'width .6s ease' }} />
              </div>
            </Card>
          );
        })}
      </div>
      <div className="row">
        <Card style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Apply for leave</div>
          <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)} style={input}>{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <div style={{ display: 'flex', gap: '.7rem' }}>
            <Field label="From"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} style={input} /></Field>
            <Field label="To"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} style={input} /></Field>
          </div>
          <Field label="Reason (optional)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Brief reason" style={input} /></Field>
          {days > 0 && <div style={{ fontSize: '.78rem', color: 'var(--ink-2)', margin: '.2rem 0 .6rem' }}>That's <b>{days}</b> working day{days > 1 ? 's' : ''}.</div>}
          {error && <div style={{ fontSize: '.78rem', color: 'var(--red)', marginBottom: '.6rem' }}>{error}</div>}
          <Button onClick={submit} disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</Button>
        </Card>
        <Card style={{ flex: 1.3 }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>My requests</div>
          {loading ? <SkeletonList rows={2} />
            : leaves.length === 0 ? <EmptyState icon={IconLeaf} title="No leave requests yet" hint="Apply above and you’ll be able to track approvals here." />
            : (
            <div style={{ overflowX: 'auto' }}>
              <table style={table}>
                <thead><tr><Th>Type</Th><Th>Dates</Th><Th>Days</Th><Th>Status</Th><Th /></tr></thead>
                <tbody>
                  {leaves.map((r) => (
                    <tr key={r.id}><Td>{r.type}<LeaveReason uid={uid} id={r.id} /></Td><Td>{fmtDate(r.startDate)} – {fmtDate(r.endDate)}</Td><Td>{r.days}</Td>
                      <Td><Badge status={statusBadge(r.status)} label={leaveStatusLabel(r.status)} /></Td>
                      <Td>{canWithdrawLeave(r.status) && (
                        confirmId === r.id
                          ? <span style={{ display: 'inline-flex', gap: '.5rem', alignItems: 'center' }}>
                              <button onClick={() => { cancel(r.id); setConfirmId(null); }} style={linkBtn}>Confirm</button>
                              <button onClick={() => setConfirmId(null)} style={{ background: 'none', border: 0, color: 'var(--ink-3)', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer' }}>No</button>
                            </span>
                          : <button onClick={() => setConfirmId(r.id)} style={linkBtn}>Withdraw</button>
                      )}</Td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

/** Two-stage approvals: line manager first, then admin (HR). Each stage stamped. */
function ApprovalQueue({ me, staff }: { me: Employee; staff: Employee[] }) {
  const isHr = isHR(me.roles);
  const isAdmin = canConfigure(me.roles) || isHr; // sees every request (admin: view; HR: decide)
  const reportUids = myReports(me.uid, staff).map((s) => s.uid);
  const all = useAllLeaves(isAdmin);
  const mine = useLeavesFor(isAdmin ? [] : reportUids);
  const requests = isAdmin ? all.leaves : mine.leaves;
  const loading = isAdmin ? all.loading : mine.loading;

  const staffOf = (uid: string) => staff.find((x) => x.uid === uid);
  const nameOf = (uid: string) => { const s = staffOf(uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
  const myName = `${me.firstName} ${me.lastName}`;
  const toast = useToast();

  const mgrApprove = (uid: string, id: string) => api.managerApproveLeave(uid, id, myName).then(() => toast('Approved — sent to admin')).catch(() => {});
  const finalApprove = (uid: string, id: string) => api.adminApproveLeave(uid, id, myName).then(() => toast('Leave approved')).catch(() => {});
  const reject = (uid: string, id: string) => api.rejectLeave(uid, id, myName).then(() => toast('Leave rejected', 'error')).catch(() => {});

  /** What this viewer can do with this request right now. */
  function actionFor(r: LeaveRequest): 'manager' | 'final' | null {
    const s = staffOf(r.uid);
    const isLineManager = !!s?.reportingManager && s.reportingManager === me.uid;
    const hasLineManager = !!s?.reportingManager && !!staffOf(s.reportingManager);
    return leaveApprovalAction(r, { isHR: isHr, isLineManager, hasLineManager, isOwner: r.uid === me.uid });
  }

  const pendingMgr = requests.filter((r) => r.status === 'pending').length;
  const pendingHr = requests.filter((r) => r.status === 'manager_approved').length;

  return (
    <div style={{ marginTop: '1.4rem' }}>
      <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: '.2rem' }}>Approvals</div>
      <div className="muted" style={{ fontSize: '.78rem', marginBottom: '.9rem' }}>
        {isAdmin ? 'Line managers approve first; an admin gives final approval. Sick leave is one step.' : 'Approve your team’s requests — an admin then gives final sign-off (sick leave is one step).'}
      </div>
      <div className="grid-4" style={{ marginBottom: '1.05rem' }}>
        <Tile label="With managers" value={String(pendingMgr)} sub="awaiting manager" tint="var(--amber)" />
        <Tile label="With admin" value={String(pendingHr)} sub="awaiting final" tint="var(--blue)" />
        <Tile label="Approved" value={String(requests.filter((r) => r.status === 'approved').length)} sub="final" tint="var(--green)" />
        <Tile label="Rejected" value={String(requests.filter((r) => r.status === 'rejected').length)} sub="declined" tint="var(--red)" />
      </div>
      <Card>
        <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Leave requests</div>
        {loading ? <SkeletonList rows={2} />
          : requests.length === 0 ? <EmptyState icon={IconLeaf} title="Nothing to review" hint="Leave requests from your team will appear here for approval." />
          : (
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr><Th>Employee</Th><Th>Dates</Th><Th>Days</Th><Th>Status</Th><Th>Trail</Th><Th /></tr></thead>
              <tbody>
                {requests.map((r) => {
                  const act = actionFor(r);
                  return (
                    <tr key={`${r.uid}/${r.id}`}>
                      <Td><b style={{ fontSize: '.8rem' }}>{nameOf(r.uid)}</b><div className="muted" style={{ fontSize: '.68rem' }}>{r.type}</div>{(isHr || reportUids.includes(r.uid)) && <LeaveReason uid={r.uid} id={r.id} />}</Td>
                      <Td>{fmtDate(r.startDate)} – {fmtDate(r.endDate)}</Td><Td>{r.days}</Td>
                      <Td><Badge status={statusBadge(r.status)} label={leaveStatusLabel(r.status)} /></Td>
                      <Td><Trail r={r} /></Td>
                      <Td>
                        {act && (
                          <div style={{ display: 'flex', gap: '.4rem' }}>
                            <button onClick={() => (act === 'manager' ? mgrApprove(r.uid, r.id) : finalApprove(r.uid, r.id))} style={{ ...pillBtn, background: 'var(--green-t)', color: 'var(--green)' }}>{act === 'final' ? 'Final approve' : 'Approve'}</button>
                            <button onClick={() => reject(r.uid, r.id)} style={{ ...pillBtn, background: 'var(--red-t)', color: 'var(--red)' }}>Reject</button>
                          </div>
                        )}
                        {!act && r.status === 'pending' && <span className="muted" style={{ fontSize: '.7rem' }}>Awaiting manager</span>}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Private leave reason (leaveReasons), shown only to people the rules let read it. */
function LeaveReason({ uid, id }: { uid: string; id: string }) {
  const reason = useLeaveReason(uid, id);
  if (!reason) return null;
  return <div className="muted" style={{ fontSize: '.68rem', marginTop: '.15rem', maxWidth: 240 }}>“{reason}”</div>;
}

function Trail({ r }: { r: LeaveRequest }) {
  return (
    <div style={{ fontSize: '.68rem', color: 'var(--ink-3)', lineHeight: 1.5 }}>
      {r.managerApprovedBy && <div>Mgr: {r.managerApprovedBy}</div>}
      {r.approvedBy && <div>Admin: {r.approvedBy}</div>}
      {r.rejectedBy && <div>Rejected: {r.rejectedBy}</div>}
      {!r.managerApprovedBy && !r.approvedBy && !r.rejectedBy && <span>—</span>}
    </div>
  );
}

export function LeavePage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  const settings = useSettings();
  if (!user) return null;
  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  return (
    <>
      <PageHeader title="Leave" subtitle={`Apply for your own leave${manages ? ', and review your team’s requests.' : ' and track your balances.'}`} />
      <LeaveFlow />
      <MyLeave me={user} staff={staff} settings={settings} />
      {manages && <ApprovalQueue me={user} staff={staff} />}
      {manages && <TeamLeaveCalendar me={user} staff={staff} />}
    </>
  );
}

/** Month timeline of who's on leave — approved (green) and pending (amber). */
function TeamLeaveCalendar({ me, staff }: { me: Employee; staff: Employee[] }) {
  const companyWide = seesCompanyWide(me.roles);
  const reportUids = companyWide ? [] : myReports(me.uid, staff).map((s) => s.uid);
  const all = useAllLeaves(companyWide);
  const scoped = useLeavesFor(reportUids);
  const leaves = (companyWide ? all.leaves : scoped.leaves).filter((l) => l.status === 'approved' || l.status === 'pending' || l.status === 'manager_approved');

  const [month, setMonth] = useState(businessDate().slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }).format(new Date(`${month}-15T12:00:00Z`));
  const shiftMonth = (delta: number) => { const d = new Date(Date.UTC(y, m - 1 + delta, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const today = businessDate();

  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
  const peopleUids = [...new Set(leaves.filter((l) => l.startDate <= `${month}-${daysInMonth}` && l.endDate >= `${month}-01`).map((l) => l.uid))];
  const dayState = (uid: string, date: string): 'approved' | 'pending' | null => {
    const hit = leaves.find((l) => l.uid === uid && l.startDate <= date && l.endDate >= date);
    if (!hit) return null;
    return hit.status === 'approved' ? 'approved' : 'pending';
  };
  const isWeekend = (date: string) => { const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); return wd === 0 || wd === 6; };

  return (
    <div style={{ marginTop: '1.4rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', marginBottom: '.2rem' }}>
        <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>Team leave</div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '.4rem' }}>
          <button onClick={() => shiftMonth(-1)} style={navBtn} aria-label="Previous month">‹</button>
          <span style={{ fontSize: '.8rem', fontWeight: 700, minWidth: 128, textAlign: 'center' }}>{monthLabel}</span>
          <button onClick={() => shiftMonth(1)} style={navBtn} aria-label="Next month">›</button>
        </div>
      </div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.9rem' }}>Who’s away this month — <span style={{ color: 'var(--green)', fontWeight: 700 }}>approved</span> and <span style={{ color: 'var(--amber)', fontWeight: 700 }}>pending</span>.</div>
      <Card>
        {peopleUids.length === 0 ? <EmptyState icon={IconLeaf} title="No leave this month" hint="Approved and pending leave for your team will show up here." /> : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: Math.max(520, 120 + daysInMonth * 22) }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 1, marginBottom: 4, paddingLeft: 120 }}>
                {days.map((d) => (
                  <div key={d} style={{ width: 21, textAlign: 'center', fontSize: '.56rem', color: d === today ? 'var(--orange)' : 'var(--ink-3)', fontWeight: d === today ? 800 : 600 }}>{d.slice(8)}</div>
                ))}
              </div>
              {peopleUids.map((uid) => (
                <div key={uid} style={{ display: 'flex', alignItems: 'center', gap: 1, marginBottom: 3 }}>
                  <div style={{ width: 120, flexShrink: 0, fontSize: '.76rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingRight: 6 }}>{nameOf(uid)}</div>
                  {days.map((d) => {
                    const st = dayState(uid, d);
                    const bg = st === 'approved' ? 'var(--green)' : st === 'pending' ? 'var(--amber)' : isWeekend(d) ? 'var(--line-2)' : 'var(--soft)';
                    return <div key={d} title={`${nameOf(uid)} · ${d}${st ? ` · ${st}` : ''}`} style={{ width: 21, height: 18, background: bg, borderRadius: 4, outline: d === today ? '1.5px solid var(--orange)' : 'none', outlineOffset: -1 }} />;
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
const navBtn: React.CSSProperties = { width: 28, height: 28, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--card)', color: 'var(--ink)', fontSize: '1rem', cursor: 'pointer', lineHeight: 1 };

function LeaveFlow() {
  const steps = ['You request', 'Line manager approves', 'Admin approves', 'Balance updates'];
  return (
    <Card style={{ marginBottom: '1.05rem' }}>
      <div style={{ fontWeight: 800, fontSize: '.84rem', marginBottom: '.7rem' }}>How approval works</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.4rem', flexWrap: 'wrap' }}>
        {steps.map((s, i) => (
          <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '.4rem' }}>
            <span style={{ fontSize: '.74rem', fontWeight: 700, padding: '.35rem .7rem', borderRadius: 20, background: i === steps.length - 1 ? 'var(--green-t)' : 'var(--soft)', color: i === steps.length - 1 ? 'var(--green)' : 'var(--ink)' }}>{s}</span>
            {i < steps.length - 1 && <span style={{ color: 'var(--ink-3)', fontWeight: 700 }}>→</span>}
          </span>
        ))}
      </div>
      <div className="muted" style={{ fontSize: '.72rem', marginTop: '.6rem' }}>Both stages are required for most leave; a rejection at either stage stops the request. With no line manager, it goes straight to an admin. Sick leave is a single step — a manager or an admin approves it.</div>
    </Card>
  );
}

function statusBadge(s: string) { return s === 'approved' ? 'present' : s === 'manager_approved' ? 'clocked_in' : s === 'rejected' ? 'absent' : s === 'cancelled' ? 'non_working' : 'late'; }
function leaveStatusLabel(s: string) { return s === 'manager_approved' ? 'Pending admin' : s === 'pending' ? 'Pending manager' : s === 'cancelled' ? 'Withdrawn' : cap(s); }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <div style={{ marginBottom: '.7rem', flex: 1 }}><label style={{ display: 'block', fontSize: '.74rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.3rem' }}>{label}</label>{children}</div>; }
const input: React.CSSProperties = { width: '100%', padding: '.6rem .7rem', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' };
const table: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '.8rem', minWidth: 360 };
const linkBtn: React.CSSProperties = { background: 'none', border: 0, color: 'var(--red)', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer' };
const pillBtn: React.CSSProperties = { border: 0, borderRadius: 9, padding: '.35rem .7rem', fontWeight: 700, fontSize: '.73rem', cursor: 'pointer' };
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', fontSize: '.66rem', textTransform: 'uppercase', letterSpacing: '.07em', color: 'var(--ink-3)', fontWeight: 800, padding: '.55rem .65rem' }}>{children}</th>; }
function Td({ children }: { children?: React.ReactNode }) { return <td style={{ padding: '.68rem .65rem', borderTop: '1px solid var(--line-2)', color: 'var(--ink)', verticalAlign: 'middle' }}>{children}</td>; }
