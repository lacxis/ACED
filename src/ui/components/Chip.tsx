import './Chip.css';

export type ChipStatus = 'in' | 'late' | 'out' | 'home' | 'client' | 'leave';
// A distinct glyph per status so meaning never rests on colour alone; the label is always rendered too.
const GLYPH: Record<ChipStatus, string> = { in: '●', late: '◐', out: '○', home: '⌂', client: '◆', leave: '–' };

export function Chip({ status, label }: { status: ChipStatus; label: string }) {
  return (
    <span className={`ui-chip ui-chip--${status}`}>
      <span aria-hidden="true">{GLYPH[status]}</span>
      {label}
    </span>
  );
}
