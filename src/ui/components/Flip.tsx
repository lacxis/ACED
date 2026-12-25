import { useEffect, useRef, useState } from 'react';
import './Flip.css';

/** Text that flips its letters when it changes, like an arrivals board: "Not in yet" turning into "In 8:41".
 *  It shows as plain text on first render and with reduced motion (the CSS turns the flip off). */
export function Flip({ text }: { text: string }) {
  const first = useRef(true);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setTurn((n) => n + 1);
  }, [text]);
  if (!turn) return <>{text}</>;
  return (
    <span className="ui-flip" key={turn} aria-label={text}>
      {[...text].map((c, i) => <span key={i} aria-hidden="true" style={{ animationDelay: `${Math.min(i, 14) * 24}ms` }}>{c === ' ' ? '\u00a0' : c}</span>)}
    </span>
  );
}
