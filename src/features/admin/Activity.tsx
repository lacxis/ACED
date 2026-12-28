import { useState } from 'react';
import type { Employee } from '@/types';
import { fmtDay } from '@/domain/dates';
import { businessDate, businessTime } from '@/domain/time';
import type { AuditEntry } from '@/services/db';
import { useAudit } from '@/services/hooks';
import { Button, LoadingState } from '@/ui/components';
import { Pick } from './bits';
import { full } from './shared';

type Group = 'people' | 'access' | 'settings' | 'requests';
const GROUPS: ['all' | Group, string][] = [['all', 'All'], ['people', 'People'], ['access', 'Access'], ['settings', 'Settings'], ['requests', 'Requests']];
const SAY: Record<string, string> = {
  'leave.applied': 'asked for leave', 'leave.manager_approved': 'approved leave (manager) for', 'leave.approved': 'approved leave for', 'leave.rejected': 'declined leave for', 'leave.withdrawn': 'withdrew a leave request',
  'correction.requested': 'asked for a time fix', 'correction.cancelled': 'cancelled a time fix', 'correction.approved': 'approved a time fix for', 'correction.rejected': 'declined a time fix for',
  'earlyOut.requested': 'asked to leave early', 'earlyOut.cancelled': 'cancelled leaving early', 'earlyOut.approved': 'approved leaving early for', 'earlyOut.rejected': 'declined leaving early for',
  'appraisal.created': 'started an appraisal for', 'appraisal.employee_submitted': 'sent their self-review', 'appraisal.pm_submitted': 'sent project manager scores for', 'appraisal.manager_submitted': 'sent line manager scores for', 'appraisal.completed': 'completed an appraisal for', 'appraisal.saved': 'saved an appraisal for',
  'employee.restored': 'restored', 'employee.deleted': 'deleted', 'invite.accepted': 'joined from an invitation',
  'roles.backfilled': 'gave the staff role to older accounts', 'roles.coverRevoked': 'ended HR cover for', 'settings.weekCancelled': 'cancelled a change to the working week', 'settings.accessChecked': 'checked the access of',
};
const ACCESS = [['manager', 'Team views'], ['hr', 'HR'], ['admin', 'Admin'], ['executive', 'Executive']] as const;
const day = (v: unknown) => (typeof v === 'string' ? fmtDay(v) : '');

