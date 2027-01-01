import { useState } from 'react';
import { hide, isHidden } from '@/data/once';
import { useMyPhone } from '@/services/day';
import { Link } from 'react-router-dom';
import type { Employee } from '@/types';
import { addDays, fmtRange } from '@/domain/dates';
import { celebrations, ONBOARDING } from '@/domain/people';
import { useCelebrate, useHandovers, useOnboarding, useThanks, useUnreadPolicies } from '@/services/people';
import { Card } from '@/ui/components';
import { PolicySheet } from '@/features/profile/ProfilePage';

const RECENT_MS = 3 * 86_400_000;

/** The first things on Today when they apply: a policy to accept, a new starter's checklist, cover you've agreed to. */
export function TodayFirst({ me, today }: { me: Employee; today: string }) {
  const unread = useUnreadPolicies(me.uid);
  const onb = useOnboarding(me.uid);
  const covers = (useHandovers(me.uid) ?? []).filter((h) => h.endDate >= today && h.startDate <= addDays(today, 14));
  const [open, setOpen] = useState<string | null>(null);
  const phone = useMyPhone(me.uid);
  const [later, setLater] = useState(() => isHidden(`phone:${me.uid}`));
  const done = onb ? ONBOARDING.filter((o) => onb.done?.[o.id]).length : 0;
  return (
    <>
      {unread && unread.length > 0 && (
        <Card as="section">
          <div className="today__ct"><h2>{unread.length === 1 ? 'A policy to read' : `${unread.length} policies to read`}</h2></div>
          <ul className="today__next">
            {unread.map((p) => <li key={p.id}><button type="button" className="today__link" onClick={() => setOpen(p.id)}>{p.title}</button></li>)}
          </ul>
        </Card>
      )}
      {onb && (
        <Card as="section">
          <div className="today__ct"><h2>Your first week</h2><span>{done} of {ONBOARDING.length}</span></div>
          <div className="today__bar" role="progressbar" aria-valuemin={0} aria-valuemax={ONBOARDING.length} aria-valuenow={done} aria-label="First week steps done">
            <span style={{ transform: `scaleX(${done / ONBOARDING.length})` }} />
          </div>
          <ul className="today__steps">
            {ONBOARDING.map((o) => <li key={o.id} className={onb.done?.[o.id] ? 'is-done' : ''}><span aria-hidden="true" />{o.label}<span className="today__sr">{onb.done?.[o.id] ? ', done' : ', to do'}</span></li>)}
          </ul>
          <p className="today__note">HR ticks these off with you.</p>
        </Card>
      )}
      {phone === null && !me.phone && !later && (
        <Card as="section">
          <div className="today__ct"><h2>Add your phone number</h2></div>
          <p className="today__note">So someone can call you if there’s a roll call and you don’t answer. Colleagues can’t see it.</p>
          <div className="today__acts">
            <Link className="today__link" to="/profile">Add it in Profile</Link>
            <button type="button" className="today__link" onClick={() => { hide(`phone:${me.uid}`); setLater(true); }}>Not now</button>
          </div>
        </Card>
      )}
      {covers.map((h) => (
        <Card as="section" key={h.id}>
          <div className="today__ct"><h2>You’re covering for {h.fromName.split(' ')[0]}</h2><span>{fmtRange(h.startDate, h.endDate)}</span></div>
          {h.note ? <p className="today__hand">{h.note}</p> : <p className="today__note">No handover note was left.</p>}
        </Card>
      ))}
      {open && <PolicySheet id={open} uid={me.uid} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Lighter lines: birthdays and work anniversaries of people who opted in, and thanks from the last three days. */
export function TodayLight({ me, staff, today }: { me: Employee; staff: Employee[]; today: string }) {
  const cel = useCelebrate();
  const thanks = (useThanks(me.uid) ?? []).filter((t) => Date.now() - t.at < RECENT_MS);
  const first = (uid: string) => staff.find((s) => s.uid === uid && !s.archived)?.firstName;
  const lines = celebrations(cel ?? {}, today).flatMap((c) => {
    const n = c.uid === me.uid ? null : first(c.uid);
    if (c.uid === me.uid) return [c.kind === 'birthday' ? 'Happy birthday from everyone at ACED.' : `${c.years} year${c.years === 1 ? '' : 's'} at ACED today. Thank you.`];
    if (!n) return [];
    return [c.kind === 'birthday' ? `It’s ${n}’s birthday today.` : `${n}: ${c.years} year${c.years === 1 ? '' : 's'} at ACED today.`];
  });
  if (!lines.length && !thanks.length) return null;
  return (
    <Card as="section">
      <div className="today__ct"><h2>Today</h2></div>
      <ul className="today__cel">
        {lines.map((l) => <li key={l}>{l}</li>)}
        {thanks.slice(0, 2).map((t) => <li key={t.id}><b>{t.fromName.split(' ')[0]} said thank you:</b> “{t.text}”</li>)}
      </ul>
      {thanks.length > 0 && <Link className="today__link" to="/profile">See your notes</Link>}
    </Card>
  );
}
