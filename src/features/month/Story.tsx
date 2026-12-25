import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MonthDay, MonthFacts } from '@/domain/month';
import { useReducedMotion } from '@/ui/components/hooks';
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

export const STORY_MS = 7000;

/** The month in four cards, with the month's days stamped across the top. Tap the right of the card to go on,
 *  the left to go back; the buttons do the same for keyboards and screen readers. It plays through once by
 *  itself until anything is touched, and never with reduced motion. */
export function Story({ month, isNow, facts: f, run, left, tip, days = [] }: { month: string; isNow: boolean; facts: MonthFacts; run: OnTimeRun; left: number; tip?: SmartPick; days?: MonthDay[] }) {
  const nav = useNavigate();
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const playing = auto && !reduced;
  const name = fmtDay(`${month}-15`, { month: 'long' });
  const places = list([f.office && `${f.office} at the office`, f.home && `${f.home} at home`, f.client && `${f.client} with a client`].filter(Boolean) as string[]);
  const cards = [
    { k: isNow ? `Your ${name} so far` : `Your ${name}`, v: String(f.worked), d: f.worked ? `${f.worked === 1 ? 'day' : 'days'} at work: ${places}.` : 'days at work.' },
    { k: 'On time', v: f.onTime === null ? '–' : `${f.onTime}%`, d: lateText(f, run, isNow) },
    { k: 'Earliest arrival', v: f.earliest ? hm(f.earliest.at) : '–', d: f.earliest ? `${hmAp(f.earliest.at).split(' ')[1]} on ${fmtDay(f.earliest.date, LONG)}.${f.usual !== null ? ` You usually get in at ${hmAp(f.usual)}.` : ''}` : 'No office arrivals to compare yet.' },
    { k: 'Before the year ends', v: `${left} ${left === 1 ? 'day' : 'days'}`, d: `of leave left.${tip ? ` Take ${fmtRange(tip.start, tip.end)} and you’re off ${tip.total} days in a row.` : ''}` },
  ];
  const c = cards[i];
  const go = (n: number) => { setAuto(false); setI((n + cards.length) % cards.length); };
  useEffect(() => {
    if (!playing) return;
    if (i >= cards.length - 1) { setAuto(false); return; }
    const t = setTimeout(() => setI((n) => n + 1), STORY_MS);
    return () => clearTimeout(t);
  }, [playing, i, cards.length]);
  const stamps = [...days].sort((a, b) => (a.date < b.date ? -1 : 1));
  return (
    <section className={`story is-${i}`} aria-label={`${name} in four cards`} onClick={(e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      const box = e.currentTarget.getBoundingClientRect();
      go(e.clientX - box.left < box.width * 0.35 ? i - 1 : i + 1);
    }}>
      <div className="story__bars" aria-hidden="true">{cards.map((x, n) => <i key={x.k} className={n < i ? 'on' : n === i ? (playing ? 'is-now is-playing' : 'on') : ''} style={n === i && playing ? { animationDuration: `${STORY_MS}ms` } : undefined}><b /></i>)}</div>
      {stamps.length > 0 && (
        <ol className="story__days" aria-hidden="true">
          {stamps.map((d, n) => <li key={d.date} className={`is-${d.kind}`} style={{ animationDelay: `${n * 28}ms` }}>{Number(d.date.slice(8))}</li>)}
        </ol>
      )}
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
