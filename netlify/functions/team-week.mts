import { adminStore, getAdminApp } from '../../server/lib/store';
import { teamWeek } from '../../server/digest';

/** Scheduled. Fridays at 6 pm Lagos: each line manager’s team week. Safe to retry: each run happens once a period. */
export default async () => {
  const r = await teamWeek(adminStore(getAdminApp().database()));
  console.log('team-week', JSON.stringify(r));
};
export const config = { schedule: '0 17 * * 5' };
