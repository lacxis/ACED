import { useEffect, useState, useCallback } from 'react';
import type { Employee, AttendanceRecord, LeaveRequest, AttendanceSettings, CorrectionRequest, Announcement, Appraisal, EarlyOut } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { DEFAULT_LEAVE_TYPES, type LeaveType } from '@/domain/leave';
import * as api from './db';

export function useStaff() {
  const [staff, setStaff] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeStaff((s) => { setStaff(s); setLoading(false); }), []);
  return { staff, loading };
}

export function useRecord(uid: string, date: string) {
  const [rec, setRec] = useState<AttendanceRecord | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeRecord(uid, date, (r) => { setRec(r); setLoading(false); }), [uid, date]);
  return { rec, loading };
}

export function useHistory(uid: string) {
  const [history, setHistory] = useState<{ date: string; rec: AttendanceRecord }[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    api.getHistory(uid).then((h) => { setHistory(h); setLoading(false); });
  }, [uid]);
  useEffect(() => { reload(); }, [reload]);
  return { history, loading, reload };
}

export function useTodayFor(uids: string[], date: string) {
  const key = uids.join(',');
  const [map, setMap] = useState<Record<string, AttendanceRecord | null>>({});
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    if (!uids.length) { setMap({}); setLoading(false); return; }
    setLoading(true);
    api.getTodayFor(uids, date).then((m) => { setMap(m); setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, date]);
  useEffect(() => { reload(); }, [reload]);
  return { map, loading, reload };
}

export function useMonthRecords(uids: string[], month: string) {
  const key = uids.join(',');
  const [data, setData] = useState<Record<string, Record<string, AttendanceRecord>>>({});
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!uids.length) { setData({}); setLoading(false); return; }
    setLoading(true);
    api.getRecordsForMonth(uids, month).then((d) => { setData(d); setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, month]);
  return { data, loading };
}

export function useMyLeaves(uid: string) {
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeMyLeaves(uid, (l) => { setLeaves(l); setLoading(false); }), [uid]);
  return { leaves, loading };
}

/** A leave reason from leaveReasons/{uid}/{id}. Empty until loaded, or when the viewer may not read it. */
export function useLeaveReason(uid: string, id: string) {
  const [reason, setReason] = useState('');
  useEffect(() => api.subscribeLeaveReason(uid, id, setReason), [uid, id]);
  return reason;
}

export function useAllLeaves(enabled: boolean) {
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled) { setLeaves([]); setLoading(false); return; }
    return api.subscribeAllLeaves((l) => { setLeaves(l); setLoading(false); });
  }, [enabled]);
  return { leaves, loading };
}

export function useLeavesFor(uids: string[]) {
  const key = uids.join(',');
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!uids.length) { setLeaves([]); setLoading(false); return; }
    return api.subscribeLeavesFor(uids, (l) => { setLeaves(l); setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { leaves, loading };
}

export function useMyCorrections(uid: string) {
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeMyCorrections(uid, (c) => { setCorrections(c); setLoading(false); }), [uid]);
  return { corrections, loading };
}

export function useAllCorrections(enabled: boolean) {
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled) { setCorrections([]); setLoading(false); return; }
    return api.subscribeAllCorrections((c) => { setCorrections(c); setLoading(false); });
  }, [enabled]);
  return { corrections, loading };
}

export function useMyEarlyOut(uid: string, date: string) {
  const [req, setReq] = useState<EarlyOut | null>(null);
  useEffect(() => api.subscribeMyEarlyOut(uid, date, setReq), [uid, date]);
  return req;
}

export function useAllEarlyOut(enabled: boolean) {
  const [items, setItems] = useState<EarlyOut[]>([]);
  useEffect(() => {
    if (!enabled) { setItems([]); return; }
    return api.subscribeAllEarlyOut(setItems, () => setItems([]));
  }, [enabled]);
  return items;
}

