/** Fraction of the card width a swipe must cover to count. */
export const SWIPE_THRESHOLD = 0.35;

export function swipeOutcome(dx: number, width: number): 'approve' | 'decline' | null {
  if (!(width > 0)) return null;
  const r = dx / width;
  if (r >= SWIPE_THRESHOLD) return 'approve';
  if (r <= -SWIPE_THRESHOLD) return 'decline';
  return null;
}
