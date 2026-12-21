import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Employee, AttendanceRecord, AttendanceSettings, Announcement } from '@/types';
import { DEFAULT_SETTINGS } from '@/domain/schedule';
import { DEFAULT_LEAVE_TYPES, type LeaveType } from '@/domain/leave';
import { businessDate } from '@/domain/time';
import { useAuth } from '@/context/AuthContext';
import * as api from '@/services/db';
import type { Resource } from './resource';
import { sharedFor, type SharedListener } from './shared';
import { readSettings, saveSettings } from './offlineCache';

const LOADING: Resource<never> = { status: 'loading' };

const staffL = () => sharedFor<Employee[]>('staff', (d, e) => api.subscribeStaff(d, e));
const settingsL = () => sharedFor<AttendanceSettings>('settings', (d, e) =>
  api.subscribeSettings((s) => {
    const settings = { ...DEFAULT_SETTINGS, ...(s ?? {}) };
    saveSettings(settings); // the last good settings, for an offline start
    d(settings);
  }, e));
const leaveTypesL = () => sharedFor<LeaveType[]>('leaveTypes', (d, e) =>
  api.subscribeLeaveTypes((t) => d(t && t.length ? t : DEFAULT_LEAVE_TYPES), e));
const announcementsL = () => sharedFor<Announcement[]>('announcements', (d, e) => api.subscribeAnnouncements(d, e));
const recordL = (uid: string, date: string) =>
  sharedFor<AttendanceRecord | null>(`record/${uid}/${date}`, (d, e) => api.subscribeRecord(uid, date, d, e));

/** Read one shared listener as a Resource. */
function useShared<T>(l: SharedListener<T> | null): Resource<T> {
  const sub = useCallback((notify: () => void) => (l ? l.subscribe(notify) : () => {}), [l]);
  return useSyncExternalStore(sub, () => (l ? l.current() : (LOADING as Resource<T>)));
}

/** Shared listeners are module-level; the provider only marks where the data layer is available. */
export function DataProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export const useStaffResource = (): Resource<Employee[]> => useShared(staffL());
/** Live settings; while they load, the last good settings cached on this device (if any). */
export function useSettingsResource(): Resource<AttendanceSettings> {
  const r = useShared(settingsL());
  const cached = r.status === 'loading' ? readSettings() : null;
  return useMemo(() => (cached ? { status: 'ready', data: cached } : r), [cached, r]);
}
export const useLeaveTypesResource = (): Resource<LeaveType[]> => useShared(leaveTypesL());
export const useAnnouncementsResource = (): Resource<Announcement[]> => useShared(announcementsL());

/** The signed-in person's record for today. */
export function useMyTodayResource(): Resource<AttendanceRecord | null> {
  const { user } = useAuth();
  const uid = user?.uid;
  return useShared(uid ? recordL(uid, businessDate()) : null);
}

/** Today's records for the given uids (the ones the caller may see). Empty list is ready and empty. */
export function useTodayRegisterResource(uids: string[]): Resource<Record<string, AttendanceRecord | null>> {
  const key = uids.join(',');
  const date = businessDate();
  const listeners = useMemo(() => (key ? key.split(',').map((u) => [u, recordL(u, date)] as const) : []), [key, date]);
  const [, bump] = useState(0);
  useEffect(() => {
    const offs = listeners.map(([, l]) => l.subscribe(() => bump((n) => n + 1)));
    return () => offs.forEach((off) => off());
  }, [listeners]);

  if (!listeners.length) return { status: 'ready', data: {} };
  const states = listeners.map(([u, l]) => [u, l.current()] as const);
  const failed = states.filter(([, r]) => r.status === 'error');
  if (failed.length) {
    const first = failed[0][1] as Extract<Resource<unknown>, { status: 'error' }>;
    return { status: 'error', message: first.message, retry: () => failed.forEach(([, r]) => (r as typeof first).retry()) };
  }
  if (states.some(([, r]) => r.status === 'loading')) return { status: 'loading' };
  const data: Record<string, AttendanceRecord | null> = {};
  states.forEach(([u, r]) => { data[u] = (r as { data: AttendanceRecord | null }).data; });
  return { status: 'ready', data };
}
