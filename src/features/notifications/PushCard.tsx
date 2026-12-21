import { useState } from 'react';
import { pushState, remindsHere, setReminders, turnOffPush, turnOnPush, type PushState } from '@/data/push';
import { Button, Card, useToast } from '@/ui/components';
import './PushCard.css';

const SAY: Record<Exclude<PushState, 'on' | 'off'>, string> = {
  unavailable: 'This browser can’t show ACED notifications. On an iPhone, add ACED to your Home Screen and open it from there.',
  blocked: 'Notifications are blocked for ACED. Allow them in your phone or browser settings, then come back here.',
};

/** Notifications for this device: answers to requests, nudges and, if wanted, reminders to clock in and out. */
export function PushCard() {
  const { show } = useToast();
  const [state, setState] = useState<PushState>(pushState);
  const [remind, setRemind] = useState(state === 'on' ? remindsHere() : true);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch { show('That didn’t work. Try again.', 'error'); } finally { setBusy(false); } };
  return (
    <Card as="section">
      <div className="push ui-new">
        <h2>Notifications on this device</h2>
        {state === 'unavailable' || state === 'blocked' ? <p>{SAY[state]}</p> : (
          <>
            <p>{state === 'on' ? 'On. You’ll hear about answers to your requests here.' : 'Hear about answers to your requests, and nudges from your manager.'}</p>
            <label className="push__opt"><input type="checkbox" checked={remind} disabled={busy} onChange={(e) => { const v = e.target.checked; setRemind(v); if (state === 'on') void run(() => setReminders(v)); }} />
              <span>Remind me to clock in and out<small>Only on work days. Never on leave, holidays or days off.</small></span></label>
            {state === 'on'
              ? <Button variant="ghost" busy={busy} onClick={() => void run(async () => { await turnOffPush(); setState('off'); })}>Turn off on this device</Button>
              : <Button busy={busy} onClick={() => void run(async () => { const s = await turnOnPush(remind); setState(s); if (s === 'on') show('Notifications are on.'); })}>Turn on notifications</Button>}
          </>
        )}
      </div>
    </Card>
  );
}
