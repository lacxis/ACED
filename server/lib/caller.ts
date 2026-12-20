import type { RoleSet, RoleGrants } from '../../src/types';
import { effectiveRoles } from '../../src/domain/permissions';
import { ApiError } from './errors';
import type { Store } from './store';

export interface Caller {
  uid: string; roles: RoleSet; name: string;
  reportingManager?: string; gender?: 'male' | 'female';
}

interface PublicRow {
  firstName?: string; lastName?: string; reportingManager?: string;
  archived?: boolean; gender?: 'male' | 'female';
}

export async function loadCaller(store: Store, uid: string): Promise<Caller> {
  const [roles, grants, pub] = await Promise.all([
    store.get<RoleSet>(`roles/${uid}`),
    store.get<RoleGrants>(`roleGrants/${uid}`),
    store.get<PublicRow>(`usersPublic/${uid}`),
  ]);
  if (!pub || !roles || pub.archived === true) throw new ApiError('forbidden', 403);
  return {
    uid,
    roles: effectiveRoles(roles, grants ?? undefined, store.now().getTime()),
    name: `${pub.firstName ?? ''} ${pub.lastName ?? ''}`.trim(),
    reportingManager: pub.reportingManager,
    gender: pub.gender,
  };
}
