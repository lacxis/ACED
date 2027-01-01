import { useEffect, useState } from 'react';
import { ref, onValue } from 'firebase/database';
import { db } from '@/firebase/config';
import type { Certificate, Celebrate, Handover, Onboarding, Policy, Thanks, Win } from '@/types';
import type { PeopleInput } from '../../server/people';
import { callServer } from './api';

/** The review's additions for people: one listener per node, read-only; every write goes through the people function. */

export const callPeople = (input: PeopleInput) => callServer<{ id?: string }>('people', input);

type Keyed<T> = T & { id: string };

/** onValue that never throws: a listener that cannot start (no database, as in screen tests) reads as empty. */
export function listen(path: string, cb: (v: unknown, exists: boolean) => void): () => void {
  try {
    return onValue(ref(db, path), (s) => cb(s.val(), s.exists()), () => cb(null, false));
  } catch {
    cb(null, false);
    return () => {};
  }
}

/** Listen to one node; `null` path = not wanted (no listener). Errors read as empty. */
export function useNode<T>(path: string | null): T | null | undefined {
  const [val, setVal] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    if (!path) { setVal(null); return; }
    setVal(undefined);
    return listen(path, (v) => setVal((v as T) ?? null));
  }, [path]);
  return val;
}

/** A keyed node as a list, newest first by `field`. undefined while loading. */
function useList<T extends object>(path: string | null, field: keyof T): Keyed<T>[] | undefined {
  const v = useNode<Record<string, T>>(path);
  if (v === undefined) return undefined;
  return Object.entries(v ?? {})
    .map(([id, x]) => ({ ...x, id }))
    .sort((a, b) => (a[field] < b[field] ? 1 : a[field] > b[field] ? -1 : 0));
}

export const useCerts = (uid: string | null) => useList<Certificate>(uid && `certs/${uid}`, 'addedAt');
export const useWins = (uid: string | null) => useList<Win>(uid && `wins/${uid}`, 'at');
export const useThanks = (uid: string | null) => useList<Thanks>(uid && `thanks/${uid}`, 'at');
export const useShownThanks = (uid: string | null) => useList<Thanks>(uid && `thanksShown/${uid}`, 'at');
export const useHandovers = (uid: string | null) => useList<Handover>(uid && `handovers/${uid}`, 'at');
export const usePolicies = () => useList<Policy>('policies', 'postedAt');
export const useCelebrate = () => useNode<Record<string, Celebrate>>('celebrate');
export const useOnboarding = (uid: string | null) => useNode<Onboarding>(uid && `onboarding/${uid}`);
export const useAllOnboarding = (on: boolean) => useNode<Record<string, Onboarding>>(on ? 'onboarding' : null);
/** officePlan/{monday}: uid → { date: true }. */
export const useOfficePlan = (monday: string | null) => useNode<Record<string, Record<string, true>>>(monday && `officePlan/${monday}`);
/** policyAcks/{id}/{uid} for one person, or every ack for HR and admin. */
export const useMyAck = (id: string | null, uid: string) => useNode<number>(id && `policyAcks/${id}/${uid}`);
export const useAllAcks = (on: boolean) => useNode<Record<string, Record<string, number>>>(on ? 'policyAcks' : null);

/** Every policy this person has not yet accepted. undefined while loading. */
export function useUnreadPolicies(uid: string): Keyed<Policy>[] | undefined {
  const list = usePolicies();
  const [acks, setAcks] = useState<Record<string, true> | undefined>(undefined);
  const ids = (list ?? []).map((p) => p.id).join(',');
  useEffect(() => {
    if (!ids) { setAcks({}); return; }
    const got: Record<string, true> = {}; const seen = new Set<string>();
    const ks = ids.split(',');
    const offs = ks.map((id) => listen(`policyAcks/${id}/${uid}`, (_v, exists) => {
      if (exists) got[id] = true; else delete got[id];
      seen.add(id); if (seen.size === ks.length) setAcks({ ...got });
    }));
    return () => offs.forEach((o) => o());
  }, [ids, uid]);
  if (list === undefined || acks === undefined) return undefined;
  return list.filter((p) => !acks[p.id]);
}
