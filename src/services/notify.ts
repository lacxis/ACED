import type { Employee } from '@/types';

export type NotifyKind = 'leave' | 'correction' | 'appraisal' | 'earlyout';

/** Best-effort email to an approver via the Netlify function. Never throws —
 *  a failed/absent mail setup must not block submitting the request. */
async function notify(to: string, kind: NotifyKind, requesterName: string, detail: string): Promise<void> {
  try {
    await fetch('/.netlify/functions/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, kind, requesterName, detail }),
    });
  } catch { /* ignore — email is best-effort */ }
}

/** Email everyone who should review this request. */
export async function notifyApprovers(
  recipients: Employee[], kind: NotifyKind, requesterName: string, detail: string,
): Promise<void> {
  const emails = Array.from(new Set(recipients.map((r) => r.email).filter(Boolean)));
  await Promise.all(emails.map((e) => notify(e, kind, requesterName, detail)));
}

/** Who approves a given person's leave: their line manager, else all admins. */
export function leaveApprovers(me: Employee, staff: Employee[]): Employee[] {
  if (me.reportingManager) {
    const mgr = staff.find((s) => s.uid === me.reportingManager);
    if (mgr) return [mgr];
  }
  return staff.filter((s) => s.roles?.admin);
}

/** Corrections are reviewed by admins. */
export function correctionApprovers(staff: Employee[]): Employee[] {
  return staff.filter((s) => s.roles?.admin);
}

/** Early clock-out is reviewed by the person's line manager, else all admins. */
export function earlyOutApprovers(me: Employee, staff: Employee[]): Employee[] {
  return leaveApprovers(me, staff);
}
