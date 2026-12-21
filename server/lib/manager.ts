import type { Store } from './store';
import type { Caller } from './caller';
import { ApiError } from './errors';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A reporting manager must be an existing, non-archived profile, and not the person
 * themselves (when known) or the admin making the change (an admin cannot make
 * themselves anyone's line manager). Throws `bad_request` otherwise.
 */
export async function assertValidManager(
  store: Store, caller: Caller, managerUid: unknown, subjectUid?: string,
): Promise<string> {
  if (typeof managerUid !== 'string' || !ID_RE.test(managerUid)) throw new ApiError('bad_request');
  if (managerUid === subjectUid || managerUid === caller.uid) throw new ApiError('bad_request');
  const row = await store.get<{ archived?: boolean }>(`usersPublic/${managerUid}`);
  if (!row || row.archived === true) throw new ApiError('bad_request');
  return managerUid;
}
