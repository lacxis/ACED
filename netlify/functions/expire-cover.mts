import { adminStore, getAdminApp } from '../../server/lib/store';
import { expireCover } from '../../server/digest';

/** Scheduled. Nightly: removes ended HR cover. Safe to retry: each run happens once a period. */
export default async () => {
  const r = await expireCover(adminStore(getAdminApp().database()));
  console.log('expire-cover', JSON.stringify(r));
};
export const config = { schedule: '15 23 * * *' };
