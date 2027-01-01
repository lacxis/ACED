import { useEffect, useState } from 'react';
import type { Announcement, RollCall, RollCallLive, RollCallPerson, RunningLate, Whereabout } from '@/types';
import type { DayInput, DayResult } from '../../server/day';
import { callServer } from './api';
import { listen, useNode } from './people';

/** Running late, notices, places, roll calls and the calendar link. Read live here; every write goes through the day function. */
export const callDay = (input: DayInput) => callServer<DayResult>('day', input);

export const useWhereabouts = (date: string) => useNode<Record<string, Whereabout>>(`whereabouts/${date}`);
export const useMyLate = (uid: string | null, date: string) => useNode<RunningLate>(uid && `runningLate/${date}/${uid}`);
/** Who has said they're running late. Company-wide readers listen once; a line manager listens to each of their people. */
export function useRunningLate(uids: string[], date: string, wide: boolean): Record<string, RunningLate> {
  const all = useNode<Record<string, RunningLate>>(wide ? `runningLate/${date}` : null);
  const [mine, setMine] = useState<Record<string, RunningLate>>({});
  const key = wide ? '' : uids.join(',');
  useEffect(() => {
    setMine({});
    if (!key) return;
    const offs = key.split(',').map((u) => listen(`runningLate/${date}/${u}`, (v) => setMine((m) => {
      if (!v && !m[u]) return m;
      const n = { ...m }; if (v) n[u] = v as RunningLate; else delete n[u];
      return n;
    })));
    return () => offs.forEach((o) => o());
  }, [key, date]);
  return wide ? all ?? {} : mine;
}

/** Your own number; everyone's only for HR, admin and executives. */
export const useMyPhone = (uid: string | null) => useNode<string>(uid && `phones/${uid}`);
export const usePhones = () => useNode<Record<string, string>>('phones');

export const useRollCallLive = () => useNode<RollCallLive>('rollCallLive');
export const useMyRollCall = (id: string | null, uid: string) => useNode<RollCallPerson>(id && `rollCalls/${id}/people/${uid}`);
/** Every roll call, newest first; for people who see the whole company. */
export function useRollCalls(on: boolean): (RollCall & { id: string })[] | undefined {
  const v = useNode<Record<string, RollCall>>(on ? 'rollCalls' : null);
  return v === undefined ? undefined : Object.entries(v ?? {}).map(([id, r]) => ({ ...r, id })).sort((a, b) => b.startedAt - a.startedAt);
}

/** When a notice was posted, in ms. Older ones kept only their day. */
export const postedAt = (a: Pick<Announcement, 'at' | 'createdAt'>) => a.at ?? Date.parse(`${a.createdAt}T12:00:00Z`);
export function useNotices(): Announcement[] | undefined {
  const v = useNode<Record<string, Omit<Announcement, 'id'>>>('announcements');
  return v === undefined ? undefined : Object.entries(v ?? {}).map(([id, a]) => ({ ...a, id })).sort((a, b) => postedAt(b) - postedAt(a));
}
