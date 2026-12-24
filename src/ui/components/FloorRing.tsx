import './FloorRing.css';

/** in: full band. late: short inner band. away: two thin bands (home or client). out: outline. leave: thin line. */
export type FloorKind = 'in' | 'late' | 'away' | 'out' | 'leave';
const C = 150;
const at = (deg: number, r: number) => { const a = ((deg - 90) * Math.PI) / 180; return `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`; };
const arc = (a: number, b: number, r: number) => `M${at(a, r)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${at(b, r)}`;

/** The whole floor on one dial: a segment per person. Each kind has its own shape, so it reads without colour. */
export function FloorRing({ people, value, caption, label }: { people: FloorKind[]; value: string; caption: string; label: string }) {
  const w = 360 / Math.max(1, people.length);
  const gap = Math.min(1.4, w * 0.14);
  const seg = (i: number, r: number, cls: string, more = 0) => <path key={`${i}${cls}${r}`} className={`ui-floor__s ${cls}`} d={arc(i * w + gap + more, (i + 1) * w - gap - more, r)} />;
  return (
    <svg className="ui-floor" viewBox="8 8 284 284" role="img" aria-label={label}>
      {people.map((k, i) => (
        k === 'late' ? seg(i, 117, 'is-late')
        : k === 'away' ? [seg(i, 133, 'is-away'), seg(i, 115, 'is-away')]
        : k === 'out' ? [seg(i, 124, 'is-out'), seg(i, 124, 'is-hole', Math.min(0.9, w * 0.12))]
        : seg(i, 124, `is-${k}`)
      ))}
      <text className="ui-floor__v" x={C} y="160" textAnchor="middle">{value}</text>
      <text className="ui-floor__c" x={C} y="184" textAnchor="middle">{caption}</text>
    </svg>
  );
}

export function FloorKey({ items }: { items: { kind: FloorKind; label: string }[] }) {
  return <ul className="ui-floor__key">{items.map((i) => <li key={i.kind}><i className={`is-${i.kind}`} aria-hidden="true" />{i.label}</li>)}</ul>;
}
