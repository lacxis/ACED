import { adminStore, getAdminApp } from '../../server/lib/store';
import { appraisalDeadlines } from '../../server/appraisalDeadlines';

/** Scheduled. Daily 7 am Lagos: moves on appraisals past a reply or talk deadline, and sends due-date reminders. Safe to retry. */
export default async () => {
  const r = await appraisalDeadlines(adminStore(getAdminApp().database()));
  console.log('appraisal-deadlines', JSON.stringify(r));
};
export const config = { schedule: '0 6 * * *' };
