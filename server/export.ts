import type { AttendanceRecord, LeaveRequest, RoleGrants, RoleSet } from '../src/types';
import { seesCompanyWide } from '../src/domain/permissions';
import type { PersonRecords } from '../src/domain/register';
import { dayCsv, dayRow, finishedDays, monthCsv, monthRow, reportPeople, type ReportPerson } from '../src/domain/report';
import { businessDate } from '../src/domain/time';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { validDate } from './lib/dates';
import { loadLeaveTypes, loadSettings } from './lib/settings';

/** `team` narrows a company-wide report to one line manager's people ('none': people without one). */
export type ExportInput = ({ kind: 'month'; month: string } | { kind: 'day'; date: string }) & { team?: string };
export interface ExportFile { name: string; csv: string }

/** A month or one day as a CSV, for the people the caller can already see. */
export async function exportReport(store: Store, caller: Caller, input: ExportInput): Promise<ExportFile> {
  const inp = (input ?? {}) as { kind?: unknown; month?: unknown; date?: unknown; team?: unknown };
  const today = businessDate(store.now());
  const from = inp.kind === 'month' ? `${String(inp.month)}-01` : inp.date;
  if ((inp.kind !== 'month' && inp.kind !== 'day') || !validDate(from) || from > today) throw new ApiError('bad_request');
  if (inp.team !== undefined && typeof inp.team !== 'string') throw new ApiError('bad_request');

  const profiles = (await store.get<Record<string, Omit<ReportPerson, 'uid' | 'roles'>>>('usersPublic')) ?? {};
  const wide = seesCompanyWide(caller.roles);
  const active = (uid?: string) => !!uid && !!profiles[uid] && profiles[uid].archived !== true;
  const uids = Object.keys(profiles).filter((uid) => {
    const mgr = profiles[uid].reportingManager;
    if (!wide) return mgr === caller.uid;
    return !inp.team || (inp.team === 'none' ? !active(mgr) : mgr === inp.team);
  });
  if (!wide && !uids.length) throw new ApiError('forbidden', 403);

  const roles = (await store.get<Record<string, RoleSet & RoleGrants>>('roles')) ?? {};
  const people = reportPeople(uids.map((uid): ReportPerson => ({ ...profiles[uid], firstName: profiles[uid].firstName ?? '', lastName: profiles[uid].lastName ?? '', uid, roles: roles[uid] ?? {} })), from);
  const settings = await loadSettings(store);
  const to = inp.kind === 'month' ? `${String(inp.month)}-31` : from;
  const leaves: LeaveRequest[] = []; const data: Record<string, PersonRecords> = {};
  await Promise.all(people.map(async ({ uid }) => {
    // Only the days asked for, plus the first ever one: never a whole history.
    const [recs, first, lv] = await Promise.all([
      store.range<AttendanceRecord>(`records/${uid}`, { from, to }), store.range<AttendanceRecord>(`records/${uid}`, { limit: 1 }),
      store.get<Record<string, Omit<LeaveRequest, 'id' | 'uid'>>>(`leaves/${uid}`),
    ]);
    data[uid] = { recs, first: Object.keys(first)[0] };
    for (const [id, l] of Object.entries(lv ?? {})) leaves.push({ ...l, id, uid });
  }));

  if (inp.kind === 'day') return { name: `aced-register-${from}.csv`, csv: dayCsv(people.map((p) => [p, dayRow(p, from, data[p.uid], leaves, settings, today)])) };
  const month = String(inp.month); const days = finishedDays(month, today, settings);
  const types = (await loadLeaveTypes(store)).map((t) => t.name);
  return { name: `aced-attendance-${month}.csv`, csv: monthCsv(people.map((p) => [p, monthRow(p, days, data[p.uid], leaves, settings, today)]), types) };
}
