import type { Appraisal, AttendanceRecord, AttendanceSettings, LeaveRequest, RoleGrants, RoleSet } from '../src/types';
import { addDays, fmtDay } from '../src/domain/dates';
import { attendancePct, groupTally, mondayOf, type PersonRecords, type Tally } from '../src/domain/register';
import { reportPeople, type ReportPerson } from '../src/domain/report';
import { businessDate } from '../src/domain/time';
import type { Store } from './lib/store';
import { auditUpdate } from './lib/audit';
import { siteUrl } from './lib/env';
import { loadSettings } from './lib/settings';
import { sendTemplate, type MailOpts } from './lib/mail';

type Profile = Omit<ReportPerson, 'uid' | 'roles'> & { email?: string };
interface Company { profiles: Record<string, Profile>; roles: Record<string, RoleSet>; people: ReportPerson[]; data: Record<string, PersonRecords>; leaves: LeaveRequest[]; settings: AttendanceSettings }

/** Everyone who clocks in, with only the days asked for (and their first ever day), as Reports counts them. */
async function loadCompany(store: Store, from: string, to: string): Promise<Company> {
  const profiles = (await store.get<Record<string, Profile>>('usersPublic')) ?? {};
  const roles = (await store.get<Record<string, RoleSet>>('roles')) ?? {};
  const people = reportPeople(Object.entries(profiles).map(([uid, p]): ReportPerson => ({ ...p, firstName: p.firstName ?? '', lastName: p.lastName ?? '', uid, roles: roles[uid] ?? {} })), from);
  const settings = await loadSettings(store);
  const data: Record<string, PersonRecords> = {}; const leaves: LeaveRequest[] = [];
  await Promise.all(people.map(async ({ uid }) => {
    const [recs, first, lv] = await Promise.all([
      store.range<AttendanceRecord>(`records/${uid}`, { from, to }), store.range<AttendanceRecord>(`records/${uid}`, { limit: 1 }),
      store.get<Record<string, Omit<LeaveRequest, 'id' | 'uid'>>>(`leaves/${uid}`),
    ]);
    data[uid] = { recs, first: Object.keys(first)[0] };
    for (const [id, l] of Object.entries(lv ?? {})) leaves.push({ ...l, id, uid });
  }));
  return { profiles, roles, people, data, leaves, settings };
}

