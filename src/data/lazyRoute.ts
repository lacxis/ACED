import { createElement, lazy, type ComponentProps, type ComponentType } from 'react';
import { reloadApp } from './swUpdate';

export const CHUNK_RELOAD_KEY = 'aced-chunk-reload';
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

/** A screen's code is not on this device yet and there is no connection to fetch it. */
export class OfflineChunkError extends Error {
  /** Call before re-rendering the screen: lets the next render try the import again. */
  readonly reset: () => void;
  constructor(reset: () => void) {
    super('screen code unavailable offline');
    this.name = 'OfflineChunkError';
    this.reset = reset;
  }
}

export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'ChunkLoadError') return true;
  if (!(err instanceof TypeError)) return false;
  // Chrome/Edge, Firefox ("error loading dynamically imported module"), Safari.
  return /dynamically imported module|Importing a module script failed/i.test(err.message);
}

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** True (and records the time) if no chunk reload happened in the last 60 s. */
function claimReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY));
    if (last && Date.now() - last < CHUNK_RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    return true;
  } catch {
    return false; // storage unavailable: never risk a reload loop
  }
}

/**
 * React.lazy that survives a new deploy: when the old shell asks for a chunk that no longer
 * exists it reloads once (applying a waiting service worker first). A second failure within 60 s
 * is thrown to the ErrorBoundary. Offline, it never reloads: it throws OfflineChunkError, and the
 * next render (the boundary's Retry) tries the import again.
 */
export function lazyRoute<T extends ComponentType<any>>(importer: () => Promise<{ default: T }>): ComponentType<ComponentProps<T>> {
  const load = () => lazy(() =>
    importer().catch((err: unknown) => {
      if (!isChunkLoadError(err)) throw err;
      // React.lazy remembers a failure: Retry swaps in a fresh one so the import is tried again.
      if (browserOffline()) throw new OfflineChunkError(() => { current = load(); });
      if (claimReload()) {
        reloadApp();
        return new Promise<{ default: T }>(() => {}); // stay in Suspense until the reload lands
      }
      throw err;
    }),
  );
  let current = load();
  return function LazyRoute(props: ComponentProps<T>) {
    return createElement(current, props);
  };
}
