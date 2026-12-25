import type { Celebrate } from '../types';

/** A new starter's first-week steps. HR ticks them; the person sees them on Today. */
export const ONBOARDING = [
  { id: 'laptop', label: 'Laptop set up' },
  { id: 'email', label: 'Company email working' },
  { id: 'sap', label: 'SAP system access' },
  { id: 'policies', label: 'Policies read and accepted' },
  { id: 'manager', label: 'Met their line manager' },
  { id: 'app', label: 'ACED installed, notifications on' },
] as const;

/** Whole years between two YYYY-MM-DD dates (the anniversary count). */
export function yearsSince(from: string, to: string): number {
  let y = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (to.slice(5) < from.slice(5)) y--;
  return Math.max(0, y);
}

/** Who has a birthday or a work anniversary on `today`, for the line on Today. Only people who opted in are in `rows`.
 *  A 29 February birthday is marked on 28 February in other years. */
export function celebrations(rows: Record<string, Celebrate>, today: string): { uid: string; kind: 'birthday' | 'anniversary'; years?: number }[] {
  const md = today.slice(5);
  const y = Number(today.slice(0, 4));
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const same = (x: string) => x === md || (x === '02-29' && !leap && md === '02-28');
  const out: { uid: string; kind: 'birthday' | 'anniversary'; years?: number }[] = [];
  for (const [uid, c] of Object.entries(rows)) {
    if (c.birthday && same(c.birthday)) out.push({ uid, kind: 'birthday' });
    if (c.joined && same(c.joined.slice(5)) && c.joined < today) out.push({ uid, kind: 'anniversary', years: yearsSince(c.joined, today) });
  }
  return out;
}

/** Certificates running out in exactly `days` days, for the 90 and 30 day reminders. */
export const expiresIn = (expires: string | undefined, today: string, days: number) =>
  !!expires && Math.round((Date.parse(`${expires}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000) === days;
