import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  onAuthStateChanged, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut as fbSignOut, type User as FbUser,
} from 'firebase/auth';
import type { Employee } from '@/types';
import { auth } from '@/firebase/config';
import { subscribeMe } from '@/services/db';
import { hasPendingClock } from '@/data/clockQueue';
import { clearUserCache, forgetMe, readLastUid, readMe, saveLastUid, saveMe } from '@/data/offlineCache';

/** `offline`: signed in, but the profile can't be read and none is cached on this device. */
export type AuthStatus = 'loading' | 'signed_out' | 'no_profile' | 'ready' | 'offline';

/** How long to wait for Firebase before falling back to the profile cached on this device (display only). */
export const OFFLINE_PROFILE_WAIT_MS = 3000;

const unsentWarning = (what: 'clock-in' | 'clock-out') =>
  `Your ${what} hasn't been sent yet. It will only be sent when you sign in again on this phone. Sign out anyway?`;

interface AuthState {
  user: Employee | null;
  fbUser: { uid: string; email: string | null } | null;
  status: AuthStatus;
  loading: boolean;
  /** True while `user` is the cached copy from this device (no database answer yet). Display only. */
  offline: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

/** Firebase auth error codes → plain English. */
function friendly(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-email': return 'That email address looks wrong.';
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
    case 'auth/wrong-password': return 'Email or password is incorrect.';
    case 'auth/email-already-in-use': return 'An account with this email already exists — sign in instead.';
    case 'auth/weak-password': return 'Password must be at least 6 characters.';
    case 'auth/too-many-requests': return 'Too many attempts. Wait a moment and try again.';
    case 'auth/network-request-failed': return 'Network problem — check your connection.';
    default: return 'Something went wrong. Please try again.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [fbUser, setFbUser] = useState<{ uid: string; email: string | null } | null>(null);
  const [user, setUser] = useState<Employee | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [offline, setOffline] = useState(false);
  const stopMe = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Whose cached profile is on screen, if any.
    let shownFromCache: string | null = null;
    const showCached = (uid: string): boolean => {
      const cached = readMe(uid);
      if (!cached) return false;
      shownFromCache = uid;
      setUser(cached);
      setOffline(true);
      setStatus('ready');
      return true;
    };

    // Firebase checks a saved sign-in over the network before saying who it is, which can take a
    // minute with signal bars but no data. Meanwhile show the person last signed in on this device.
    const startTimer = setTimeout(() => {
      const uid = readLastUid();
      if (uid && showCached(uid)) setFbUser({ uid, email: null });
    }, OFFLINE_PROFILE_WAIT_MS);

    const stopAuth = onAuthStateChanged(auth, (fb: FbUser | null) => {
      clearTimeout(startTimer);
      stopMe.current?.(); stopMe.current = null;
      saveLastUid(fb?.uid ?? null);
      if (!fb) { shownFromCache = null; setOffline(false); setFbUser(null); setUser(null); setStatus('signed_out'); return; }
      const uid = fb.uid;
      setFbUser({ uid, email: fb.email });
      if (shownFromCache !== uid) { // already showing this person: no flash of Loading
        shownFromCache = null;
        setOffline(false); setUser(null); setStatus('loading');
      }

      let answered = false;
      // No answer from the database, whatever the phone says about its signal: show the cached
      // profile. With none cached, keep waiting while there may be a connection, else say we're offline.
      const fallBackToCache = () => {
        if (answered || shownFromCache === uid || showCached(uid) || navigator.onLine) return;
        setOffline(true);
        setStatus('offline');
      };
      const timer = setTimeout(() => {
        fallBackToCache();
        if (!answered) window.addEventListener('offline', fallBackToCache);
      }, OFFLINE_PROFILE_WAIT_MS);
      const stopWaiting = () => { clearTimeout(timer); window.removeEventListener('offline', fallBackToCache); };

      const unsub = subscribeMe(uid, (me) => {
        answered = true;
        stopWaiting();
        shownFromCache = null;
        if (me) saveMe(me); else forgetMe(uid);
        setUser(me);
        setOffline(false);
        setStatus(me ? 'ready' : 'no_profile');
      });
      stopMe.current = () => { stopWaiting(); unsub(); };
    });
    return () => { clearTimeout(startTimer); stopAuth(); stopMe.current?.(); stopMe.current = null; };
  }, []);

  async function signIn(email: string, password: string) {
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch (err) { throw new Error(friendly(err)); }
  }

  async function resetPassword(email: string) {
    try { await sendPasswordResetEmail(auth, email.trim()); }
    catch (err) { throw new Error(friendly(err)); }
  }

  /** On a shared phone a queued clock only goes out as its owner: warn before leaving it behind. */
  async function signOut() {
    const uid = auth.currentUser?.uid ?? fbUser?.uid;
    if (uid) {
      const [pendingIn, pendingOut] = await Promise.all([hasPendingClock(uid, 'in'), hasPendingClock(uid, 'out')]);
      if ((pendingIn || pendingOut) && !window.confirm(unsentWarning(pendingIn ? 'clock-in' : 'clock-out'))) return;
    }
    await fbSignOut(auth);
    if (uid) clearUserCache(uid);
  }

  return (
    <Ctx.Provider value={{ user, fbUser, status, loading: status === 'loading', offline, signIn, resetPassword, signOut }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used within AuthProvider');
  return v;
}
