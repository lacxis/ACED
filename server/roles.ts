import type { Role, RoleSet } from '../src/types';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';

export type RolesInput =
  | { action: 'set'; uid: string; roles: RoleSet }
  | { action: 'grantCover'; uid: string; until: number }
  | { action: 'revokeCover'; uid: string };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROLE_KEYS: Role[] = ['employee', 'manager', 'admin', 'executive', 'hr'];
const MAX_COVER_MS = 90 * 86_400_000;
const validUid = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

export async function roles(store: Store, caller: Caller, input: RolesInput): Promise<{ ok: true }> {
  if (!caller.roles.admin) throw new ApiError('forbidden');
  const a = input as { action?: string; uid?: unknown };
  if (!validUid(a?.uid)) throw new ApiError('bad_request');
  const uid = a.uid;
  const row = await store.get<{ archived?: boolean }>(`usersPublic/${uid}`);
  // HR cover goes only to someone who still works here: a missing or archived profile is refused.
  if (a.action === 'grantCover' && (!row || row.archived === true)) throw new ApiError('bad_request');
  if (!row) throw new ApiError('not_found');

  if (a.action === 'set') {
    const given = (input as { roles?: unknown }).roles;
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new ApiError('bad_request');
    const next: RoleSet = { employee: true };
    for (const k of ROLE_KEYS) {
      const v = (given as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== 'boolean') throw new ApiError('bad_request');
      if (v) next[k] = true;
    }
    if (uid === caller.uid) {
      if (!next.admin) throw new ApiError('bad_request'); // cannot drop own admin
      const cur = await store.get<RoleSet>(`roles/${uid}`);
      // No self-granting of private-data roles (R16/R16b): a role already held may be kept or removed.
      for (const k of ['hr', 'executive'] as const) if (next[k] && !cur?.[k]) throw new ApiError('bad_request');
    }
    await store.update({
      [`roles/${uid}`]: next,
      ...auditUpdate(store, caller.uid, 'roles.set', { uid, roles: next }),
    });
    return { ok: true };
  }

  if (a.action === 'grantCover') {
    const until = (input as { until?: unknown }).until;
    const now = store.now().getTime();
    if (typeof until !== 'number' || !Number.isFinite(until) || until <= now || until > now + MAX_COVER_MS) {
      throw new ApiError('bad_request');
    }
    if (uid === caller.uid) throw new ApiError('bad_request');
    await store.update({
      [`roleGrants/${uid}/hr`]: { until: Math.floor(until) },
      ...auditUpdate(store, caller.uid, 'roles.coverGranted', { uid, role: 'hr', until: Math.floor(until) }),
    });
    return { ok: true };
  }

  if (a.action === 'revokeCover') {
    await store.update({
      [`roleGrants/${uid}/hr`]: null,
      ...auditUpdate(store, caller.uid, 'roles.coverRevoked', { uid, role: 'hr' }),
    });
    return { ok: true };
  }
  throw new ApiError('bad_request');
}
