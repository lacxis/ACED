import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import type { Employee } from '@/types';
import { useAuth } from '@/context/AuthContext';
import { useToday } from '@/data/useToday';
import { useNowMinute } from '@/data/useNowMinute';
import { fmtDay } from '@/domain/dates';
import { clocksIn, seesCompanyWide } from '@/domain/permissions';
import { celebrations } from '@/domain/people';
import { isWorkingDay } from '@/domain/schedule';
import { presence, WORKING } from '@/domain/team';
import { hmToMinutes } from '@/domain/time';
import { hm } from '@/features/today/view';
import { useAllLeaves, useSettings, useStaff, useTodayFor } from '@/services/hooks';
import { useCelebrate } from '@/services/people';
import './BoardPage.css';

/** The arrivals board: for a screen in reception. Names and times only; never who is late or missing. */
export function BoardPage() {
  const { user } = useAuth();
  if (!user) return null;
  if (!seesCompanyWide(user.roles)) return <Navigate to="/" replace />;
  return <Board />;
}

const PLACE: Record<string, string> = { home: 'Working from home', client: 'At a client' };

function Board() {
  const today = useToday();
  const nowMin = useNowMinute();
  const settings = useSettings();
  const { staff } = useStaff();
  const people = useMemo(() => staff.filter((s) => clocksIn(s.roles) && !s.archived), [staff]);
  const uids = useMemo(() => people.map((p) => p.uid), [people]);
  const { map } = useTodayFor(uids, today);
  const { leaves } = useAllLeaves(true);
  const cel = useCelebrate();
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const on = () => setWide(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const rows = people.map((p) => {
    const onLeave = leaves.some((l) => l.uid === p.uid && l.status === 'approved' && l.startDate <= today && l.endDate >= today);
    return { p, rec: map[p.uid] ?? null, st: presence(map[p.uid], today, settings, nowMin, onLeave) };
  });
  const arrived = rows.filter((r) => r.rec?.clockIn && (r.st === 'in' || r.st === 'late' || r.st === 'done'))
    .sort((a, b) => hmToMinutes(b.rec!.clockIn!) - hmToMinutes(a.rec!.clockIn!));
  const away = rows.filter((r) => r.st === 'home' || r.st === 'client');
  const working = rows.filter((r) => WORKING.includes(r.st)).length;
  const name = (uid: string) => people.find((p) => p.uid === uid);
  const today2 = celebrations(cel ?? {}, today).flatMap((c) => {
    const p = name(c.uid); if (!p) return [];
    return [c.kind === 'birthday' ? `Happy birthday, ${p.firstName}` : `${p.firstName}: ${c.years} year${c.years === 1 ? '' : 's'} at ACED today`];
  });
  const h = Math.floor(nowMin / 60); const m = nowMin % 60;
  const open = isWorkingDay(today, settings);

  return (
    <div className="board ui-new">
      <header className="board__top">
        <div className="board__time" aria-live="off">
          <b>{String(h % 12 || 12)}<span className="board__colon">:</span>{String(m).padStart(2, '0')}</b><small>{h < 12 ? 'am' : 'pm'}</small>
        </div>
        <div className="board__day">
          <p>{fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <p className="board__count">{open ? `${working} of ${people.length} working today` : 'The office is closed today'}</p>
        </div>
        <div className="board__tools">
          {!wide && <button type="button" onClick={() => void document.documentElement.requestFullscreen?.()}>Full screen</button>}
          {!wide && <Link to="/">Back to the app</Link>}
        </div>
      </header>

      <main className="board__main">
        <section className="board__arrivals" aria-label="Arrivals">
          <h1>Arrivals</h1>
          {arrived.length === 0 ? <p className="board__empty">{open ? 'Nobody has clocked in yet.' : 'See you on the next working day.'}</p> : (
            <ol>
              {arrived.map(({ p, rec }, i) => (
                <li key={p.uid} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                  <span className="board__av" aria-hidden="true">{p.firstName[0]}{p.lastName[0]}</span>
                  <b>{p.firstName} {p.lastName}</b>
                  <time>{hm(hmToMinutes(rec!.clockIn!))}</time>
                </li>
              ))}
            </ol>
          )}
        </section>
        <aside className="board__side">
          {today2.length > 0 && (
            <section className="board__cel" aria-label="Today">
              {today2.map((t) => <p key={t}>{t}</p>)}
            </section>
          )}
          <section aria-label="Working elsewhere">
            <h2>Working elsewhere</h2>
            {away.length === 0 ? <p className="board__empty">Nobody yet.</p> : (
              <ul>
                {away.map(({ p, rec, st }) => (
                  <li key={p.uid}><b>{p.firstName} {p.lastName}</b><small>{st === 'client' && rec?.clientRef?.clientId ? `At ${rec.clientRef.clientId}` : PLACE[st]}</small></li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}

export type { Employee };
