import type { AttendanceSettings } from '../../src/types';
import { DEFAULT_SETTINGS } from '../../src/domain/schedule';
import { DEFAULT_LEAVE_TYPES, type LeaveType } from '../../src/domain/leave';
import type { Store } from './store';

export async function loadSettings(store: Store): Promise<AttendanceSettings> {
  const s = await store.get<AttendanceSettings>('settings/attendance');
  return s ? { ...DEFAULT_SETTINGS, ...s } : DEFAULT_SETTINGS;
}

export async function loadLeaveTypes(store: Store): Promise<LeaveType[]> {
  const t = await store.get<LeaveType[] | Record<string, LeaveType>>('settings/leaveTypes');
  if (!t) return DEFAULT_LEAVE_TYPES;
  const list = Array.isArray(t) ? t : Object.values(t);
  return list.length ? list : DEFAULT_LEAVE_TYPES;
}
