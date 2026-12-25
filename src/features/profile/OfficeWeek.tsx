import { useState } from 'react';
import type { Employee } from '@/types';
import { useToday } from '@/data/useToday';
import { addDays, fmtDay } from '@/domain/dates';
import { reasonFor } from '@/services/api';
import { callPeople, useOfficePlan } from '@/services/people';
import { Card, useToast } from '@/ui/components';

/** Monday of the week a date falls in. */
export const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));

/** Office days ahead: tap the days you'll be in; everyone sees how many are coming. Saves on each tap. */
export function OfficeWeek({ me, bare = false }: { me: Employee; bare?: boolean }) {
  const today = useToday();
  const thisMon = mondayOf(today);
  const [week, setWeek] = useState(() => (new Date(`${today}T12:00:00Z`).getUTCDay() >= 4 || new Date(`${today}T12:00:00Z`).getUTCDay() === 0 ? addDays(thisMon, 7) : thisMon));
  const plan = useOfficePlan(week);
  const [busy, setBusy] = useState(false);
  const { show } = useToast();
  const days = [0, 1, 2, 3, 4].map((n) => addDays(week, n));
  const mine = new Set(Object.keys(plan?.[me.uid] ?? {}));
  const count = (d: string) => Object.values(plan ?? {}).filter((p) => p?.[d]).length;
  const flip = async (d: string) => {
    if (d < today || busy) return;
    const next = new Set(mine); if (next.has(d)) next.delete(d); else next.add(d);
    setBusy(true);
    try { await callPeople({ action: 'plan.set', week, days: [...next].sort() }); }
    catch (e) { show(reasonFor(e, 'Could not save it. Try again.'), 'error'); } finally { setBusy(false); }
  };
  const body = (
    <>
      <div className="prof__head">
        <h2>Office days ahead</h2>
        <div className="prof__seg" role="group" aria-label="Which week">
          <button type="button" aria-pressed={week === thisMon} onClick={() => setWeek(thisMon)}>This week</button>
          <button type="button" aria-pressed={week !== thisMon} onClick={() => setWeek(addDays(thisMon, 7))}>Next week</button>
        </div>
      </div>
      <p className="prof__hint">Tap the days you’ll be in, so colleagues can plan to meet. It isn’t a promise.</p>
      <div className="prof__week" aria-busy={plan === undefined || busy || undefined}>
        {days.map((d) => {
          const on = mine.has(d); const n = count(d); const past = d < today;
          return (
            <button key={d} type="button" className={`prof__day${on ? ' is-on' : ''}`} aria-pressed={on} disabled={past}
              aria-label={`${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' })}: ${on ? 'you’re in' : 'not planned'}, ${n} planned`}
              onClick={() => void flip(d)}>
              <span>{fmtDay(d, { weekday: 'short' })}</span>
              <b>{Number(d.slice(8))}</b>
              <small>{n ? `${n} in` : '–'}</small>
            </button>
          );
        })}
      </div>
    </>
  );
  return bare ? <div className="prof">{body}</div> : <Card as="section">{body}</Card>;
}
