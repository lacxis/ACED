import './Ring.css';
import './ArrivalDial.css';

export type ArrivalKind = 'in' | 'late' | 'home' | 'client';
export interface Arrival { id: string; name: string; at: number; kind: ArrivalKind }
const C = 150; const R = 112; const START = 420; const SPAN = 720; const LANE = 11;
const LANES = Array.from({ length: 6 }, (_, i) => R + 5 - i * LANE);
const inDial = (m: number) => Math.min(START + SPAN - 1, Math.max(START, m));
const xy = (min: number, r: number) => {
  const a = ((min - START) / SPAN) * Math.PI * 2 - Math.PI / 2;
  return { cx: Number((C + r * Math.cos(a)).toFixed(1)), cy: Number((C + r * Math.sin(a)).toFixed(1)) };
};
const minutesFor = (px: number, r: number) => (px / r) * (SPAN / (Math.PI * 2));
const tick = (min: number, r0: number, r1: number) => { const a = xy(min, r0); const b = xy(min, r1); return `M${a.cx} ${a.cy}L${b.cx} ${b.cy}`; };
const HOURS = Array.from({ length: 12 }, (_, i) => tick(START + i * 60, R + 12, R + 21)).join('');
const LABELS = [0, 3, 6, 9].map((h) => ({ at: START + h * 60, text: String(((6 + h) % 12) + 1) }));

/** Each arrival at its own time; people who came in together step inwards so no dot hides another. */
export function placeArrivals(list: Arrival[]): (Arrival & { min: number; r: number })[] {
  const out: (Arrival & { min: number; r: number })[] = [];
  for (const a of [...list].sort((x, y) => x.at - y.at)) {
    const min = inDial(a.at);
    // Outermost lane with room; if a rush fills them all, the lane where the last dot is furthest away.
    const room = (r: number) => Math.min(Infinity, ...out.filter((p) => p.r === r).map((p) => Math.abs(p.min - min) / minutesFor(LANE, r)));
    const r = LANES.find((l) => room(l) >= 1) ?? LANES.reduce((best, l) => (room(l) > room(best) ? l : best));
    out.push({ ...a, min, r });
  }
  return out;
}

const WORD: Record<ArrivalKind, string> = { in: 'in', late: 'late', home: 'home', client: 'client site' };

/** The floor on a 7 am to 7 pm dial. `out` people wait as dashed dots just ahead of the now marker. */
export function ArrivalDial({ arrivals, out, nowMin, time, value, caption, label }: {
  arrivals: Arrival[]; out: { id: string; name: string }[]; nowMin: number; time: (m: number) => string; value: string; caption: string; label: string;
}) {
  const now = inDial(nowMin);
  return (
    <svg className="ui-dial" viewBox="-6 -6 312 312" role="img" aria-label={label}>
      <circle className="ui-ring__track" cx={C} cy={C} r={R} />
      <path className="ui-ring__hr" d={HOURS} />
      {LABELS.map((l) => { const p = xy(l.at, R + 32); return <text key={l.at} className="ui-dial__h" x={p.cx} y={p.cy} textAnchor="middle" dominantBaseline="central">{l.text}</text>; })}
      <path className="ui-dial__now" d={tick(now, R - 14, R + 14)} />
      {placeArrivals(arrivals).map((a) => <circle key={a.id} className={`ui-dial__d is-${a.kind}`} {...xy(a.min, a.r)} r="4.4"><title>{`${a.name}, ${WORD[a.kind]}, ${time(a.at)}`}</title></circle>)}
      {out.map((p, i) => {
        const r = LANES[i % 4];
        return <circle key={p.id} className="ui-dial__d is-out" {...xy(now + minutesFor(LANE, r) * (1 + Math.floor(i / 4)), r)} r="4.4"><title>{`${p.name}, not in`}</title></circle>;
      })}
      <text className="ui-floor__v" x={C} y="154" textAnchor="middle">{value}</text>
      <text className="ui-floor__c" x={C} y="174" textAnchor="middle">{caption}</text>
    </svg>
  );
}
