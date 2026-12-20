import { useState, type CSSProperties, type FormEvent } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Button, Logo } from '@/components/ui';
import { IconArrow } from '@/lib/icons';

export function LoginPage() {
  const { signIn, resetPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  async function forgot() {
    setError(''); setInfo('');
    if (!email.trim()) { setError('Enter your email above first, then tap “Forgot password”.'); return; }
    try { await resetPassword(email); setInfo('Password reset link sent — check your email inbox.'); }
    catch (e) { setError((e as Error).message); }
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setError(''); setBusy(true);
    try {
      await signIn(email, password);
    } catch (e) { setError((e as Error).message); setBusy(false); }
    // On success, onAuthStateChanged swaps the screen; no need to reset busy.
  }

  return (
    <div className="login-split">
      <div className="login-art" style={{ background: 'linear-gradient(150deg,var(--navy),var(--navy-2))', color: '#fff', padding: '2.6rem', display: 'flex', flexDirection: 'column' }}>
        <Logo height={40} />
        <h1 style={{ fontWeight: 800, fontSize: '2.05rem', lineHeight: 1.14, marginTop: 'auto', maxWidth: '15ch', letterSpacing: '-.02em' }}>
          Attendance, the seamless way.
        </h1>
        <p style={{ color: 'rgba(255,255,255,.74)', fontSize: '.88rem', marginTop: '.7rem', maxWidth: '34ch' }}>
          Office, work-from-home and client-site — recognised accurately, every working day.
        </p>
      </div>
      <div style={{ background: 'var(--card)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2.6rem' }}>
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 350 }}>
          <div style={{ marginBottom: '1.4rem' }}><Logo height={36} /></div>
          <h2 style={{ fontWeight: 800, fontSize: '1.5rem' }}>Welcome back</h2>
          <p style={{ color: 'var(--ink-2)', fontSize: '.84rem', margin: '.3rem 0 1.5rem' }}>
            Sign in to your ACED Attendance account
          </p>

          <label style={{ ...labelStyle, marginTop: 0 }}>Email address</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} style={inputStyle} type="email" autoComplete="email" required />

          <label style={{ ...labelStyle, marginTop: '.9rem' }}>Password</label>
          <div style={{ position: 'relative', marginTop: '.4rem' }}>
            <input type={showPw ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
              style={{ ...inputStyle, marginTop: 0, paddingRight: '3.4rem' }}
              autoComplete="current-password" required />
            <button type="button" onClick={() => setShowPw((v) => !v)}
              style={{ position: 'absolute', right: '.6rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 0, color: 'var(--orange)', fontWeight: 700, fontSize: '.74rem', cursor: 'pointer' }}>
              {showPw ? 'Hide' : 'Show'}
            </button>
          </div>

          <div style={{ textAlign: 'right', marginTop: '.5rem' }}>
            <button type="button" onClick={forgot} style={{ background: 'none', border: 0, color: 'var(--ink-2)', fontSize: '.74rem', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
              Forgot password?
            </button>
          </div>
          {error && <p style={{ color: 'var(--red)', fontSize: '.78rem', marginTop: '.8rem' }}>{error}</p>}
          {info && <p style={{ color: 'var(--green)', fontSize: '.78rem', marginTop: '.8rem' }}>{info}</p>}

          <div style={{ marginTop: '1rem' }}>
            <Button full disabled={busy}>
              {busy ? 'Please wait…' : <>Sign In <IconArrow size={16} /></>}
            </Button>
          </div>

          <p className="muted" style={{ fontSize: '.78rem', marginTop: '1.1rem', textAlign: 'center' }}>New here? Ask your admin for an invitation.</p>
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
