import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MonthFacts } from '@/domain/month';
import type { OnTimeRun } from '@/domain/run';
import type { SmartPick } from '@/domain/planner';
import { fmtDay, fmtRange } from '@/domain/dates';
import { hm, hmAp } from '@/features/today/view';

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const LONG = { weekday: 'long', day: 'numeric', month: 'long' } as const;

function lateText(f: MonthFacts, run: OnTimeRun, isNow: boolean): string {
  if (f.onTime === null) return 'No office arrivals this month yet.';
  if (!f.late.length) return 'Not one late morning.';
  const grace = f.late.filter((d) => run.days.some((x) => x.date === d && x.kind === 'grace')).length;
  const which = f.late.length === 1 ? `One late morning, ${fmtDay(f.late[0])}.` : `${f.late.length} late mornings: ${list(f.late.slice(0, 4).map((d) => fmtDay(d, { day: 'numeric', month: 'short' })))}${f.late.length > 4 ? ' and more' : ''}.`;
  const covered = grace === f.late.length ? (grace === 1 ? ' A grace day covered it' : ' Grace days covered them') : '';
  return `${which}${covered}${covered ? (isNow && run.run ? `, so your run of ${run.run} carried on.` : '.') : ''}`;
}

/** The month in four cards. Tap anywhere to go on; the buttons do the same for keyboards and screen readers. */
export function Story({ month, isNow, facts: f, run, left, tip }: { month: string; isNow: boolean; facts: MonthFacts; run: OnTimeRun; left: number; tip?: SmartPick }) {
  const nav = useNavigate();
  const [i, setI] = useState(0);
  const name = fmtDay(`${month}-15`, { month: 'long' });
  const places = list([f.office && `${f.office} at the office`, f.home && `${f.home} at home`, f.client && `${f.client} with a client`].filter(Boolean) as string[]);
  const cards = [
    { k: isNow ? `Your ${name} so far` : `Your ${name}`, v: String(f.worked), d: f.worked ? `${f.worked === 1 ? 'day' : 'days'} at work: ${places}.` : 'days at work.' },
    { k: 'On time', v: f.onTime === null ? '–' : `${f.onTime}%`, d: lateText(f, run, isNow) },
    { k: 'Earliest arrival', v: f.earliest ? hm(f.earliest.at) : '–', d: f.earliest ? `${hmAp(f.earliest.at).split(' ')[1]} on ${fmtDay(f.earliest.date, LONG)}.${f.usual !== null ? ` You usually get in at ${hmAp(f.usual)}.` : ''}` : 'No office arrivals to compare yet.' },
    { k: 'Before the year ends', v: `${left} ${left === 1 ? 'day' : 'days'}`, d: `of leave left.${tip ? ` Take ${fmtRange(tip.start, tip.end)} and you’re off ${tip.total} days in a row.` : ''}` },
  ];
  const c = cards[i];
  const go = (n: number) => setI((n + cards.length) % cards.length);
  return (
    <section className={`story is-${i}`} aria-label={`${name} in four cards`} onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) go(i + 1); }}>
      <div className="story__bars" aria-hidden="true">{cards.map((x, n) => <i key={x.k} className={n <= i ? 'on' : ''} />)}</div>
      <div className="story__body" aria-live="polite">
        <h2>{c.k}</h2>
        <p key={i} className="story__v">{c.v}</p>
        <p className="story__d">{c.d}</p>
      </div>
      <div className="story__acts">
        {i === 3 && <button type="button" className="is-main" onClick={() => nav('/leave')}>Plan it</button>}
        <button type="button" disabled={i === 0} onClick={() => go(i - 1)}>Back</button>
        <button type="button" onClick={() => go(i + 1)}>{i === cards.length - 1 ? 'Start again' : 'Next'}</button>
        <span>{i + 1} of {cards.length}</span>
      </div>
    </section>
  );
}
