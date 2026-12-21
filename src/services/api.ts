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
  | 'notify';

export class ServerError extends Error {
  code: ErrorCode | 'server' | 'offline';

  constructor(code: ErrorCode | 'server' | 'offline') {
    super(code);
    this.name = 'ServerError';
    this.code = code;
  }
}

/** How long a `clock` call may wait for the server before it counts as offline. */
export const CLOCK_TIMEOUT_MS = 12_000;

/** A fetch TypeError, or Firebase Auth's own "no network" error (e.g. while refreshing an ID token). */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError || (err as { code?: unknown } | null)?.code === 'auth/network-request-failed';
}

type Envelope<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * POST a body to a Netlify server function and unwrap `{ ok, data }`.
 * Signed-in callers send their Firebase ID token; `anonymous` callers send none.
 */
export async function callServer<T>(
  fn: ServerFn,
  body: unknown,
  opts: { anonymous?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (!opts.anonymous) {
    const user = auth.currentUser;
    if (!user) throw new ServerError('unauthenticated');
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

  // A clock tap on a weak signal must not hang: after CLOCK_TIMEOUT_MS it is treated as offline (and queued).
  const controller = fn === 'clock' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), CLOCK_TIMEOUT_MS) : null;
  let res: Response;
  try {
    res = await fetch(`/.netlify/functions/${fn}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    if (err instanceof TypeError || controller?.signal.aborted) throw new ServerError('offline');
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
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
  early_out_needed: 'Ask your line manager before leaving early.',
  not_working_day: "Today isn't a working day.",
  forbidden: "You don't have permission to do that.",
  invite_invalid: "This invitation link isn't valid. Ask your admin for a new one.",
  invite_expired: 'This invitation has expired. Ask your admin for a new one.',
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
