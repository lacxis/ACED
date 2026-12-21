import { describe, it, expect } from 'vitest';
import { clocksIn, isHR, seesPrivate, canDecideCorrections, effectiveRoles, seesCompanyWide, isReadOnly, canApproveLeaveFor, myReports, roleLabel, hasActiveLineManager, canDecideEarlyOutFor } from './permissions';
import type { RoleSet } from '@/types';

const emp: RoleSet = { employee: true };
const mgr: RoleSet = { employee: true, manager: true };
const admin: RoleSet = { employee: true, admin: true };
const exec: RoleSet = { executive: true };
const execMgr: RoleSet = { executive: true, manager: true };

describe('clocksIn', () => {
  it('employees, managers and admins clock in', () => {
    expect(clocksIn(emp)).toBe(true);
    expect(clocksIn(mgr)).toBe(true);
    expect(clocksIn(admin)).toBe(true);
  });
  it('executives do not clock in, even if also a manager', () => {
    expect(clocksIn(exec)).toBe(false);
    expect(clocksIn(execMgr)).toBe(false);
  });
});

describe('visibility', () => {
  it('admins and executives see company-wide', () => {
    expect(seesCompanyWide(admin)).toBe(true);
    expect(seesCompanyWide(exec)).toBe(true);
    expect(seesCompanyWide(mgr)).toBe(false);
  });
  it('an executive who is not an admin is read-only', () => {
    expect(isReadOnly(exec)).toBe(true);
    expect(isReadOnly({ executive: true, admin: true })).toBe(false);
  });
});

describe('canApproveLeaveFor', () => {
  it('an admin alone cannot approve', () => {
    expect(canApproveLeaveFor({ uid: 'a', roles: admin }, 'someone-else')).toBe(false);
  });
  it('HR can approve anyone, but never themself', () => {
    expect(canApproveLeaveFor({ uid: 'h', roles: { hr: true } }, 'someone-else', 'x')).toBe(true);
    expect(canApproveLeaveFor({ uid: 'h', roles: { hr: true } }, 'h', 'h')).toBe(false);
  });
  it('a line manager cannot approve their own request', () => {
    expect(canApproveLeaveFor({ uid: 'm1', roles: mgr }, 'm1', 'm1')).toBe(false);
  });
  it('a line manager can approve their own report', () => {
    expect(canApproveLeaveFor({ uid: 'm1', roles: mgr }, 'm1')).toBe(true);
  });
  it('an executive can approve their own report (as line manager)', () => {
    expect(canApproveLeaveFor({ uid: 'e1', roles: exec }, 'e1')).toBe(true);
  });
  it('cannot approve someone who does not report to you', () => {
    expect(canApproveLeaveFor({ uid: 'm1', roles: mgr }, 'm2')).toBe(false);
  });
});

describe('myReports', () => {
  it('returns only direct reports', () => {
    const staff = [
      { uid: 'a', reportingManager: 'boss' },
      { uid: 'b', reportingManager: 'boss' },
      { uid: 'c', reportingManager: 'other' },
    ];
    expect(myReports('boss', staff).map((s) => s.uid)).toEqual(['a', 'b']);
  });
});

describe('roleLabel', () => {
  it('joins multiple roles in a stable order', () => {
    expect(roleLabel(execMgr)).toBe('Executive · Manager');
    expect(roleLabel({})).toBe('Employee');
  });
});

describe('HR separate from admin', () => {
  it('hr alone is HR', () => {
    expect(isHR({ hr: true })).toBe(true);
    expect(isHR({ admin: true })).toBe(false);
  });
  it('admin alone sees no private data', () => {
    expect(seesPrivate({ admin: true })).toBe(false);
    expect(seesPrivate({ hr: true })).toBe(true);
    expect(seesPrivate({ executive: true })).toBe(true);
  });
  it('hr and executives see company wide; only hr decides corrections', () => {
    expect(seesCompanyWide({ hr: true })).toBe(true);
    expect(canDecideCorrections({ hr: true })).toBe(true);
    expect(canDecideCorrections({ admin: true })).toBe(false);
  });
});

describe('effectiveRoles (temporary cover)', () => {
  it('active grant adds hr', () => {
    expect(effectiveRoles({ employee: true }, { hr: { until: 2000 } }, 1000).hr).toBe(true);
  });
  it('expired grant gives nothing', () => {
    expect(effectiveRoles({ employee: true }, { hr: { until: 1000 } }, 1000).hr).toBeFalsy();
  });
  it('no grants returns roles unchanged', () => {
    expect(effectiveRoles({ employee: true }, undefined, 1000)).toEqual({ employee: true });
  });
});

describe('hasActiveLineManager', () => {
  it('needs a manager uid with an existing, non-archived profile', () => {
    expect(hasActiveLineManager('m1', { archived: false })).toBe(true);
    expect(hasActiveLineManager('m1', {})).toBe(true);
    expect(hasActiveLineManager('m1', { archived: true })).toBe(false);
    expect(hasActiveLineManager('m1', null)).toBe(false);
    expect(hasActiveLineManager('m1', undefined)).toBe(false);
    expect(hasActiveLineManager(undefined, {})).toBe(false);
    expect(hasActiveLineManager('', {})).toBe(false);
  });
});

describe('canDecideEarlyOutFor', () => {
  const hr = { uid: 'hr1', roles: { hr: true } as RoleSet };
  const mgr = { uid: 'm1', roles: { manager: true } as RoleSet };
  it('active line manager decides; HR does not', () => {
    expect(canDecideEarlyOutFor(mgr, 'u1', 'm1', {})).toBe(true);
    expect(canDecideEarlyOutFor(hr, 'u1', 'm1', {})).toBe(false);
  });
  it('with no active line manager, HR decides', () => {
    expect(canDecideEarlyOutFor(hr, 'u1', 'm1', { archived: true })).toBe(true);
    expect(canDecideEarlyOutFor(hr, 'u1', undefined, null)).toBe(true);
    expect(canDecideEarlyOutFor(mgr, 'u1', 'm1', { archived: true })).toBe(false);
  });
  it('never your own request', () => {
    expect(canDecideEarlyOutFor(hr, 'hr1', undefined, null)).toBe(false);
  });
});