/** A scheduled job runs once for its period, even if the platform retries it. */
async function once(store: Store, job: string, period: string): Promise<boolean> {
  const tx = await store.transaction<number>(`jobs/${job}/${period}`, (cur) => (cur ? undefined : store.now().getTime()));
  return tx.committed;
}
const change = (now: number, was: number) => (now === was ? 'no change' : `${Math.abs(now - was)} ${now < was ? 'fewer' : 'more'}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const awayBetween = (c: Company, uids: string[], from: string, to: string) => c.leaves.filter((l) => uids.includes(l.uid) && l.status === 'approved' && l.startDate <= to && l.endDate >= from);
const range = (a: string, b: string) => `${fmtDay(a, { day: 'numeric' })} to ${fmtDay(b, { day: 'numeric', month: 'short' })}`;
const active = (c: Company, uid: string) => !!c.profiles[uid] && c.profiles[uid].archived !== true;

export interface DigestOpts extends MailOpts { baseUrl?: string }

/**
 * Mondays at 7 am Lagos, to each executive. Numbers only, no names: emails get forwarded, and the
 * names are one tap away in ACED (owner's decision, 21 Dec 2026).
 */
export async function mondayDigest(store: Store, opts: DigestOpts = {}): Promise<{ sent: number }> {
  const today = businessDate(store.now());
  if (!(await once(store, 'digest', today))) return { sent: 0 };
  const mon = addDays(mondayOf(today), -7); const before = addDays(mon, -7);
  const c = await loadCompany(store, before, addDays(mon, 6));
  const uids = c.people.filter((p) => !p.archived).map((p) => p.uid);
  const t = groupTally(uids, c.data, c.leaves, c.settings, mon, addDays(mon, 6), today);
  const was = groupTally(uids, c.data, c.leaves, c.settings, before, addDays(before, 6), today);
  const pct = attendancePct(t); const away = new Set(awayBetween(c, uids, addDays(today, 7), addDays(today, 13)).map((l) => l.uid)).size;
  const appraisals = Object.values((await store.get<Record<string, Record<string, Appraisal>>>('appraisals')) ?? {}).flatMap((x) => Object.values(x ?? {}));
  const cycle = appraisals.map((a) => a.cycleName).sort().pop();
  const inCycle = appraisals.filter((a) => a.cycleName === cycle);
  const rows: [string, string][] = [
    [`Attendance, ${range(mon, addDays(mon, 4))}`, pct === null ? 'No working days' : `${pct}%`],
    ['Late arrivals', `${t.late}, ${change(t.late, was.late)}`],
    ['Unexplained absences', `${t.absent}, ${change(t.absent, was.absent)}`],
    ['People away next week', String(away)],
    ...(cycle ? [[`${cycle} appraisals finished`, `${inCycle.filter((a) => a.stage === 'complete').length} of ${inCycle.length}`] as [string, string]] : []),
  ];
  const head = t.absent ? `A ${pct !== null && pct >= 95 ? 'steady' : 'mixed'} week, with ${plural(t.absent, 'unexplained absence')}` : `A ${pct !== null && pct >= 95 ? 'steady' : 'mixed'} week, with no unexplained absences`;
  const link = `${(opts.baseUrl ?? siteUrl()).replace(/\/+$/, '')}/`;
  let sent = 0;
  for (const [uid, r] of Object.entries(c.roles)) {
    const p = c.profiles[uid];
    if (!r?.executive || !active(c, uid) || !p?.email) continue;
    const mine = inCycle.filter((a) => a.lineManagerUid === uid && a.stage === 'manager').length;
    const ok = await sendTemplate(p.email, 'digest', {
      subject: `ACED last week: ${pct === null ? 'no working days' : `${pct}% attendance`}`, title: head, rows: JSON.stringify(rows),
      note: mine ? `For you: ${plural(mine, 'appraisal')} to score.` : '', link, cta: 'Open the overview',
      foot: 'Sent every Monday at 7 am. Names are left out on purpose; they’re in ACED.',
    }, opts);
    if (ok) sent++;
  }
  await store.update(auditUpdate(store, 'system', 'digest.sent', { date: today, sent }));
  return { sent };
}

/** Fridays after work, to each line manager: their own team's week. Names are their own people only. */
export async function teamWeek(store: Store, opts: DigestOpts = {}): Promise<{ sent: number }> {
  const today = businessDate(store.now());
  if (!(await once(store, 'team-week', today))) return { sent: 0 };
  const mon = mondayOf(today);
  const c = await loadCompany(store, mon, today);
  const after = addDays(today, 1); // the working day is over when this runs, so today counts
  const nextMon = addDays(mon, 7);
  const link = `${(opts.baseUrl ?? siteUrl()).replace(/\/+$/, '')}/attendance`;
  const managers = new Set(c.people.filter((p) => !p.archived).map((p) => p.reportingManager).filter((m): m is string => !!m && active(c, m)));
  let sent = 0;
  for (const m of managers) {
    const team = c.people.filter((p) => !p.archived && p.reportingManager === m);
    const email = c.profiles[m]?.email;
    if (!team.length || !email) continue;
    const per = team.map((p) => ({ p, t: groupTally([p.uid], c.data, c.leaves, c.settings, mon, today, after) }));
    const all: Tally = per.reduce((s, { t }) => ({ due: s.due + t.due, worked: s.worked + t.worked, late: s.late + t.late, leave: s.leave + t.leave, sick: s.sick + t.sick, absent: s.absent + t.absent, noOut: s.noOut + t.noOut }), { due: 0, worked: 0, late: 0, leave: 0, sick: 0, absent: 0, noOut: 0 });
    const names = (f: (t: Tally) => number) => per.filter(({ t }) => f(t)).map(({ p, t }) => `${p.firstName}${f(t) > 1 ? ` (${f(t)})` : ''}`).join(', ');
    const away = awayBetween(c, team.map((p) => p.uid), nextMon, addDays(nextMon, 4)).map((l) => `${c.profiles[l.uid]?.firstName ?? ''} (${range(l.startDate < nextMon ? nextMon : l.startDate, l.endDate)})`);
    const waiting = c.leaves.filter((l) => team.some((p) => p.uid === l.uid) && l.status === 'pending').length;
    const pct = attendancePct(all);
    const rows: [string, string][] = [
      ['Attendance this week', pct === null ? 'No working days' : `${pct}%`],
      ['Late arrivals', all.late ? `${all.late}: ${names((t) => t.late)}` : 'None'],
      ['Unexplained absences', all.absent ? `${all.absent}: ${names((t) => t.absent)}` : 'None'],
      ['Away next week', away.length ? away.join(', ') : 'Nobody'],
    ];
    const ok = await sendTemplate(email, 'digest', {
      subject: `Your team this week: ${pct === null ? 'no working days' : `${pct}% attendance`}`, title: `Your team’s week, ${range(mon, today)}`, rows: JSON.stringify(rows),
      note: waiting ? `${plural(waiting, 'leave request')} waiting for you.` : '', link, cta: 'Open your team',
      foot: 'Sent every Friday after work. Only your own team is in it.',
    }, opts);
    if (ok) sent++;
  }
  await store.update(auditUpdate(store, 'system', 'team-week.sent', { date: today, sent }));
  return { sent };
}

/** Daily: ended HR cover is removed, so the list of who has HR access stays true. Access already ends on time without this. */
export async function expireCover(store: Store): Promise<{ ended: string[] }> {
  const now = store.now().getTime();
  const grants = (await store.get<Record<string, RoleGrants>>('roleGrants')) ?? {};
  const ended = Object.entries(grants).filter(([, g]) => typeof g?.hr?.until === 'number' && g.hr.until <= now).map(([uid]) => uid);
  if (!ended.length) return { ended };
  await store.update(Object.assign({}, ...ended.map((uid) => ({ [`roleGrants/${uid}/hr`]: null, ...auditUpdate(store, 'system', 'roles.coverEnded', { uid, role: 'hr' }) }))));
  return { ended };
}
