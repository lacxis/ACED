import { isHR } from '../src/domain/permissions';
import type { Store } from './lib/store';
import type { Caller } from './lib/caller';
import { ApiError } from './lib/errors';
import { auditUpdate } from './lib/audit';

export type WatchInput = { action: 'dismiss'; key: string };
/** Keys are made by domain/watchlist: a rule, then people and dates. Nothing else is accepted. */
const KEY_RE = /^(out|off|late|long|dev)-[A-Za-z0-9_-]{1,140}$/;

/** HR dismisses a watchlist flag. It stays dismissed until the facts change, and the dismissal is logged. */
export async function watch(store: Store, caller: Caller, input: WatchInput): Promise<{ key: string }> {
  if (!isHR(caller.roles)) throw new ApiError('forbidden');
  if (input?.action !== 'dismiss' || typeof input.key !== 'string' || !KEY_RE.test(input.key)) throw new ApiError('bad_request');
  const at = store.now().getTime();
  await store.update({ [`watchDismissed/${input.key}`]: { by: caller.uid, at }, ...auditUpdate(store, caller.uid, 'watch.dismissed', { key: input.key }) });
  return { key: input.key };
}
