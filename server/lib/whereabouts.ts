import type { AttendanceRecord, Whereabout } from '../../src/types';

/**
 * What every colleague may see of someone's day: the place, and nothing else. Written beside the record by the
 * server, for today only, and gone once they clock out. The record itself stays private.
 */
export const whereabouts = (date: string, uid: string) => `whereabouts/${date}/${uid}`;

const PLACE: Record<AttendanceRecord['workLocation'], Whereabout> = { office: 'office', home: 'home', client_site: 'client' };
export function placeOf(r: AttendanceRecord | null | undefined): Whereabout | null {
  if (!r || r.clockOut || (!r.clockIn && !r.declared)) return null;
  return PLACE[r.workLocation] ?? null;
}
