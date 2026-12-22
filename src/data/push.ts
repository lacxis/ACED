import { callServer } from '@/services/api';

/** Phone and browser notifications for this device. Firebase Messaging is loaded only when someone turns them on. */
export type PushState = 'on' | 'off' | 'blocked' | 'unavailable';
const KEY = 'aced-push';
interface Saved { token: string; remind: boolean }

const read = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
const vapid = () => (import.meta.env.VITE_FB_VAPID_KEY as string | undefined) ?? '';
const supported = () => typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;

/** What this device has now. iPhones only allow it in the app opened from the Home Screen. */
export function pushState(): PushState {
  if (!supported() || !vapid()) return 'unavailable';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && read() ? 'on' : 'off';
}
export const remindsHere = () => read()?.remind === true;

/** How long to wait for the phone's push service before giving up, so the button can be tried again. */
export const PUSH_WAIT_MS = 20_000;
const inTime = <T,>(p: Promise<T>): Promise<T> => new Promise<T>((ok, fail) => {
  const t = setTimeout(() => fail(new Error('push service timed out')), PUSH_WAIT_MS);
  p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); fail(e); });
});

/** Asks the phone, then tells the server about this device. */
export async function turnOnPush(remind: boolean): Promise<PushState> {
  if (pushState() === 'unavailable') return 'unavailable';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return 'unavailable';
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off';
  const [{ getMessaging, getToken }, { app }] = await Promise.all([import('firebase/messaging'), import('@/firebase/config')]);
  const token = await inTime(getToken(getMessaging(app), { vapidKey: vapid(), serviceWorkerRegistration: reg }));
  await callServer('push', { action: 'register', token, remind });
  localStorage.setItem(KEY, JSON.stringify({ token, remind } satisfies Saved));
  return 'on';
}
export async function setReminders(remind: boolean): Promise<void> {
  const s = read();
  if (!s) return;
  await callServer('push', { action: 'register', token: s.token, remind });
  localStorage.setItem(KEY, JSON.stringify({ ...s, remind }));
}
export async function turnOffPush(): Promise<void> {
  const s = read();
  if (s) await callServer('push', { action: 'unregister', token: s.token }).catch(() => {});
  localStorage.removeItem(KEY);
}

const AT_WORK = 'aced-at-work';
/** A quiet notification while someone is clocked in, where notifications are on. A ticking timer needs a native app. */
export async function showAtWork(time: string): Promise<void> {
  if (pushState() !== 'on') return;
  const reg = await navigator.serviceWorker.getRegistration();
  await reg?.showNotification(`Clocked in at ${time}`, { tag: AT_WORK, body: 'Clock out on ACED when you leave.', silent: true, data: { link: '/' } });
}
export async function clearAtWork(): Promise<void> {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  for (const n of (await reg?.getNotifications({ tag: AT_WORK })) ?? []) n.close();
}
