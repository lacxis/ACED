import { useEffect, useState } from 'react';
import type { AttendanceSettings } from '@/types';
import { workingDates } from '@/domain/reports';
import { useClients } from '@/services/hooks';
import { Button, Sheet } from '@/ui/components';
import { reasonFor } from '@/services/api';
import { addDays } from '@/domain/dates';

const REASONS = ['Medical appointment', 'Family matter', 'Client meeting off-site'];

/** Ask the line manager to leave before closing time. */
export function EarlySheet({ open, onClose, manager, end, online, send }: {
  open: boolean; onClose: () => void; manager: string; end: string; online: boolean; send: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (r: string) => {
    if (!r.trim()) { setError('Add a short reason.'); return; }
    setBusy(true); setError('');
    try { await send(r.trim()); setReason(''); }
    catch (e) { setError(reasonFor(e, 'Could not send the request. Try again.')); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title={`Leave before ${end}?`}>
      <div className="today__form">
        <p>{online ? `This goes to ${manager}. You can clock out as soon as it’s approved.` : 'You need signal to ask for this.'}</p>
        {REASONS.map((r) => <Button key={r} variant="ghost" disabled={busy || !online} onClick={() => void submit(r)}>{r}</Button>)}
        <label>Another reason<input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
        {error && <p className="today__err" role="alert">{error}</p>}
        <Button busy={busy} disabled={!online} onClick={() => void submit(reason)}>Send request</Button>
      </div>
    </Sheet>
  );
}

/** Office, home or a client, when today isn't what the schedule says. */
export function PlaceSheet({ open, onClose, today, settings, online, onPlace, onClient }: {
  open: boolean; onClose: () => void; today: string; settings: AttendanceSettings; online: boolean;
  onPlace: (p: 'office' | 'home') => void; onClient: (dates: string[], client: string) => Promise<void>;
}) {
  const clients = useClients();
  const [client, setClient] = useState('');
  const [range, setRange] = useState({ from: today, to: today });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setRange({ from: today, to: today }); setError(''); } }, [open, today]);
  const submit = async () => {
    if (!client.trim()) { setError('Add the client’s name.'); return; }
    if (!range.from || !range.to || range.from > range.to) { setError('Check the dates: the last day can’t be before the first.'); return; }
    if (range.from < today || range.to > addDays(today, 30)) { setError('Pick days from today up to 30 days ahead.'); return; }
    const dates = workingDates(range.from, range.to, settings);
    if (!dates.length) { setError('There are no working days in those dates.'); return; }
    setBusy(true); setError('');
    try { await onClient(dates, client.trim()); } finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Where are you today?">
      <div className="today__form">
        <Button variant="ghost" onClick={() => onPlace('office')}>At the office</Button>
        <Button variant="ghost" onClick={() => onPlace('home')}>At home</Button>
        <h3>At a client</h3>
        <label>Client<input value={client} maxLength={100} list="today-clients" onChange={(e) => setClient(e.target.value)} /></label>
        <datalist id="today-clients">{clients.map((c) => <option key={c} value={c} />)}</datalist>
        <div className="today__two">
          <label>First day<input type="date" min={today} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
          <label>Last day<input type="date" min={range.from} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        </div>
        {error && <p className="today__err" role="alert">{error}</p>}
        <Button busy={busy} disabled={!online} onClick={() => void submit()}>{online ? 'Confirm client work' : 'Connect to confirm'}</Button>
      </div>
    </Sheet>
  );
}
