import { useState, useEffect, type CSSProperties } from 'react';
import type { WorkLocation, AttendanceSettings, Employee, EarlyOut } from '@/types';
import { businessDate, businessTime, fmt12, fmt12s, durationLabel, nowParts, hmToMinutes } from '@/domain/time';
import { scheduledLocation, isWfhDay, isWorkingDay, isHoliday, holidayName } from '@/domain/schedule';
import { deriveStatus, STATUS_LABEL } from '@/domain/attendance';
import { approvedLeaveDates } from '@/domain/reports';
import { useRecord, useSettingsState, useClients, useMyEarlyOut, useMyLeaves } from '@/services/hooks';
import * as api from '@/services/db';
import { notifyApprovers } from '@/services/notify';
import { getPosition, evaluateGeofence, type Position } from '@/domain/geo';
import { ServerError } from '@/services/api';
import { QUEUED, hasPendingClock, queueClock, retryQueuedClock, subscribeClockQueue, type Outcome } from '@/data/clockQueue';
import { useConnection } from '@/data/connection';
import { readToday, saveToday } from '@/data/offlineCache';
import { IconPin, IconHome, IconBrief, IconCheck } from '@/lib/icons';

const LOC: { id: WorkLocation; label: string; Icon: typeof IconPin }[] = [
  { id: 'office', label: 'Office', Icon: IconPin },
  { id: 'home', label: 'Work from home', Icon: IconHome },
  { id: 'client_site', label: 'Client site', Icon: IconBrief },
];

