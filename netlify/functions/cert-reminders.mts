import { adminStore, getAdminApp } from '../../server/lib/store';
import { certReminders } from '../../server/people';

/** Scheduled. Daily 8 am Lagos: a certificate running out in 90 or 30 days gets one reminder each. Safe to retry. */
export default async () => {
  const r = await certReminders(adminStore(getAdminApp().database()));
  console.log('cert-reminders', JSON.stringify(r));
};
export const config = { schedule: '0 7 * * *' };
