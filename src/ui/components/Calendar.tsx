import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { addDays, monthGrid } from '../logic/calendar';
import './Calendar.css';

export type CalendarMark = 'holiday' | 'leave' | 'away' | 'pending';
export interface CalendarProps {
  month: string;
  marks?: Record<string, CalendarMark>;
  onSelect?: (date: string) => void;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** One distinct shape per mark (decoration only: the day's label names the mark). */
const SHAPE: Record<CalendarMark, JSX.Element> = {
  holiday: <path d="M4 0.5 7.5 4 4 7.5 0.5 4Z" />, // diamond
  leave: <circle cx="4" cy="4" r="3.5" />, // filled dot
  away: <path d="M4 0.5 7.5 7.5H0.5Z" />, // triangle
  pending: <circle cx="4" cy="4" r="2.75" fill="none" stroke="currentColor" strokeWidth="1.5" />, // ring
};
const WEEK_HEAD = [1, 2, 3, 4, 5, 6, 0];

function fullLabel(date: string, mark?: CalendarMark) {
  const [y, m, d] = date.split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${d} ${MONTHS[m - 1]} ${y}${mark ? `, ${mark}` : ''}`;
}

/** APG date grid: one tab stop (roving tabindex), arrows move by day/week, Home/End jump within the week. */
export function Calendar({ month, marks = {}, onSelect }: CalendarProps) {
  const titleId = useId();
  const cells = useMemo(() => monthGrid(month, 1), [month]);
  const first = `${month}-01`;
  const [focused, setFocused] = useState(first);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dates = cells.map((c) => c.date);
  const current = dates.includes(focused) ? focused : first;

  const move = (to: string) => {
    if (!dates.includes(to)) return;
    setFocused(to);
    refs.current[to]?.focus();
  };
  const onKey = (e: KeyboardEvent, date: string) => {
    const idx = dates.indexOf(date);
    const rowStart = dates[idx - (idx % 7)]; const rowEnd = dates[idx - (idx % 7) + 6];
    const target =
      e.key === 'ArrowRight' ? addDays(date, 1) : e.key === 'ArrowLeft' ? addDays(date, -1)
      : e.key === 'ArrowDown' ? addDays(date, 7) : e.key === 'ArrowUp' ? addDays(date, -7)
      : e.key === 'Home' ? rowStart : e.key === 'End' ? rowEnd : null;
    if (!target) return;
    e.preventDefault();
    move(target);
  };

  const [y, m] = month.split('-').map(Number);
  const rows = Array.from({ length: 6 }, (_, r) => cells.slice(r * 7, r * 7 + 7));
  return (
    <div className="ui-cal">
      <div className="ui-cal__title" id={titleId}>{MONTHS[m - 1]} {y}</div>
      <div role="grid" aria-labelledby={titleId} className="ui-cal__grid">
        <div role="row" className="ui-cal__row">
          {WEEK_HEAD.map((d) => <div key={d} role="columnheader" aria-label={DAYS[d]} className="ui-cal__dow">{DAYS[d].slice(0, 3)}</div>)}
        </div>
        {rows.map((row, r) => (
          <div role="row" className="ui-cal__row" key={r}>
            {row.map((c) => {
              const mark = marks[c.date];
              return (
                <div role="gridcell" key={c.date} className="ui-cal__cell">
                  <button
                    type="button" aria-label={fullLabel(c.date, mark)} ref={(el) => { refs.current[c.date] = el; }} tabIndex={c.date === current ? 0 : -1}
                    className={`ui-cal__day${c.inMonth ? '' : ' ui-cal__day--out'}${mark ? ` ui-cal__day--${mark}` : ''}`}
                    onKeyDown={(e) => onKey(e, c.date)} onFocus={() => setFocused(c.date)} onClick={() => onSelect?.(c.date)}
                  >
                    <span aria-hidden="true">{Number(c.date.slice(8))}</span>
                    {mark && <svg className="ui-cal__mark" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true" focusable="false">{SHAPE[mark]}</svg>}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
