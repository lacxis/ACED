import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui';

/** Shown to a signed-in user with no profile. Profiles are only created by accepting an invitation. */
export function ProfileSetup() {
  const { fbUser, signOut } = useAuth();
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '1.5rem', background: 'var(--bg)' }}>
      <div style={{ width: '100%', maxWidth: 400, background: 'var(--card)', borderRadius: 20, padding: '2rem', boxShadow: '0 18px 44px rgba(11,27,77,.12)', textAlign: 'center' }}>
        <div style={{ fontWeight: 800, fontSize: '1.2rem', color: 'var(--navy)' }}>ACED</div>
        <p style={{ color: 'var(--ink-2)', fontSize: '.88rem', margin: '1rem 0 1.3rem' }}>
          Your account isn't set up yet. Ask your admin for an invitation.
        </p>
        <Button full onClick={() => signOut()}>Sign out</Button>
        {fbUser?.email && <p className="muted" style={{ fontSize: '.74rem', marginTop: '1rem' }}>Signed in as {fbUser.email}.</p>}
      </div>
    </div>
  );
}
