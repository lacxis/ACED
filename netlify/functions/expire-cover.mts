import { adminStore, getAdminApp } from '../../server/lib/store';
import { expireCover } from '../../server/digest';
import { tidyDays } from '../../server/day';

/** Scheduled. Just after midnight in Lagos: removes ended HR cover, and yesterday's places and running-late notes. Safe to retry. */
export default async () => {
  const store = adminStore(getAdminApp().database());
  const r = await expireCover(store);
  console.log('expire-cover', JSON.stringify(r));
  console.log('tidy-days', JSON.stringify(await tidyDays(store)));
};
export const config = { schedule: '15 23 * * *' };
