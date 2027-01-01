import type { RunningLate } from '@/types';
import { hmToMinutes } from '@/domain/time';
import { hmAp } from '@/features/today/view';

/** What someone running late told us, in a line. */
export const lateText = (l: RunningLate): string => `${l.eta ? `In by about ${hmAp(hmToMinutes(l.eta))}` : 'No time given yet'}${l.note ? `. “${l.note}”` : ''}`;
