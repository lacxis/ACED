import { useState, type CSSProperties } from 'react';
import { Card, Badge, Button, EmptyState, SkeletonList } from '@/components/ui';
import { IconBrief, IconClock } from '@/lib/icons';
import { businessDate, fmt12 } from '@/domain/time';
import { useMyCorrections, useAllCorrections, useAllEarlyOut, useEarlyOutFor } from '@/services/hooks';
import { isHR, myReports, canDecideEarlyOutFor } from '@/domain/permissions';
import * as api from '@/services/db';
import { ServerError, messageFor } from '@/services/api';
import { notifyApprovers } from '@/services/notify';
import { clearMissedClock } from '@/data/clockQueue';
import type { Employee } from '@/types';

const fmtDate = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Africa/Lagos' }).format(new Date(`${d}T12:00:00Z`));
const statusBadge = (s: string) => s === 'approved' ? 'present' : s === 'rejected' ? 'absent' : s === 'cancelled' ? 'non_working' : 'late';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Anyone who clocks in can ask for a missed/wrong time to be fixed. */
export function MyCorrections({ me, prefill }: { me: Employee; staff: Employee[]; prefill?: { date: string; clockIn: string; clockOut: string } }) {
  const uid = me.uid;
  const { corrections, loading } = useMyCorrections(uid);
  const [open, setOpen] = useState(!!prefill);
  const [date, setDate] = useState(prefill?.date ?? businessDate());
  const [clockIn, setClockIn] = useState(prefill?.clockIn ?? '');
  const [clockOut, setClockOut] = useState(prefill?.clockOut ?? '');
  const [reason, setReason] = useState(prefill ? 'No signal: my clock could not be sent that day' : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    if (!clockIn && !clockOut) { setError('Enter the correct clock-in and/or clock-out time.'); return; }
    if (!reason.trim()) { setError('Add a brief reason.'); return; }
    setBusy(true);
    try {
      const newId = await api.requestCorrection(uid, {
        date, reason: reason.trim(), status: 'pending', createdAt: businessDate(),
        ...(clockIn ? { clockIn } : {}), ...(clockOut ? { clockOut } : {}),
      });
      notifyApprovers('correction', uid, newId);
      if (prefill) clearMissedClock(uid); // asked for: Today can stop showing it
      setClockIn(''); setClockOut(''); setReason(''); setOpen(false);
    } catch { setError('Could not submit. Try again.'); } finally { setBusy(false); }
  }
  const cancel = (id: string) => api.cancelCorrection(uid, id).catch(() => {});

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', marginBottom: open || corrections.length ? '.9rem' : 0 }}>
        <div style={{ fontWeight: 800, fontSize: '.96rem' }}>Attendance corrections</div>
        <button onClick={() => setOpen(!open)} style={{ marginLeft: 'auto', background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.4rem .8rem', fontWeight: 700, fontSize: '.74rem', color: 'var(--ink)', cursor: 'pointer' }}>
          {open ? 'Close' : 'Request a correction'}
        </button>
      </div>

      {open && (
        <div style={{ background: 'var(--soft)', borderRadius: 14, padding: '.9rem', marginBottom: corrections.length ? '.9rem' : 0 }}>
          <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.7rem' }}>
            Fixing a missed or wrong time — HR reviews and approves it before the record changes.
          </div>
          <F label="Day to correct"><input type="date" value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} style={inp} /></F>
          <div style={{ display: 'flex', gap: '.6rem' }}>
            <F label="Correct clock-in"><input type="time" value={clockIn} onChange={(e) => setClockIn(e.target.value)} style={inp} /></F>
            <F label="Correct clock-out"><input type="time" value={clockOut} onChange={(e) => setClockOut(e.target.value)} style={inp} /></F>
          </div>
          <F label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Arrived 7:00 but forgot to clock in" style={inp} /></F>
          {error && <div style={{ fontSize: '.76rem', color: 'var(--red)', margin: '.3rem 0 .6rem' }}>{error}</div>}
          <Button onClick={submit} disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</Button>
        </div>
      )}

      {loading ? null : corrections.length === 0 ? (
        !open && <div className="muted" style={{ fontSize: '.78rem', marginTop: '.5rem' }}>No corrections requested.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={table}>
            <thead><tr><Th>Day</Th><Th>Requested</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>
              {corrections.map((c) => (
                <tr key={c.id}>
                  <Td>{fmtDate(c.date)}</Td>
                  <Td mono>{c.clockIn ? fmt12(c.clockIn) : '—'} → {c.clockOut ? fmt12(c.clockOut) : '—'}</Td>
                  <Td><Badge status={statusBadge(c.status)} label={cap(c.status)} /></Td>
                  <Td>{c.status === 'pending' && <button onClick={() => cancel(c.id)} style={linkBtn}>Cancel</button>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Admins review and apply corrections. Approving updates the record. */
export function CorrectionQueue({ me, staff }: { me: Employee; staff: Employee[] }) {
  const { corrections, loading } = useAllCorrections(true);
  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
  const myName = `${me.firstName} ${me.lastName}`;
  const [err, setErr] = useState('');
  const decide = (ownerUid: string, id: string, status: 'approved' | 'rejected') => {
    setErr('');
    api.decideCorrection(ownerUid, id, status, myName)
      .catch((e) => setErr(messageFor(e instanceof ServerError ? e.code : 'server')));
  };
  const pending = corrections.filter((c) => c.status === 'pending');

  return (
    <div style={{ marginTop: '1.4rem' }}>
      <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: '.2rem' }}>Correction requests</div>
      <div className="muted" style={{ fontSize: '.78rem', marginBottom: '.9rem' }}>
        Approving a request updates that day's record. {pending.length} awaiting review.
      </div>
      {err && <div role="alert" style={{ color: 'var(--red)', fontSize: '.78rem', marginBottom: '.6rem' }}>{err}</div>}
      <Card>
        {loading ? <SkeletonList rows={2} />
          : corrections.length === 0 ? <EmptyState icon={IconBrief} title="No correction requests" hint="Requests to fix a day’s times will appear here for review." />
          : (
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr><Th>Employee</Th><Th>Day</Th><Th>Requested</Th><Th>Reason</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {corrections.map((c) => (
                  <tr key={`${c.uid}/${c.id}`}>
                    <Td><b style={{ fontSize: '.8rem' }}>{nameOf(c.uid)}</b></Td>
                    <Td>{fmtDate(c.date)}</Td>
                    <Td mono>{c.clockIn ? fmt12(c.clockIn) : '—'} → {c.clockOut ? fmt12(c.clockOut) : '—'}</Td>
                    <Td><span style={{ fontSize: '.76rem', color: 'var(--ink-2)' }}>{c.reason}</span></Td>
                    <Td><Badge status={statusBadge(c.status)} label={cap(c.status)} /></Td>
                    <Td>{c.uid !== me.uid && c.status === 'pending' && (
                      <div style={{ display: 'flex', gap: '.4rem' }}>
                        <button onClick={() => decide(c.uid, c.id, 'approved')} style={{ ...pillBtn, background: 'var(--green-t)', color: 'var(--green)' }}>Approve</button>
                        <button onClick={() => decide(c.uid, c.id, 'rejected')} style={{ ...pillBtn, background: 'var(--red-t)', color: 'var(--red)' }}>Reject</button>
                      </div>
                    )}
                    {c.uid !== me.uid && c.status === 'approved' && c.applying === true && (
                      // Approved, but the record update did not finish: approving again completes it.
                      <button onClick={() => decide(c.uid, c.id, 'approved')} style={{ ...pillBtn, background: 'var(--amber-t, var(--soft))', color: 'var(--ink)' }}>Finish applying</button>
                    )}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Line managers (their reports) and HR (everyone) review early clock-out requests. */
export function EarlyOutQueue({ me, staff }: { me: Employee; staff: Employee[] }) {
  const companyWide = isHR(me.roles); // HR sees all; line managers see their reports
  const reportUids = companyWide ? [] : myReports(me.uid, staff).map((s) => s.uid);
  const all = useAllEarlyOut(companyWide);
  const scoped = useEarlyOutFor(reportUids);
  const items = companyWide ? all : scoped;
  const myName = `${me.firstName} ${me.lastName}`;
  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid; };
  // Same rule as the server: the active line manager decides; with none, HR does.
  const canDecide = (uid: string) => {
    const mgr = staff.find((x) => x.uid === uid)?.reportingManager;
    return canDecideEarlyOutFor(me, uid, mgr, mgr ? staff.find((x) => x.uid === mgr) : null);
  };
  const [err, setErr] = useState('');
  const decide = (uid: string, date: string, approve: boolean) => {
    setErr('');
    api.decideEarlyOut(uid, date, approve, me.uid, myName)
      .catch((e) => setErr(messageFor(e instanceof ServerError ? e.code : 'server')));
  };
  const pending = items.filter((e) => e.status === 'pending');

  if (!companyWide && reportUids.length === 0) return null;

  return (
    <div style={{ marginTop: '1.4rem' }}>
      <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: '.2rem' }}>Early clock-out requests</div>
      <div className="muted" style={{ fontSize: '.78rem', marginBottom: '.9rem' }}>
        Approving lets the person clock out before close of work today. {pending.length} awaiting review.
      </div>
      {err && <div role="alert" style={{ color: 'var(--red)', fontSize: '.78rem', marginBottom: '.6rem' }}>{err}</div>}
      <Card>
        {items.length === 0 ? <EmptyState icon={IconClock} title="No early clock-out requests" hint="When someone asks to leave before 5pm, it shows up here." /> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr><Th>Employee</Th><Th>Day</Th><Th>Reason</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {items.map((e) => (
                  <tr key={`${e.uid}/${e.date}`}>
                    <Td><b style={{ fontSize: '.8rem' }}>{nameOf(e.uid)}</b></Td>
                    <Td>{fmtDate(e.date)}</Td>
                    <Td><span style={{ fontSize: '.76rem', color: 'var(--ink-2)' }}>{e.reason}</span></Td>
                    <Td><Badge status={statusBadge(e.status)} label={cap(e.status)} /></Td>
                    <Td>{e.status === 'pending' && canDecide(e.uid) && (
                      <div style={{ display: 'flex', gap: '.4rem' }}>
                        <button onClick={() => decide(e.uid, e.date, true)} style={{ ...pillBtn, background: 'var(--green-t)', color: 'var(--green)' }}>Approve</button>
                        <button onClick={() => decide(e.uid, e.date, false)} style={{ ...pillBtn, background: 'var(--red-t)', color: 'var(--red)' }}>Reject</button>
                      </div>
                    )}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) { return <div style={{ marginBottom: '.6rem', flex: 1 }}><label style={{ display: 'block', fontSize: '.73rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.3rem' }}>{label}</label>{children}</div>; }
const inp: CSSProperties = { width: '100%', padding: '.58rem .7rem', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--card)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' };
const table: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '.8rem', minWidth: 360 };
const linkBtn: CSSProperties = { background: 'none', border: 0, color: 'var(--red)', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer' };
const pillBtn: CSSProperties = { border: 0, borderRadius: 9, padding: '.35rem .7rem', fontWeight: 700, fontSize: '.73rem', cursor: 'pointer' };
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', fontSize: '.66rem', textTransform: 'uppercase', letterSpacing: '.07em', color: 'var(--ink-3)', fontWeight: 800, padding: '.55rem .65rem' }}>{children}</th>; }
function Td({ children, mono }: { children?: React.ReactNode; mono?: boolean }) { return <td className={mono ? 'tnum' : undefined} style={{ padding: '.68rem .65rem', borderTop: '1px solid var(--line-2)', color: 'var(--ink)', verticalAlign: 'middle' }}>{children}</td>; }