/** One log entry in words. Only facts that are in the entry; leave reasons and scores are never written there. */
export function sentence(e: AuditEntry, nameOf: (uid: string) => string): string {
  if (e.legacy) return e.action;
  const d = e.detail ?? {};
  const on = typeof d.uid !== 'string' ? '' : d.uid === e.actor ? 'themselves' : nameOf(d.uid);
  const boss = typeof d.managerUid === 'string' ? nameOf(d.managerUid) : 'nobody';
  switch (e.action) {
    case 'employee.managerSet': return `changed the line manager to ${boss} for ${on}`;
    case 'employee.archived': return `archived ${on}${Array.isArray(d.team) ? ` and moved ${d.team.length} ${d.team.length === 1 ? 'person' : 'people'} to ${boss}` : ''}`;
    case 'leave.entitlements_set': return `set leave days for ${on}`;
    case 'roles.set': {
      const r = (d.roles ?? {}) as Record<string, boolean>; const l = ACCESS.filter(([k]) => r[k]).map(([, n]) => n);
      return `set access to ${l.length ? l.join(', ') : 'staff only'} for ${on}`;
    }
    case 'roles.coverGranted': return `gave HR cover until ${typeof d.until === 'number' ? fmtDay(businessDate(new Date(d.until))) : 'a set day'} to ${on}`;
    case 'invite.created': return `invited ${d.email ?? 'someone'}`;
    case 'invite.resent': return `sent a new invitation to ${d.email ?? 'someone'}`;
    case 'invite.cancelled': return `cancelled the invitation for ${d.email ?? 'someone'}`;
    case 'settings.week': return `changed the working week from ${day(d.from)}: ${d.workStart} to ${d.workEnd}, late after ${d.lateThreshold}`;
    case 'settings.holidayAdded': return `added the holiday ${d.name} on ${day(d.date)}`;
    case 'settings.holidayRemoved': return `removed the holiday ${d.name} on ${day(d.date)}`;
    case 'settings.clientAdded': return `added the client ${d.name}`;
    case 'settings.clientRemoved': return `removed the client ${d.name}`;
    case 'settings.leaveType': return `set ${d.name} leave to ${d.days} days, ${d.singleStage ? 'one step approval' : 'manager then HR'}`;
    case 'settings.office': return d.enabled ? `set the office check to ${d.radiusM} metres` : 'turned the office check off';
    case 'policy.posted': return `posted the policy ${d.title ?? ''}`.trim();
    case 'policy.removed': return 'removed a policy';
    case 'thanks.sent': return `said thank you to ${typeof d.to === 'string' ? nameOf(d.to) : 'a colleague'}`;
    case 'onboarding.started': return `started the first-week checklist for ${on}`;
    case 'onboarding.closed': return `closed the first-week checklist for ${on}`;
    case 'settings.leaveTypesFromManual': return `set the leave types to match the Employee Manual: ${Array.isArray(d.names) ? d.names.join(', ') : ''}`;
    case 'settings.leaveTypeRemoved': return `removed the leave type ${d.name}`;
    case 'settings.limits': return `set late days allowed to ${d.graceDays} a month and team cover to ${d.minAvailablePct}%`;
    default: {
      const say = SAY[e.action] ?? e.action.replace(/[._]/g, ' ');
      return on && on !== 'themselves' ? `${say} ${on}` : say.endsWith(' for') ? `${say} themselves` : say;
    }
  }
}
/** When it happened, or a plain note for a row with no usable time. Never throws. */
export function when(at: number): string {
  if (!Number.isFinite(at)) return 'Date not recorded';
  const d = new Date(at);
  return `${fmtDay(businessDate(d))}, ${businessTime(d).slice(0, 5)}`;
}
const groupOf = (a: string): Group => (/^(policy|onboarding)\./.test(a) ? 'people' : a === 'thanks.sent' ? 'requests' : a.startsWith('roles.') || a === 'settings.accessChecked' ? 'access' : a.startsWith('settings.') ? 'settings' : /^(employee|invite)\.|entitlements/.test(a) ? 'people' : 'requests');

export function Activity({ staff }: { staff: Employee[] }) {
  const [size, setSize] = useState(1000);
  const { entries, loading, failed } = useAudit(true, size);
  const [g, setG] = useState<'all' | Group>('all'); const [q, setQ] = useState('');
  const nameOf = (uid: string) => full(staff.find((s) => s.uid === uid));
  const find = q.trim().toLowerCase();
  // Clock-ins are on the attendance screens; here they would bury everything else.
  const rows = entries.filter((e) => !e.action.startsWith('clock.') && (g === 'all' || groupOf(e.action) === g))
    .map((e) => ({ e, who: e.actor === 'system' ? 'ACED' : e.legacy && !staff.some((s) => s.uid === e.actor) ? (e.legacy.name || 'Someone who left') : nameOf(e.actor), what: sentence(e, nameOf) })).filter((r) => !find || `${r.who} ${r.what}`.toLowerCase().includes(find));
  return (
    <>
      <header className="adm__top"><div><h1>Activity</h1><p>Every change, who made it and when. Clock-ins are on the Team screen. Nobody can edit this list.</p></div></header>
      <div className="adm__find"><input type="search" placeholder="Search a person or action" aria-label="Search activity" value={q} onChange={(e) => setQ(e.target.value)} /><Pick label="Type" value={g} onChange={setG} options={GROUPS} /></div>
      {loading ? <LoadingState label="Loading activity…" /> : failed ? <p role="alert">We couldn’t load the activity. Reload to try again.</p> : (
        <>
          <ul className="adm__log">{rows.map(({ e, who, what }) => <li key={e.id}><small>{when(e.at)}{e.legacy ? ' · old app' : ''}</small><p><b>{who}</b>{e.legacy ? ': ' : ' '}{what}</p></li>)}</ul>
          {!rows.length && <p>Nothing matches.</p>}
          {entries.length >= size && <Button variant="ghost" onClick={() => setSize(size + 2000)}>Show older</Button>}
        </>
      )}
      <p className="adm__muted adm__gap">Leave reasons and appraisal scores never appear here.</p>
    </>
  );
}
