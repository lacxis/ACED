import { useState } from 'react';
import { pushState, remindsHere, setReminders, turnOffPush, turnOnPush, type PushState } from '@/data/push';
import { phoneKind, installed, type Phone } from '@/features/auth/install';
import { Button, Card, useToast } from '@/ui/components';
import './PushCard.css';

const SAY: Record<Exclude<PushState, 'on' | 'off'>, string> = {
  unavailable: 'This browser can’t show ACED notifications. On an iPhone, add ACED to your Home Screen and open it from there.',
  blocked: 'Notifications are blocked for ACED. To allow them:',
};

/** The steps for the device in hand, so "blocked" is never a dead end. */
export function unblockSteps(phone: Phone | null, app: boolean): string[] {
  if (phone === 'android' && app) return ['Press and hold the ACED icon on your home screen, then tap App info.', 'Tap Notifications and turn on Allow notifications.', 'Come back here and tap Check again.'];
  if (phone === 'android') return ['Tap the icon to the left of the address bar.', 'Tap Permissions, then Notifications, and choose Allow.', 'Come back here and tap Check again.'];
  if (phone === 'ios') return ['Open the Settings app and scroll down to ACED.', 'Tap Notifications and turn on Allow Notifications.', 'Come back here and tap Check again.'];
  return ['Click the icon to the left of the address bar.', 'Find Notifications and choose Allow.', 'Reload this page, or tap Check again.'];
}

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
        {state === 'blocked' ? (
          <>
            <p>{SAY.blocked}</p>
            <ol className="push__steps">{unblockSteps(phoneKind(), installed()).map((t) => <li key={t}>{t}</li>)}</ol>
            <Button variant="ghost" onClick={() => { const s = pushState(); setState(s); show(s === 'blocked' ? 'Still blocked. Check the steps above.' : 'Allowed. Now turn them on.'); }}>Check again</Button>
          </>
        ) : state === 'unavailable' ? <p>{SAY[state]}</p> : (
          <>
            <p>{state === 'on' ? 'On. Answers to your requests, company notices and roll calls arrive here.' : 'Get answers to your requests, company notices, nudges from your manager and roll calls.'}</p>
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
