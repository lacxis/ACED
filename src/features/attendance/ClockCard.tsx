import { useState, type CSSProperties } from 'react';
import type { WorkLocation, AttendanceSettings } from '@/types';
import { businessDate, businessTime, fmt12, durationLabel } from '@/domain/time';
import { scheduledLocation, isWfhDay, isWorkingDay } from '@/domain/schedule';
import { deriveStatus, STATUS_LABEL } from '@/domain/attendance';
import { useRecord, useSettings, useClients } from '@/services/hooks';
import * as api from '@/services/db';
import { IconPin, IconHome, IconBrief, IconCheck } from '@/lib/icons';

const LOC: { id: WorkLocation; label: string; Icon: typeof IconPin }[] = [
  { id: 'office', label: 'Office', Icon: IconPin },
  { id: 'home', label: 'Work from home', Icon: IconHome },
  { id: 'client_site', label: 'Client site', Icon: IconBrief },
];

/** Working days between two YYYY-MM-DD dates (inclusive). */
function workingDaysInRange(from: string, to: string, s: AttendanceSettings): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  let guard = 0;
  while (cur <= end && guard++ < 366) {
    const ds = cur.toISOString().slice(0, 10);
    if (isWorkingDay(ds, s)) out.push(ds);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export function ClockCard({ uid }: { uid: string }) {
  const settings = useSettings();
  const clients = useClients();
  const today = businessDate();
  const { rec, loading } = useRecord(uid, today);

  const scheduled = scheduledLocation(today, settings);
  const [picked, setPicked] = useState<WorkLocation | null>(null);
  const chosen = picked ?? scheduled;
  const [client, setClient] = useState('');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const workingToday = isWorkingDay(today, settings);

  const status = deriveStatus(rec, today, settings, { dayEnded: false });
  const clockedIn = !!rec?.clockIn && !rec?.clockOut;
  const done = !!rec?.clockOut;

  async function run(fn: () => Promise<void>, failMsg: string) {
    setBusy(true); setError('');
    try { await fn(); } catch { setError(failMsg); } finally { setBusy(false); }
  }
  const doClockIn = () => run(() => api.clockIn(uid, today, businessTime(), 'office'), 'Could not clock in. Try again.');
  const doClockOut = () => run(() => api.clockOut(uid, today, businessTime()), 'Could not clock out. Try again.');
  const doWfh = () => run(() => api.confirmWfh(uid, today), 'Could not confirm. Try again.');
  async function doClient() {
    setError(''); setOkMsg('');
    if (!client.trim()) { setError('Enter the client name.'); return; }
    if (from > to) { setError('The end date is before the start date.'); return; }
    const dates = workingDaysInRange(from, to, settings);
    if (!dates.length) { setError('That range has no working days.'); return; }
    setBusy(true);
    try {
      await api.declareClient(uid, dates, client.trim());
      setOkMsg(`Recorded ${dates.length} day${dates.length > 1 ? 's' : ''} at ${client.trim()}.`);
    } catch { setError('Could not record client work. Try again.'); }
    finally { setBusy(false); }
  }

  // ---- header ----
  const header = (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '.6rem', flexWrap: 'wrap' }}>
      <div style={{ fontSize: '.72rem', fontWeight: 800, letterSpacing: '.08em', color: 'rgba(255,255,255,.7)' }}>
        {!workingToday ? 'NON-WORKING DAY' : isWfhDay(today, settings) ? 'WORK-FROM-HOME DAY' : 'OFFICE DAY'} · {today}
      </div>
      <div style={{ marginLeft: 'auto', fontSize: '.74rem', fontWeight: 700, background: 'rgba(255,255,255,.14)', borderRadius: 20, padding: '.24rem .7rem' }}>
        {STATUS_LABEL[status]}
      </div>
    </div>
  );

  // ---- already recorded ----
  let body;
  if (loading) {
    body = <Line big="…" small="Loading your day" />;
  } else if (rec?.declared && rec.workLocation === 'home') {
    body = <Confirmed label="Working from home" sub="Marked present for today — no clock-out needed." />;
  } else if (rec?.declared && rec.workLocation === 'client_site') {
    body = <Confirmed label={`At ${rec.clientRef?.clientId ?? 'a client'}`} sub="Recorded as working — no clock-out needed." />;
  } else if (done) {
    body = (
      <Row
        big={durationLabel(rec!.clockIn, rec!.clockOut)}
        small={`Worked ${fmt12(rec!.clockIn)} – ${fmt12(rec!.clockOut)}`}
        action={<div style={{ display: 'flex', alignItems: 'center', gap: '.5rem', fontWeight: 700 }}><IconCheck size={18} /> Done for today</div>}
      />
    );
  } else if (clockedIn) {
    body = (
      <Row big={fmt12(rec!.clockIn)} small="Clocked in — have a good day"
        action={<button onClick={doClockOut} disabled={busy} style={bigBtn}>{busy ? '…' : 'Clock Out'}</button>} />
    );
  } else if (!workingToday) {
    body = <Confirmed label="Rest day" sub="No attendance to record today — enjoy your day off." />;
  } else {
    // nothing recorded yet — choose how to record today
    body = (
      <>
        <div style={{ fontSize: '.78rem', color: 'rgba(255,255,255,.75)', margin: '1rem 0 .5rem' }}>How are you working today?</div>
        <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
          {LOC.map(({ id, label, Icon }) => (
            <button key={id} onClick={() => setPicked(id)} style={pill(chosen === id)}><Icon size={16} />{label}</button>
          ))}
        </div>

        {chosen === 'client_site' && (
          <div style={{ marginTop: '.8rem', display: 'grid', gap: '.5rem' }}>
            <input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Which client?" style={field} list="clock-clients" />
            {clients.length > 0 && <datalist id="clock-clients">{clients.map((c) => <option key={c} value={c} />)}</datalist>}
            <div style={{ display: 'flex', gap: '.5rem' }}>
              <label style={{ flex: 1 }}><span style={fieldLbl}>From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={field} /></label>
              <label style={{ flex: 1 }}><span style={fieldLbl}>To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={field} /></label>
            </div>
            <div style={{ fontSize: '.72rem', color: 'rgba(255,255,255,.65)' }}>For a single day, leave both dates as today.</div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginTop: '1.2rem', flexWrap: 'wrap' }}>
          <div>
            <div className="tnum" style={{ fontSize: '2.1rem', fontWeight: 800, letterSpacing: '-.02em' }}>{fmt12(businessTime())}</div>
            <div style={{ fontSize: '.74rem', color: 'rgba(255,255,255,.7)' }}>Current time (Lagos)</div>
          </div>
          <div style={{ marginLeft: 'auto' }}>
            {chosen === 'office' && <button onClick={doClockIn} disabled={busy} style={bigBtn}>{busy ? '…' : 'Clock In'}</button>}
            {chosen === 'home' && <button onClick={doWfh} disabled={busy} style={bigBtn}>{busy ? '…' : 'Confirm WFH'}</button>}
            {chosen === 'client_site' && <button onClick={doClient} disabled={busy} style={bigBtn}>{busy ? '…' : 'Confirm'}</button>}
          </div>
        </div>
      </>
    );
  }

  return (
    <div style={{ borderRadius: 24, background: 'linear-gradient(120deg,var(--navy),var(--navy-2))', color: '#fff', padding: '1.6rem', boxShadow: '0 18px 44px rgba(11,27,77,.26)' }}>
      {header}
      {body}
      {error && <div style={{ marginTop: '.8rem', fontSize: '.76rem', color: '#ffd5c2' }}>{error}</div>}
      {okMsg && <div style={{ marginTop: '.8rem', fontSize: '.78rem', color: '#bff0c8', fontWeight: 700 }}>{okMsg}</div>}
    </div>
  );
}

