import { lazy, type ComponentType } from 'react';

export const CHUNK_RELOAD_KEY = 'aced-chunk-reload';
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'ChunkLoadError') return true;
  if (!(err instanceof TypeError)) return false;
  // Chrome/Edge, Firefox ("error loading dynamically imported module"), Safari.
  return /dynamically imported module|Importing a module script failed/i.test(err.message);
}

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
 * exists it reloads once. A second failure within 60 s is thrown to the ErrorBoundary.
 */
export function lazyRoute<T extends ComponentType<any>>(importer: () => Promise<{ default: T }>) {
  return lazy(() =>
    importer().catch((err: unknown) => {
      if (isChunkLoadError(err) && claimReload()) {
        window.location.reload();
        return new Promise<{ default: T }>(() => {}); // stay in Suspense until the reload lands
      }
      throw err;
    }),
  );
}
