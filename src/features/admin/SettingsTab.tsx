import { useState, type FormEvent } from 'react';
import type { AttendanceSettings } from '@/types';
import { useToday } from '@/data/useToday';
import { addDays, fmtDay } from '@/domain/dates';
import type { LeaveType } from '@/domain/leave';
import { mondayOf } from '@/domain/register';
import { DEFAULT_GRACE_DAYS } from '@/domain/run';
import { missingEaster, rulesOn } from '@/domain/schedule';
import { DEFAULT_MIN_AVAILABLE } from '@/domain/team';
import { watchSettings } from '@/domain/watchlist';
import { saveSettings } from '@/services/db';
import { useClients, useLeaveTypes, useSettingsState } from '@/services/hooks';
import { Button, Card, LoadingState } from '@/ui/components';
import { useAct } from './shared';

type Mode = 'office' | 'home' | 'off';
const DAYS: [number, string][] = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
interface Week { modes: Record<number, Mode>; start: string; end: string; late: string }
const weekOf = (s: AttendanceSettings): Week => ({
  modes: Object.fromEntries(DAYS.map(([n]) => [n, s.onsiteDays.includes(n) ? 'office' : s.wfhDays.includes(n) ? 'home' : 'off'])), start: s.workStart, end: s.workEnd, late: s.lateThreshold,
});
const daysIn = (w: Week, m: Mode) => DAYS.map(([n]) => n).filter((n) => w.modes[n] === m).sort((a, b) => a - b);
const names = (d: number[]) => DAYS.filter(([n]) => d.includes(n)).map(([, l]) => l.slice(0, 3)).join(', ') || 'no days';

export function SettingsTab() {
  const { settings, known } = useSettingsState();
  // Never edit from the built-in defaults while the real settings are still on their way.
  if (!known) return <LoadingState label="Loading settings…" />;
  return (
    <>
      <header className="adm__top"><div><h1>Settings</h1><p>The working week, holidays, leave, clients and office check</p></div></header>
      <div className="adm__stack">
        <WorkingWeek settings={settings} />
        <div className="adm__two">
          <Holidays settings={settings} />
          <div className="adm__stack"><Clients /><Office settings={settings} /><Limits settings={settings} /><Watch settings={settings} /></div>
        </div>
        <LeaveTypes />
      </div>
    </>
  );
}

function WorkingWeek({ settings }: { settings: AttendanceSettings }) {
  const today = useToday();
  const { busy, act } = useAct();
  const now = weekOf(rulesOn(today, settings));
  const next = (settings.versions ?? []).find((v) => v.from > today);
  const [draft, setDraft] = useState<Week | null>(null);
  const [from, setFrom] = useState('');
  const w = draft ?? now;
  const dirty = draft && JSON.stringify(draft) !== JSON.stringify(now);
  const start = from || addDays(mondayOf(today), 7);
  const problem = w.end <= w.start || w.late < w.start || w.late >= w.end ? 'Check the times: work must end after it starts, and the late time falls in between.'
    : !daysIn(w, 'office').length && !daysIn(w, 'home').length ? 'Keep at least one working day.' : start <= today ? 'Choose a date from tomorrow on.' : '';
  const save = async () => {
    const rules = { workStart: w.start, workEnd: w.end, lateThreshold: w.late, onsiteDays: daysIn(w, 'office'), wfhDays: daysIn(w, 'home') };
    if (await act('week', () => saveSettings({ action: 'schedule', from: start, rules }), `Saved. It starts ${fmtDay(start)}.`)) { setDraft(null); setFrom(''); }
  };
  const time = (k: 'start' | 'end' | 'late', label: string) => <label>{label}<input type="time" value={w[k]} onChange={(e) => e.target.value && setDraft({ ...w, [k]: e.target.value })} /></label>;
  return (
    <Card as="section"><h2>Working week</h2><p className="adm__muted">The same for everyone</p>
      <div className="adm__week">{DAYS.map(([n, d]) => <div key={n} className={`is-${w.modes[n]}`}><b>{d.slice(0, 3)}</b><select aria-label={d} value={w.modes[n]} onChange={(e) => setDraft({ ...w, modes: { ...w.modes, [n]: e.target.value as Mode } })}><option value="office">Office</option><option value="home">Home</option><option value="off">Off</option></select></div>)}</div>
      <div className="adm__three">{time('start', 'Work starts')}{time('end', 'Work ends')}{time('late', 'Late after')}</div>
      {dirty ? (
        <div className="adm__note">
          <label>Start using this from<input type="date" min={addDays(today, 1)} value={start} onChange={(e) => setFrom(e.target.value)} /></label>
          <p className="adm__muted">Days before then keep the old rules, so past reports don’t change.{next ? ` This replaces the change set for ${fmtDay(next.from)}.` : ''}</p>
          <p className="adm__err" role="alert">{problem}</p>
          <div className="adm__acts"><Button variant="ghost" onClick={() => setDraft(null)}>Undo</Button><Button disabled={!!problem} busy={busy === 'week'} onClick={() => void save()}>Save</Button></div>
        </div>
      ) : next && (
        <div className="adm__note"><b>A new working week starts {fmtDay(next.from)}</b>
          <p>{next.workStart} to {next.workEnd}, late after {next.lateThreshold}. Office on {names(next.onsiteDays)}{next.wfhDays.length ? `, home on ${names(next.wfhDays)}` : ''}. Until then the current rules apply.</p>
          <Button variant="ghost" busy={busy === 'drop'} onClick={() => void act('drop', () => saveSettings({ action: 'cancelSchedule' }), 'The change is cancelled.')}>Cancel the change</Button>
        </div>
      )}
    </Card>
  );
}

