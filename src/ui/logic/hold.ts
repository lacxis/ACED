export interface Hold {
  start(): void;
  release(): 'complete' | 'cancel';
  /** 0..1; 0 when not holding. */
  progress(): number;
}

/** Pure hold-to-confirm core: the caller supplies the clock. */
export function createHold(holdMs: number, now: () => number): Hold {
  let startedAt: number | null = null;
  return {
    start() { startedAt = now(); },
    release() {
      const done = startedAt !== null && now() - startedAt >= holdMs;
      startedAt = null;
      return done ? 'complete' : 'cancel';
    },
    progress() {
      if (startedAt === null) return 0;
      return Math.min(1, Math.max(0, (now() - startedAt) / holdMs));
    },
  };
}
