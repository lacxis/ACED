import { useState } from 'react';
import type { LeaveRequest } from '@/types';
import { toIcs } from '@/domain/ics';
import { reasonFor } from '@/services/api';
import { callDay } from '@/services/day';
import { Button, Card, useToast } from '@/ui/components';

/** One approved leave as a calendar file, which opens in Outlook. Says "On leave" and the days, nothing else. */
export function addToOutlook(r: Pick<LeaveRequest, 'id' | 'startDate' | 'endDate'>): void {
  const ics = toIcs('ACED leave', [{ id: r.id, title: 'On leave', start: r.startDate, end: r.endDate, show: 'away' }], new Date());
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `leave-${r.startDate}.ics`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A private link that keeps Outlook up to date by itself. The link is only ever shown to its owner, when they ask. */
export function OutlookCard({ leads }: { leads: boolean }) {
  const { show } = useToast();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(''); const [asking, setAsking] = useState(false);
  const run = async (what: string, f: () => Promise<void>) => { setBusy(what); try { await f(); } catch (e) { show(reasonFor(e, 'That didn’t work. Try again.'), 'error'); } finally { setBusy(''); } };
  const link = `${window.location.origin}/.netlify/functions/calendar?key=${key}`;
  const get = (fresh = false) => run(fresh ? 'new' : 'get', async () => { setKey((await callDay({ action: 'calendar.link', ...(fresh ? { fresh } : {}) })).key ?? ''); setAsking(false); if (fresh) show('New link made. The old one has stopped working.'); });
  const copy = async () => { try { await navigator.clipboard.writeText(link); show('Link copied.'); } catch { show('Copying isn’t allowed here. Press and hold the link instead.', 'error'); } };
  return (
    <Card as="section">
      <h2>Leave in your Outlook calendar</h2>
      <p className="plan__muted">{leads ? 'Your approved leave and your team’s, kept up to date by itself.' : 'Your approved leave, kept up to date by itself.'} It shows the days, never the kind of leave or the reason.</p>
      {!key ? <Button variant="ghost" busy={busy === 'get'} onClick={() => void get()}>Get my calendar link</Button> : (
        <div className="plan__cal-link">
          <label>Your private link<input readOnly value={link} onFocus={(e) => e.target.select()} /></label>
          <div className="plan__acts"><Button onClick={() => void copy()}>Copy the link</Button></div>
          <ol><li>Open Outlook on the web and go to Calendar.</li><li>Choose Add calendar, then Subscribe from web.</li><li>Paste the link, give it a name, and choose Import.</li></ol>
          <p className="plan__muted">Outlook checks for changes by itself, which can take a day. Anyone with this link can see those dates, so keep it to yourself.</p>
          {asking ? (
            <div className="plan__acts"><Button busy={busy === 'new'} onClick={() => void get(true)}>Make a new link</Button><Button variant="danger" busy={busy === 'off'} onClick={() => void run('off', async () => { await callDay({ action: 'calendar.off' }); setKey(''); setAsking(false); show('The link has stopped working.'); })}>Stop the link</Button><Button variant="ghost" onClick={() => setAsking(false)}>Back</Button></div>
          ) : <button type="button" className="plan__link" onClick={() => setAsking(true)}>Shared it by mistake?</button>}
        </div>
      )}
    </Card>
  );
}
