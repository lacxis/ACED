import { adminStore, getAdminApp } from '../../server/lib/store';
import { reminders } from '../../server/push';

/** Scheduled: every 15 minutes in Lagos working hours. The code decides whether anyone is due a reminder. */
export default async () => {
  const r = await reminders(adminStore(getAdminApp().database()));
  console.log('reminders sent', r.sent);
};
export const config = { schedule: '*/15 5-18 * * 1-6' };
