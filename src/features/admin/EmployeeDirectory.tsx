import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Avatar, Button, EmptyState, SkeletonList, PageHeader } from '@/components/ui';
import { canConfigure, roleLabel, seesCompanyWide, myReports } from '@/domain/permissions';
import { leaveTypesFor } from '@/domain/leave';
import { useToast } from '@/context/ToastContext';
import { useStaff, useLeaveTypes, useLeaveEntitlements } from '@/services/hooks';
import * as api from '@/services/db';
import { IconUsers, IconSearch } from '@/lib/icons';
import type { Employee, Role, RoleSet } from '@/types';

const ROLE_INFO: { id: Role; label: string; note: string }[] = [
  { id: 'employee', label: 'Employee', note: 'Clocks in, self-service' },
  { id: 'manager', label: 'Manager', note: 'Approves their direct reports' },
  { id: 'admin', label: 'Admin', note: 'Full system administration' },
  { id: 'executive', label: 'Executive', note: 'No clock-in, company-wide read-only' },
];

export function EmployeeDirectory() {
  const { user } = useAuth();
  const { staff, loading } = useStaff();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Employee | null>(null);
  const [view, setView] = useState<'grid' | 'org'>('grid');
  const [showArchived, setShowArchived] = useState(false);
  if (!user) return null;

  const isAdmin = canConfigure(user.roles);
  const scopeAll = seesCompanyWide(user.roles) ? staff : myReports(user.uid, staff);
  const scope = scopeAll.filter((s) => showArchived ? true : !s.archived);
  const archivedCount = scopeAll.filter((s) => s.archived).length;
  const list = useMemo(
    () => scope.filter((s) => `${s.firstName} ${s.lastName} ${s.department} ${s.position}`.toLowerCase().includes(query.toLowerCase())),
    [scope, query],
  );
  const nameOf = (uid: string) => { const s = staff.find((x) => x.uid === uid); return s ? `${s.firstName} ${s.lastName}` : '—'; };

  return (
    <>
      <PageHeader title="Employees" subtitle={isAdmin ? 'Manage people, roles and reporting lines.' : 'The people you oversee.'} />

      {isAdmin && (
        <div style={{ background: 'var(--soft)', border: '1px solid var(--line)', borderRadius: 12, padding: '.75rem .9rem', marginBottom: '1.05rem', fontSize: '.78rem', color: 'var(--ink-2)' }}>
          New staff create their own account from the sign-in screen, then appear here for you to assign their roles and line manager.
        </div>
      )}

      <div style={{ display: 'inline-flex', gap: '.3rem', background: 'var(--soft)', padding: '.25rem', borderRadius: 11, marginBottom: '1.05rem' }}>
        {(['grid', 'org'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} style={{
            border: 0, borderRadius: 9, padding: '.4rem .9rem', fontWeight: 700, fontSize: '.76rem', cursor: 'pointer',
            background: view === v ? 'var(--card)' : 'transparent', color: view === v ? 'var(--ink)' : 'var(--ink-2)',
            boxShadow: view === v ? 'var(--sh)' : 'none',
          }}>{v === 'grid' ? 'Directory' : 'Reporting lines'}</button>
        ))}
      </div>

      {view === 'org' ? <OrgChart staff={scope} /> : (
      <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '.8rem', marginBottom: '1.05rem', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, maxWidth: 360, minWidth: 200 }}>
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--ink-3)' }}><IconSearch size={16} /></span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people"
            style={{ width: '100%', padding: '.6rem .7rem .6rem 2.1rem', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--card)', fontFamily: 'inherit', fontSize: '.84rem' }} />
        </div>
        {isAdmin && archivedCount > 0 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '.4rem', fontSize: '.76rem', fontWeight: 700, color: 'var(--ink-2)', cursor: 'pointer' }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} style={{ width: 'auto' }} />
            Show archived ({archivedCount})
          </label>
        )}
      </div>

      {loading ? <div className="grid-3">{[0, 1, 2].map((i) => <Card key={i}><SkeletonList rows={1} /></Card>)}</div>
        : list.length === 0 ? <Card><EmptyState icon={IconUsers} title={query ? 'No matches' : 'No people yet'} hint={query ? 'Try a different search.' : 'New staff appear here once they create an account from the sign-in screen.'} /></Card>
        : (
        <div className="grid-3">
          {list.map((s) => (
            <Card key={s.uid} style={{ cursor: isAdmin ? 'pointer' : 'default', opacity: s.archived ? 0.6 : 1 }}>
              <div onClick={() => isAdmin && setEditing({ ...s })} style={{ display: 'flex', gap: '.8rem', alignItems: 'center' }}>
                <Avatar name={`${s.firstName} ${s.lastName}`} size={46} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: '.9rem', display: 'flex', alignItems: 'center', gap: '.4rem' }}>
                    {s.firstName} {s.lastName}
                    {s.archived && <span style={{ fontSize: '.6rem', fontWeight: 800, color: 'var(--red)', background: 'var(--red-t)', borderRadius: 20, padding: '.12rem .45rem', textTransform: 'uppercase', letterSpacing: '.04em' }}>Archived</span>}
                  </div>
                  <div className="muted" style={{ fontSize: '.74rem' }}>{s.position || '—'}</div>
                  <div className="muted" style={{ fontSize: '.72rem', marginTop: 2 }}>{s.department || '—'}</div>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.35rem', marginTop: '.8rem' }}>
                {roleLabel(s.roles).split(' · ').map((r) => (
                  <span key={r} style={{ fontSize: '.66rem', fontWeight: 700, color: 'var(--navy)', background: 'var(--soft)', borderRadius: 20, padding: '.18rem .55rem' }}>{r}</span>
                ))}
              </div>
              {s.reportingManager && (
                <div className="muted" style={{ fontSize: '.7rem', marginTop: '.5rem' }}>Reports to {nameOf(s.reportingManager)}</div>
              )}
              {isAdmin && (
                <button onClick={() => setEditing({ ...s })} style={{ marginTop: '.7rem', background: 'var(--soft)', border: 0, borderRadius: 9, padding: '.4rem .75rem', fontWeight: 700, fontSize: '.74rem', color: 'var(--ink)', cursor: 'pointer' }}>
                  Edit
                </button>
              )}
            </Card>
          ))}
        </div>
      )}
      </>
      )}

      {editing && <Editor employee={editing} staff={staff} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Reporting lines: each line manager with their direct reports, plus the unassigned. */
function OrgChart({ staff }: { staff: Employee[] }) {
  const byId = (uid: string) => staff.find((s) => s.uid === uid);
  const reportsOf = (uid: string) => staff.filter((s) => s.reportingManager === uid);
  const managerUids = Array.from(new Set(staff.map((s) => s.reportingManager).filter((m): m is string => !!m && !!byId(m))));
  const unassigned = staff.filter((s) => !s.reportingManager);

  if (!managerUids.length) {
    return (
      <Card>
        <div style={{ fontWeight: 800, fontSize: '.9rem', marginBottom: '.5rem' }}>No reporting lines yet</div>
        <div className="muted" style={{ fontSize: '.8rem' }}>
          Assign a line manager to each person (Edit a profile in the Directory) and the structure will appear here.
        </div>
      </Card>
    );
  }
  return (
    <div style={{ display: 'grid', gap: '1.05rem' }}>
      {managerUids.map((muid) => {
        const m = byId(muid)!;
        return (
          <Card key={muid}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', marginBottom: '.8rem' }}>
              <Avatar name={`${m.firstName} ${m.lastName}`} size={42} />
              <div><div style={{ fontWeight: 800, fontSize: '.9rem' }}>{m.firstName} {m.lastName}</div><div className="muted" style={{ fontSize: '.72rem' }}>{m.position || 'Line manager'} · {reportsOf(muid).length} report{reportsOf(muid).length !== 1 ? 's' : ''}</div></div>
            </div>
            <div style={{ display: 'grid', gap: '.4rem', paddingLeft: '.6rem', borderLeft: '2px solid var(--line)' }}>
              {reportsOf(muid).map((r) => (
                <div key={r.uid} style={{ display: 'flex', alignItems: 'center', gap: '.55rem' }}>
                  <span style={{ width: 14, height: 2, background: 'var(--line)' }} />
                  <Avatar name={`${r.firstName} ${r.lastName}`} size={28} />
                  <span style={{ fontSize: '.8rem', fontWeight: 600 }}>{r.firstName} {r.lastName}</span>
                  <span className="muted" style={{ fontSize: '.72rem' }}>{r.position}</span>
                </div>
              ))}
            </div>
          </Card>
        );
      })}
      {unassigned.length > 0 && (
        <Card>
          <div style={{ fontWeight: 800, fontSize: '.86rem', marginBottom: '.6rem' }}>No line manager</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem' }}>
            {unassigned.map((s) => (
              <span key={s.uid} style={{ display: 'inline-flex', alignItems: 'center', gap: '.4rem', background: 'var(--soft)', borderRadius: 20, padding: '.25rem .6rem .25rem .3rem' }}>
                <Avatar name={`${s.firstName} ${s.lastName}`} size={24} />
                <span style={{ fontSize: '.76rem', fontWeight: 600 }}>{s.firstName} {s.lastName}</span>
              </span>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function Editor({ employee, staff, onClose }: { employee: Employee; staff: Employee[]; onClose: () => void }) {
  const [e, setE] = useState<Employee>(employee);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const toast = useToast();
  const set = (patch: Partial<Employee>) => setE((cur) => ({ ...cur, ...patch }));

  async function archiveToggle() {
    setBusy(true); setError('');
    const next = !e.archived;
    try { await api.setArchived(e.uid, next); toast(next ? 'Employee archived' : 'Employee restored'); onClose(); }
    catch { setError('Could not update access. You need an admin role.'); setBusy(false); }
  }
  async function doDelete() {
    setBusy(true); setError('');
    try { await api.deleteEmployee(e.uid); toast('Employee deleted'); onClose(); }
    catch { setError('Could not delete. You need an admin role.'); setBusy(false); }
  }
  const toggleRole = (r: Role) => setE((cur) => {
    const roles: RoleSet = { ...cur.roles };
    if (roles[r]) delete roles[r]; else roles[r] = true;
    return { ...cur, roles };
  });

  async function save() {
    setBusy(true); setError('');
    try {
      await api.saveProfile(e.uid, {
        firstName: e.firstName, lastName: e.lastName, email: e.email,
        phone: e.phone ?? '', department: e.department, position: e.position,
        gender: e.gender ?? null,
        reportingManager: e.reportingManager ?? null, // null clears it when "None" is chosen
      });
      await api.setRoles(e.uid, e.roles);
      toast('Employee saved');
      onClose();
    } catch { setError('Could not save. You need an admin role, and the person must already have an account.'); setBusy(false); }
  }

  return (
    <div style={overlay} onClick={onClose}>
      <div style={drawer} className="drawer-panel" onClick={(ev) => ev.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '.7rem', marginBottom: '1rem' }}>
          <IconUsers size={20} />
          <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>Edit employee</div>
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 0, fontSize: '1.3rem', color: 'var(--ink-3)', cursor: 'pointer' }}>×</button>
        </div>

        <div style={{ display: 'flex', gap: '.7rem' }}>
          <F label="First name"><input value={e.firstName} onChange={(x) => set({ firstName: x.target.value })} style={inp} /></F>
          <F label="Last name"><input value={e.lastName} onChange={(x) => set({ lastName: x.target.value })} style={inp} /></F>
        </div>
        <F label="Email"><input value={e.email} onChange={(x) => set({ email: x.target.value })} style={inp} /></F>
        <div style={{ display: 'flex', gap: '.7rem' }}>
          <F label="Department"><input value={e.department} onChange={(x) => set({ department: x.target.value })} style={inp} /></F>
          <F label="Position"><input value={e.position} onChange={(x) => set({ position: x.target.value })} style={inp} /></F>
        </div>
        <div style={{ display: 'flex', gap: '.7rem' }}>
          <F label="Gender (for leave eligibility)">
            <select value={e.gender ?? ''} onChange={(x) => set({ gender: (x.target.value || undefined) as 'male' | 'female' | undefined })} style={inp}>
              <option value="">— Not set —</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
          </F>
        </div>

        <div style={{ margin: '.4rem 0 .3rem', fontWeight: 800, fontSize: '.82rem' }}>Roles</div>
        <div className="muted" style={{ fontSize: '.72rem', marginBottom: '.55rem' }}>A person can hold several. Executives don't clock in.</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '.45rem', marginBottom: '.9rem' }}>
          {ROLE_INFO.map((r) => (
            <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: '.6rem', padding: '.55rem .7rem', border: '1px solid var(--line)', borderRadius: 11, cursor: 'pointer', background: e.roles[r.id] ? 'var(--soft)' : 'var(--card)' }}>
              <input type="checkbox" checked={!!e.roles[r.id]} onChange={() => toggleRole(r.id)} style={{ width: 'auto' }} />
              <div><div style={{ fontWeight: 700, fontSize: '.8rem' }}>{r.label}</div><div className="muted" style={{ fontSize: '.7rem' }}>{r.note}</div></div>
            </label>
          ))}
        </div>

        <F label="Reports to (line manager)">
          <select value={e.reportingManager ?? ''} onChange={(x) => set({ reportingManager: x.target.value || undefined })} style={inp}>
            <option value="">— None —</option>
            {staff.filter((s) => s.uid !== e.uid && !s.archived).map((s) => <option key={s.uid} value={s.uid}>{s.firstName} {s.lastName}</option>)}
          </select>
        </F>
        <div className="muted" style={{ fontSize: '.7rem', marginTop: '-.3rem', marginBottom: '.9rem' }}>
          Their line manager approves their leave and sees their attendance.
        </div>

        <EntitlementsSection uid={e.uid} gender={e.gender} />

        <div style={{ paddingTop: '.9rem', borderTop: '1px solid var(--line)', marginBottom: '.9rem' }}>
          <div style={{ fontWeight: 800, fontSize: '.82rem', marginBottom: '.5rem' }}>Access</div>
          <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
            <button onClick={archiveToggle} disabled={busy} style={{ border: '1px solid var(--line)', background: 'var(--soft)', borderRadius: 10, padding: '.5rem .9rem', fontWeight: 700, fontSize: '.78rem', color: 'var(--ink)', cursor: 'pointer' }}>
              {busy ? '…' : e.archived ? 'Restore access' : 'Archive employee'}
            </button>
            {!confirmDel && (
              <button onClick={() => setConfirmDel(true)} style={{ border: 0, background: 'none', color: 'var(--red)', fontWeight: 700, fontSize: '.78rem', cursor: 'pointer' }}>Delete…</button>
            )}
          </div>
          <div className="muted" style={{ fontSize: '.7rem', marginTop: '.5rem' }}>
            Archiving hides them from active lists and blocks their sign-in, while keeping all their history. It can be undone.
          </div>
          {confirmDel && (
            <div style={{ marginTop: '.7rem', background: 'var(--red-t)', borderRadius: 11, padding: '.75rem' }}>
              <div style={{ fontSize: '.76rem', fontWeight: 800, color: 'var(--red)', marginBottom: '.4rem' }}>Permanently delete this profile?</div>
              <div className="muted" style={{ fontSize: '.72rem', marginBottom: '.6rem' }}>
                Their attendance, leave and appraisal history stays, but their profile and roles are removed and they disappear from the app. Their login must be removed separately in the Firebase console. This can’t be undone here — prefer Archive unless this record was created in error.
              </div>
              <div style={{ display: 'flex', gap: '.5rem' }}>
                <button onClick={doDelete} disabled={busy} style={{ border: 0, background: 'var(--red)', color: '#fff', borderRadius: 10, padding: '.5rem .9rem', fontWeight: 700, fontSize: '.78rem', cursor: 'pointer' }}>{busy ? 'Deleting…' : 'Delete permanently'}</button>
                <button onClick={() => setConfirmDel(false)} style={{ border: '1px solid var(--line)', background: 'var(--card)', borderRadius: 10, padding: '.5rem .9rem', fontWeight: 700, fontSize: '.78rem', color: 'var(--ink)', cursor: 'pointer' }}>Cancel</button>
              </div>
            </div>
          )}
        </div>

        {error && <div style={{ fontSize: '.76rem', color: 'var(--red)', marginBottom: '.7rem' }}>{error}</div>}
        <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>
    </div>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) { return <div style={{ marginBottom: '.7rem', flex: 1 }}><label style={{ display: 'block', fontSize: '.73rem', fontWeight: 700, color: 'var(--ink-2)', marginBottom: '.3rem' }}>{label}</label>{children}</div>; }
const inp: React.CSSProperties = { width: '100%', padding: '.58rem .7rem', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' };
function EntitlementsSection({ uid, gender }: { uid: string; gender?: 'male' | 'female' }) {
  const allTypes = useLeaveTypes();
  const types = useMemo(() => leaveTypesFor(allTypes, gender), [allTypes, gender]);
  const saved = useLeaveEntitlements(uid);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const seed: Record<string, number> = {};
    for (const t of types) seed[t.id] = saved[t.id] ?? t.days;
    setDraft(seed);
  }, [types, saved]);

  async function save() {
    setBusy(true); setOk(false);
    const map: Record<string, number> = {};
    for (const t of types) map[t.id] = Math.max(0, Number(draft[t.id]) || 0);
    try { await api.saveLeaveEntitlements(uid, map); setOk(true); setTimeout(() => setOk(false), 2500); }
    finally { setBusy(false); }
  }

  return (
    <div style={{ paddingTop: '.9rem', borderTop: '1px solid var(--line)', marginBottom: '.9rem' }}>
      <div style={{ fontWeight: 800, fontSize: '.82rem', marginBottom: '.2rem' }}>Leave allowances</div>
      <div className="muted" style={{ fontSize: '.7rem', marginBottom: '.6rem' }}>Days per year for this person. Defaults to the company allowance; change it for carry-over or an individual arrangement.</div>
      <div style={{ display: 'grid', gap: '.45rem' }}>
        {types.map((t) => (
          <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: '.6rem' }}>
            <span style={{ flex: 1, fontSize: '.82rem', fontWeight: 600 }}>{t.name}</span>
            <input type="number" min={0} value={draft[t.id] ?? t.days}
              onChange={(ev) => setDraft((d) => ({ ...d, [t.id]: Number(ev.target.value) }))}
              style={{ width: 80, padding: '.45rem .6rem', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.84rem', color: 'var(--ink)' }} />
            <span className="muted" style={{ fontSize: '.72rem', width: 34 }}>days</span>
          </div>
        ))}
      </div>
      <div style={{ marginTop: '.7rem', display: 'flex', alignItems: 'center', gap: '.6rem' }}>
        <Button variant="ghost" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save allowances'}</Button>
        {ok && <span style={{ fontSize: '.74rem', color: 'var(--green)', fontWeight: 700 }}>Saved ✓</span>}
      </div>
    </div>
  );
}

const overlay: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(10,15,34,.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 50, display: 'flex', justifyContent: 'flex-end' };
const drawer: React.CSSProperties = { width: 'min(440px, 100%)', height: '100%', background: 'var(--card)', padding: '1.3rem', overflowY: 'auto', boxShadow: '-20px 0 50px rgba(0,0,0,.2)' };
