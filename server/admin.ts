import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';

export type AdminInput =
  | { action: 'archive'; uid: string; archived: boolean }
  | { action: 'deleteEmployee'; uid: string }
  | { action: 'setManager'; uid: string; managerUid: string | null }
  | { action: 'setEntitlements'; uid: string; entitlements: Record<string, number> };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_KEYS = 50;
const MAX_DAYS = 366;

/**
 * Admin-only housekeeping that used to be written straight from the browser.
 * Deleting an employee removes their profile and roles (and any HR cover grant);
 * the Firebase login account is not touched (it never was).
 */
export async function admin(store: Store, caller: Caller, input: AdminInput): Promise<{ ok: true }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const a = input as { action?: string; uid?: unknown };
  if (typeof a?.uid !== 'string' || !ID_RE.test(a.uid)) throw new ApiError('bad_request');
  const uid = a.uid;

  if (a.action === 'archive') {
    const archived = (input as { archived?: unknown }).archived;
    if (typeof archived !== 'boolean') throw new ApiError('bad_request');
    if (uid === caller.uid) throw new ApiError('bad_request');
    if (!(await store.get(`usersPublic/${uid}`))) throw new ApiError('not_found');
    await store.update({
      [`usersPublic/${uid}/archived`]: archived ? true : null,
      ...auditUpdate(store, caller.uid, archived ? 'employee.archived' : 'employee.restored', { uid }),
    });
    return { ok: true };
  }

  if (a.action === 'deleteEmployee') {
    if (uid === caller.uid) throw new ApiError('bad_request');
    if (!(await store.get(`usersPublic/${uid}`))) throw new ApiError('not_found');
    await store.update({
      [`usersPublic/${uid}`]: null,
      [`roles/${uid}`]: null,
      [`roleGrants/${uid}`]: null,
      ...auditUpdate(store, caller.uid, 'employee.deleted', { uid }),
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
      // Nobody may become their own manager, and an admin cannot make themselves anyone's manager.
      if (m === uid || m === caller.uid) throw new ApiError('bad_request');
      const mgr = await store.get<{ archived?: boolean }>(`usersPublic/${m}`);
      if (!mgr || mgr.archived === true) throw new ApiError('bad_request');
    }
    await store.update({
      [`usersPublic/${uid}/reportingManager`]: m,
      ...auditUpdate(store, caller.uid, 'employee.managerSet', { uid, managerUid: m }),
    });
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
