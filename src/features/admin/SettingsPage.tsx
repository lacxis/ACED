import { useEffect, useState, type CSSProperties } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Card, Button } from '@/components/ui';
import { canConfigure } from '@/domain/permissions';
import { useSettings, useLeaveTypes, useClients } from '@/services/hooks';
import * as api from '@/services/db';
import type { AttendanceSettings } from '@/types';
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
    return <div><div style={{ fontWeight: 800, fontSize: '1.3rem' }}>Settings</div><p className="muted" style={{ fontSize: '.85rem', marginTop: '.4rem' }}>Only administrators can change system settings.</p></div>;
  }
  return (
    <>
      <div style={{ marginBottom: '1.05rem' }}>
        <div style={{ fontWeight: 800, fontSize: '1.3rem', letterSpacing: '-.02em' }}>System settings</div>
        <div style={{ color: 'var(--ink-2)', fontSize: '.8rem', marginTop: 3 }}>The working week, leave entitlements and client list for everyone.</div>
      </div>
      <ScheduleSettings />
      <div style={{ height: '1.05rem' }} />
      <LeaveSettings />
      <div style={{ height: '1.05rem' }} />
      <ClientSettings />
    </>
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

function LeaveSettings() {
  const types = useLeaveTypes();
  const [draft, setDraft] = useState<LeaveType[]>(types);
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  useEffect(() => setDraft(types), [types]);

  const update = (i: number, patch: Partial<LeaveType>) => setDraft((d) => d.map((t, idx) => idx === i ? { ...t, ...patch } : t));
  const remove = (i: number) => setDraft((d) => d.filter((_, idx) => idx !== i));
  const add = () => setDraft((d) => [...d, { id: `type-${d.length + 1}`, name: '', days: 0 }]);

  async function save() {
    setBusy(true); setError(''); setSaved(false);
    const clean = draft.filter((t) => t.name.trim()).map((t) => ({ id: slug(t.name) || t.id, name: t.name.trim(), days: Math.max(0, Number(t.days) || 0) }));
    if (!clean.length) { setError('Keep at least one leave type.'); setBusy(false); return; }
    try { await api.saveLeaveTypes(clean); setSaved(true); setTimeout(() => setSaved(false), 2500); }
    catch { setError('Could not save. Try again.'); } finally { setBusy(false); }
  }

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: '.96rem', marginBottom: '.3rem' }}>Leave entitlements</div>
      <div className="muted" style={{ fontSize: '.74rem', marginBottom: '.8rem' }}>Annual allowance (in working days) for each leave type.</div>
      <div style={{ display: 'grid', gap: '.5rem' }}>
        {draft.map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}>
            <input value={t.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="Leave type" style={{ ...inp, flex: 1 }} />
            <input type="number" min={0} value={t.days} onChange={(e) => update(i, { days: Number(e.target.value) })} style={{ ...inp, width: 84 }} />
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
