import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import type { JoinView } from '../../../server/join';
import { useAuth } from '@/context/AuthContext';
import { useNowMinute } from '@/data/useNowMinute';
import { useToday } from '@/data/useToday';
import { addDays, fmtDay } from '@/domain/dates';
import { isWfhDay, isWorkingDay, rulesOn } from '@/domain/schedule';
import { hmToMinutes } from '@/domain/time';
import { hmAp } from '@/features/today/view';
import { callServer, reasonFor, ServerError } from '@/services/api';
import { useSettings } from '@/services/hooks';
import { Button } from '@/ui/components';
import { pushState, turnOnPush } from '@/data/push';
import { askToInstall, canAskToInstall, installed, phoneKind, type Phone } from './install';
import { LoginPage, Starting } from './LoginPage';
import { Field, Scene, StepDial } from './Scene';

const MIN = 8;
type Link = { id: string; token: string };
const call = <T,>(body: object) => callServer<T>('accept-invite', body, { anonymous: true });

/**
 * Opened from an invitation: /join?i=<id>&t=<token>. Once the account exists the address becomes
 * /join?step=…, so the secret leaves the address bar and a reload carries on where it was.
 */
export function JoinPage() {
  const [params] = useSearchParams();
  const { status, user } = useAuth();
  const step = params.get('step');
  if (step) {
    if (status === 'loading') return <Starting />;
    if (status !== 'ready' || !user) return <Navigate to="/" replace />;
    return step === 'phone' ? <OnPhone /> : step === 'remind' ? <Remind /> : <Ready name={user.firstName} />;
  }
  return <Invitation link={{ id: params.get('i') ?? '', token: params.get('t') ?? '' }} />;
}
/** A computer, or ACED already opened from the Home Screen, skips the phone step; a device that can't take notifications skips reminders. */
const onPhone = () => !!phoneKind() && !installed();
const canRemind = () => pushState() === 'off';
const steps = () => 2 + Number(onPhone()) + Number(canRemind());
const after = (from: 'password' | 'phone') => (from === 'password' && onPhone() ? 'phone' : canRemind() ? 'remind' : 'ready');
const Dial = ({ n, text }: { n: number; text: string }) => <StepDial of={steps()} done={n - 1} now={n - 1} big={<>{n}<span className="scn__of">/{steps()}</span></>} text={text} />;

function Invitation({ link: { id, token } }: { link: Link }) {
  const { status } = useAuth();
  const [view, setView] = useState<JoinView | { state: 'invalid' } | null>(null);
  const [failed, setFailed] = useState('');
  const [login, setLogin] = useState<'' | 'in' | 'forgot'>('');
  const look = useCallback(async () => {
    setFailed('');
    if (!id || !token) { setView({ state: 'invalid' }); return; }
    try { setView(await call<JoinView>({ action: 'look', id, token })); } catch (e) {
      if (e instanceof ServerError && e.code === 'invite_invalid') setView({ state: 'invalid' }); else setFailed(reasonFor(e, 'We couldn’t open your invitation. Try again.'));
    }
  }, [id, token]);
  useEffect(() => { void look(); }, [look]);

  if (login) return status === 'ready' ? <Navigate to="/" replace /> : <LoginPage start={login} />;
  if (failed) return <Scene title="Your invitation didn’t open"><p role="alert">{failed}</p><Button onClick={() => void look()}>Try again</Button></Scene>;
  if (!view) return <Starting />;
  if (view.state === 'ready') return <ChoosePassword link={{ id, token }} who={view} onChanged={look} />;
  if (view.state === 'expired') return <Expired link={{ id, token }} inviter={view.inviter} already={view.asked} onSignIn={() => setLogin('in')} />;
  if (view.state === 'used') {
    return (
      <Scene title="You’ve already used this link">
        <p>Your account is ready, so just sign in.</p>
        <Button onClick={() => setLogin('in')}>Sign in</Button><Button variant="ghost" onClick={() => setLogin('forgot')}>I forgot my password</Button>
        <p><small>Didn’t set it up yourself? Tell your admin straight away.</small></p>
      </Scene>
    );
  }
  return (
    <Scene title="This link doesn’t work">
      <p>Part of it may be missing, or a newer one was sent. Open the latest invitation in your email.</p><p>Still stuck? Ask your admin to send it again.</p>
      <Button variant="ghost" onClick={() => setLogin('in')}>I already have an account</Button>
    </Scene>
  );
}

