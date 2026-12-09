import { describe, it, expect } from 'vitest';
import { leaveApprovers, correctionApprovers, earlyOutApprovers } from './notify';
import type { Employee } from '@/types';

const emp = (uid: string, over: Partial<Employee> = {}): Employee => ({
  uid, firstName: uid, lastName: 'X', email: `${uid}@acedconsulting.com`,
  department: 'Ops', position: 'Staff', roles: {}, ...over,
});

const mgr = emp('mgr', { roles: { manager: true } });
const admin1 = emp('a1', { roles: { admin: true } });
const admin2 = emp('a2', { roles: { admin: true } });
const worker = emp('w', { reportingManager: 'mgr' });
const orphan = emp('o');
const staff = [mgr, admin1, admin2, worker, orphan];

describe('leaveApprovers', () => {
  it('routes to the line manager when the person has one', () => {
    expect(leaveApprovers(worker, staff).map((e) => e.uid)).toEqual(['mgr']);
  });
  it('falls back to all admins when there is no line manager', () => {
    expect(leaveApprovers(orphan, staff).map((e) => e.uid).sort()).toEqual(['a1', 'a2']);
  });
});

describe('earlyOutApprovers', () => {
  it('mirrors leave routing — line manager, else admins', () => {
    expect(earlyOutApprovers(worker, staff).map((e) => e.uid)).toEqual(['mgr']);
    expect(earlyOutApprovers(orphan, staff).map((e) => e.uid).sort()).toEqual(['a1', 'a2']);
  });
});

describe('correctionApprovers', () => {
  it('always routes to admins only', () => {
    expect(correctionApprovers(staff).map((e) => e.uid).sort()).toEqual(['a1', 'a2']);
  });
});
