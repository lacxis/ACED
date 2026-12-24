import type { AttendanceSettings } from '../../src/types';
import { normalizeSettings } from '../../src/domain/schedule';
import { DEFAULT_LEAVE_TYPES, type LeaveType } from '../../src/domain/leave';
import type { Store } from './store';

export async function loadSettings(store: Store): Promise<AttendanceSettings> {
  return normalizeSettings(await store.get<AttendanceSettings>('settings/attendance'));
}

export async function loadLeaveTypes(store: Store): Promise<LeaveType[]> {
  const t = await store.get<LeaveType[] | Record<string, LeaveType>>('settings/leaveTypes');
  if (!t) return DEFAULT_LEAVE_TYPES;
  const list = Array.isArray(t) ? t : Object.values(t);
  return list.length ? list : DEFAULT_LEAVE_TYPES;
}
