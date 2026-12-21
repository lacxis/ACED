import type { Role, RoleSet, RoleGrants } from '@/types';

/**
 * Capabilities derive from a SET of roles (a person can hold several) plus the
 * line-manager relationship. These mirror — but never replace — the Firebase
 * Security Rules, which are the real enforcement point.
 *
 * Model:
 *  - Everyone clocks in EXCEPT executives.
 *  - Leave approval = you are the requester's line manager, or HR (never your own).
 *  - HR power comes from the `hr` role alone; `admin` implies no HR power.
 *  - Executives get company-wide READ-ONLY visibility; admins get read-write.
 */

export const hasRole = (roles: RoleSet, r: Role) => roles[r] === true;

/** Everyone clocks in unless they are an executive. */
export const clocksIn = (roles: RoleSet) => !roles.executive;

/** Everyone is appraised except executives (HR/Admin included). */
export const isAppraised = (roles: RoleSet) => !roles.executive;

export const isAdmin = (roles: RoleSet) => !!roles.admin;

/** HR power (appraisal sign-off, final leave approval, time-fix decisions): the `hr` role alone. */
export const isHR = (roles: RoleSet) => !!roles.hr;

/** Company-wide visibility: admins, HR and executives. */
export const seesCompanyWide = (roles: RoleSet) => !!roles.admin || !!roles.hr || !!roles.executive;

/** Private data (leave reasons, appraisals): HR and executives (read-only). Never admin. */
export const seesPrivate = (roles: RoleSet) => !!roles.hr || !!roles.executive;

/** Who decides time-fix (correction) requests. */
export const canDecideCorrections = (roles: RoleSet) => !!roles.hr;

/** Roles plus any temporary grants still active (until > nowMs). */
export function effectiveRoles(roles: RoleSet, grants: RoleGrants | undefined, nowMs: number): RoleSet {
  const out: RoleSet = { ...roles };
  if (grants) {
    for (const r of Object.keys(grants) as Role[]) {
      const g = grants[r];
      if (g && typeof g.until === 'number' && g.until > nowMs) out[r] = true;
    }
  }
  return out;
}

/** Read-only means they can see broadly but change nothing at the admin level. */
export const isReadOnly = (roles: RoleSet) => !!roles.executive && !roles.admin;

/** Admin-level configuration: people, settings, roles, holidays. */
export const canConfigure = (roles: RoleSet) => !!roles.admin;

/** Approve a specific leave request: HR, or the requester's line manager. Never the
 *  requester themself. Admin alone has no approval power. */
export function canApproveLeaveFor(
  me: { uid: string; roles: RoleSet },
  requesterReportingManager: string | undefined,
  requesterUid?: string,
): boolean {
  if (requesterUid !== undefined && requesterUid === me.uid) return false;
  if (me.roles.hr) return true;
  return !!requesterReportingManager && requesterReportingManager === me.uid;
}

/** Does this person oversee anyone — a line manager, or company-wide? Decides
 *  whether team/register views appear at all. */
export function managesPeople(
  me: { uid: string; roles: RoleSet },
  allReportingManagers: (string | undefined)[],
): boolean {
  if (me.roles.admin || me.roles.hr || me.roles.executive || me.roles.manager) return true;
  return allReportingManagers.some((m) => m === me.uid);
}

/** The uids that report to me (I am their line manager). */
export function myReports<T extends { uid: string; reportingManager?: string }>(
  meUid: string, staff: T[],
): T[] {
  return staff.filter((s) => s.reportingManager === meUid);
}

/** A readable label for a role set, e.g. "Manager · Executive". */
export function roleLabel(roles: RoleSet): string {
  const order: Role[] = ['admin', 'hr', 'executive', 'manager', 'employee'];
  const names: Record<Role, string> = { admin: 'Admin', hr: 'HR', executive: 'Executive', manager: 'Manager', employee: 'Employee' };
  const held = order.filter((r) => roles[r]);
  return held.length ? held.map((r) => names[r]).join(' · ') : 'Employee';
}

/** The part of a profile row that decides whether someone still counts. */
export type ProfileRow = { archived?: boolean } | null | undefined;

/**
 * True when `managerUid` names a line manager who still has an active (existing, not
 * archived) profile. One rule for the leave screen and the leave, early-out and notify
 * functions: with no active line manager, HR decides instead.
 */
export function hasActiveLineManager(managerUid: string | null | undefined, managerRow: ProfileRow): boolean {
  return !!managerUid && !!managerRow && managerRow.archived !== true;
}

/**
 * May `me` decide this person's early clock-out request? Their active line manager
 * decides; with none, HR does. Never your own request.
 */
export function canDecideEarlyOutFor(
  me: { uid: string; roles: RoleSet }, ownerUid: string,
  managerUid: string | null | undefined, managerRow: ProfileRow,
): boolean {
  if (ownerUid === me.uid) return false;
  return hasActiveLineManager(managerUid, managerRow) ? managerUid === me.uid : isHR(me.roles);
}