function workingDaysInRange(from: string, to: string, s: AttendanceSettings): string[] {
  const out: string[] = [];
  const cur = new Date(`${from}T12:00:00Z`); const end = new Date(`${to}T12:00:00Z`);
  let g = 0;
  while (cur <= end && g++ < 366) {
    const ds = cur.toISOString().slice(0, 10);
    if (isWorkingDay(ds, s)) out.push(ds);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}
const isOffline = (e: unknown) => e instanceof ServerError && e.code === 'offline';
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
/** How long to wait for today's record before using the copy on this device. */
const RECORD_WAIT_MS = 3000;
const QUEUED_TEXTS = new Set<string>(Object.values(QUEUED));
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const mmss = (secs: number) => `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;

/** Live workday timeline: start → late → end, with a filled bar and a moving marker. */
function Timeline({ settings, nowMin, clockInMin }: { settings: AttendanceSettings; nowMin: number; clockInMin: number | null }) {
  const start = hmToMinutes(settings.workStart), late = hmToMinutes(settings.lateThreshold), end = hmToMinutes(settings.workEnd);
  const span = Math.max(end - start, 1);
  const fillTo = clamp((Math.min(nowMin, end) - start) / span);
  const lateAt = clamp((late - start) / span);
  const onTime = (clockInMin ?? nowMin) <= late;
  const fill = onTime ? 'linear-gradient(90deg,#34d399,#10b981)' : 'linear-gradient(90deg,#f6b73c,#f07a1a)';
  return (
    <div style={{ marginTop: '1rem' }}>
      <div style={{ position: 'relative', height: 8, borderRadius: 20, background: 'rgba(255,255,255,.15)' }}>
        <div style={{ position: 'absolute', inset: 0, width: `${fillTo * 100}%`, background: fill, borderRadius: 20, transition: 'width .6s ease' }} />
        {/* late marker */}
        <div style={{ position: 'absolute', top: -3, left: `${lateAt * 100}%`, width: 2, height: 14, background: 'rgba(255,255,255,.55)' }} />
        {/* live dot */}
        <div style={{ position: 'absolute', top: '50%', left: `${fillTo * 100}%`, width: 14, height: 14, marginLeft: -7, marginTop: -7, borderRadius: '50%', background: '#fff', boxShadow: '0 0 0 3px rgba(255,255,255,.3)', transition: 'left .6s ease' }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '.45rem', fontSize: '.66rem', color: 'rgba(255,255,255,.7)', fontWeight: 700 }}>
        <span>{fmt12(settings.workStart)} start</span>
        <span style={{ color: onTime ? 'rgba(255,255,255,.7)' : '#ffd79a' }}>{fmt12(settings.lateThreshold)} late</span>
        <span>{fmt12(settings.workEnd)} end</span>
      </div>
    </div>
  );
}

export function ClockCard({ me, staff }: { me: Employee; staff: Employee[] }) {
  const uid = me.uid;
  const { settings, known: settingsKnown } = useSettingsState();
  const clients = useClients();
  const today = businessDate();
  const liveRec = useRecord(uid, today);
  const connection = useConnection();
  // Keep today's record on the device; offline, before the database answers, show that copy
  // (nothing cached: show Clock In — the queue and the server handle a duplicate).
  useEffect(() => { if (!liveRec.loading) saveToday(uid, today, liveRec.rec); }, [uid, today, liveRec.loading, liveRec.rec]);
  // An open app whose connection goes silent still counts as online for minutes: stop waiting after 3 s.
  const [noAnswer, setNoAnswer] = useState(false);
  useEffect(() => {
    setNoAnswer(false);
    if (!liveRec.loading) return;
    const t = setTimeout(() => setNoAnswer(true), RECORD_WAIT_MS);
    return () => clearTimeout(t);
  }, [uid, today, liveRec.loading]);
  const offlineStart = liveRec.loading && (connection === 'offline' || noAnswer);
  const rec = offlineStart ? readToday(uid, today)?.rec ?? null : liveRec.rec;
  const loading = liveRec.loading && !offlineStart;
  const earlyOut = useMyEarlyOut(uid, today);
  const { leaves } = useMyLeaves(uid);
  const onLeave = approvedLeaveDates(leaves, today, today, settings).has(today);

  const [now, setNow] = useState(nowParts());
  useEffect(() => { const t = setInterval(() => setNow(nowParts()), 1000); return () => clearInterval(t); }, []);

  const scheduled = scheduledLocation(today, settings);
  const [picked, setPicked] = useState<WorkLocation | null>(null);
  const chosen = picked ?? scheduled;
  const [client, setClient] = useState('');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  // Clocks saved on this device while offline: show that they're waiting, and a tap re-sends them.
  const [queued, setQueued] = useState({ in: false, out: false });
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void Promise.all([hasPendingClock(uid, 'in'), hasPendingClock(uid, 'out')])
        .then(([i, o]) => { if (live) setQueued({ in: i, out: o }); });
      setOkMsg((m) => (QUEUED_TEXTS.has(m) ? '' : m)); // the queue changed: an old "saved" line no longer holds
    };
    refresh();
    const unsub = subscribeClockQueue(refresh);
    return () => { live = false; unsub(); };
  }, [uid]);
  // "Saved, will be sent" is shown from the queue state itself (so it goes when the queue is sent), never as okMsg.
  const show = (o: Outcome) => (o.tone === 'error' ? setError(o.msg) : QUEUED_TEXTS.has(o.msg) ? undefined : setOkMsg(o.msg));
  const queuedMsg = queued.in ? QUEUED.in : queued.out ? QUEUED.out : '';

  const workingToday = isWorkingDay(today, settings);
  const holToday = isHoliday(today, settings) ? holidayName(today, settings) : undefined;
  const status = deriveStatus(rec, today, settings, { dayEnded: false });
  const clockedIn = !!rec?.clockIn && !rec?.clockOut;
  const done = !!rec?.clockOut;
  const nowMin = now.sod / 60;
  const lateMin = hmToMinutes(settings.lateThreshold);
  const untilLate = lateMin * 60 - now.sod; // seconds
  // Clock-out is blocked before close of work unless an early-out was approved.
  const beforeClose = nowMin < hmToMinutes(settings.workEnd);
  const earlyApproved = earlyOut?.status === 'approved';
  const canClockOut = !beforeClose || earlyApproved;

  async function wrap(fn: () => Promise<void>, fail: string) {
    setBusy(true); setError(''); setOkMsg('');
    try { await fn(); } catch { setError(fail); } finally { setBusy(false); }
  }
  async function doClockIn() {
    setBusy(true); setError(''); setOkMsg('');
    let position: Position | undefined;
    try {
      if (await hasPendingClock(uid, 'in')) { show(await retryQueuedClock(uid, 'in')); return; }
      const gf = settings.geofence;
      if (gf?.enabled) {
        let pos;
        try { pos = await getPosition(); }
        catch {
          setError('Location is required to clock in at the office. Please allow location access in your browser and try again.');
          setBusy(false); return;
        }
        position = pos;
        const { within, distance } = evaluateGeofence(pos, gf);
        if (!within) {
          setError(`You appear to be about ${distance} m from ${gf.label || 'the office'} (limit ${gf.radiusM} m). Office clock-in is only allowed on site.`);
          setBusy(false); return;
        }
      } else if (!settingsKnown) {
        // Settings never loaded on this device: the geofence may be on, so send a position if one can be had.
        try { position = await getPosition(); } catch { /* the server decides */ }
      }
      if (browserOffline()) { show(await queueClock(uid, 'in', { location: 'office', ...(position ? { position } : {}) })); return; }
      await api.clockIn(uid, today, businessTime(), 'office', undefined, position);
    } catch (e) {
      if (!isOffline(e)) { setError('Could not clock in. Try again.'); return; }
      show(await queueClock(uid, 'in', { location: 'office', ...(position ? { position } : {}) }));
    } finally { setBusy(false); }
  }
  const doClockOut = () => wrap(async () => {
    if (await hasPendingClock(uid, 'out')) { show(await retryQueuedClock(uid, 'out')); return; }
    if (browserOffline()) { show(await queueClock(uid, 'out', {})); return; }
    try { await api.clockOut(uid, today, businessTime()); }
    catch (e) {
      if (!isOffline(e)) throw e;
      show(await queueClock(uid, 'out', {}));
    }
  }, 'Could not clock out. Try again.');
  const doWfh = () => wrap(() => api.confirmWfh(uid, today), 'Could not confirm. Try again.');
  function doClient() {
    setError(''); setOkMsg('');
    if (!client.trim()) { setError('Enter the client name.'); return; }
    if (from > to) { setError('The end date is before the start date.'); return; }
    const dates = workingDaysInRange(from, to, settings);
    if (!dates.length) { setError('That range has no working days.'); return; }
    wrap(async () => {
      await api.declareClient(uid, dates, client.trim());
      setOkMsg(`Recorded ${dates.length} day${dates.length > 1 ? 's' : ''} at ${client.trim()}.`);
    }, 'Could not record client work. Try again.');
  }

  const header = (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '.6rem', flexWrap: 'wrap' }}>
      <div style={{ fontSize: '.72rem', fontWeight: 800, letterSpacing: '.08em', color: 'rgba(255,255,255,.7)' }}>
        {onLeave ? 'ON LEAVE' : holToday ? 'PUBLIC HOLIDAY' : !workingToday ? 'NON-WORKING DAY' : isWfhDay(today, settings) ? 'WORK-FROM-HOME DAY' : 'OFFICE DAY'} · {today}
      </div>
      <div style={{ marginLeft: 'auto', fontSize: '.74rem', fontWeight: 700, background: 'rgba(255,255,255,.14)', borderRadius: 20, padding: '.24rem .7rem' }}>
        {STATUS_LABEL[status]}
      </div>
    </div>
  );

  // The big live clock, shown whenever there's timing to see.
  const showClock = workingToday && !onLeave && !(rec?.declared);
  const liveClock = showClock && (
    <div style={{ textAlign: 'center', marginTop: '1.1rem' }}>
      <div className="tnum" style={{ fontSize: '2.9rem', fontWeight: 800, letterSpacing: '-.02em', lineHeight: 1 }}>{fmt12s(now.hms)}</div>
      <div style={{ fontSize: '.78rem', color: 'rgba(255,255,255,.72)', marginTop: '.35rem' }}>
        {done ? `Worked ${fmt12(rec!.clockIn)} – ${fmt12(rec!.clockOut)} · ${durationLabel(rec!.clockIn, rec!.clockOut)}`
          : clockedIn ? <>Clocked in at {fmt12(rec!.clockIn)} · <b style={{ color: '#fff' }}>{durationLabel(rec!.clockIn, now.hms.slice(0, 5))} on the clock</b></>
          : untilLate > 0 ? <>On time until {fmt12(settings.lateThreshold)} · <b style={{ color: '#9ff0b4' }}>{mmss(untilLate)}</b> left</>
          : <span style={{ color: '#ffd79a' }}>After {fmt12(settings.lateThreshold)} — clocking in now counts as late</span>}
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (loading) {
    body = <div style={{ marginTop: '1.3rem', color: 'rgba(255,255,255,.7)' }}>Loading your day…</div>;
  } else if (onLeave) {
    body = <Confirmed label="On approved leave" sub="Enjoy your time off — there's nothing to clock in today." />;
  } else if (rec?.declared && rec.workLocation === 'home') {
    body = <Confirmed label="Working from home" sub="Marked present for today — no clock-out needed." />;
  } else if (rec?.declared && rec.workLocation === 'client_site') {
    body = <Confirmed label={`At ${rec.clientRef?.clientId ?? 'a client'}`} sub="Recorded as working — no clock-out needed." />;
  } else if (done) {
    body = <><Timeline settings={settings} nowMin={nowMin} clockInMin={hmToMinutes(rec!.clockIn!)} /><div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.3rem' }}><div style={{ display: 'flex', alignItems: 'center', gap: '.5rem', fontWeight: 700 }}><IconCheck size={18} /> Done for today</div></div></>;
  } else if (clockedIn) {
    body = (
      <>
        <Timeline settings={settings} nowMin={nowMin} clockInMin={hmToMinutes(rec!.clockIn!)} />
        {canClockOut ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: '1.4rem', gap: '.6rem' }}>
            {earlyApproved && beforeClose && <div style={{ fontSize: '.74rem', color: '#9ff0b4', fontWeight: 700 }}>Early clock-out approved — you’re cleared to leave.</div>}
            <button onClick={doClockOut} disabled={busy} className="pulse-out" style={circleBtn('out')}>{busy ? '…' : 'Clock Out'}</button>
          </div>
        ) : (
          <EarlyOutGate me={me} staff={staff} uid={uid} date={today} req={earlyOut} workEnd={settings.workEnd} />
        )}
      </>
    );
  } else if (holToday) {
    body = <Confirmed label={holToday} sub="Public holiday — no attendance to record today." />;
  } else if (!workingToday) {
    body = <Confirmed label="Rest day" sub="No attendance to record today — enjoy your day off." />;
  } else {
    body = (
      <>
        <div style={{ fontSize: '.78rem', color: 'rgba(255,255,255,.75)', margin: '1.1rem 0 .5rem' }}>How are you working today?</div>
        <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
          {LOC.map(({ id, label, Icon }) => (
            <button key={id} onClick={() => setPicked(id)} style={pill(chosen === id)}><Icon size={16} />{label}</button>
          ))}
        </div>
        {chosen === 'office' && <Timeline settings={settings} nowMin={nowMin} clockInMin={null} />}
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
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.4rem' }}>
          {chosen === 'office' && <button onClick={doClockIn} disabled={busy} className="pulse-in" style={circleBtn('in')}>{busy ? '…' : 'Clock In'}</button>}
          {chosen === 'home' && <button onClick={doWfh} disabled={busy} style={wideBtn}>{busy ? '…' : 'Confirm working from home'}</button>}
          {chosen === 'client_site' && <button onClick={doClient} disabled={busy} style={wideBtn}>{busy ? '…' : 'Confirm client work'}</button>}
        </div>
        {chosen === 'office' && settings.geofence?.enabled && (
          <div style={{ marginTop: '.7rem', fontSize: '.72rem', color: 'rgba(255,255,255,.65)', textAlign: 'center' }}>
            📍 You must be at {settings.geofence.label || 'the office'} to clock in. Location access is required.
          </div>
        )}
      </>
    );
  }

  return (
    <div style={{ borderRadius: 24, background: 'linear-gradient(120deg,var(--navy),var(--navy-2))', color: '#fff', padding: '1.6rem', boxShadow: '0 18px 44px rgba(11,27,77,.26)' }}>
      {header}
      {liveClock}
      {body}
      {error && <div style={{ marginTop: '.8rem', fontSize: '.76rem', color: '#ffd5c2', textAlign: 'center' }}>{error}</div>}
      {(okMsg || (!error && queuedMsg)) && <div style={{ marginTop: '.8rem', fontSize: '.78rem', color: '#bff0c8', fontWeight: 700, textAlign: 'center' }}>{okMsg || queuedMsg}</div>}
    </div>
  );
}

/** Shown when someone is clocked in but it's before close of work. */
function EarlyOutGate({ uid, date, req, workEnd }: {
  me: Employee; staff: Employee[]; uid: string; date: string; req: EarlyOut | null; workEnd: string;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!reason.trim()) { setError('Please give a brief reason.'); return; }
    setBusy(true); setError('');
    try {
      await api.requestEarlyOut(uid, date, reason.trim());
      notifyApprovers('earlyout', uid, date);
      setAsking(false); setReason('');
    } catch { setError('Could not send the request. Try again.'); }
    finally { setBusy(false); }
  }
  async function cancel() { setBusy(true); try { await api.cancelEarlyOut(uid, date); } finally { setBusy(false); } }

  const box: CSSProperties = { marginTop: '1.3rem', background: 'rgba(255,255,255,.1)', borderRadius: 14, padding: '1rem' };

  if (req?.status === 'pending') {
    return (
      <div style={box}>
        <div style={{ fontWeight: 800, fontSize: '.9rem' }}>Early clock-out requested</div>
        <div style={{ fontSize: '.76rem', color: 'rgba(255,255,255,.72)', marginTop: '.3rem' }}>Waiting for your approver. You can clock out once it’s approved, or at {fmt12(workEnd)}.</div>
        <button onClick={cancel} disabled={busy} style={{ marginTop: '.8rem', background: 'rgba(255,255,255,.14)', color: '#fff', border: 0, borderRadius: 10, padding: '.5rem .9rem', fontWeight: 700, fontSize: '.76rem', cursor: 'pointer' }}>{busy ? '…' : 'Cancel request'}</button>
      </div>
    );
  }
  return (
    <div style={box}>
      <div style={{ fontWeight: 800, fontSize: '.9rem' }}>Clock-out opens at {fmt12(workEnd)}</div>
      <div style={{ fontSize: '.76rem', color: 'rgba(255,255,255,.72)', marginTop: '.3rem' }}>
        {req?.status === 'rejected' ? 'Your earlier request was declined. You can ask again below.' : 'To leave before close of work, request approval from your line manager.'}
      </div>
      {!asking ? (
        <button onClick={() => setAsking(true)} style={{ marginTop: '.8rem', background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff', border: 0, borderRadius: 11, padding: '.6rem 1.1rem', fontWeight: 700, fontSize: '.8rem', cursor: 'pointer' }}>Request early clock-out</button>
      ) : (
        <div style={{ marginTop: '.8rem' }}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (e.g. medical appointment)" style={field} />
          <div style={{ display: 'flex', gap: '.5rem', marginTop: '.6rem' }}>
            <button onClick={submit} disabled={busy} style={{ background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff', border: 0, borderRadius: 10, padding: '.55rem 1rem', fontWeight: 700, fontSize: '.78rem', cursor: 'pointer' }}>{busy ? '…' : 'Send request'}</button>
            <button onClick={() => { setAsking(false); setError(''); }} style={{ background: 'rgba(255,255,255,.14)', color: '#fff', border: 0, borderRadius: 10, padding: '.55rem 1rem', fontWeight: 700, fontSize: '.78rem', cursor: 'pointer' }}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div style={{ marginTop: '.6rem', fontSize: '.74rem', color: '#ffd5c2' }}>{error}</div>}
    </div>
  );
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
  border: '1px solid rgba(255,255,255,.2)', transition: 'background .2s',
});
const circleBtn = (kind: 'in' | 'out'): CSSProperties => ({
  width: 128, height: 128, borderRadius: '50%', border: 0, cursor: 'pointer',
  color: '#fff', fontWeight: 800, fontSize: '1.05rem',
  background: kind === 'in' ? 'radial-gradient(circle at 35% 30%,var(--orange),var(--orange-2))' : 'radial-gradient(circle at 35% 30%,#f2607a,#e11d48)',
});
const wideBtn: CSSProperties = {
  background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff',
  fontWeight: 700, fontSize: '.92rem', border: 0, borderRadius: 14, padding: '.9rem 1.6rem',
  boxShadow: '0 8px 20px rgba(240,122,26,.4)', cursor: 'pointer',
};
const field: CSSProperties = {
  width: '100%', padding: '.6rem .8rem', borderRadius: 11, border: '1px solid rgba(255,255,255,.25)',
  background: 'rgba(255,255,255,.12)', color: '#fff', fontFamily: 'inherit', fontSize: '.84rem',
};
const fieldLbl: CSSProperties = { display: 'block', fontSize: '.68rem', fontWeight: 700, color: 'rgba(255,255,255,.7)', marginBottom: '.25rem' };
