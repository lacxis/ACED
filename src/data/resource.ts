import { messageFor } from '@/services/api';

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string; retry(): void }
  | { status: 'ready'; data: T };

export const LOAD_TIMEOUT_MS = 15000;
export const SLOW_MESSAGE = 'This is taking longer than usual. Check your connection.';

/** Plain-English message for a listener error. Permission errors become the "forbidden" copy. */
export function messageForListenerError(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  const text = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (code === 'PERMISSION_DENIED' || /permission_denied/i.test(text)) return messageFor('forbidden');
  return messageFor('server');
}
