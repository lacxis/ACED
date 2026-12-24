import { useState } from 'react';
import type { Employee } from '@/types';
import { reasonFor } from '@/services/api';
import { useToast } from '@/ui/components';

export const full = (p?: Employee) => (p ? `${p.firstName} ${p.lastName}`.trim() : 'Someone who left');

/** Everyone below a person. They can't be that person's line manager, or the line would loop. */
export function below(uid: string, staff: Employee[], seen = new Set<string>()): Set<string> {
  for (const p of staff) if (p.reportingManager === uid && !seen.has(p.uid)) { seen.add(p.uid); below(p.uid, staff, seen); }
  return seen;
}

/** Who can be someone's line manager. The admin can't pick themselves: it would open private records to them. */
export function ManagerOptions({ me, staff, subject, current }: { me: string; staff: Employee[]; subject?: string; current?: string }) {
  const no = subject ? below(subject, staff) : new Set<string>();
  const list = staff.filter((p) => p.uid === current || (!p.archived && p.uid !== me && p.uid !== subject && !no.has(p.uid)));
  return <><option value="">Nobody</option>{list.map((p) => <option key={p.uid} value={p.uid}>{full(p)}</option>)}</>;
}

/** Run one change on the server: busy while it runs, then a short message either way. Resolves false when refused. */
export function useAct() {
  const { show } = useToast();
  const [busy, setBusy] = useState('');
  const act = async (key: string, run: () => Promise<unknown>, ok: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    try { await run(); if (ok) show(ok); return true; } catch (e) { show(reasonFor(e, 'That didn’t save. Check it and try again.'), 'error'); return false; } finally { setBusy(''); }
  };
  return { busy, act };
}