function Row({ big, small, action }: { big: string; small: string; action: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1.2rem', marginTop: '1.3rem', flexWrap: 'wrap' }}>
      <div>
        <div className="tnum" style={{ fontSize: '2.4rem', fontWeight: 800, letterSpacing: '-.02em' }}>{big}</div>
        <div style={{ fontSize: '.74rem', color: 'rgba(255,255,255,.7)' }}>{small}</div>
      </div>
      <div style={{ marginLeft: 'auto' }}>{action}</div>
    </div>
  );
}
function Line({ big, small }: { big: string; small: string }) {
  return <div style={{ marginTop: '1.3rem' }}><div className="tnum" style={{ fontSize: '2rem', fontWeight: 800 }}>{big}</div><div style={{ fontSize: '.74rem', color: 'rgba(255,255,255,.7)' }}>{small}</div></div>;
}
function Confirmed({ label, sub }: { label: string; sub: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '.9rem', marginTop: '1.3rem' }}>
      <div style={{ width: 46, height: 46, borderRadius: 14, background: 'rgba(255,255,255,.16)', display: 'grid', placeItems: 'center' }}><IconCheck size={24} /></div>
      <div><div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{label}</div><div style={{ fontSize: '.78rem', color: 'rgba(255,255,255,.72)' }}>{sub}</div></div>
    </div>
  );
}

const pill = (on: boolean): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: '.4rem', fontWeight: 700, fontSize: '.78rem',
  padding: '.55rem .85rem', borderRadius: 13, cursor: 'pointer',
  background: on ? '#fff' : 'rgba(255,255,255,.1)', color: on ? 'var(--navy)' : '#fff',
  border: '1px solid rgba(255,255,255,.2)',
});
const bigBtn: CSSProperties = {
  background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff',
  fontWeight: 700, fontSize: '.95rem', border: 0, borderRadius: 14, padding: '.85rem 2rem',
  boxShadow: '0 8px 20px rgba(240,122,26,.4)', cursor: 'pointer',
};
const field: CSSProperties = {
  width: '100%', padding: '.6rem .8rem', borderRadius: 11, border: '1px solid rgba(255,255,255,.25)',
  background: 'rgba(255,255,255,.12)', color: '#fff', fontFamily: 'inherit', fontSize: '.84rem',
};
const fieldLbl: CSSProperties = { display: 'block', fontSize: '.68rem', fontWeight: 700, color: 'rgba(255,255,255,.7)', marginBottom: '.25rem' };
