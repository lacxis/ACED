import { ApiError } from './errors';

const MAX_NOTE = 300;
/** The optional reason that comes with a decline: trimmed, '' when there is none. */
export function declineNote(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.trim().length > MAX_NOTE) throw new ApiError('bad_request');
  return v.trim();
}
