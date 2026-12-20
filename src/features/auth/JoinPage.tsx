import { useState, type CSSProperties, type FormEvent } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '@/firebase/config';
import { Button, Logo } from '@/components/ui';
import { callServer, ServerError, messageFor } from '@/services/api';

/** Public page opened from an invitation link: /join?i=<id>&t=<token>. */
export function JoinPage() {
  const q = new URLSearchParams(window.location.search);
  const id = q.get('i') ?? '';
  const token = q.get('t') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setError('');
    if (!id || !token) { setError(messageFor('invite_invalid')); return; }
    if (password.length < 8) { setError('Your password must be at least 8 characters.'); return; }
    if (password !== again) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const { email } = await callServer<{ email: string }>('accept-invite', { id, token, password }, { anonymous: true });
      await signInWithEmailAndPassword(auth, email, password);
      window.history.replaceState(null, '', '/');
    } catch (e) {
      setError(e instanceof ServerError ? messageFor(e.code) : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div className="login-split">
      <div className="login-art" style={{ background: 'linear-gradient(150deg,var(--navy),var(--navy-2))', color: '#fff', padding: '2.6rem', display: 'flex', flexDirection: 'column' }}>
        <Logo height={40} />
        <h1 style={{ fontWeight: 800, fontSize: '2.05rem', lineHeight: 1.14, marginTop: 'auto', maxWidth: '15ch', letterSpacing: '-.02em' }}>
          Welcome to ACED.
        </h1>
      </div>
      <div style={{ background: 'var(--card)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2.6rem' }}>
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 350 }}>
          <div style={{ marginBottom: '1.4rem' }}><Logo height={36} /></div>
          <h2 style={{ fontWeight: 800, fontSize: '1.5rem' }}>Set your password</h2>
          <p style={{ color: 'var(--ink-2)', fontSize: '.84rem', margin: '.3rem 0 1.5rem' }}>You've been invited to ACED Attendance. Choose a password to finish.</p>
          <label style={labelStyle}>Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} autoComplete="new-password" required minLength={8} />
          <label style={{ ...labelStyle, marginTop: '.9rem' }}>Confirm password</label>
          <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} style={inputStyle} autoComplete="new-password" required />
          {error && <p style={{ color: 'var(--red)', fontSize: '.78rem', marginTop: '.8rem' }}>{error}</p>}
          <div style={{ marginTop: '1rem' }}><Button full disabled={busy}>{busy ? 'Please wait…' : 'Create my account'}</Button></div>
        </form>
      </div>
    </div>
  );
}

const labelStyle: CSSProperties = { fontSize: '.74rem', fontWeight: 700, color: 'var(--ink-2)', display: 'block' };
const inputStyle: CSSProperties = {
  width: '100%', padding: '.78rem .85rem', borderRadius: 13, border: '1px solid var(--line)',
  background: 'var(--soft)', fontFamily: 'inherit', fontSize: '.88rem', color: 'var(--ink)', marginTop: '.4rem',
};
