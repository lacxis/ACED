import { useId, useState, type ReactNode } from 'react';
import { Logo } from '@/components/ui';
import { useNowMinute } from '@/data/useNowMinute';
import { useToday } from '@/data/useToday';
import { fmtDay } from '@/domain/dates';
import './Scene.css';

const pt = (deg: number, r: number) => { const t = ((deg - 90) * Math.PI) / 180; return `${(110 + r * Math.cos(t)).toFixed(1)} ${(110 + r * Math.sin(t)).toFixed(1)}`; };
const TICKS = Array.from({ length: 60 }, (_, i) => `M${pt(i * 6, 82)}L${pt(i * 6, i % 5 ? 86 : 90)}`).join('');

/** The app's dial, here counting steps or hours. */
export function StepDial({ of, done, now, big, text }: { of: number; done: number; now?: number; big: ReactNode; text: string }) {
  const w = 360 / of; const gap = 5;
  return (
    <div className="scn__dial">
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <path className="scn__tick" d={TICKS} />
        {Array.from({ length: of }, (_, i) => <path key={i} className={`scn__arc${i < done ? ' is-done' : i === now ? ' is-now' : ''}`} d={`M${pt(i * w + gap, 100)}A100 100 0 0 1 ${pt((i + 1) * w - gap, 100)}`} />)}
      </svg>
      <div className="scn__mid"><b>{big}</b><small>{text}</small></div>
    </div>
  );
}
/** The time now, with the hours passed filled in. */
export function ClockDial() {
  const now = useNowMinute(); const today = useToday();
  const h = Math.floor(now / 60);
  return <StepDial of={12} done={h % 12} big={`${h % 12 || 12}:${String(now % 60).padStart(2, '0')}`} text={fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })} />;
}
export function useGreeting(): string {
  const now = useNowMinute();
  return now < 720 ? 'Good morning' : now < 1020 ? 'Good afternoon' : 'Good evening';
}

/** One sign-in or joining moment: a dial beside (or above) a short form. */
export function Scene({ dial, title, children }: { dial?: ReactNode; title: string; children: ReactNode }) {
  return (
    <main className="scn ui-new">
      <div className="scn__logo"><Logo height={30} /></div>
      <div className="scn__in">
        <div className="scn__pic">{dial ?? <ClockDial />}</div>
        <div className="scn__form"><h1>{title}</h1>{children}</div>
      </div>
    </main>
  );
}

interface FieldProps { label: string; value: string; onChange: (v: string) => void; autoComplete: string; type?: 'email' | 'password'; name: string; bad?: string; hint?: string; good?: string; autoFocus?: boolean }
/** A labelled box. A password has one box with Show, so nobody types it twice. */
export function Field({ label, value, onChange, autoComplete, type = 'email', name, bad, hint, good, autoFocus }: FieldProps) {
  const id = useId(); const [show, setShow] = useState(false);
  const note = bad || good || hint;
  return (
    <div className={`scn__fld${bad ? ' is-bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} name={name} type={type === 'password' && show ? 'text' : type} value={value} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} autoFocus={autoFocus}
          aria-invalid={bad ? true : undefined} aria-describedby={note ? `${id}n` : undefined} onChange={(e) => onChange(e.target.value)} />
        {type === 'password' && <button type="button" className="scn__link" aria-pressed={show} aria-label="Show password" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>}
      </div>
      {note && <p id={`${id}n`} className={bad ? 'is-bad' : ''} role={bad ? 'alert' : undefined}>{note}</p>}
    </div>
  );
}
