import type { Appraisal, LeaveRequest, RoleSet, RoleGrants, CorrectionRequest } from '../src/types';
import { effectiveRoles, isHR } from '../src/domain/permissions';
import { appraisalEditFlags } from '../src/domain/appraisal';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { sendTemplate, type MailOpts } from './lib/mail';
import { siteUrl } from './lib/env';
import { lineManagerOf } from './lib/manager';
import { validDate } from './lib/dates';
import { pushTo, type PushMsg, type PushOpts } from './lib/push';
import { fmtDay } from '../src/domain/dates';

export type NotifyInput = { kind: 'leave' | 'correction' | 'earlyout' | 'appraisal'; refUid: string; refId: string };
export type NotifyResult = { sent: number };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LIMIT = 20;
const WINDOW_MS = 3_600_000;

interface Pub { firstName?: string; lastName?: string; email?: string; reportingManager?: string; archived?: boolean }
const nameOf = (p: Pub | null | undefined) => `${p?.firstName ?? ''} ${p?.lastName ?? ''}`.trim() || 'A colleague';

export async function hrUids(store: Store): Promise<string[]> {
  const [roles, grants] = await Promise.all([
    store.get<Record<string, RoleSet>>('roles'),
    store.get<Record<string, RoleGrants>>('roleGrants'),
  ]);
  const now = store.now().getTime();
  const out: string[] = [];
  for (const uid of new Set([...Object.keys(roles ?? {}), ...Object.keys(grants ?? {})])) {
    const eff = effectiveRoles(roles?.[uid] ?? {}, grants?.[uid], now);
    if (isHR(eff)) out.push(uid);
  }
  return out;
}

/** The active line manager's uid, or undefined (then HR is asked instead). */
export async function managerOf(store: Store, uid: string): Promise<string | undefined> {
  const lm = await lineManagerOf(store, uid);
  return lm.active ? lm.manager : undefined;
}

async function rateLimit(store: Store, uid: string) {
  const now = store.now().getTime();
  const tx = await store.transaction<{ windowStart: number; count: number }>(`rateLimits/${uid}`, (cur) => {
    if (!cur || typeof cur.windowStart !== 'number' || typeof cur.count !== 'number' || now - cur.windowStart >= WINDOW_MS) {
      return { windowStart: now, count: 1 };
    }
    return cur.count >= LIMIT ? undefined : { windowStart: cur.windowStart, count: cur.count + 1 };
  });
  if (!tx.committed) throw new ApiError('rate_limited');
}

/** `answer`: what the requester is told once someone else has decided. */
interface Plan { title: string; detail: string; recipients: string[]; path: string; answer?: PushMsg }
const span = (a: string, b: string) => (a === b ? fmtDay(a) : `${fmtDay(a)} to ${fmtDay(b)}`);

