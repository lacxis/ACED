import { hm } from './view';

/** Days on which this person has completed a hold. The centre pulses until there are three. */
const KEY = (uid: string) => `aced-hold-days:${uid}`;
export const TEACH_DAYS = 3;

export function heldDays(uid: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(uid)) ?? '[]');
    return Array.isArray(v) ? v.filter((d) => typeof d === 'string') : [];
  } catch { return []; }
}
export function noteHeld(uid: string, day: string): string[] {
  const days = heldDays(uid);
  if (days.includes(day) || days.length >= TEACH_DAYS) return days;
  const next = [...days, day];
  try { localStorage.setItem(KEY(uid), JSON.stringify(next)); } catch { /* storage blocked */ }
  return next;
}

export interface Stamp { top: string; value: string; bottom: string }

/** What the stamp says once the server has the time. */
export function stampFor(kind: 'in' | 'out', at: string, opts: { late: string; from?: string }): Stamp {
  const [h, m] = at.split(':').map(Number);
  const min = h * 60 + m;
  if (kind === 'in') return { top: 'In', value: hm(min), bottom: at > opts.late ? 'Late' : 'On time' };
  const [fh, fm] = (opts.from ?? at).split(':').map(Number);
  const worked = Math.max(0, min - (fh * 60 + fm));
  return { top: 'Out', value: hm(min), bottom: `${Math.floor(worked / 60)} h ${String(worked % 60).padStart(2, '0')} m` };
}