function Holidays({ settings }: { settings: AttendanceSettings }) {
  const today = useToday();
  const { busy, act } = useAct();
  const [date, setDate] = useState(''); const [name, setName] = useState(''); const [err, setErr] = useState('');
  const list = (settings.holidays ?? []).filter((h) => h.date > today).sort((a, b) => a.date.localeCompare(b.date));
  const easter = missingEaster(today, settings);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const bad = !date || !name.trim() ? 'Add a date and a name.' : date <= today ? 'Choose a date from tomorrow on.' : list.some((h) => h.date === date) ? 'That date is already a holiday.' : '';
    setErr(bad);
    if (!bad && await act('add', () => saveSettings({ action: 'addHoliday', date, name }), `${name.trim()} added.`)) { setDate(''); setName(''); }
  };
  return (
    <Card as="section"><h2>Public holidays</h2><p className="adm__muted">Nobody is marked absent, and leave skips them.</p>
      <ul className="adm__items">{list.map((h) => <li key={h.date}><span><b>{h.name}</b><small>{fmtDay(h.date)}{h.date.slice(0, 4) !== today.slice(0, 4) ? ` ${h.date.slice(0, 4)}` : ''}</small></span><button type="button" className="adm__link" disabled={!!busy} aria-label={`Remove ${h.name}, ${fmtDay(h.date)}`} onClick={() => void act(h.date, () => saveSettings({ action: 'removeHoliday', date: h.date }), `${h.name} removed.`)}>Remove</button></li>)}</ul>
      {!list.length && <p>No holidays coming up.</p>}
      {easter.length > 0 && (
        <div className="adm__note"><b>Easter isn’t on the list</b>
          <p>{easter.map((h) => `${h.name}, ${fmtDay(h.date)}`).join(' and ')}. Until it’s added, people are marked absent and leave suggestions miss it.</p>
          <Button variant="ghost" busy={busy === 'easter'} onClick={() => void act('easter', async () => { for (const h of easter) await saveSettings({ action: 'addHoliday', ...h }); }, `${easter.map((h) => h.name).join(' and ')} added.`)}>Add {easter.map((h) => h.name).join(' and ')}</Button>
        </div>
      )}
      <form noValidate className="adm__add2" onSubmit={(e) => void add(e)}><label>Date<input type="date" min={addDays(today, 1)} value={date} onChange={(e) => setDate(e.target.value)} /></label><label>Name<input value={name} maxLength={60} placeholder="e.g. Eid al-Fitr" onChange={(e) => setName(e.target.value)} /></label><Button type="submit" variant="ghost" busy={busy === 'add'}>Add<span className="adm__sr"> holiday</span></Button></form>
      <p className="adm__err" role="alert">{err}</p>
    </Card>
  );
}

function Clients() {
  const clients = useClients();
  const { busy, act } = useAct();
  const [name, setName] = useState('');
  const add = async (e: FormEvent) => { e.preventDefault(); if (name.trim() && await act('add', () => saveSettings({ action: 'addClient', name }), `${name.trim()} added.`)) setName(''); };
  return (
    <Card as="section"><h2>Client sites</h2><p className="adm__muted">What staff can choose when they work at a client.</p>
      <ul className="adm__items">{clients.map((c) => <li key={c}><b>{c}</b><button type="button" className="adm__link" disabled={!!busy} aria-label={`Remove ${c}`} onClick={() => void act(c, () => saveSettings({ action: 'removeClient', name: c }), `${c} removed. Past days keep it.`)}>Remove</button></li>)}</ul>
      <form className="adm__add" onSubmit={(e) => void add(e)}><input aria-label="Client name" placeholder="Client name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" variant="ghost" busy={busy === 'add'}>Add<span className="adm__sr"> client</span></Button></form>
    </Card>
  );
}

