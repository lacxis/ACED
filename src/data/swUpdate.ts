import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/ui/components';

const HOUR = 60 * 60 * 1000;
/** If a waiting worker never takes control, reload anyway after this long. */
const TAKE_CONTROL_WAIT_MS = 4000;

/** Set once the registered worker reports a waiting update: applying it skips waiting and reloads. */
let applyKnownUpdate: (() => void) | null = null;
let reloading = false;

function reloadOnce() {
  if (reloading) return;
  reloading = true;
  window.location.reload();
}

/**
 * Reload into the newest version: if a new service worker is waiting, let it take over first (it
 * reloads the page once it controls it), so the reload does not come back up on the old shell.
 * Without a waiting worker this is a plain reload.
 */
export function reloadApp(): void {
  reloading = false;
  if (applyKnownUpdate) { applyKnownUpdate(); return; }
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
  if (!sw?.getRegistration) { reloadOnce(); return; }
  sw.getRegistration().then((reg) => {
    const waiting = reg?.waiting;
    if (!waiting) { reloadOnce(); return; }
    sw.addEventListener('controllerchange', reloadOnce, { once: true });
    setTimeout(reloadOnce, TAKE_CONTROL_WAIT_MS);
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }, reloadOnce);
}

/** Re-checks for a new worker when the app becomes visible again, at most once an hour. Returns a cleanup. */
export function scheduleUpdateChecks(reg: { update(): Promise<unknown> }, doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>, now: () => number = Date.now): () => void {
  let last = now();
  const onVisible = () => {
    if (doc.visibilityState !== 'visible' || now() - last < HOUR) return;
    last = now();
    void reg.update().catch(() => {});
  };
  doc.addEventListener('visibilitychange', onVisible);
  return () => doc.removeEventListener('visibilitychange', onVisible);
}

/** Registers the service worker (production builds only) and offers a reload when a new version waits. */
export function useServiceWorkerUpdate(): { ready: boolean; apply(): void } {
  const [ready, setReady] = useState(false);
  const update = useRef<((reload?: boolean) => Promise<void>) | null>(null);
  const stopChecks = useRef<() => void>(() => {});
  const { show } = useToast();

  const apply = useCallback(() => { void update.current?.(true); }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    void import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      update.current = registerSW({
        onNeedRefresh: () => { applyKnownUpdate = () => { void update.current?.(true); }; setReady(true); },
        onRegisteredSW: (_url, reg) => { if (reg) stopChecks.current = scheduleUpdateChecks(reg, document); },
      });
    });
    return () => { cancelled = true; stopChecks.current(); };
  }, []);

  useEffect(() => {
    if (ready) show('A new version is ready.', 'info', { label: 'Reload', onClick: apply });
  }, [ready, show, apply]);

  return { ready, apply };
}
