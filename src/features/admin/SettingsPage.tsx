import { useEffect, useState, type CSSProperties } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Button, PageHeader, EmptyState, SkeletonList } from '@/components/ui';
import { canConfigure } from '@/domain/permissions';
import { useSettings, useLeaveTypes, useClients, useAudit, useStaff } from '@/services/hooks';
import { IconCog } from '@/lib/icons';
import * as api from '@/services/db';
import type { AttendanceSettings, Holiday } from '@/types';
import type { LeaveType } from '@/domain/leave';

type DayMode = 'office' | 'wfh' | 'off';
const DAYS: { n: number; label: string }[] = [
  { n: 1, label: 'Monday' }, { n: 2, label: 'Tuesday' }, { n: 3, label: 'Wednesday' },
  { n: 4, label: 'Thursday' }, { n: 5, label: 'Friday' }, { n: 6, label: 'Saturday' }, { n: 0, label: 'Sunday' },
];
const slug = (s: string) => s.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');

export function SettingsPage() {
  const { user } = useAuth();
  if (!user) return null;
  if (!canConfigure(user.roles)) {
    return <PageHeader title="Settings" subtitle="Only administrators can change system settings." />;
  }
  return (
    <>
      <PageHeader title="System settings" subtitle="The working week, leave entitlements and client list for everyone." />
      <ScheduleSettings />
      <div style={{ height: '1.05rem' }} />
      <HolidaySettings />
      <div style={{ height: '1.05rem' }} />
      <LeaveSettings />
      <div style={{ height: '1.05rem' }} />
      <ClientSettings />
      <div style={{ height: '1.05rem' }} />
      <GeofenceSettings />
      <div style={{ height: '1.05rem' }} />
      <AuditLog />
    </>
  );
}

const ACTION_LABEL: Record<string, string> = {
  'leave.applied': 'applied for leave', 'leave.manager_approved': 'approved leave (manager)',
  'leave.approved': 'approved leave (HR)', 'leave.rejected': 'rejected leave', 'leave.withdrawn': 'withdrew leave',
  'leave.entitlements_set': 'set leave allowances',
  'correction.requested': 'requested a correction', 'correction.approved': 'approved a correction', 'correction.rejected': 'rejected a correction',
  'earlyOut.requested': 'requested early clock-out', 'earlyOut.approved': 'approved early clock-out', 'earlyOut.rejected': 'rejected early clock-out',
  'employee.archived': 'archived an employee', 'employee.restored': 'restored an employee', 'employee.deleted': 'deleted an employee',
  'appraisal.created': 'started an appraisal', 'appraisal.employee_submitted': 'submitted self-appraisal',
  'appraisal.pm_submitted': 'submitted PM scores', 'appraisal.manager_submitted': 'submitted manager scores', 'appraisal.completed': 'completed an appraisal',
  'appraisal.saved': 'saved an appraisal (covering)', 'roles.backfilled': 'gave the employee role to older accounts',
};

