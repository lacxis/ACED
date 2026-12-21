import { adminStore, getAdminApp } from '../../server/lib/store';
import { mondayDigest } from '../../server/digest';

/** Scheduled. Mondays at 7 am Lagos: the executive email. Safe to retry: each run happens once a period. */
export default async () => {
  const r = await mondayDigest(adminStore(getAdminApp().database()));
  console.log('digest', JSON.stringify(r));
};
export const config = { schedule: '0 6 * * 1' };