export function useEarlyOutFor(reportUids: string[]) {
  const key = reportUids.join(',');
  const [items, setItems] = useState<EarlyOut[]>([]);
  useEffect(() => {
    if (!reportUids.length) { setItems([]); return; }
    return api.subscribeEarlyOutFor(reportUids, setItems);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return items;
}

/** Count of items awaiting this person's approval (for the bell badge).
 *  `decidesCorrections`: canDecideCorrections(roles) — HR, not admin. */
export function useApprovalCount(companyWide: boolean, reportUids: string[], decidesCorrections: boolean): number {
  const all = useAllLeaves(companyWide);
  const scoped = useLeavesFor(reportUids);
  const corr = useAllCorrections(decidesCorrections);
  const earlyAll = useAllEarlyOut(companyWide);
  const earlyScoped = useEarlyOutFor(companyWide ? [] : reportUids);
  const leaves = companyWide ? all.leaves : scoped.leaves;
  const early = companyWide ? earlyAll : earlyScoped;
  return leaves.filter((l) => l.status === 'pending').length
    + corr.corrections.filter((c) => c.status === 'pending').length
    + early.filter((e) => e.status === 'pending').length;
}

export function useMyAppraisals(uid: string) {
  const [appraisals, setAppraisals] = useState<Appraisal[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeMyAppraisals(uid, (a) => { setAppraisals(a); setLoading(false); }), [uid]);
  return { appraisals, loading };
}

export function useAllAppraisals(enabled: boolean) {
  const [appraisals, setAppraisals] = useState<Appraisal[]>([]);
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled) { setAppraisals([]); setLoading(false); return; }
    return api.subscribeAllAppraisals(
      (a) => { setAppraisals(a); setLoading(false); },
      () => { setAppraisals([]); setLoading(false); },
    );
  }, [enabled]);
  return { appraisals, loading };
}

export function useManagerAppraisals(reportUids: string[]) {
  const key = reportUids.join(',');
  const [appraisals, setAppraisals] = useState<Appraisal[]>([]);
  useEffect(() => {
    if (!reportUids.length) { setAppraisals([]); return; }
    return api.subscribeManagerAppraisals(reportUids, setAppraisals);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return appraisals;
}

export function usePmAppraisals(pmUid: string, enabled: boolean) {
  const [appraisals, setAppraisals] = useState<Appraisal[]>([]);
  useEffect(() => {
    if (!enabled || !pmUid) { setAppraisals([]); return; }
    return api.subscribePmAppraisals(pmUid, setAppraisals);
  }, [pmUid, enabled]);
  return appraisals;
}

export function useAnnouncements() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => api.subscribeAnnouncements((a) => { setAnnouncements(a); setLoading(false); }), []);
  return { announcements, loading };
}

export function useSettings(): AttendanceSettings {
  const [settings, setSettings] = useState<AttendanceSettings>(DEFAULT_SETTINGS);
  useEffect(() => api.subscribeSettings((s) => { if (s) setSettings({ ...DEFAULT_SETTINGS, ...s }); }), []);
  return settings;
}

export function useLeaveTypes(): LeaveType[] {
  const [types, setTypes] = useState<LeaveType[]>(DEFAULT_LEAVE_TYPES);
  useEffect(() => api.subscribeLeaveTypes((t) => { if (t && t.length) setTypes(t); }), []);
  return types;
}

export function useLeaveEntitlements(uid: string): Record<string, number> {
  const [map, setMap] = useState<Record<string, number>>({});
  useEffect(() => { if (!uid) { setMap({}); return; } return api.subscribeLeaveEntitlements(uid, setMap); }, [uid]);
  return map;
}

export function useAudit(enabled: boolean) {
  const [entries, setEntries] = useState<api.AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!enabled) { setEntries([]); setLoading(false); return; }
    setLoading(true);
    return api.subscribeAudit((e) => { setEntries(e); setLoading(false); }, () => { setEntries([]); setLoading(false); });
  }, [enabled]);
  return { entries, loading };
}

export function useClients(): string[] {
  const [clients, setClients] = useState<string[]>([]);
  useEffect(() => api.subscribeClients((c) => setClients(c ?? [])), []);
  return clients;
}
