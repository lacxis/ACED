import type { Certificate, Celebrate, Onboarding, Policy, Thanks, Win } from '../src/types';
import { businessDate } from '../src/domain/time';
import { isHR } from '../src/domain/permissions';
import { ONBOARDING, expiresIn } from '../src/domain/people';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { validDate } from './lib/dates';
import { pushTo, type PushOpts } from './lib/push';

/**
 * The review's additions for people: certificates, wins, office days ahead, thank-you notes,
 * opt-in celebrations, policies to read and accept, and a new starter's checklist.
 * Every write goes through here so each one is checked and, where it matters, audited.
 */
export type PeopleInput =
  | { action: 'cert.save'; id?: string; name: string; issuer?: string; expires?: string }
  | { action: 'cert.remove'; id: string }
  | { action: 'win.save'; text: string }
  | { action: 'win.remove'; id: string }
  | { action: 'plan.set'; week: string; days: string[] }
  | { action: 'thanks.send'; to: string; text: string }
  | { action: 'thanks.show'; id: string; shown: boolean }
  | { action: 'celebrate.set'; birthday?: string; joined?: string }
  | { action: 'policy.post'; title: string; body: string }
  | { action: 'policy.remove'; id: string }
  | { action: 'policy.ack'; id: string }
  | { action: 'onboarding.start'; uid: string }
  | { action: 'onboarding.tick'; uid: string; item: string; done: boolean }
  | { action: 'onboarding.close'; uid: string };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CERTS = 40;
const MAX_WINS = 200;
const THANKS_PER_DAY = 20;
const str = (v: unknown): v is string => typeof v === 'string';
const id = (v: unknown): string => { if (!str(v) || !ID_RE.test(v)) throw new ApiError('bad_request'); return v; };
/** Trimmed text of 1..max characters, or bad_request. */
const text = (v: unknown, max: number, optional = false): string => {
  if (v === undefined && optional) return '';
  if (!str(v)) throw new ApiError('bad_request');
  const t = v.trim();
  if ((!t && !optional) || t.length > max) throw new ApiError('bad_request');
  return t;
};
const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const canRunPeople = (c: Caller) => isHR(c.roles) || c.roles.admin === true;

async function activeOther(store: Store, uid: string, caller: Caller) {
  const p = await store.get<{ archived?: boolean; firstName?: string }>(`usersPublic/${uid}`);
  if (!p || p.archived === true || uid === caller.uid) throw new ApiError('bad_request');
  return p;
}