function ChoosePassword({ link, who, onChanged }: { link: Link; who: Extract<JoinView, { state: 'ready' }>; onChanged: () => Promise<void> }) {
  const { signIn } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = useState(''); const [bad, setBad] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (pw.length < MIN) { setBad(`Too short. Use at least ${MIN} characters; three words work well.`); return; }
    setBusy(true); setNote('');
    try {
      const { email } = await call<{ email: string }>({ ...link, password: pw });
      try { await signIn(email, pw); } catch { nav('/', { replace: true }); return; } // the account exists: the sign-in page takes over
      nav(`/join?step=${after('password')}`, { replace: true });
    } catch (x) {
      setBusy(false);
      // Used or expired while the page was open: look again and show what it is now.
      if (x instanceof ServerError && (x.code === 'invite_expired' || x.code === 'invite_invalid')) await onChanged();
      setNote(reasonFor(x, 'Your account wasn’t made. Try again.'));
    }
  };
  const admin = who.inviter || 'your admin';
  return (
    <Scene title={`Hello, ${who.firstName}`} dial={<Dial n={1} text="Your password" />}>
      <p>Check these are right, then choose a password.</p>
      <div className="scn__who"><b>{who.firstName} {who.lastName}{who.position ? `, ${who.position}` : ''}</b><small>{who.email}</small>{who.manager && <small>Reports to {who.manager}</small>}</div>
      <form noValidate onSubmit={(e) => void submit(e)}>
        {/* Lets a password manager save the new password under the right address. */}
        <input className="scn__sr" type="email" name="email" autoComplete="username" value={who.email} readOnly tabIndex={-1} aria-hidden="true" />
        <Field label="New password" name="password" type="password" value={pw} onChange={(v) => { setPw(v); if (v.length >= MIN) setBad(''); }} autoComplete="new-password" bad={bad}
          good={pw.length >= 14 ? 'Good. Long and easy to remember.' : pw.length >= MIN ? 'That works. Longer is safer.' : ''} hint={`At least ${MIN} characters. Three words work well.`} />
        {note && <div className="scn__note" role="alert">{note}</div>}
        <Button type="submit" busy={busy}>{busy ? 'Setting up…' : 'Create my account'}</Button>
      </form>
      <p className="scn__ctr"><small>Something wrong with your details? Tell {admin} after you join.</small></p>
    </Scene>
  );
}

function Expired({ link, inviter, already, onSignIn }: { link: Link; inviter: string; already: boolean; onSignIn: () => void }) {
  const [asked, setAsked] = useState(already); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const admin = inviter || 'your admin';
  const ask = async () => {
    setBusy(true); setErr('');
    try { await call({ action: 'ask', ...link }); setAsked(true); } catch (e) { setErr(reasonFor(e, 'That didn’t go through. Try again.')); } finally { setBusy(false); }
  };
  if (asked) return <Scene title={`We’ve told ${admin}`} dial={<StepDial of={4} done={0} now={0} big="Asked" text="waiting for a new link" />}><p role="status">When {inviter || 'they'} {inviter ? 'approves' : 'approve'}, a new link goes to the email address you were invited with.</p><p><small>You can close this page.</small></p></Scene>;
  return (
    <Scene title="This link has expired" dial={<StepDial of={4} done={0} big="7 days" text="have passed" />}>
      <p>Links last 7 days, to keep your account safe. Your details are still here.</p>
      {err && <div className="scn__note" role="alert">{err}</div>}
      <Button busy={busy} onClick={() => void ask()}>Ask for a new link</Button><Button variant="ghost" onClick={onSignIn}>I already have an account</Button>
    </Scene>
  );
}

const ICON = {
  share: <path d="M12 15V3M8 7l4-4 4 4M6 11H4v10h16V11h-2" />, plus: <><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 8v8M8 12h8" /></>,
  open: <><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M11 18h2" /><circle cx="12" cy="9" r="2.5" /></>, menu: <path d="M12 5v.01M12 12v.01M12 19v.01" />,
};
const Li = ({ icon, children }: { icon: keyof typeof ICON; children: ReactNode }) => <li><svg viewBox="0 0 24 24" aria-hidden="true">{ICON[icon]}</svg><span>{children}</span></li>;

