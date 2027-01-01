import { randomBytes } from 'node:crypto';
import type { LeaveRequest } from '../src/types';
import { addDays } from '../src/domain/dates';
import { toIcs, type CalendarEntry } from '../src/domain/ics';
import { businessDate } from '../src/domain/time';
import type { Store } from './lib/store';

/**
 * A private link that Outlook reads by itself: the person's approved leave and, for a line manager, their team's.
 * Outlook can't sign in, so the key in the link is the only lock: 32 random characters, replaced or switched off at
 * any time. The calendar says only who is away and when, never the kind of leave or the reason.
 */
const KEY_RE = /^[A-Za-z0-9_-]{32}$/;
const BACK_DAYS = 60;

export async function calendarKey(store: Store, uid: string, fresh: boolean): Promise<string> {
  const cur = await store.get<string>(`calendarKeys/${uid}`);
  if (cur && !fresh) return cur;
  const key = randomBytes(24).toString('base64url');
  await store.update({ [`calendarKeys/${uid}`]: key, [`calendarLinks/${key}`]: uid, ...(cur ? { [`calendarLinks/${cur}`]: null } : {}) });
  return key;
}

export async function calendarOff(store: Store, uid: string): Promise<void> {
  const cur = await store.get<string>(`calendarKeys/${uid}`);
  if (cur) await store.update({ [`calendarKeys/${uid}`]: null, [`calendarLinks/${cur}`]: null });
}

interface Row { firstName?: string; lastName?: string; reportingManager?: string; archived?: boolean }

/** The calendar behind a link, or null when the key is wrong, replaced, or its owner has left. */
export async function calendarFeed(store: Store, key: unknown): Promise<string | null> {
  if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
  const uid = await store.get<string>(`calendarLinks/${key}`);
  if (!uid) return null;
  const staff = (await store.get<Record<string, Row>>('usersPublic')) ?? {};
  if (!staff[uid] || staff[uid].archived === true) return null;
  const now = store.now(); const from = addDays(businessDate(now), -BACK_DAYS);
  const approved = async (u: string) => Object.entries((await store.get<Record<string, LeaveRequest>>(`leaves/${u}`)) ?? {})
    .filter(([, l]) => l?.status === 'approved' && l.endDate >= from);
  const entries: CalendarEntry[] = (await approved(uid)).map(([id, l]) => ({ id, title: 'On leave', start: l.startDate, end: l.endDate, show: 'away' }));
  const team = Object.entries(staff).filter(([u, p]) => u !== uid && p.reportingManager === uid && p.archived !== true);
  for (const list of await Promise.all(team.map(async ([u, p]) => (await approved(u)).map(([id, l]): CalendarEntry =>
    ({ id: `${u}-${id}`, title: `${p.firstName ?? ''} ${p.lastName ?? ''} on leave`.trim(), start: l.startDate, end: l.endDate, show: 'free' }))))) entries.push(...list);
  return toIcs('ACED leave', entries.sort((a, b) => (a.start < b.start ? -1 : 1)), now);
}