export async function people(store: Store, caller: Caller, input: PeopleInput, opts: PushOpts = {}): Promise<{ id?: string }> {
  const a = (input ?? {}) as { action?: string } & Record<string, unknown>;
  const now = store.now();
  const today = businessDate(now);
  switch (a.action) {
    case 'cert.save': {
      const name = text(a.name, 80); const issuer = text(a.issuer, 80, true);
      const expires = a.expires === undefined || a.expires === '' ? '' : str(a.expires) && validDate(a.expires) ? a.expires : null;
      if (expires === null) throw new ApiError('bad_request');
      const key = a.id === undefined ? store.newId() : id(a.id);
      if (a.id === undefined) {
        const mine = (await store.get<Record<string, Certificate>>(`certs/${caller.uid}`)) ?? {};
        if (Object.keys(mine).length >= MAX_CERTS) throw new ApiError('bad_request');
      }
      const cert: Certificate = { name, addedAt: now.getTime(), ...(issuer ? { issuer } : {}), ...(expires ? { expires } : {}) };
      await store.update({ [`certs/${caller.uid}/${key}`]: cert });
      return { id: key };
    }
    case 'cert.remove':
      await store.update({ [`certs/${caller.uid}/${id(a.id)}`]: null });
      return {};

    case 'win.save': {
      const mine = (await store.get<Record<string, Win>>(`wins/${caller.uid}`)) ?? {};
      if (Object.keys(mine).length >= MAX_WINS) throw new ApiError('bad_request');
      const key = store.newId();
      const win: Win = { text: text(a.text, 300), date: today, at: now.getTime() };
      await store.update({ [`wins/${caller.uid}/${key}`]: win });
      return { id: key };
    }
    case 'win.remove':
      await store.update({ [`wins/${caller.uid}/${id(a.id)}`]: null });
      return {};

    case 'plan.set': {
      // Office days for one week, Monday to Friday, from this week up to four weeks ahead.
      if (!str(a.week) || !validDate(a.week) || weekday(a.week) !== 1) throw new ApiError('bad_request');
      const thisMonday = addDays(today, -((weekday(today) + 6) % 7));
      if (a.week < thisMonday || a.week > addDays(thisMonday, 28)) throw new ApiError('bad_request');
      const days = Array.isArray(a.days) ? a.days : null;
      const allowed = [0, 1, 2, 3, 4].map((n) => addDays(a.week as string, n));
      if (!days || days.length > 5 || days.some((d) => !str(d) || !allowed.includes(d))) throw new ApiError('bad_request');
      await store.update({ [`officePlan/${a.week}/${caller.uid}`]: days.length ? Object.fromEntries(days.map((d) => [d, true])) : null });
      return {};
    }

    case 'thanks.send': {
      const to = id(a.to); await activeOther(store, to, caller);
      const words = text(a.text, 280);
      // A light limit so it stays thanks, not a chat.
      const tx = await store.transaction<number>(`rateLimits/thanks-${caller.uid}-${today}`, (n) => ((n ?? 0) >= THANKS_PER_DAY ? undefined : (n ?? 0) + 1));
      if (!tx.committed) throw new ApiError('rate_limited');
      const key = store.newId();
      const note: Thanks = { from: caller.uid, fromName: caller.name, text: words, at: now.getTime() };
      await store.update({ [`thanks/${to}/${key}`]: note, ...auditUpdate(store, caller.uid, 'thanks.sent', { to }) });
      await pushTo(store, to, { title: `${caller.name.split(' ')[0] || 'A colleague'} said thank you`, body: words.slice(0, 120), path: '/profile' }, opts);
      return { id: key };
    }
    case 'thanks.show': {
      const key = id(a.id);
      const note = await store.get<Thanks>(`thanks/${caller.uid}/${key}`);
      if (!note) throw new ApiError('not_found');
      const shown = a.shown === true;
      // Shown thanks are copied where the line manager and HR can read them; hidden ones are taken back.
      await store.update({
        [`thanks/${caller.uid}/${key}/shown`]: shown || null,
        [`thanksShown/${caller.uid}/${key}`]: shown ? { from: note.from, fromName: note.fromName, text: note.text, at: note.at } : null,
      });
      return {};
    }

    case 'celebrate.set': {
      const birthday = a.birthday === undefined || a.birthday === '' ? '' : str(a.birthday) && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(a.birthday) ? a.birthday : null;
      const joined = a.joined === undefined || a.joined === '' ? '' : str(a.joined) && validDate(a.joined) && a.joined <= today ? a.joined : null;
      if (birthday === null || joined === null) throw new ApiError('bad_request');
      const row: Celebrate = { ...(birthday ? { birthday } : {}), ...(joined ? { joined } : {}) };
      await store.update({ [`celebrate/${caller.uid}`]: birthday || joined ? row : null });
      return {};
    }

    case 'policy.post': {
      if (!canRunPeople(caller)) throw new ApiError('forbidden', 403);
      const key = store.newId();
      const policy: Policy = { title: text(a.title, 120), body: text(a.body, 8000), postedAt: now.getTime(), postedBy: caller.name };
      await store.update({ [`policies/${key}`]: policy, ...auditUpdate(store, caller.uid, 'policy.posted', { id: key, title: policy.title }) });
      return { id: key };
    }
    case 'policy.remove': {
      if (!canRunPeople(caller)) throw new ApiError('forbidden', 403);
      const key = id(a.id);
      await store.update({ [`policies/${key}`]: null, [`policyAcks/${key}`]: null, ...auditUpdate(store, caller.uid, 'policy.removed', { id: key }) });
      return {};
    }
    case 'policy.ack': {
      const key = id(a.id);
      if (!(await store.get<Policy>(`policies/${key}`))) throw new ApiError('not_found');
      await store.update({ [`policyAcks/${key}/${caller.uid}`]: now.getTime() });
      return {};
    }

    case 'onboarding.start': case 'onboarding.tick': case 'onboarding.close': {
      if (!canRunPeople(caller)) throw new ApiError('forbidden', 403);
      const uid = id(a.uid);
      const p = await store.get<{ archived?: boolean }>(`usersPublic/${uid}`);
      if (!p) throw new ApiError('not_found');
      if (a.action === 'onboarding.start') {
        const cur = await store.get<Onboarding>(`onboarding/${uid}`);
        if (!cur) await store.update({ [`onboarding/${uid}`]: { startedAt: now.getTime() }, ...auditUpdate(store, caller.uid, 'onboarding.started', { uid }) });
        return {};
      }
      if (a.action === 'onboarding.close') {
        await store.update({ [`onboarding/${uid}`]: null, ...auditUpdate(store, caller.uid, 'onboarding.closed', { uid }) });
        return {};
      }
      const item = id(a.item);
      if (!ONBOARDING.some((o) => o.id === item)) throw new ApiError('bad_request');
      if (!(await store.get<Onboarding>(`onboarding/${uid}`))) throw new ApiError('not_found');
      await store.update({ [`onboarding/${uid}/done/${item}`]: a.done === true ? now.getTime() : null });
      return {};
    }
  }
  throw new ApiError('bad_request');
}

/** Daily: tells each person when a certificate runs out in 90 days and again in 30. Each reminder is sent once. */
export async function certReminders(store: Store, opts: PushOpts = {}): Promise<{ sent: number }> {
  const now = store.now(); const today = businessDate(now);
  const all = (await store.get<Record<string, Record<string, Certificate>>>('certs')) ?? {};
  let sent = 0;
  for (const [uid, rows] of Object.entries(all)) {
    for (const [key, cert] of Object.entries(rows ?? {})) {
      for (const days of [90, 30] as const) {
        if (!expiresIn(cert?.expires, today, days)) continue;
        const tx = await store.transaction<number>(`jobs/cert-remind/${uid}/${key}-${days}`, (cur) => (cur ? undefined : now.getTime()));
        if (!tx.committed) continue;
        const when = days === 90 ? 'in three months' : 'in a month';
        if (await pushTo(store, uid, { title: `${cert.name} runs out ${when}`, body: 'Book the renewal, then update the date on your Profile.', path: '/profile' }, opts)) sent++;
      }
    }
  }
  return { sent };
}
