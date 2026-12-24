import { ApiError } from './errors';
import { adminStore, getAdminApp, type Store } from './store';
import { loadCaller, type Caller } from './caller';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Seam: verifies a Firebase ID token and returns the uid. Not exercised in unit tests. */
export async function verifyToken(token: string): Promise<string> {
  return (await getAdminApp().auth().verifyIdToken(token)).uid;
}

/**
 * Wrap a pure core as a Netlify Functions v2 handler.
 * With `anonymous: true` the token is not checked and the core receives `caller = null`.
 */
export function handle<I, O>(
  core: (store: Store, caller: Caller, input: I) => Promise<O>,
  opts?: { anonymous?: false },
): (req: Request) => Promise<Response>;
export function handle<I, O>(
  core: (store: Store, caller: Caller | null, input: I) => Promise<O>,
  opts: { anonymous: true },
): (req: Request) => Promise<Response>;
export function handle<I, O>(
  core: (store: Store, caller: any, input: I) => Promise<O>,
  opts?: { anonymous?: boolean },
): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    try {
      if (req.method !== 'POST') return json(405, { ok: false, error: 'bad_request' });
      const store = adminStore(getAdminApp().database());
      let caller: Caller | null = null;
      if (!opts?.anonymous) {
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!token) throw new ApiError('unauthenticated', 401);
        let uid: string;
        try { uid = await verifyToken(token); } catch { throw new ApiError('unauthenticated', 401); }
        caller = await loadCaller(store, uid);
      }
      let input: I;
      try { input = (await req.json()) as I; } catch { throw new ApiError('bad_request', 400); }
      const data = await core(store, caller, input);
      return json(200, { ok: true, data });
    } catch (e) {
      if (e instanceof ApiError) return json(e.status, { ok: false, error: e.code });
      console.error('server error', e);
      return json(500, { ok: false, error: 'server' });
    }
  };
}
