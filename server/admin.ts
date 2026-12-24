import type { Appraisal, AttendanceSettings, LeaveRequest } from '../src/types';
import { isWorkingDay } from '../src/domain/schedule';
import { getAdminApp, type Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';
import { assertValidManager } from './lib/manager';
import { loadSettings } from './lib/settings';

export type AdminInput =
  /** `newManagerUid` is needed when people report to them: who takes the team, or null for nobody. */
  | { action: 'archive'; uid: string; archived: boolean; newManagerUid?: string | null }
  | { action: 'setManager'; uid: string; managerUid: string | null }
  | { action: 'setEntitlements'; uid: string; entitlements: Record<string, number> };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_KEYS = 50;
const MAX_DAYS = 366;
/** Leave that still marks someone as away (same set the privacy backfill indexes). */
const LIVE_LEAVE = ['pending', 'manager_approved', 'approved'];
/** Appraisal stages still waiting on (or before) the line manager. */
const OPEN_FOR_MANAGER = ['employee', 'pm', 'manager'];

/** Seam over Firebase Auth for archive/restore. Injected in tests. */
export interface AdminAuth {
  /** Disable (or re-enable) the login. A login that no longer exists is not an error. */
  setDisabled(uid: string, disabled: boolean): Promise<void>;
  /** Sign the person out everywhere (refresh tokens stop working). */
  revokeTokens(uid: string): Promise<void>;
}

const notFound = (e: unknown) => (e as { code?: string })?.code === 'auth/user-not-found';
export const firebaseAdminAuth: AdminAuth = {
  async setDisabled(uid, disabled) {
    try { await getAdminApp().auth().updateUser(uid, { disabled }); } catch (e) { if (!notFound(e)) throw e; }
  },
  async revokeTokens(uid) {
    try { await getAdminApp().auth().revokeRefreshTokens(uid); } catch (e) { if (!notFound(e)) throw e; }
  },
};

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type People = Record<string, { reportingManager?: string; archived?: boolean } | null>;
/** Nobody can report to someone below them. */
function assertNoLoop(people: People, uid: string, managerUid: string) {
  const seen = new Set<string>();
  for (let u: string | undefined = managerUid; u && !seen.has(u); u = people[u]?.reportingManager) {
    if (u === uid) throw new ApiError('bad_request');
    seen.add(u);
  }
}

/** Everything that follows a person to a new line manager: open appraisals and the team-away index. */
async function moveTo(store: Store, uid: string, old: string | null, m: string | null, settings: AttendanceSettings) {
  const [appraisals, leaves] = await Promise.all([
    store.get<Record<string, Appraisal>>(`appraisals/${uid}`),
    store.get<Record<string, LeaveRequest>>(`leaves/${uid}`),
  ]);
  const updates: Record<string, unknown> = { [`usersPublic/${uid}/reportingManager`]: m };
  // Open appraisals follow the new line manager (complete and HR-stage ones keep their history).
  const moved: string[] = [];
  for (const [id, a] of Object.entries(appraisals ?? {})) {
    if (!a || !OPEN_FOR_MANAGER.includes(a.stage) || (a.lineManagerUid ?? null) === m) continue;
    updates[`appraisals/${uid}/${id}/lineManagerUid`] = m;
    moved.push(id);
  }
  // Live leave moves from the old manager's team-away index to the new one's.
  for (const l of Object.values(leaves ?? {})) {
    if (!l || !LIVE_LEAVE.includes(l.status) || typeof l.startDate !== 'string' || typeof l.endDate !== 'string') continue;
    for (let d = l.startDate, n = 0; d <= l.endDate && n <= MAX_DAYS; d = addDays(d, 1), n++) {
      if (old) updates[`teamAway/${old}/${d}/${uid}`] = null;
      if (m && isWorkingDay(d, settings)) updates[`teamAway/${m}/${d}/${uid}`] = true;
    }
  }
  return { updates, moved };
}

/**
 * Admin-only housekeeping that used to be written straight from the browser.
 * Archiving also disables the login and signs the person out; restoring re-enables it.
 * Nobody is ever deleted: their name and records stay. Archiving a line manager moves the whole team in the same write.
 */
export async function admin(
  store: Store, caller: Caller, input: AdminInput, auth: AdminAuth = firebaseAdminAuth,
): Promise<{ ok: true }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const a = input as { action?: string; uid?: unknown };
  if (typeof a?.uid !== 'string' || !ID_RE.test(a.uid)) throw new ApiError('bad_request');
  const uid = a.uid;

  if (a.action === 'archive') {
    const archived = (input as { archived?: unknown }).archived;
    if (typeof archived !== 'boolean') throw new ApiError('bad_request');
    if (uid === caller.uid) throw new ApiError('bad_request');
    if (!(await store.get(`usersPublic/${uid}`))) throw new ApiError('not_found');
    const updates: Record<string, unknown> = {};
    const detail: Record<string, unknown> = { uid };
    if (archived) {
      const everyone = (await store.get<People>('usersPublic')) ?? {};
      const team = Object.keys(everyone).filter((u) => everyone[u]?.reportingManager === uid && everyone[u]?.archived !== true);
      if (team.length) {
        const next = (input as { newManagerUid?: unknown }).newManagerUid;
        if (next === undefined) throw new ApiError('team_needs_manager');
        if (next !== null) { await assertValidManager(store, caller, next, uid); assertNoLoop(everyone, uid, next as string); }
        const settings = await loadSettings(store);
        for (const u of team) Object.assign(updates, (await moveTo(store, u, uid, next as string | null, settings)).updates);
        Object.assign(detail, { team, managerUid: next });
      }
      updates[`roleGrants/${uid}`] = null; // HR cover ends with the job
    }
    // Login first: if Auth fails nothing is written and the admin can simply retry.
    await auth.setDisabled(uid, archived);
    if (archived) await auth.revokeTokens(uid);
    await store.update({
      ...updates,
      [`usersPublic/${uid}/archived`]: archived ? true : null,
      [`usersPublic/${uid}/archivedAt`]: archived ? store.now().getTime() : null,
      ...auditUpdate(store, caller.uid, archived ? 'employee.archived' : 'employee.restored', detail),
    });
    return { ok: true };
  }

  if (a.action === 'setManager') {
    const m = (input as { managerUid?: unknown }).managerUid;
    if (m !== null && (typeof m !== 'string' || !ID_RE.test(m))) throw new ApiError('bad_request');
    const row = await store.get<{ reportingManager?: string }>(`usersPublic/${uid}`);
    if (!row) throw new ApiError('not_found');
    if ((row.reportingManager ?? null) === m) return { ok: true }; // unchanged: the Directory re-sends it on every save
    if (m !== null) {
      await assertValidManager(store, caller, m, uid);
      assertNoLoop((await store.get<People>('usersPublic')) ?? {}, uid, m);
    }
    const { updates, moved } = await moveTo(store, uid, row.reportingManager ?? null, m, await loadSettings(store));
    Object.assign(updates, auditUpdate(store, caller.uid, 'employee.managerSet', {
      uid, managerUid: m, ...(moved.length ? { appraisalsMoved: moved } : {}),
    }));
    await store.update(updates);
    return { ok: true };
  }

  if (a.action === 'setEntitlements') {
    const given = (input as { entitlements?: unknown }).entitlements;
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new ApiError('bad_request');
    const entries = Object.entries(given as Record<string, unknown>);
    if (entries.length > MAX_KEYS) throw new ApiError('bad_request');
    const clean: Record<string, number> = {};
    for (const [k, v] of entries) {
      if (!ID_RE.test(k)) throw new ApiError('bad_request');
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_DAYS) throw new ApiError('bad_request');
      clean[k] = v;
    }
    if (!(await store.get(`usersPublic/${uid}`))) throw new ApiError('not_found');
    await store.update({
      [`leaveEntitlements/${uid}`]: entries.length ? clean : null,
      ...auditUpdate(store, caller.uid, 'leave.entitlements_set', { uid }),
    });
    return { ok: true };
  }
  throw new ApiError('bad_request');
}