function Office({ settings }: { settings: AttendanceSettings }) {
  const { busy, act } = useAct();
  const g = settings.geofence ?? { enabled: false, lat: 0, lng: 0, radiusM: 150, label: '' };
  const [draft, setDraft] = useState<typeof g | null>(null);
  const [err, setErr] = useState(''); const [locating, setLocating] = useState(false);
  const d = draft ?? g; const set = (p: Partial<typeof g>) => { setErr(''); setDraft({ ...d, ...p }); };
  const placed = !!d.lat || !!d.lng;
  const here = async () => {
    setLocating(true); setErr('');
    try { const { getPosition } = await import('@/domain/geo'); const p = await getPosition(); setDraft({ ...d, lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }); } catch { setErr('We couldn’t read your location. Allow location access and try again at the office.'); } finally { setLocating(false); }
  };
  return (
    <Card as="section"><h2>Office check</h2>
      <label className="adm__opt"><input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><span><b>Office clock-in only at the office</b><small>Home and client days aren’t checked.</small></span></label>
      {d.enabled && <>
        {placed ? (
          <><svg className="adm__map" viewBox="0 0 200 120" role="img" aria-label={`Circle of ${d.radiusM} metres around the office`}><path d="M0 88H200M62 0V120M150 0V120M0 30H200" /><circle cx="100" cy="60" r={12 + (Math.min(500, d.radiusM) / 500) * 44} /><rect x="94" y="54" width="12" height="12" /></svg>
            <label>Within {d.radiusM} metres of {d.label || 'the office'}<input type="range" min={50} max={500} step={10} value={d.radiusM} onChange={(e) => set({ radiusM: Number(e.target.value) })} /></label></>
        ) : <p className="adm__gap">First tell ACED where the office is. Stand in the office and use the button below.</p>}
        <Button variant="ghost" busy={locating} onClick={() => void here()}>{placed ? 'Move the office to where I am now' : 'The office is where I am now'}</Button>
        <details><summary>Set it by hand</summary><div className="adm__fields">
          <label>Office name<input value={d.label ?? ''} maxLength={60} onChange={(e) => set({ label: e.target.value })} /></label>
          <label>Latitude<input type="number" step="0.000001" value={d.lat || ''} onChange={(e) => set({ lat: Number(e.target.value) })} /></label><label>Longitude<input type="number" step="0.000001" value={d.lng || ''} onChange={(e) => set({ lng: Number(e.target.value) })} /></label>
        </div></details>
      </>}
      <p className="adm__err" role="alert">{err}</p>
      {draft && <div className="adm__acts"><Button variant="ghost" onClick={() => setDraft(null)}>Undo</Button><Button disabled={d.enabled && !placed} busy={busy === 'geo'} onClick={async () => { if (await act('geo', () => saveSettings({ action: 'geofence', ...d, radiusM: Math.max(50, Math.min(500, d.radiusM)) }), 'Saved.')) setDraft(null); }}>Save</Button></div>}
    </Card>
  );
}

function Limits({ settings }: { settings: AttendanceSettings }) {
  const { busy, act } = useAct();
  const saved = { graceDays: settings.graceDays ?? DEFAULT_GRACE_DAYS, minAvailablePct: settings.minAvailablePct ?? DEFAULT_MIN_AVAILABLE };
  const [draft, setDraft] = useState<typeof saved | null>(null);
  const d = draft ?? saved; const n = (v: string, hi: number) => Math.max(0, Math.min(hi, Math.round(Number(v)) || 0));
  return (
    <Card as="section"><h2>Runs and team cover</h2>
      <div className="adm__fields adm__gap">
        <label>Late days a month that don’t end an on-time run<input type="number" min={0} max={10} value={d.graceDays} onChange={(e) => setDraft({ ...d, graceDays: n(e.target.value, 10) })} /></label>
        <label>Warn a manager when fewer than this share of the team is available, in percent<input type="number" min={0} max={100} value={d.minAvailablePct} onChange={(e) => setDraft({ ...d, minAvailablePct: n(e.target.value, 100) })} /></label>
      </div>
      {draft && <div className="adm__acts"><Button variant="ghost" onClick={() => setDraft(null)}>Undo</Button><Button busy={busy === 'lim'} onClick={async () => { if (await act('lim', () => saveSettings({ action: 'limits', ...d }), 'Saved.')) setDraft(null); }}>Save</Button></div>}
    </Card>
  );
}

