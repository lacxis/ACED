import { createHash } from 'node:crypto';
import type { Store } from './store';
import { getAdminApp } from './store';
import { siteUrl } from './env';

/** One device that can get pushes. Written only by the server. */
export interface PushToken { token: string; at: number; remind: boolean }
export interface PushMsg { title: string; body: string; path: string }
/** Sends one message to some devices; returns the tokens the push service says are gone. Injected in tests. */
export type PushSender = (tokens: string[], msg: { title: string; body: string; link: string }) => Promise<{ dead: string[] }>;
export interface PushOpts { push?: PushSender; baseUrl?: string }

export const tokenId = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 40);

const GONE = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);
/** Real sender: Firebase Cloud Messaging. Data-only, so the app's service worker shows it the same way everywhere. */
export const fcmSender: PushSender = async (tokens, m) => {
  const res = await getAdminApp().messaging().sendEachForMulticast({
    tokens, data: { title: m.title, body: m.body, link: m.link },
    webpush: { headers: { Urgency: 'high', TTL: '3600' } },
  });
  return { dead: res.responses.flatMap((r, i) => (r.error && GONE.has(r.error.code) ? [tokens[i]] : [])) };
};

/**
 * Push to a person's devices (`remindOnly`: only those with reminders on). True if at least one device
 * was tried and the service took it. Dead tokens are removed. Never throws: a push is best-effort.
 */
export async function pushTo(store: Store, uid: string, msg: PushMsg, opts: PushOpts = {}, remindOnly = false): Promise<boolean> {
  try {
    const rows = (await store.get<Record<string, PushToken>>(`pushTokens/${uid}`)) ?? {};
    const list = Object.entries(rows).filter(([, r]) => typeof r?.token === 'string' && (!remindOnly || r.remind === true));
    if (!list.length) return false;
    const link = (opts.baseUrl ?? siteUrl()).replace(/\/+$/, '') + msg.path;
    const { dead } = await (opts.push ?? fcmSender)(list.map(([, r]) => r.token), { title: msg.title, body: msg.body, link });
    const gone = list.filter(([, r]) => dead.includes(r.token));
    if (gone.length) await store.update(Object.fromEntries(gone.map(([id]) => [`pushTokens/${uid}/${id}`, null])));
    return gone.length < list.length;
  } catch {
    return false;
  }
}