function OnPhone() {
  const nav = useNavigate();
  const [os, setOs] = useState<Phone>(phoneKind() ?? 'android');
  const next = () => nav(`/join?step=${after('phone')}`, { replace: true });
  const oneTap = os === 'android' && canAskToInstall();
  return (
    <Scene title="Put ACED on your Home Screen" dial={<Dial n={2} text="On your phone" />}>
      <p>It opens faster, works with no signal, and can remind you to clock in.</p>
      <div className="scn__seg" role="group" aria-label="Phone type">{([['ios', 'iPhone'], ['android', 'Android']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={os === k} onClick={() => setOs(k)}>{l}</button>)}</div>
      {os === 'ios' ? (
        <ol className="scn__steps"><Li icon="share">Tap <b>Share</b> in your browser.</Li><Li icon="plus">Choose <b>Add to Home Screen</b>.</Li><Li icon="open">Open ACED from there and <b>sign in once more</b>. iPhones keep the two apart.</Li></ol>
      ) : (
        <ol className="scn__steps">{oneTap ? <Li icon="plus">Tap the button, then <b>Install</b>.</Li> : <><Li icon="menu">Open your browser’s menu, the three dots.</Li><Li icon="plus">Choose <b>Install app</b> or <b>Add to Home screen</b>.</Li></>}<Li icon="open">ACED appears with your other apps. You stay signed in.</Li></ol>
      )}
      {oneTap ? <Button onClick={() => void askToInstall().then((yes) => { if (yes) next(); })}>Add ACED to my phone</Button> : <Button onClick={next}>I’ve added it</Button>}
      <Button variant="ghost" onClick={next}>Not now</Button>
    </Scene>
  );
}

function Remind() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false); const [note, setNote] = useState('');
  const next = () => nav('/join?step=ready', { replace: true });
  const on = async () => {
    setBusy(true);
    try {
      const s = await turnOnPush(true);
      if (s === 'on') { next(); return; }
      setNote(s === 'blocked' ? 'Your phone said no. You can allow ACED in your phone’s settings later.' : 'That didn’t work this time. You can turn reminders on later from Notifications.');
    } catch { setNote('That didn’t work this time. You can turn reminders on later from Notifications.'); }
    setBusy(false);
  };
  const n = steps() - 1;
  return (
    <Scene title="Shall we remind you?" dial={<Dial n={n} text="Reminders" />}>
      <p>Only when it helps:</p>
      <ul className="scn__list"><li>you haven’t clocked in on a work day</li><li>you forgot to clock out</li><li>your leave or time fix has an answer</li></ul>
      <p>Never on leave, holidays or days off.</p>
      {note && <div className="scn__note" role="alert">{note}</div>}
      {note ? <Button onClick={next}>Carry on</Button> : <><Button busy={busy} onClick={() => void on()}>Turn on reminders</Button><Button variant="ghost" onClick={next}>Not now</Button></>}
      <p><small>Your phone will ask to confirm. You can change this in Notifications.</small></p>
    </Scene>
  );
}

function Ready({ name }: { name: string }) {
  const nav = useNavigate();
  const settings = useSettings(); const today = useToday(); const now = useNowMinute();
  let day = today;
  if (now >= hmToMinutes(rulesOn(today, settings).workEnd)) day = addDays(day, 1);
  for (let i = 0; i < 60 && !isWorkingDay(day, settings); i++) day = addDays(day, 1);
  const r = rulesOn(day, settings); const home = isWfhDay(day, settings);
  const time = (t: string) => hmAp(hmToMinutes(t));
  const homeDays = r.wfhDays.map((d) => fmtDay(addDays('2026-12-20', d), { weekday: 'long' })); // 20 Dec 2026 is a Sunday
  const when = day === today ? 'today' : day === addDays(today, 1) ? 'tomorrow' : fmtDay(day);
  return (
    <Scene title={`You’re all set, ${name}`} dial={<StepDial of={steps()} done={steps()} big={time(r.workStart).replace(/ .*/, '')} text={`${when}, ${home ? 'at home' : 'at the office'}`} />}>
      <p>Your next working day is <b>{fmtDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}</b>.</p>
      <div className="scn__who"><b>{home ? 'At home' : 'At the office'}, {time(r.workStart)} to {time(r.workEnd)}</b><small>{home ? 'Confirm once in the morning.' : `You’re on time until ${time(r.lateThreshold)}.`}</small></div>
      <div className="scn__who"><b>Clock in when you get to the office</b><small>{settings.geofence?.enabled ? 'Hold the dial. Your phone checks you’re at the office, only at that moment.' : 'Hold the dial, and again when you leave.'}</small></div>
      {homeDays.length > 0 && <div className="scn__who"><b>{homeDays.map((d) => `${d}s`).join(' and ')} {homeDays.length === 1 ? 'is' : 'are'} at home</b><small>Confirm once in the morning. There’s no clock-out.</small></div>}
      <Button onClick={() => nav('/', { replace: true })}>Go to Today</Button>
    </Scene>
  );
}
