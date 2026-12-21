import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AuthError, useAuth } from '@/context/AuthContext';
import { Button, LoadingState } from '@/ui/components';
import { Field, Scene, useGreeting } from './Scene';

const AGAIN_S = 30;
type View = 'in' | 'forgot' | 'sent' | 'closed';

/** Sign in, and everything around it: a wrong password, no signal, a forgotten password. */
export function LoginPage({ start = 'in' }: { start?: 'in' | 'forgot' }) {
  const { signIn, resetPassword } = useAuth();
  const hello = useGreeting();
  const [view, setView] = useState<View>(start);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [bad, setBad] = useState<{ email?: string; password?: string; note?: ReactNode }>({});
  const [busy, setBusy] = useState(false);
  const go = (v: View) => { setBad({}); setView(v); };

  const fail = (e: unknown) => {
    const err = e instanceof AuthError ? e : new AuthError('');
    if (err.kind === 'offline') setBad({ note: <><b>No internet connection</b>You need a signal to sign in. If you were already signed in, you can still clock in with no signal.</> });
    else if (err.kind === 'closed') go('closed');
    else if (err.kind === 'email') setBad({ email: err.message });
    else if (err.kind === 'wrong') setBad({ password: err.message });
    else setBad({ note: err.message });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const missing = { ...(email.trim() ? {} : { email: 'Enter your work email.' }), ...(password ? {} : { password: 'Enter your password.' }) };
    setBad(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    // Once signed in, the app swaps this screen for Today.
    try { await signIn(email, password); } catch (x) { fail(x); setBusy(false); }
  };
  const sendLink = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (!email.trim()) { setBad({ email: 'Enter your work email.' }); return; }
    setBad({}); setBusy(true);
    // The answer is the same whether or not the address has an account.
    try { await resetPassword(email); setView('sent'); } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const note = bad.note && <div className="scn__note" role="alert">{bad.note}</div>;

  if (view === 'closed') return <Closed onBack={() => go('in')} />;
  if (view === 'sent') {
    return (
      <Scene title="Check your email">
        <p>If {email.trim()} has an account, a link is on its way.</p>
        <p><small>Nothing after a few minutes? Look in the junk folder, then ask your admin.</small></p>{note}
        <Button onClick={() => go('in')}>Back to sign in</Button>
        <SendAgain busy={busy} onSend={() => void sendLink()} />
      </Scene>
    );
  }
  if (view === 'forgot') {
    return (
      <Scene title="Reset your password">
        <p>We’ll email you a link to choose a new one.</p>
        <form noValidate onSubmit={(e) => void sendLink(e)}>
          <Field label="Work email" name="email" value={email} onChange={setEmail} autoComplete="username" bad={bad.email} autoFocus />{note}
          <Button type="submit" busy={busy}>Send the link</Button><Button variant="ghost" onClick={() => go('in')}>Back to sign in</Button>
        </form>
      </Scene>
    );
  }
  return (
    <Scene title={hello}>
      <p>Sign in to clock in.</p>
      <form noValidate onSubmit={(e) => void submit(e)}>
        <Field label="Work email" name="email" value={email} onChange={setEmail} autoComplete="username" bad={bad.email} />
        <Field label="Password" name="password" type="password" value={password} onChange={setPassword} autoComplete="current-password" bad={bad.password} />{note}
        <Button type="submit" busy={busy}>{bad.note ? 'Try again' : busy ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="scn__ctr"><button type="button" className="scn__link" onClick={() => go('forgot')}>Forgot your password?</button></p>
      <p className="scn__ctr"><small>New here? Ask your admin for an invitation.</small></p>
    </Scene>
  );
}

/** A short wait between emails, so an impatient tap doesn't fill an inbox. */
function SendAgain({ busy, onSend }: { busy: boolean; onSend: () => void }) {
  const [left, setLeft] = useState(AGAIN_S);
  useEffect(() => { if (left <= 0) return; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t); }, [left]);
  return <p className="scn__ctr"><button type="button" className="scn__link" disabled={left > 0 || busy} onClick={() => { setLeft(AGAIN_S); onSend(); }}>{left > 0 ? `Send it again in ${left}s` : 'Send it again'}</button></p>;
}

export function Closed({ onBack }: { onBack: () => void }) {
  return (
    <Scene title="This account is closed">
      <p>You can’t sign in with it any more. Your records are kept safely.</p><p>If that’s a mistake, talk to HR or your admin.</p>
      <Button variant="ghost" onClick={onBack}>Back to sign in</Button>
    </Scene>
  );
}
/** Signed in, but no profile was ever made: only accepting an invitation makes one. */
export function NotSetUp({ email, onBack }: { email?: string | null; onBack: () => void }) {
  return (
    <Scene title="Your account isn’t ready yet">
      <p>Ask your admin for an invitation, then open the link in it.</p>{email && <p><small>Signed in as {email}.</small></p>}
      <Button variant="ghost" onClick={onBack}>Sign out</Button>
    </Scene>
  );
}
export function NoSignalYet() {
  return <Scene title="No internet connection"><p>Connect once to finish signing in. After that, you can clock in with no signal.</p><Button onClick={() => window.location.reload()}>Try again</Button></Scene>;
}
export const Starting = () => <div className="ui-new" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}><LoadingState label="Loading…" /></div>;
