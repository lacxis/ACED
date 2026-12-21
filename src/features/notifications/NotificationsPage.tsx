import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Card, Button, Badge, EmptyState, SkeletonList, PageHeader } from '@/components/ui';
import { IconBell } from '@/lib/icons';
import { managesPeople, seesCompanyWide, canConfigure, canDecideCorrections, myReports } from '@/domain/permissions';
import { businessDate } from '@/domain/time';
import {
  useStaff, useAnnouncements, useMyLeaves, useMyCorrections,
  useAllLeaves, useLeavesFor, useAllCorrections, useAllEarlyOut, useEarlyOutFor,
} from '@/services/hooks';
import * as api from '@/services/db';
import type { LeaveRequest } from '@/types';

const fmtWhen = (d: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'Africa/Lagos' }).format(new Date(`${d}T12:00:00Z`));
const statusBadge = (s: string) => s === 'approved' ? 'present' : s === 'rejected' ? 'absent' : s === 'cancelled' ? 'non_working' : 'late';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function NotificationsPage() {
  const { user } = useAuth();
  const { staff } = useStaff();
  if (!user) return null;

  const manages = managesPeople({ uid: user.uid, roles: user.roles }, staff.map((s) => s.reportingManager));
  const companyWide = seesCompanyWide(user.roles);
  const isAdmin = canConfigure(user.roles);
  const decidesCorrections = canDecideCorrections(user.roles); // HR, not admin
  const reportUids = myReports(user.uid, staff).map((s) => s.uid);

  // Approvals awaiting this person
  const allLeaves = useAllLeaves(companyWide);
  const scopedLeaves = useLeavesFor(companyWide ? [] : reportUids);
  const teamLeaves: LeaveRequest[] = companyWide ? allLeaves.leaves : scopedLeaves.leaves;
  const pendingLeave = teamLeaves.filter((l) => l.status === 'pending').length;
  const corr = useAllCorrections(decidesCorrections);
  const pendingCorr = corr.corrections.filter((c) => c.status === 'pending').length;
  const earlyAll = useAllEarlyOut(companyWide);
  const earlyScoped = useEarlyOutFor(companyWide ? [] : reportUids);
  const pendingEarly = (companyWide ? earlyAll : earlyScoped).filter((e) => e.status === 'pending').length;

  // This person's own recent decisions
  const { leaves } = useMyLeaves(user.uid);
  const { corrections } = useMyCorrections(user.uid);
  const activity = [
    ...leaves.filter((l) => l.status === 'approved' || l.status === 'rejected').map((l) => ({ kind: 'Leave', when: l.createdAt, status: l.status, detail: `${l.type}, ${fmtWhen(l.startDate)}–${fmtWhen(l.endDate)}` })),
    ...corrections.filter((c) => c.status === 'approved' || c.status === 'rejected').map((c) => ({ kind: 'Correction', when: c.createdAt, status: c.status, detail: `${fmtWhen(c.date)}` })),
  ].sort((a, b) => (a.when < b.when ? 1 : -1)).slice(0, 8);

  return (
    <>
      <PageHeader title="Notifications" subtitle="Approvals, updates and company announcements." />

      {(manages || isAdmin || decidesCorrections) && (pendingLeave > 0 || pendingCorr > 0 || pendingEarly > 0) && (
        <Card style={{ marginBottom: '1.05rem' }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.7rem' }}>Needs your attention</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '.5rem' }}>
            {pendingLeave > 0 && <Link to="/leave" style={attn}><span><b>{pendingLeave}</b> leave request{pendingLeave > 1 ? 's' : ''} awaiting approval</span><span style={{ color: 'var(--orange)', fontWeight: 700 }}>Review →</span></Link>}
            {pendingEarly > 0 && <Link to="/attendance" style={attn}><span><b>{pendingEarly}</b> early clock-out request{pendingEarly > 1 ? 's' : ''} to review</span><span style={{ color: 'var(--orange)', fontWeight: 700 }}>Review →</span></Link>}
            {decidesCorrections && pendingCorr > 0 && <Link to="/attendance" style={attn}><span><b>{pendingCorr}</b> correction{pendingCorr > 1 ? 's' : ''} to review</span><span style={{ color: 'var(--orange)', fontWeight: 700 }}>Review →</span></Link>}
          </div>
        </Card>
      )}

      {activity.length > 0 && (
        <Card style={{ marginBottom: '1.05rem' }}>
          <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.7rem' }}>Your recent updates</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '.55rem' }}>
            {activity.map((a, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '.6rem', fontSize: '.82rem' }}>
                <Badge status={statusBadge(a.status)} label={cap(a.status)} />
                <span>{a.kind} — {a.detail}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Announcements isAdmin={isAdmin} authorName={`${user.firstName} ${user.lastName}`} />
    </>
  );
}

function Announcements({ isAdmin, authorName }: { isAdmin: boolean; authorName: string }) {
  const { announcements, loading } = useAnnouncements();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function post() {
    if (!title.trim() || !body.trim()) { setError('Add a title and a message.'); return; }
    setBusy(true); setError('');
    try {
      await api.postAnnouncement({ title: title.trim(), body: body.trim(), by: authorName, createdAt: businessDate() });
      setTitle(''); setBody(''); setOpen(false);
    } catch { setError('Could not post. Try again.'); } finally { setBusy(false); }
  }
  const remove = (id: string) => api.deleteAnnouncement(id).catch(() => {});

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem', marginBottom: '.8rem' }}>
        <div style={{ fontWeight: 800, fontSize: '.96rem' }}>Announcements</div>
        {isAdmin && <button onClick={() => setOpen(!open)} style={{ marginLeft: 'auto', background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.4rem .8rem', fontWeight: 700, fontSize: '.74rem', color: 'var(--ink)', cursor: 'pointer' }}>{open ? 'Close' : 'Post announcement'}</button>}
      </div>

      {open && (
        <div style={{ background: 'var(--soft)', borderRadius: 14, padding: '.9rem', marginBottom: '.9rem' }}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" style={{ ...inp, marginBottom: '.5rem' }} />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message to all staff" rows={3} style={{ ...inp, resize: 'vertical' }} />
          {error && <div style={{ fontSize: '.76rem', color: 'var(--red)', margin: '.4rem 0' }}>{error}</div>}
          <div style={{ marginTop: '.6rem' }}><Button onClick={post} disabled={busy}>{busy ? 'Posting…' : 'Post to everyone'}</Button></div>
        </div>
      )}

      {loading ? <SkeletonList rows={2} />
        : announcements.length === 0 ? <EmptyState icon={IconBell} title="No announcements" hint="Company announcements will show up here." />
        : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '.7rem' }}>
          {announcements.map((a) => (
            <div key={a.id} style={{ borderLeft: '3px solid var(--orange)', paddingLeft: '.8rem' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '.5rem' }}>
                <div style={{ fontWeight: 800, fontSize: '.86rem' }}>{a.title}</div>
                <div className="muted" style={{ fontSize: '.7rem', marginLeft: 'auto' }}>{fmtWhen(a.createdAt)}</div>
                {isAdmin && <button onClick={() => remove(a.id)} title="Delete" style={{ background: 'none', border: 0, color: 'var(--ink-3)', cursor: 'pointer', fontSize: '1rem' }}>×</button>}
              </div>
              <div style={{ fontSize: '.82rem', color: 'var(--ink-2)', marginTop: '.2rem', whiteSpace: 'pre-wrap' }}>{a.body}</div>
              <div className="muted" style={{ fontSize: '.7rem', marginTop: '.3rem' }}>— {a.by}</div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

const attn: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.6rem', background: 'var(--soft)', borderRadius: 11, padding: '.7rem .85rem', fontSize: '.82rem', color: 'var(--ink)', textDecoration: 'none' };
const inp: CSSProperties = { width: '100%', padding: '.6rem .7rem', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--card)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' };
