import { useMemo } from 'react';
import type { CorrectionRequest, EarlyOut, Employee, LeaveRequest } from '@/types';
import { leaveApprovalAction } from '@/domain/leave';
import { canDecideCorrections, canDecideEarlyOutFor, hasActiveLineManager, isHR, myReports } from '@/domain/permissions';
import { useAllCorrections, useAllEarlyOut, useAllLeaves, useEarlyOutFor, useLeavesFor } from '@/services/hooks';
import * as api from '@/services/db';

export type Approval =
  | { kind: 'early'; key: string; uid: string; at: string; req: EarlyOut }
  | { kind: 'leave'; key: string; uid: string; at: string; req: LeaveRequest; final: boolean }
  | { kind: 'fix'; key: string; uid: string; at: string; req: CorrectionRequest };

/** Everything waiting for this person's own yes or no, most urgent first. The same rules as the server. */
export function useApprovals(me: Employee, staff: Employee[]) {
  const hr = isHR(me.roles);
  const reports = useMemo(() => (hr ? [] : myReports(me.uid, staff).map((s) => s.uid)), [hr, me.uid, staff]);
  const all = useAllLeaves(hr);
  const scoped = useLeavesFor(reports);
  const earlyAll = useAllEarlyOut(hr);
  const earlyScoped = useEarlyOutFor(reports);
  const fixes = useAllCorrections(canDecideCorrections(me.roles));
  const leaves = hr ? all.leaves : scoped.leaves;
  const early = hr ? earlyAll : earlyScoped;
  const corrections = fixes.corrections;

  const items = useMemo(() => {
    const row = (uid?: string | null) => (uid ? staff.find((s) => s.uid === uid) ?? null : null);
    const out: Approval[] = [];
    for (const e of early) {
      const mgr = row(e.uid)?.reportingManager;
      if (e.status === 'pending' && canDecideEarlyOutFor(me, e.uid, mgr, row(mgr))) out.push({ kind: 'early', key: `e/${e.uid}/${e.date}`, uid: e.uid, at: e.date, req: e });
    }
    for (const r of leaves) {
      const mgr = row(r.uid)?.reportingManager;
      const act = leaveApprovalAction(r, { isHR: hr, isLineManager: !!mgr && mgr === me.uid, hasLineManager: hasActiveLineManager(mgr, row(mgr)), isOwner: r.uid === me.uid });
      if (act) out.push({ kind: 'leave', key: `l/${r.uid}/${r.id}`, uid: r.uid, at: r.startDate, req: r, final: act === 'final' });
    }
    for (const c of corrections) {
      // An approval whose record change did not finish is still waiting: approving again completes it.
      if (c.uid !== me.uid && (c.status === 'pending' || (c.status === 'approved' && c.applying))) out.push({ kind: 'fix', key: `c/${c.uid}/${c.id}`, uid: c.uid, at: c.date, req: c });
    }
    const rank = { early: 0, leave: 1, fix: 2 };
    return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.at < b.at ? -1 : 1));
  }, [early, leaves, corrections, staff, me, hr]);

  return { items, leaves, early, corrections, loading: all.loading || scoped.loading || fixes.loading };
}

export function decide(a: Approval, approve: boolean, note = ''): Promise<void> {
  if (a.kind === 'early') return api.decideEarlyOut(a.uid, a.req.date, approve, note);
  if (a.kind === 'fix') return api.decideCorrection(a.uid, a.req.id, approve, note);
  return api.decideLeave(a.uid, a.req.id, approve, note);
}