export async function notify(store: Store, caller: Caller, input: NotifyInput, opts: MailOpts & PushOpts = {}): Promise<NotifyResult> {
  const kind = input?.kind;
  if (kind !== 'leave' && kind !== 'correction' && kind !== 'earlyout' && kind !== 'appraisal') throw new ApiError('bad_request');
  const { refUid, refId } = input;
  if (typeof refUid !== 'string' || !ID_RE.test(refUid) || typeof refId !== 'string' || !ID_RE.test(refId)) throw new ApiError('bad_request');
  if (kind === 'earlyout' && !validDate(refId)) throw new ApiError('bad_request');

  await rateLimit(store, caller.uid);

  const ownerPub = await store.get<Pub>(`usersPublic/${refUid}`);
  const who = nameOf(ownerPub);
  const owner = caller.uid === refUid;
  const mgr = await managerOf(store, refUid);
  const callerIsMgr = !!mgr && mgr === caller.uid;
  const callerHr = isHR(caller.roles);
  let plan: Plan;

  if (kind === 'leave') {
    const l = await store.get<LeaveRequest>(`leaves/${refUid}/${refId}`);
    if (!l) throw new ApiError('not_found');
    if (!owner && !callerIsMgr && !callerHr) throw new ApiError('forbidden');
    const recipients = l.status === 'pending' ? (mgr ? [mgr] : await hrUids(store))
      : l.status === 'manager_approved' ? await hrUids(store) : [];
    plan = {
      title: 'Leave request', recipients, path: '/attendance?view=approvals',
      detail: `${l.type}, ${l.startDate} to ${l.endDate} (${l.days} day${l.days === 1 ? '' : 's'})`,
      answer: l.status === 'approved' ? { title: 'Your leave is approved', body: `${l.type}, ${span(l.startDate, l.endDate)}`, path: '/leave' }
        : l.status === 'rejected' ? { title: 'Your leave wasn’t approved', body: `${l.type}, ${span(l.startDate, l.endDate)}. Open ACED to see why.`, path: '/leave' } : undefined,
    };
  } else if (kind === 'correction') {
    const c = await store.get<CorrectionRequest>(`corrections/${refUid}/${refId}`);
    if (!c) throw new ApiError('not_found');
    if (!owner && !callerHr) throw new ApiError('forbidden');
    plan = {
      title: 'Attendance correction request', recipients: c.status === 'pending' ? await hrUids(store) : [], path: '/attendance?view=approvals',
      detail: `${c.date}: requested ${c.clockIn || '—'} to ${c.clockOut || '—'}`,
      answer: c.status === 'approved' ? { title: 'Your time fix is approved', body: fmtDay(c.date), path: '/month' }
        : c.status === 'rejected' ? { title: 'Your time fix wasn’t approved', body: `${fmtDay(c.date)}. Open ACED to see why.`, path: '/month' } : undefined,
    };
  } else if (kind === 'earlyout') {
    const e = await store.get<{ status?: string }>(`earlyOut/${refUid}/${refId}`);
    if (!e) throw new ApiError('not_found');
    if (!owner && !callerIsMgr && !callerHr) throw new ApiError('forbidden');
    plan = {
      title: 'Early clock-out request', path: '/attendance?view=approvals',
      recipients: e.status === 'pending' ? (mgr ? [mgr] : await hrUids(store)) : [],
      detail: `${who} is asking to clock out early on ${refId}`,
      answer: e.status === 'approved' ? { title: 'You can clock out early', body: 'Hold the ring to clock out.', path: '/' }
        : e.status === 'rejected' ? { title: 'Early clock-out wasn’t approved', body: 'Open ACED to see why.', path: '/' } : undefined,
    };
  } else {
    const a = await store.get<Appraisal>(`appraisals/${refUid}/${refId}`);
    if (!a) throw new ApiError('not_found');
    const linked = owner || [a.pmUid, a.lineManagerUid, a.hrUid].includes(caller.uid) || callerHr || !!caller.roles.executive;
    if (!linked) throw new ApiError('forbidden');
    const appraiseeRoles = await store.get<RoleSet>(`roles/${refUid}`);
    const appraiseeIsHr = !!appraiseeRoles?.hr;
    let recipients: string[] = [];
    let detail = '';
    if (a.stage === 'complete') { recipients = [refUid]; detail = `Your ${a.cycleName} appraisal is complete.`; }
    else {
      // Stage owner = whoever appraisalEditFlags says may act now (HR, or an executive when the appraisee is HR).
      const [roles, grants] = await Promise.all([
        store.get<Record<string, RoleSet>>('roles'), store.get<Record<string, RoleGrants>>('roleGrants'),
      ]);
      const now = store.now().getTime();
      const full = { ...a, uid: refUid };
      for (const u of new Set([...Object.keys(roles ?? {}), ...Object.keys(grants ?? {})])) {
        const eff = effectiveRoles(roles?.[u] ?? {}, grants?.[u], now);
        const f = appraisalEditFlags(full, { uid: u, isHr: isHR(eff), isExecutive: !!eff.executive }, appraiseeIsHr);
        if (f.employee || f.respond || (u !== refUid && (f.pm || f.manager || f.hr || f.talk))) recipients.push(u);
      }
      detail = a.stage === 'employee' ? `Your ${a.cycleName} appraisal is ready to fill in.`
        : a.stage === 'acknowledge' ? `Your ${a.cycleName} appraisal result is ready. Have a look and reply.`
        : a.stage === 'reply' ? `Your line manager has recorded your talk. Have a look and reply.`
        : a.stage === 'talk' ? `${who} would like to talk through their appraisal result.`
        : a.stage === 'hr' ? `${who}'s appraisal is ready for HR sign-off.` : `${who}'s appraisal needs your input.`;
    }
    plan = { title: 'Performance appraisal', recipients, detail, path: '/appraisals' };
  }

  const uids = Array.from(new Set(plan.recipients)).filter((u) => u !== caller.uid && !(kind !== 'appraisal' && u === refUid));
  const link = (opts.baseUrl ?? siteUrl()).replace(/\/+$/, '') + plan.path;
  let sent = 0;
  for (const u of uids) {
    const pub = await store.get<Pub>(`usersPublic/${u}`);
    if (!pub || pub.archived === true || !pub.email) continue;
    // A push if they have the app on a device, otherwise email.
    if (await pushTo(store, u, { title: `${plan.title} from ${who}`, body: plan.detail, path: plan.path }, opts)) { sent++; continue; }
    if (await sendTemplate(pub.email, 'request', { title: plan.title, requester: who, detail: plan.detail, link }, opts)) sent++;
  }
  if (plan.answer && !owner && ownerPub && ownerPub.archived !== true) {
    const a = plan.answer;
    const base = (opts.baseUrl ?? siteUrl()).replace(/\/+$/, '');
    if ((await pushTo(store, refUid, a, opts)) || (ownerPub.email && (await sendTemplate(ownerPub.email, 'decision', { title: a.title, detail: a.body, link: base + a.path }, opts)))) sent++;
  }
  return { sent };
}