function AuditLog() {
  const { entries, loading } = useAudit(true);
  const { staff } = useStaff();
  const [q, setQ] = useState('');
  const nameOf = (uid?: string) => { if (!uid) return '—'; const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : uid.slice(0, 6); };
  const fmt = (ms: number) => ms ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }).format(new Date(ms)) : '—';
  const label = (a: string) => ACTION_LABEL[a] ?? a.replace(/[._]/g, ' ');
  const target = (e: { detail?: Record<string, unknown> }) => {
    const d = e.detail || {};
    if (typeof d.uid === 'string') return nameOf(d.uid);
    if (typeof d.date === 'string') return d.date;
    return '';
  };

  const filtered = entries.filter((e) => {
    if (!q.trim()) return true;
    const hay = `${nameOf(e.actor)} ${label(e.action)} ${target(e)}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Audit log</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>Recent actions across the system (last 300). Read-only.</div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by person or action" style={{ ...inp, maxWidth: 320, marginBottom: '.8rem' }} />
      {loading ? <SkeletonList rows={4} />
        : filtered.length === 0 ? <EmptyState icon={IconCog} title={q ? 'No matches' : 'Nothing logged yet'} hint={q ? 'Try a different search.' : 'Approvals, changes and sign-offs will appear here.'} />
        : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.8rem', minWidth: 420 }}>
              <thead><tr>
                <th style={auditTh}>When</th><th style={auditTh}>Who</th><th style={auditTh}>Action</th><th style={auditTh}>On</th>
              </tr></thead>
              <tbody>
                {filtered.map((e) => (
                  <tr key={e.id}>
                    <td style={auditTd}><span className="muted" style={{ fontSize: '.74rem' }}>{fmt(e.at)}</span></td>
                    <td style={auditTd}><b style={{ fontSize: '.78rem' }}>{nameOf(e.actor)}</b></td>
                    <td style={auditTd}>{label(e.action)}</td>
                    <td style={auditTd}><span className="muted" style={{ fontSize: '.76rem' }}>{target(e)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  );
}
const auditTh: CSSProperties = { textAlign: 'left', fontSize: '.64rem', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-3)', fontWeight: 800, padding: '.4rem .5rem' };
const auditTd: CSSProperties = { padding: '.45rem .5rem', borderTop: '1px solid var(--line-2)', verticalAlign: 'top' };

function GeofenceSettings() {
  const settings = useSettings();
  const empty = { enabled: false, lat: 0, lng: 0, radiusM: 150, label: '' };
  const [draft, setDraft] = useState(settings.geofence ?? empty);
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  const [locating, setLocating] = useState(false);
  useEffect(() => setDraft(settings.geofence ?? empty), [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  async function useHere() {
    setLocating(true); setError('');
    try {
      const { getPosition } = await import('@/domain/geo');
      const p = await getPosition();
      setDraft((d) => ({ ...d, lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }));
    } catch { setError('Could not read your location. Allow location access and try again, on-site.'); }
    finally { setLocating(false); }
  }
  async function save() {
    setBusy(true); setError(''); setSaved(false);
    if (draft.enabled && (!draft.lat || !draft.lng)) { setError('Set the office coordinates before enabling.'); setBusy(false); return; }
    try { await api.saveAttendanceSettings({ ...settings, geofence: { ...draft, radiusM: Math.max(20, Number(draft.radiusM) || 150), label: (draft.label || '').trim() } }); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Office location check</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>When on, staff can only clock in for an <b>office</b> day while physically at the office (within the radius). Work-from-home and client-site are unaffected. Staff must allow location access.</div>

      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '.5rem', fontSize: '.84rem', fontWeight: 700, marginBottom: '.9rem', cursor: 'pointer' }}>
        <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} style={{ width: 'auto' }} />
        Enforce office location on clock-in
      </label>

      <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <F label="Latitude"><input type="number" step="0.000001" value={draft.lat || ''} onChange={(e) => setDraft({ ...draft, lat: Number(e.target.value) })} style={{ ...inp, width: 130 }} /></F>
        <F label="Longitude"><input type="number" step="0.000001" value={draft.lng || ''} onChange={(e) => setDraft({ ...draft, lng: Number(e.target.value) })} style={{ ...inp, width: 130 }} /></F>
        <F label="Radius (m)"><input type="number" min={20} value={draft.radiusM} onChange={(e) => setDraft({ ...draft, radiusM: Number(e.target.value) })} style={{ ...inp, width: 100 }} /></F>
        <Button variant="ghost" onClick={useHere} disabled={locating}>{locating ? 'Locating…' : 'Use my current location'}</Button>
      </div>
      <F label="Office label (optional)"><input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. ACED HQ, Lagos" style={{ ...inp, marginTop: '.5rem', maxWidth: 280 }} /></F>
      <div className="muted" style={{ fontSize: '.7rem', marginTop: '.5rem' }}>Tip: stand at the office and tap “Use my current location” to capture the coordinates. GPS accuracy is allowed for, so keep the radius generous (150 m+).</div>

      {error && <div style={errStyle}>{error}</div>}
      <div style={{ marginTop: '.9rem' }}><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save location check'}</Button><Saved on={saved} /></div>
    </Card>
  );
}

function Saved({ on }: { on: boolean }) {
  return on ? <span style={{ fontSize: '.74rem', color: 'var(--green)', fontWeight: 700, marginLeft: '.6rem' }}>Saved ✓</span> : null;
}

function ScheduleSettings() {
  const settings = useSettings();
  const [draft, setDraft] = useState<AttendanceSettings>(settings);
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  useEffect(() => setDraft(settings), [settings]);

  const modeOf = (n: number): DayMode =>
    draft.onsiteDays.includes(n) ? 'office' : draft.wfhDays.includes(n) ? 'wfh' : 'off';
  const setMode = (n: number, mode: DayMode) => setDraft((d) => {
    const onsite = d.onsiteDays.filter((x) => x !== n);
    const wfh = d.wfhDays.filter((x) => x !== n);
    if (mode === 'office') onsite.push(n);
    if (mode === 'wfh') wfh.push(n);
    const working = [...onsite, ...wfh].sort((a, b) => a - b);
    return { ...d, onsiteDays: onsite.sort((a, b) => a - b), wfhDays: wfh.sort((a, b) => a - b), workingDays: working };
  });

  async function save() {
    setBusy(true); setError(''); setSaved(false);
    try { await api.saveAttendanceSettings(draft); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.9rem' }}>Working week</div>
      <div style={{ display: 'grid', gap: '.4rem' }}>
        {DAYS.map(({ n, label }) => (
          <div key={n} style={{ display: 'flex', alignItems: 'center', gap: '.6rem' }}>
            <div style={{ width: 92, fontSize: '.82rem', fontWeight: 600 }}>{label}</div>
            <div style={{ display: 'flex', gap: '.35rem', flexWrap: 'wrap' }}>
              {(['office', 'wfh', 'off'] as DayMode[]).map((m) => (
                <button key={m} onClick={() => setMode(n, m)} style={seg(modeOf(n) === m)}>
                  {m === 'office' ? 'Office' : m === 'wfh' ? 'WFH' : 'Off'}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '.7rem', marginTop: '1rem', flexWrap: 'wrap' }}>
        <F label="Work start"><input type="time" value={draft.workStart} onChange={(e) => setDraft({ ...draft, workStart: e.target.value })} style={inp} /></F>
        <F label="Work end"><input type="time" value={draft.workEnd} onChange={(e) => setDraft({ ...draft, workEnd: e.target.value })} style={inp} /></F>
        <F label="Late after"><input type="time" value={draft.lateThreshold} onChange={(e) => setDraft({ ...draft, lateThreshold: e.target.value })} style={inp} /></F>
      </div>
      {error && <div style={errStyle}>{error}</div>}
      <div style={{ marginTop: '.9rem' }}><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save working week'}</Button><Saved on={saved} /></div>
    </Card>
  );
}

function HolidaySettings() {
  const settings = useSettings();
  const [draft, setDraft] = useState<Holiday[]>(settings.holidays ?? []);
  const [date, setDate] = useState(''); const [name, setName] = useState('');
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  useEffect(() => setDraft(settings.holidays ?? []), [settings]);

  const add = () => {
    if (!date || !name.trim()) return;
    if (draft.some((h) => h.date === date)) { setError('That date is already listed.'); return; }
    setError('');
    setDraft([...draft, { date, name: name.trim() }].sort((a, b) => a.date.localeCompare(b.date)));
    setDate(''); setName('');
  };
  const remove = (d: string) => setDraft(draft.filter((h) => h.date !== d));

  async function save() {
    setBusy(true); setError(''); setSaved(false);
    try { await api.saveAttendanceSettings({ ...settings, holidays: draft }); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  const fmt = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(new Date(`${d}T12:00:00Z`));
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = draft.filter((h) => h.date >= today);
  const past = draft.filter((h) => h.date < today);

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Public holidays</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>Non-working days — staff aren’t marked absent and leave day-counts skip them. Add movable dates (Eid, Easter) as government announces them.</div>

      <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <F label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inp} /></F>
        <F label="Holiday name"><input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="e.g. Eid al-Fitr" style={{ ...inp, minWidth: 160 }} /></F>
        <Button variant="ghost" onClick={add}>Add</Button>
      </div>

      <div style={{ marginTop: '.9rem', display: 'grid', gap: '.4rem' }}>
        {upcoming.length === 0 && <span className="muted" style={{ fontSize: '.78rem' }}>No upcoming holidays listed.</span>}
        {upcoming.map((h) => (
          <div key={h.date} style={{ display: 'flex', alignItems: 'center', gap: '.6rem', background: 'var(--soft)', borderRadius: 10, padding: '.5rem .7rem' }}>
            <span style={{ fontSize: '.78rem', fontWeight: 700, minWidth: 148 }}>{fmt(h.date)}</span>
            <span style={{ fontSize: '.8rem', color: 'var(--ink-2)' }}>{h.name}</span>
            <button onClick={() => remove(h.date)} title="Remove" style={{ marginLeft: 'auto', background: 'none', border: 0, color: 'var(--ink-3)', fontSize: '1.1rem', cursor: 'pointer' }}>×</button>
          </div>
        ))}
        {past.length > 0 && <details style={{ marginTop: '.3rem' }}><summary style={{ fontSize: '.74rem', color: 'var(--ink-3)', cursor: 'pointer', fontWeight: 700 }}>{past.length} past holiday{past.length > 1 ? 's' : ''}</summary>
          <div style={{ display: 'grid', gap: '.4rem', marginTop: '.5rem' }}>
            {past.map((h) => (
              <div key={h.date} style={{ display: 'flex', alignItems: 'center', gap: '.6rem', padding: '.4rem .7rem', opacity: .7 }}>
                <span style={{ fontSize: '.76rem', fontWeight: 600, minWidth: 148 }}>{fmt(h.date)}</span>
                <span style={{ fontSize: '.78rem', color: 'var(--ink-3)' }}>{h.name}</span>
                <button onClick={() => remove(h.date)} title="Remove" style={{ marginLeft: 'auto', background: 'none', border: 0, color: 'var(--ink-3)', fontSize: '1.1rem', cursor: 'pointer' }}>×</button>
              </div>
            ))}
          </div>
        </details>}
      </div>

      {error && <div style={errStyle}>{error}</div>}
      <div style={{ marginTop: '.9rem' }}><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save holidays'}</Button><Saved on={saved} /></div>
    </Card>
  );
}

function LeaveSettings() {
  const types = useLeaveTypes();
  const [draft, setDraft] = useState<LeaveType[]>(types);
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  useEffect(() => setDraft(types), [types]);

  const update = (i: number, patch: Partial<LeaveType>) => setDraft((d) => d.map((t, idx) => idx === i ? { ...t, ...patch } : t));
  const remove = (i: number) => setDraft((d) => d.filter((_, idx) => idx !== i));
  const add = () => setDraft((d) => [...d, { id: `type-${d.length + 1}`, name: '', days: 0, appliesTo: 'all' }]);

  async function save() {
    setBusy(true); setError(''); setSaved(false);
    const clean = draft.filter((t) => t.name.trim()).map((t) => ({ id: slug(t.name) || t.id, name: t.name.trim(), days: Math.max(0, Number(t.days) || 0), appliesTo: t.appliesTo ?? 'all', singleStage: !!t.singleStage }));
    if (!clean.length) { setError('Keep at least one leave type.'); setBusy(false); return; }
    try { await api.saveLeaveTypes(clean); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Leave entitlements</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>Company default allowance (working days) and who each type applies to. “Applies to” hides e.g. maternity from men.</div>
      <div style={{ display: 'grid', gap: '.5rem' }}>
        {draft.map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: '.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input value={t.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="Leave type" style={{ ...inp, flex: 1, minWidth: 120 }} />
            <input type="number" min={0} value={t.days} onChange={(e) => update(i, { days: Number(e.target.value) })} title="Days" style={{ ...inp, width: 74 }} />
            <select value={t.appliesTo ?? 'all'} onChange={(e) => update(i, { appliesTo: e.target.value as LeaveType['appliesTo'] })} title="Applies to" style={{ ...inp, width: 118 }}>
              <option value="all">Everyone</option>
              <option value="female">Women only</option>
              <option value="male">Men only</option>
            </select>
            <label title="Approved in one step by a manager or admin" style={{ display: 'inline-flex', alignItems: 'center', gap: '.3rem', fontSize: '.72rem', fontWeight: 700, color: 'var(--ink-2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={!!t.singleStage} onChange={(e) => update(i, { singleStage: e.target.checked })} style={{ width: 'auto' }} />1-step
            </label>
            <button onClick={() => remove(i)} title="Remove" style={{ background: 'none', border: 0, color: 'var(--ink-3)', fontSize: '1.2rem', cursor: 'pointer' }}>×</button>
          </div>
        ))}
      </div>
      <button onClick={add} style={addBtn}>+ Add leave type</button>
      {error && <div style={errStyle}>{error}</div>}
      <div style={{ marginTop: '.9rem' }}><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save leave types'}</Button><Saved on={saved} /></div>
    </Card>
  );
}

function ClientSettings() {
  const clients = useClients();
  const [draft, setDraft] = useState<string[]>(clients);
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  useEffect(() => setDraft(clients), [clients]);

  const add = () => { const v = entry.trim(); if (v && !draft.includes(v)) { setDraft([...draft, v]); setEntry(''); } };
  const remove = (c: string) => setDraft(draft.filter((x) => x !== c));

  async function save() {
    setBusy(true); setError(''); setSaved(false);
    try { await api.saveClients(draft); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Client sites</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>Clients staff can pick when declaring client-site work.</div>
      <div style={{ display: 'flex', gap: '.5rem' }}>
        <input value={entry} onChange={(e) => setEntry(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="Add a client" style={{ ...inp, flex: 1 }} />
        <Button variant="ghost" onClick={add}>Add</Button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', marginTop: '.8rem' }}>
        {draft.length === 0 ? <span className="muted" style={{ fontSize: '.78rem' }}>No clients yet.</span>
          : draft.map((c) => (
            <span key={c} style={chip}>{c}<button onClick={() => remove(c)} style={{ background: 'none', border: 0, color: 'var(--ink-3)', cursor: 'pointer', fontSize: '.95rem', marginLeft: '.2rem' }}>×</button></span>
          ))}
      </div>
      {error && <div style={errStyle}>{error}</div>}
      <div style={{ marginTop: '.9rem' }}><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save clients'}</Button><Saved on={saved} /></div>
    </Card>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) { return <div><label style={{ display: 'block', fontSize: '.73rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.3rem' }}>{label}</label>{children}</div>; }
const inp: CSSProperties = { padding: '.55rem .7rem', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' };
const seg = (on: boolean): CSSProperties => ({ border: '1px solid var(--line)', borderRadius: 9, padding: '.4rem .7rem', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer', background: on ? 'var(--navy)' : 'var(--card)', color: on ? '#fff' : 'var(--ink-2)' });
const addBtn: CSSProperties = { marginTop: '.6rem', background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.45rem .8rem', fontWeight: 700, fontSize: '.76rem', color: 'var(--ink)', cursor: 'pointer' };
const chip: CSSProperties = { display: 'inline-flex', alignItems: 'center', background: 'var(--soft)', borderRadius: 20, padding: '.3rem .4rem .3rem .7rem', fontSize: '.78rem', fontWeight: 600 };
const errStyle: CSSProperties = { fontSize: '.76rem', color: 'var(--red)', marginTop: '.6rem' };
