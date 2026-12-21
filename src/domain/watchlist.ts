import type { WatchlistSettings } from '@/types';

/** HR's watchlist thresholds when settings don't say otherwise. */
export const WATCH_DEFAULTS: Required<WatchlistSettings> = { lateSyncMin: 30, sameDeviceMin: 10, lateWeekdays: 4, longDayHours: 10, longDays: 4 };
export const watchSettings = (w?: WatchlistSettings): Required<WatchlistSettings> => ({ ...WATCH_DEFAULTS, ...(w ?? {}) });
