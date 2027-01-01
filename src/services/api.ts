import type { ErrorCode } from '../../server/lib/errors';
import { auth } from '../firebase/config';

export type ServerFn =
  | 'clock'
  | 'leave'
  | 'correction'
  | 'early-out'
  | 'appraisal'
  | 'invite'
  | 'accept-invite'
  | 'roles'
  | 'admin'
  | 'notify'
  | 'settings'
  | 'admin-import'
  | 'export'
  | 'watch'
  | 'push'
  | 'people'
  | 'day';

export class ServerError extends Error {
  code: ErrorCode | 'server' | 'offline';

  constructor(code: ErrorCode | 'server' | 'offline') {
    super(code);
    this.name = 'ServerError';
    this.code = code;
  }
}

/** How long a whole `clock` call (sign-in check, request and reply) may take before it counts as offline. */
export const CLOCK_TIMEOUT_MS = 12_000;

/** A fetch TypeError, or Firebase Auth's own "no network" error (e.g. while refreshing an ID token). */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError || (err as { code?: unknown } | null)?.code === 'auth/network-request-failed';
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * POST a body to a Netlify server function and unwrap `{ ok, data }`.
 * Signed-in callers send their Firebase ID token; `anonymous` callers send none.
 * With `uid`, the call is refused as `unauthenticated` unless that person is the one signed in.
 */
export async function callServer<T>(
  fn: ServerFn,
  body: unknown,
  opts: { anonymous?: boolean; uid?: string } = {},
): Promise<T> {
  if (fn !== 'clock') return request<T>(fn, body, opts);

  // A clock tap on a weak signal must not hang: after CLOCK_TIMEOUT_MS it is treated as offline (and queued).
  // Firebase can take a minute to give up on renewing a sign-in, so the limit covers every step.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new ServerError('offline')); controller.abort(); }, CLOCK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request<T>(fn, body, opts, controller.signal), tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}

async function request<T>(
  fn: ServerFn,
  body: unknown,
  opts: { anonymous?: boolean; uid?: string },
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (!opts.anonymous) {
    // Just opened on a weak signal: Firebase may not have said who is signed in yet. A clock waits for it.
    if (!auth.currentUser && signal) await auth.authStateReady();
    const user = auth.currentUser;
    if (!user || (opts.uid !== undefined && user.uid !== opts.uid)) throw new ServerError('unauthenticated');
    let token: string;
    try {
      token = await user.getIdToken();
    } catch (err) {
      // An expired token is refreshed over the network: with no signal that is "offline", not a failure.
      if (isNetworkFailure(err)) throw new ServerError('offline');
      throw err;
    }
    headers.Authorization = `Bearer ${token}`;
  }
  // Timed out while waiting above: the clock is already queued, so it must not also go out now.
  if (signal?.aborted) throw new ServerError('offline');

  let res: Response;
  try {
    res = await fetch(`/.netlify/functions/${fn}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err instanceof TypeError || signal?.aborted) throw new ServerError('offline');
    throw err;
  }

  let json: Envelope<T> | null = null;
  try {
    json = (await res.json()) as Envelope<T>;
  } catch {
    json = null;
  }

  if (json && json.ok === true) return json.data;
  if (json && json.ok === false && typeof json.error === 'string' && json.error) {
    throw new ServerError(json.error as ErrorCode | 'server');
  }
  throw new ServerError('server');
}

const MESSAGES: Partial<Record<ErrorCode | 'offline', string>> = {
  outside_geofence: "You're outside the office zone, so you can't clock in at the office.",
  location_required: 'Allow location access to clock in at the office.',
  already_clocked_in: "You're already clocked in.",
  not_clocked_in: "You haven't clocked in today.",
  already_clocked_out: "You've already clocked out today.",
  early_out_needed: 'Ask your line manager before leaving early.',
  not_working_day: "Today isn't a working day.",
  forbidden: "You don't have permission to do that.",
  invite_invalid: "This invitation link isn't valid. Ask your admin for a new one.",
  invite_expired: 'This invitation has expired. Ask your admin for a new one.',
  team_needs_manager: 'People still report to them. Choose who they report to next.',
  already_invited: 'This person already has an invitation. You can send it again from Invited.',
  already_member: 'This person already has an account.',
  rate_limited: 'Too many requests. Try again in a few minutes.',
  offline: 'No connection. Check your signal and try again.',
};

const GENERIC = 'Something went wrong. Try again.';

/** Plain-English copy for a server error code. */
export function messageFor(code: ErrorCode | 'server' | 'offline'): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? (MESSAGES[code as keyof typeof MESSAGES] as string)
    : GENERIC;
}

/** The server's own reason where it gave one, else `fallback`. */
export const reasonFor = (e: unknown, fallback: string) =>
  (e instanceof ServerError && e.code !== 'server' && e.code !== 'bad_request' ? messageFor(e.code) : fallback);
