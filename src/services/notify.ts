import { callServer } from './api';

export type NotifyKind = 'leave' | 'correction' | 'appraisal' | 'earlyout';

/**
 * Ask the server to email whoever should act on this item. The server loads the
 * item, works out the recipients and builds the message itself; we only say which
 * item. Fire-and-forget: a failure here must never block or fail the user's action.
 */
export function notifyApprovers(kind: NotifyKind, refUid: string, refId: string): void {
  try {
    void callServer('notify', { kind, refUid, refId }).catch(() => { /* email is best-effort */ });
  } catch { /* ignore */ }
}
