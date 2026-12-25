import { useToday } from '@/data/useToday';
import { addDays, fmtDay } from '@/domain/dates';
import { useShownThanks, useWins } from '@/services/people';
import { Card } from '@/ui/components';

const SHORT = { day: 'numeric', month: 'short' } as const;

/** Beside your own scoring: the wins you noted over the last four months. Only you see these. */
export function WinsBeside({ uid }: { uid: string }) {
  const today = useToday();
  const wins = (useWins(uid) ?? []).filter((w) => w.date >= addDays(today, -122));
  return (
    <Card>
      <h3>Your wins, for reference</h3>
      {wins.length === 0
        ? <p className="apr-quote">You haven’t noted any. Next quarter, add a line on your Profile when something goes well.</p>
        : <ul className="apr-wins">{wins.map((w) => <li key={w.id}><b>{w.text}</b><small>{fmtDay(w.date, SHORT)}</small></li>)}</ul>}
      <p className="apr-quote"><small>Only you see these. Copy what helps into your answers.</small></p>
    </Card>
  );
}

/** Thank-you notes the person chose to show at appraisal: for them, their line manager and HR. */
export function ThanksBeside({ uid, first }: { uid: string; first: string }) {
  const today = useToday();
  const list = (useShownThanks(uid) ?? []).filter((t) => t.at >= Date.parse(`${addDays(today, -183)}T00:00:00Z`));
  if (!list.length) return null;
  return (
    <Card>
      <h3>Thanks {first === 'You' ? 'you chose to show' : `${first} chose to show`}</h3>
      <ul className="apr-wins">{list.map((t) => <li key={t.id}><b>“{t.text}”</b><small>{t.fromName}, {fmtDay(new Date(t.at).toISOString().slice(0, 10), SHORT)}</small></li>)}</ul>
    </Card>
  );
}