const WATCH_FIELDS = [
  ['lateWeekdays', 'Often late: late on this many of the same weekday in 5 weeks', 2, 5],
  ['longDayHours', 'Long days: more than this many hours on site', 8, 16],
  ['longDays', 'Long days: on this many days in one week', 2, 7],
  ['sameDeviceMin', 'One phone: two people clocking in within this many minutes', 1, 60],
  ['lateSyncMin', 'No signal: a clock that reaches us more than this many minutes late', 5, 720],
] as const;
/** The thresholds behind HR's watchlist. Admin sets them; only HR sees the flags. */
function Watch({ settings }: { settings: AttendanceSettings }) {
  const { busy, act } = useAct();
  const saved = watchSettings(settings.watchlist);
  const [draft, setDraft] = useState<typeof saved | null>(null);
  const d = draft ?? saved;
  return (
    <Card as="section"><h2>Watchlist rules</h2><p className="adm__muted">When HR’s watchlist raises a flag. Only HR sees the flags.</p>
      <div className="adm__fields adm__gap">
        {WATCH_FIELDS.map(([k, label, lo, hi]) => <label key={k}>{label}<input type="number" min={lo} max={hi} value={d[k]} onChange={(e) => setDraft({ ...d, [k]: Math.max(lo, Math.min(hi, Math.round(Number(e.target.value)) || lo)) })} /></label>)}
      </div>
      {draft && <div className="adm__acts"><Button variant="ghost" onClick={() => setDraft(null)}>Undo</Button><Button busy={busy === 'watch'} onClick={async () => { if (await act('watch', () => saveSettings({ action: 'watchlist', ...d }), 'Saved.')) setDraft(null); }}>Save</Button></div>}
    </Card>
  );
}

function LeaveTypes() {
  const types = useLeaveTypes();
  const { busy, act } = useAct();
  const [name, setName] = useState('');
  const add = async (e: FormEvent) => { e.preventDefault(); if (name.trim() && await act('add', () => saveSettings({ action: 'saveLeaveType', type: { name, days: 5 } }), `${name.trim()} added with 5 days a year. Change it in the list.`)) setName(''); };
  return (
    <Card as="section"><h2>Leave types</h2><p className="adm__muted">Days a year for everyone. Change one person’s days from the People screen.</p>
      <ul className="adm__types">{types.map((t) => <TypeRow key={`${t.id}${t.days}${t.appliesTo}${t.singleStage}`} t={t} busy={!!busy} save={(p) => act(t.id, () => saveSettings({ action: 'saveLeaveType', type: { ...t, ...p } }), `${t.name} leave saved.`)}
        remove={t.id === 'annual' || types.length < 2 ? undefined : () => act(t.id, () => saveSettings({ action: 'removeLeaveType', id: t.id }), `${t.name} leave removed. Past requests keep it.`)} />)}</ul>
      <form className="adm__add" onSubmit={(e) => void add(e)}><input aria-label="New leave type" placeholder="New leave type" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" variant="ghost" busy={busy === 'add'}>Add<span className="adm__sr"> leave type</span></Button></form>
    </Card>
  );
}

/** Keyed by its saved values, so a saved change (or someone else's) refreshes the row. Days save when you leave the box. */
function TypeRow({ t, busy, save, remove }: { t: LeaveType; busy: boolean; save: (p: Partial<LeaveType>) => Promise<boolean>; remove?: () => Promise<boolean> }) {
  const [days, setDays] = useState(String(t.days));
  const [sure, setSure] = useState(false);
  const commit = async () => { const n = Math.max(0, Math.min(365, Math.round(Number(days)))); if (!days || Number.isNaN(n)) setDays(String(t.days)); else if (n !== t.days && !(await save({ days: n }))) setDays(String(t.days)); };
  return (
    <li><b>{t.name}</b>
      <label>Days<input type="number" min={0} max={365} aria-label={`${t.name}, days a year`} value={days} onChange={(e) => setDays(e.target.value)} onBlur={() => void commit()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
      <label>For<select aria-label={`Who ${t.name} leave is for`} disabled={busy} value={t.appliesTo ?? 'all'} onChange={(e) => void save({ appliesTo: e.target.value as LeaveType['appliesTo'] })}><option value="all">Everyone</option><option value="female">Women</option><option value="male">Men</option></select></label>
      <label>Approval<select aria-label={`${t.name} leave approval`} disabled={busy} value={t.singleStage ? 'one' : 'two'} onChange={(e) => void save({ singleStage: e.target.value === 'one' })}><option value="two">Manager, then HR</option><option value="one">One step</option></select></label>
      {remove && (sure
        ? <span className="adm__acts"><Button variant="danger" busy={busy} onClick={() => void remove()}>Remove {t.name}</Button><Button variant="ghost" onClick={() => setSure(false)}>Keep</Button></span>
        : <button type="button" className="adm__link" onClick={() => setSure(true)}>Remove<span className="adm__sr"> {t.name} leave</span></button>)}
    </li>
  );
}
