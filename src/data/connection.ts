import { useEffect, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import { db } from '@/firebase/config';

export type ConnectionState = 'online' | 'offline';
/** Subscribes to the Realtime Database `.info/connected` flag; returns an unsubscribe. */
export type ConnectedSubscribe = (cb: (connected: boolean) => void) => () => void;

/** How long the database must stay disconnected before we call it offline (avoids flicker). */
export const DB_OFFLINE_DEBOUNCE_MS = 3000;

export const subscribeDbConnected: ConnectedSubscribe = (cb) =>
  onValue(ref(db, '.info/connected'), (snap) => cb(snap.val() === true));

function browserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

/** Offline when the browser says so, or when the database has been disconnected for 3 s. */
export function useConnection(subscribe: ConnectedSubscribe = subscribeDbConnected): ConnectionState {
  const [netOnline, setNetOnline] = useState(browserOnline);
  const [dbDown, setDbDown] = useState(false);

  useEffect(() => {
    const sync = () => setNetOnline(browserOnline());
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    sync();
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribe((connected) => {
      clearTimeout(timer);
      if (connected) setDbDown(false);
      else timer = setTimeout(() => setDbDown(true), DB_OFFLINE_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [subscribe]);

  return netOnline && !dbDown ? 'online' : 'offline';
}
