import type { RollCallPerson, RunningLate, Whereabout } from '../types';
import { hmToMinutes } from './time';

/** Running late still explains someone's absence: no time given, or the time they gave hasn't passed. */
export const stillLate = (l: RunningLate | null | undefined, nowMin: number): boolean => !!l && (!l.eta || nowMin <= hmToMinutes(l.eta));

/** Times to offer someone running late: about 15 minutes, half an hour and an hour from now, on the next five minutes. */
export function lateChoices(nowMin: number, endMin: number): string[] {
  const at = [15, 30, 60].map((n) => Math.ceil((nowMin + n) / 5) * 5).filter((m) => m < endMin);
  return [...new Set(at)].map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
}

export const PLACES: [Whereabout, string][] = [['office', 'At the office'], ['home', 'At home'], ['client', 'With a client']];
/** Colleagues by place, by name. Anyone with no place today is simply left out, with no word on why. */
export function byPlace(where: Record<string, Whereabout>, staff: { uid: string; firstName: string; lastName: string; archived?: boolean }[]): Record<Whereabout, { uid: string; name: string }[]> {
  const people = staff.filter((s) => !s.archived && where[s.uid]);
  const same = (s: { uid: string; firstName: string }) => people.some((p) => p.uid !== s.uid && p.firstName === s.firstName);
  const out: Record<Whereabout, { uid: string; name: string }[]> = { office: [], home: [], client: [] };
  for (const s of people) out[where[s.uid]]?.push({ uid: s.uid, name: same(s) ? `${s.firstName} ${s.lastName[0] ?? ''}`.trim() : s.firstName });
  for (const k of Object.keys(out) as Whereabout[]) out[k].sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export interface RollCount { of: number; safe: number; out: number; waiting: string[]; maybe: string[] }
/** Where a roll call stands. `waiting`: clocked in and no answer yet. `maybe`: due in, not clocked in, no answer. */
export function rollCount(people: Record<string, RollCallPerson> | undefined): RollCount {
  const all = Object.entries(people ?? {});
  const counted = all.filter(([, p]) => p.in || p.status);
  return {
    of: counted.length, safe: counted.filter(([, p]) => p.status === 'safe').length, out: counted.filter(([, p]) => p.status === 'out').length,
    waiting: counted.filter(([, p]) => !p.status).map(([u]) => u), maybe: all.filter(([, p]) => !p.in && !p.status).map(([u]) => u),
  };
}

/** A phone number as typed, tidied: '' when empty, null when it can't be one (7 to 15 digits, with an optional + in front). */
export function cleanPhone(typed: string): string | null {
  const t = typed.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const digits = t.replace(/\D/g, '').length;
  return /^\+?[\d ()-]+$/.test(t) && t.length <= 30 && digits >= 7 && digits <= 15 ? t : null;
}
