import { useEffect, useState } from 'react';
import type { WorkLocation } from '@/types';
import { clearMissedClock } from '@/data/clockQueue';
import { fmtDay } from '@/domain/dates';
import { businessTime } from '@/domain/time';
import { reasonFor } from '@/services/api';
import { notifyApprovers } from '@/services/notify';
import * as api from '@/services/db';
import { Button, Sheet, useToast } from '@/ui/components';

export interface FixDraft { date: string; clockIn: string; clockOut: string; reason: string; /** Came from a clock that never got sent. */ missed: boolean; hasRecord: boolean; /** Where that day was meant to be worked. */ place?: WorkLocation; /** Today, before work ends: only the clock-in is asked for. */ onlyIn?: boolean }

/** Ask HR to put a day's times right. The record changes only when HR says yes. */
export function FixSheet({ draft, uid, today, onClose }: { draft: FixDraft | null; uid: string; today: string; onClose: () => void }) {
  const { show: toast } = useToast();
  const [f, setF] = useState<FixDraft | null>(draft);
  const [place, setPlace] = useState<WorkLocation>(draft?.place ?? 'office');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setF(draft); setError(''); setPlace(draft?.place ?? 'office'); }, [draft]);
  if (!draft || !f) return null;
  const set = (p: Partial<FixDraft>) => setF({ ...f, ...p });

  const send = async () => {
    if (!f.date || f.date > today) { setError('Pick a day up to today.'); return; }
    // Only what changed goes to HR, so they see exactly what is being asked for.
    const clockIn = draft.missed || f.clockIn !== draft.clockIn ? f.clockIn : '';
    const clockOut = draft.missed || f.clockOut !== draft.clockOut ? f.clockOut : '';
    if (!clockIn && !clockOut) { setError(f.onlyIn ? 'Add the time you came in.' : 'Change the clock-in or clock-out first.'); return; }
    const now = businessTime(new Date());
    if (f.date === today && (clockIn > now || clockOut > now)) { setError('That time hasn’t come yet.'); return; }
    if (f.clockIn && f.clockOut && f.clockOut <= f.clockIn) { setError('Clock-out has to be after clock-in.'); return; }
    if (!f.reason.trim()) { setError('Tell HR what happened in a few words.'); return; }
    setBusy(true); setError('');
    try {
      const id = await api.requestCorrection(uid, {
        date: f.date, reason: f.reason.trim(), status: 'pending', createdAt: today,
        ...(clockIn ? { clockIn } : {}), ...(clockOut ? { clockOut } : {}),
        ...(draft.hasRecord ? {} : { workLocation: place }),
      });
      notifyApprovers('correction', uid, id);
      if (draft.missed) clearMissedClock(uid);
      toast('Sent to HR.');
      onClose();
    } catch (e) { setError(reasonFor(e, 'Could not send it. Try again.')); } finally { setBusy(false); }
  };

  return (
    <Sheet open onClose={onClose} title={draft.onlyIn ? 'When did you come in?' : draft.hasRecord ? `Fix ${fmtDay(draft.date)}` : `Your times on ${fmtDay(draft.date)}`}>
      <form className="month__form" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <p>{draft.onlyIn && !draft.hasRecord ? 'HR checks it first. Hold the ring to clock in now as well, so you can clock out later.' : 'HR checks it before the day changes.'}</p>
        <div className={draft.onlyIn ? undefined : 'month__two'}>
          <label>{draft.onlyIn ? 'I came in at' : 'Clock-in'}<input type="time" value={f.clockIn} onChange={(e) => set({ clockIn: e.target.value })} /></label>
          {!draft.onlyIn && <label>Clock-out<input type="time" value={f.clockOut} onChange={(e) => set({ clockOut: e.target.value })} /></label>}
        </div>
        {!draft.hasRecord && (
          <label>Where you worked
            <select value={place} onChange={(e) => setPlace(e.target.value as WorkLocation)}><option value="office">Office</option><option value="home">Home</option><option value="client_site">Client site</option></select>
          </label>
        )}
        <label>What happened<input value={f.reason} maxLength={300} onChange={(e) => set({ reason: e.target.value })} /></label>
        {error && <p className="month__err" role="alert">{error}</p>}
        <Button type="submit" busy={busy}>Send to HR</Button>
      </form>
    </Sheet>
  );
}
