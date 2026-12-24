import { LOAD_TIMEOUT_MS, SLOW_MESSAGE, messageForListenerError, type Resource } from './resource';

type Subscribe<T> = (onData: (v: T) => void, onError: (e: unknown) => void) => () => void;

export interface SharedListener<T> {
  subscribe(cb: (r: Resource<T>) => void): () => void;
  current(): Resource<T>;
}

/** One reference-counted underlying listener for any number of subscribers. */
export function sharedListener<T>(_key: string, subscribe: Subscribe<T>): SharedListener<T> {
  const subs = new Set<(r: Resource<T>) => void>();
  let state: Resource<T> = { status: 'loading' };
  let stop: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let gen = 0;

  const set = (r: Resource<T>) => { state = r; [...subs].forEach((cb) => cb(r)); };
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const errorState = (message: string): Resource<T> => ({ status: 'error', message, retry });

  function start() {
    const mine = ++gen;
    clearTimer();
    timer = setTimeout(() => {
      if (mine === gen && state.status === 'loading') set(errorState(SLOW_MESSAGE));
    }, LOAD_TIMEOUT_MS);
    const s = subscribe(
      (data) => { if (mine === gen) { clearTimer(); set({ status: 'ready', data }); } },
      (e) => { if (mine === gen) { clearTimer(); set(errorState(messageForListenerError(e))); } },
    );
    // A cached answer can arrive inside subscribe(); if the last subscriber left then, stop at once.
    if (mine !== gen) s(); else stop = s;
  }

  function teardown() {
    gen++;
    clearTimer();
    stop?.();
    stop = null;
  }

  function retry() {
    if (!subs.size) return;
    teardown();
    set({ status: 'loading' });
    start();
  }

  return {
    current: () => state,
    subscribe(cb) {
      subs.add(cb);
      if (subs.size === 1) start();
      cb(state);
      return () => {
        if (!subs.delete(cb)) return;
        if (!subs.size) { teardown(); if (state.status !== 'loading') state = { status: 'loading' }; }
      };
    },
  };
}

const registry = new Map<string, SharedListener<unknown>>();

/** The module-level shared listener for `key`, created on first use. */
export function sharedFor<T>(key: string, subscribe: Subscribe<T>): SharedListener<T> {
  let l = registry.get(key);
  if (!l) { l = sharedListener<T>(key, subscribe) as SharedListener<unknown>; registry.set(key, l); }
  return l as SharedListener<T>;
}
